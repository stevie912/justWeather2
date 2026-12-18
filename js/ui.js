// Rendering: turns the computed weather state into HTML strings.

import { icon, iconFromText, windArrow, moonIcon, UI_ICONS } from './icons.js';
import { fmt, compass, moonPhase, hourLabel, wall, feelsLike, isNum } from './util.js';
import { skyHtml } from './astro.js';
import { nextChange } from './consensus.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---- helpers ---------------------------------------------------------------
export function clockTime(s, h24) {
  if (!s) return '–';
  const d = wall(s);
  const h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, '0');
  if (h24) return `${String(h).padStart(2, '0')}:${m}`;
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

export const snowAmt = (f, cm) => (!isNum(cm) ? '–' : f.imp ? (cm / 2.54 < 0.1 ? '<0.1' : (cm / 2.54).toFixed(1)) : cm < 0.1 ? '<0.1' : cm < 10 ? cm.toFixed(1) : String(Math.round(cm)));
export const amountText = (f, mm, cm, snowFrac) => (snowFrac >= 0.5 ? `${snowAmt(f, cm)} ${f.imp ? 'in' : 'cm'}` : `${f.precip(mm)} ${f.precipUnit}`);
export const pct10 = (p) => Math.round(p * 10) * 10;

function heroTheme(code, day) {
  const group = code.includes('snow') ? 'snow' : code.includes('rain') || code.includes('mixed') ? 'rain'
    : ['clear', 'mostly-clear'].includes(code) ? 'clear' : code === 'partly' ? 'partly' : 'cloud';
  return `${day ? 'd' : 'n'}-${group}`;
}

// ---- hero ------------------------------------------------------------------
function hero(s, f) {
  const cur = s.hourly[s.nowIdx];
  const e = s.eccc;
  const temp = e?.temp ?? cur.temp;
  const wind = e?.wind ?? cur.wind;
  const gust = e?.gust ?? cur.gust;
  const dir = e?.dir ?? cur.dir;
  const hum = e?.humidity ?? cur.humidity;
  const feels = e ? (e.windChill ?? e.humidex ?? feelsLike(temp, wind, e.dew ?? cur.dew)) : cur.feels;

  let code = cur.cond.icon, label = cur.cond.label;
  if (e?.condition) {
    const ecode = iconFromText(e.condition);
    const eccWet = ['rain', 'snow', 'mixed'].includes(ecode);
    if (!eccWet && cur.cond.wet && cur.pop >= 0.6) { /* models are confident it's precipitating: trust them */ }
    else { code = ecode; label = e.condition; }
  }
  // If Environment Canada is observing precipitation right now, trust its type (models often
  // disagree on rain vs snow near 0 °C); intensity still comes from the model consensus.
  const ecode = e?.condition ? iconFromText(e.condition) : null;
  const obsKind = ['snow', 'rain', 'mixed'].includes(ecode) ? ecode : null;
  const kind = obsKind || cur.cond.kind;
  let precipNow = 'None';
  if (obsKind || cur.cond.wet) {
    const mm = Math.max(cur.amount, 0.1);
    const lvl = mm < 0.6 ? 'Light' : mm < 4 ? 'Moderate' : 'Heavy';
    const noun = kind === 'snow' ? 'snow' : kind === 'mixed' ? 'rain/snow' : 'rain';
    const rate = kind === 'snow' ? `${snowAmt(f, cur.snowAmt > 0.05 ? cur.snowAmt : mm * 8)} ${f.imp ? 'in' : 'cm'}` : `${f.precip(mm)} ${f.precipUnit}`;
    precipNow = `${lvl} ${noun} · ${rate}/h`;
  }
  const next = nextChange(s.hourly, s.nowIdx, 12, obsKind);
  const showFeels = isNum(feels) && Math.abs(feels - temp) >= 1;
  const today = s.daily[0];

  return `
  <section class="hero tap ${heroTheme(code, cur.day)}" data-day="${esc(cur.time.slice(0, 10))}" role="button" tabindex="0" aria-label="Show full details for today">
    <div class="hero-top">
      <div>
        <div class="temp">${f.temp(temp)}<span class="deg">°</span></div>
        <div class="cond">${esc(label)}</div>
        <div class="feels">${[showFeels ? `Feels like ${f.temp(feels)}°` : '', today ? `H ${f.temp(today.hi)}°  L ${f.temp(today.lo)}°` : ''].filter(Boolean).join(' &nbsp;·&nbsp; ') || '&nbsp;'}</div>
      </div>
      <div class="hero-icon">${icon(code, cur.day)}</div>
    </div>
    <div class="chips">
      <div class="chip"><span class="k">Wind</span><span class="v">${windArrow(dir)}${f.wind(wind)} <small>${f.windUnit} ${compass(dir)}</small></span>${isNum(gust) && gust - wind >= 8 ? `<span class="sub">gusts ${f.wind(gust)}</span>` : ''}</div>
      <div class="chip"><span class="k">Precip</span><span class="v">${esc(precipNow)}</span></div>
      <div class="chip"><span class="k">Humidity</span><span class="v">${isNum(hum) ? Math.round(hum) + '%' : '–'}</span></div>
    </div>
    ${next ? `<div class="next ${next.type}">${next.text}</div>` : ''}
    <div class="more">Full details for today <span aria-hidden="true">›</span></div>
  </section>`;
}

// ---- alerts ------------------------------------------------------------------
export function alertsHtml(alerts, h24) {
  if (!alerts?.length) return '';
  return alerts.map((a) => {
    const until = a.expires ? new Date(a.expires).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: !h24 }) : '';
    return `<details class="alert ${esc(a.type)}"><summary><span class="ai">${UI_ICONS.alert}</span><span class="at"><b>${esc((a.name || 'Alert').replace(/^\w/, (c) => c.toUpperCase()))}</b>${until ? `<small>until ${esc(until)}</small>` : ''}</span></summary><div class="abody">${esc(a.text || '')}</div></details>`;
  }).join('');
}

// ---- hourly chart + strip --------------------------------------------------------
export function smoothPath(pts) {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

export function hourlyChart(hours, f, h24, { nowI = 0, feels = false } = {}) {
  const W = 340, L = 14, R = 14, top = 24, th = 56, barTop = 92, bh = 26, labY = 140;
  const n = hours.length;
  const step = (W - L - R) / (n - 1);
  const showFeels = feels && hours.some((h) => Math.abs(h.feels - h.temp) >= 2);
  const vals = hours.flatMap((h) => (showFeels ? [h.temp, h.feels] : [h.temp]));
  const tmin = Math.min(...vals) - 1, tmax = Math.max(...vals) + 1;
  const y = (t) => top + ((tmax - t) / (tmax - tmin || 1)) * th;
  const pts = hours.map((h, i) => [L + i * step, y(h.temp)]);
  const fpts = hours.map((h, i) => [L + i * step, y(h.feels)]);
  const maxA = Math.max(2, ...hours.map((h) => h.amount));

  let bands = '';
  hours.forEach((h, i) => {
    if (!h.day) bands += `<rect x="${(L + (i - 0.5) * step).toFixed(1)}" y="${top - 14}" width="${step.toFixed(1)}" height="${labY - top + 4}" class="night"/>`;
  });
  let bars = '';
  hours.forEach((h, i) => {
    if (h.pop < 0.2 || h.amount < 0.05) return;
    const hh = Math.max(2.5, (Math.min(h.amount, maxA) / maxA) * bh);
    const cls = h.snowFrac >= 0.5 ? 'bar snow' : 'bar rain';
    bars += `<rect x="${(L + i * step - step * 0.36).toFixed(1)}" y="${(barTop + bh - hh).toFixed(1)}" width="${(step * 0.72).toFixed(1)}" height="${hh.toFixed(1)}" rx="1.5" class="${cls}" opacity="${(0.35 + 0.65 * h.pop).toFixed(2)}"/>`;
  });
  let labels = '', tlabels = '';
  hours.forEach((h, i) => {
    if (i % 3 !== 0) return;
    const x = L + i * step;
    labels += `<text x="${x.toFixed(1)}" y="${labY}" text-anchor="middle" class="ax">${i === nowI ? 'Now' : hourLabel(h.date, h24)}</text>`;
    tlabels += `<text x="${x.toFixed(1)}" y="${(pts[i][1] - 8).toFixed(1)}" text-anchor="middle" class="tl">${f.temp(h.temp)}°</text>`;
  });
  const line = smoothPath(pts);
  const area = `${line}L${pts[n - 1][0].toFixed(1)} ${top + th + 14}L${pts[0][0].toFixed(1)} ${top + th + 14}Z`;
  const nowDot = nowI >= 0 && pts[nowI] ? `<circle cx="${pts[nowI][0].toFixed(1)}" cy="${pts[nowI][1].toFixed(1)}" r="3.6" fill="var(--line)" stroke="var(--card)" stroke-width="1.6"/>` : '';
  const feelsLine = showFeels ? `<path d="${smoothPath(fpts)}" fill="none" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="4 4" stroke-linecap="round"/>` : '';
  const legend = showFeels ? `<g class="ax"><line x1="${W - 150}" x2="${W - 134}" y1="9" y2="9" stroke="var(--line)" stroke-width="2.4"/><text x="${W - 130}" y="12.5" class="ax">temp</text><line x1="${W - 92}" x2="${W - 76}" y1="9" y2="9" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="4 4"/><text x="${W - 72}" y="12.5" class="ax">feels like</text></g>` : '';
  return `
  <svg class="hchart" viewBox="0 0 ${W} 150" role="img" aria-label="Temperature and precipitation by hour">
    <defs><linearGradient id="tg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--line)" stop-opacity=".28"/><stop offset="1" stop-color="var(--line)" stop-opacity="0"/></linearGradient></defs>
    ${bands}
    <path d="${area}" fill="url(#tg)"/>
    ${feelsLine}
    <path d="${line}" fill="none" stroke="var(--line)" stroke-width="2.4" stroke-linecap="round"/>
    ${nowDot}
    ${tlabels}
    ${legend}
    <line x1="${L}" x2="${W - R}" y1="${barTop + bh + 1}" y2="${barTop + bh + 1}" class="axl"/>
    ${bars}
    <text x="${L}" y="${barTop - 4}" class="ax" text-anchor="start">Precipitation</text>
    ${labels}
  </svg>`;
}

/** Scrollable hour columns. nowI = index of the "Now" column in `hrs` (or -1). Hours before it are dimmed. */
export function hourlyStripFor(hrs, f, h24, { nowI = 0, id = 'strip' } = {}) {
  let html = '', prevDate = null;
  hrs.forEach((h, i) => {
    const d = h.time.slice(0, 10);
    if (prevDate && d !== prevDate) {
      html += `<div class="hr-day"><span>${esc(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][h.date.getUTCDay()])}</span></div>`;
    }
    prevDate = d;
    const showFeels = Math.abs(h.feels - h.temp) >= 2;
    const wetShow = pct10(h.pop) >= 10;
    html += `<div class="hr${i === nowI ? ' now' : ''}${nowI > 0 && i < nowI ? ' past' : ''}">
      <div class="hr-t">${i === nowI ? 'Now' : hourLabel(h.date, h24)}</div>
      <div class="hr-i">${icon(h.cond.icon, h.day)}</div>
      <div class="hr-temp">${f.temp(h.temp)}°</div>
      <div class="hr-f">${showFeels ? `feels ${f.temp(h.feels)}°` : '&nbsp;'}</div>
      <div class="hr-p ${wetShow ? '' : 'dim'}">${wetShow ? pct10(h.pop) + '%' : '--'}</div>
      <div class="hr-a">${h.pop >= 0.3 && h.amount >= 0.1 ? amountText(f, h.amount, h.snowAmt, h.snowFrac) : '&nbsp;'}</div>
      <div class="hr-w">${windArrow(h.dir)}<span>${f.wind(h.wind)}</span></div>
    </div>`;
  });
  return `<div class="strip" id="${id}">${html}</div>`;
}

const hourlyStrip = (s, f, h24) => hourlyStripFor(s.hourly.slice(s.nowIdx, s.nowIdx + 48), f, h24, { nowI: 0 });

function hourlySection(s, f, h24) {
  const chartHours = s.hourly.slice(s.nowIdx, s.nowIdx + 25);
  return `<section class="card"><h2>Hourly <small>temperature · precipitation · wind (${f.windUnit})</small></h2>
    ${chartHours.length > 6 ? hourlyChart(chartHours, f, h24) : ''}
    ${hourlyStrip(s, f, h24)}
  </section>`;
}

// ---- daily -------------------------------------------------------------------------
function dailySection(s, f) {
  const days = s.daily.slice(0, 7);
  if (!days.length) return '';
  const min = Math.min(...days.map((d) => d.lo)), max = Math.max(...days.map((d) => d.hi));
  const span = max - min || 1;
  const maxAmt = Math.max(8, ...days.map((d) => d.amount || 0)); // mm; a full bar is the week's wettest day (at least 8 mm)
  const rows = days.map((d, i) => {
    const left = ((d.lo - min) / span) * 100, width = Math.max(6, ((d.hi - d.lo) / span) * 100);
    const wet = d.pop >= 0.1;
    const dots = [1, 2, 3].map((k) => `<i class="${k <= d.agreement ? 'on' : ''}"></i>`).join('');
    const agreeText = d.agreement === 3 ? 'Models agree' : d.agreement === 2 ? 'Models mostly agree' : 'Models disagree';
    return `<div class="drow tap" data-day="${esc(d.date)}" role="button" tabindex="0" aria-label="Details for ${esc(d.dow)}">
      <div class="d-day"><b>${i === 0 ? 'Today' : d.dow}</b><span class="dots a${d.agreement}" title="${agreeText}" aria-label="${agreeText}">${dots}</span></div>
      <div class="d-ico">${icon(d.cond.icon, true)}</div>
      <div class="d-g">
        <div class="gcell" title="Precipitation: chance and amount"><div class="pbar"><i class="${d.snowFrac > 0.5 ? 'snow' : ''}" style="width:${wet ? Math.max(9, Math.min(100, ((d.amount || 0) / maxAmt) * 100)).toFixed(1) : 0}%;opacity:${wet ? (0.4 + 0.6 * Math.min(1, d.pop)).toFixed(2) : 1}"></i></div>
          <div class="gl ${wet ? 'p' : 'dry'}">${wet ? `${pct10(d.pop)}%${d.amount >= 0.1 ? ` · ${amountText(f, d.amount, d.snowAmt, d.snowFrac)}` : ''}` : '–'}</div></div>
        <div class="gcell" title="Low and high temperature"><div class="rbar"><i style="left:${left.toFixed(1)}%;width:${width.toFixed(1)}%"></i></div>
          <div class="gl t"><span class="lo">${f.temp(d.lo)}°</span><span class="hi">${f.temp(d.hi)}°</span></div></div>
      </div>
      <div class="d-w">${windArrow(d.dir)}<span>${f.wind(d.wind)}</span></div>
      <svg class="dchev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>`;
  }).join('');
  return `<section class="card"><h2>7-day <small><span class="lg"><i class="pl"></i>wet</span> <span class="lg"><i class="tl"></i>temp</span> <span class="lg">${f.windUnit}</span> <span class="legend"><span class="dots a3"><i class="on"></i><i class="on"></i><i class="on"></i></span> agree</span></small></h2><div class="daily">${rows}</div></section>`;
}

// ---- sun & moon ------------------------------------------------------------------------
export function sunArc(s, t, h24, live = true) {
  if (!t?.sunrise || !t?.sunset) return '';
  const rise = wall(t.sunrise).getTime(), set = wall(t.sunset).getTime();
  const nowL = Date.now() + s.astro.utcOffset * 1000;
  const p = (nowL - rise) / (set - rise);
  const cx = 150, cy = 62, rx = 120, ry = 50;
  let dot = '';
  if (live && p >= 0 && p <= 1) {
    const x = cx - rx * Math.cos(Math.PI * p), yy = cy - ry * Math.sin(Math.PI * p);
    dot = `<circle cx="${x.toFixed(1)}" cy="${yy.toFixed(1)}" r="7" fill="#FFB703" stroke="var(--card)" stroke-width="2"/>`;
  }
  const di = s.astro.daily.time.indexOf(t.date);
  const dl = di >= 0 ? s.astro.daily.daylight_duration?.[di] : null;
  const dlText = isNum(dl) ? `${Math.floor(dl / 3600)}h ${String(Math.round((dl % 3600) / 60)).padStart(2, '0')}m of daylight` : '';
  return `<svg class="sunarc" viewBox="0 0 300 92" aria-hidden="true">
    <line x1="14" x2="286" y1="${cy}" y2="${cy}" class="axl"/>
    <path d="M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}" fill="none" stroke="var(--line)" stroke-opacity=".5" stroke-width="2" stroke-dasharray="3 5"/>
    ${dot}
    <text x="${cx - rx}" y="82" text-anchor="middle" class="ax">${clockTime(t.sunrise, h24)}</text>
    <text x="${cx + rx}" y="82" text-anchor="middle" class="ax">${clockTime(t.sunset, h24)}</text>
    <text x="${cx}" y="84" text-anchor="middle" class="ax">${dlText}</text>
  </svg>`;
}

export function sunMoon(s, h24, t = s.daily[0], live = true, skyDate = null) {
  const m = moonPhase(live ? new Date() : new Date(t.date + 'T12:00:00Z'));
  return `<section class="card"><h2>Sun &amp; moon</h2>
    <div class="sunmoon">
      <div class="sun">${sunArc(s, t, h24, live)}</div>
      <div class="moon">${moonIcon(m, 48)}<div><b>${m.name}</b><small>${Math.round(m.illum * 100)}% lit</small></div></div>
    </div><div class="astrow" data-date="${skyDate || ''}">${skyHtml(s, skyDate)}</div></section>`;
}

// ---- whole page -------------------------------------------------------------------------
export function renderWeather(s, settings) {
  const f = fmt(settings.units);
  const h24 = settings.clock24;
  const stale = s.stale ? `<div class="notice">${s.offline ? 'Offline — ' : ''}showing data from ${new Date(s.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${s.offline ? '' : ' · refreshing…'}</div>` : '';
  const used = s.hourly[s.nowIdx]?.models ?? 0;
  const obs = s.eccc ? `Observed: ${esc(s.eccc.station || s.eccc.place)} · ` : '';
  return `
    ${stale}
    ${alertsHtml(s.alerts, h24)}
    ${hero(s, f)}
    ${hourlySection(s, f, h24)}
    ${dailySection(s, f)}
    ${sunMoon(s, h24)}
    <footer class="foot">${obs}Forecast: consensus of ${used} models via Open-Meteo<br>Alerts &amp; observations: Environment and Climate Change Canada<br>Updated ${new Date(s.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</footer>`;
}
