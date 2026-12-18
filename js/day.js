// Single-day detail view: summary, day/night breakdown, hourly charts, supporting numbers, model transparency.

import { icon, windArrow, UI_ICONS } from './icons.js';
import { fmt, compass, hourLabel, wall, isNum, mean } from './util.js';
import { periodStats, modelBreakdown, precipKind } from './consensus.js';
import { esc, hourlyChart, hourlyStripFor, amountText, pct10, clockTime, sunMoon, smoothPath } from './ui.js';

const addDay = (date, n) => new Date(wall(date + 'T12:00').getTime() + n * 86400000).toISOString().slice(0, 10);
const longDay = (date) => wall(date + 'T12:00').toLocaleDateString(undefined, { weekday: 'long', timeZone: 'UTC' });
const shortDate = (date) => wall(date + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function hourText(d, h24) {
  const h = d.getUTCHours();
  return h24 ? `${String(h).padStart(2, '0')}:00` : `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
}

const nounFor = (frac) => { const k = precipKind(frac); return k === 'snow' ? 'snow' : k === 'mixed' ? 'mixed precipitation' : 'rain'; };

function timing(p, h24) {
  if (!p?.wetFrom || !p.wetHours) return '';
  if (p.wetHours >= 16) return ' throughout the day';
  if (p.wetHours <= 1) return ` around ${hourText(p.wetFrom, h24)}`;
  return `, mainly ${hourText(p.wetFrom, h24)} to ${hourText(p.wetTo, h24)}`;
}

/** A short written forecast built from the numbers (no guesswork beyond the consensus). */
function summary(day, all, f, h24) {
  const sky = day.cond.sky.label;
  const noun = nounFor(day.snowFrac);
  const parts = [];
  if (day.pop >= 0.5 && day.amount >= 0.2) {
    const light = day.amount < 2 ? 'light ' : day.amount > 10 ? 'heavy ' : '';
    parts.push(`${sky}, with ${light}${noun} likely${timing(all, h24)}.`);
    if (day.amount >= 0.5) parts.push(`About ${amountText(f, day.amount, day.snowAmt, day.snowFrac)} in total.`);
  } else if (day.pop >= 0.2) {
    parts.push(`${sky}, with a ${pct10(day.pop)}% chance of ${noun}${timing(all, h24)}.`);
  } else {
    parts.push(`${sky} and dry.`);
  }
  let t = `High ${f.temp(day.hi)}°, low ${f.temp(day.lo)}°.`;
  if (all.feelsLo <= day.lo - 3) t += ` Feels as cold as ${f.temp(all.feelsLo)}° with the wind.`;
  else if (all.feelsHi >= day.hi + 3) t += ` Feels like up to ${f.temp(all.feelsHi)}° with the humidity.`;
  parts.push(t);
  let w = `Wind ${compass(day.dir)} ${f.wind(day.wind)} ${f.windUnit}`;
  if (isNum(day.gust) && day.gust >= day.wind + 12) w += `, gusting to ${f.wind(day.gust)}`;
  parts.push(w + '.');
  return parts.join(' ');
}

function periodCard(title, range, p, isDay, f, h24) {
  if (!p) return `<div class="pcard off"><h3>${title}</h3><p class="fine">Not available</p></div>`;
  const big = isDay ? `${f.temp(p.hi)}°` : `${f.temp(p.lo)}°`;
  const bigLabel = isDay ? 'High' : 'Low';
  const feel = isDay ? p.feelsHi : p.feelsLo;
  const ref = isDay ? p.hi : p.lo;
  const showFeels = Math.abs(feel - ref) >= 2;
  const wet = pct10(p.pop) >= 10;
  return `<div class="pcard">
    <h3>${title}<small>${range}</small></h3>
    <div class="pc-top"><div class="pc-ico">${icon(p.cond.icon, isDay)}</div><div><div class="pc-big"><small>${bigLabel}</small> ${big}</div><div class="pc-sub">${showFeels ? `feels ${f.temp(feel)}°` : '&nbsp;'}</div></div></div>
    <div class="pc-cond">${esc(p.cond.label)}</div>
    <dl class="pc-list">
      <div><dt>Temp</dt><dd>${f.temp(p.lo)}° to ${f.temp(p.hi)}°</dd></div>
      <div><dt>Precip</dt><dd>${wet ? `${pct10(p.pop)}%${p.amount >= 0.1 ? ' · ' + amountText(f, p.amount, p.snowAmt, p.snowFrac) : ''}` : '--'}</dd></div>
      <div><dt>Wind</dt><dd>${windArrow(p.dir)}${compass(p.dir)} ${f.wind(p.wind)}${isNum(p.gust) && p.gust >= p.wind + 12 ? `<small> gust ${f.wind(p.gust)}</small>` : ''}</dd></div>
      <div><dt>Cloud</dt><dd>${isNum(p.cloud) ? Math.round(p.cloud) + '%' : '–'}</dd></div>
    </dl>
  </div>`;
}

function windChart(hours, f, h24, nowI) {
  const W = 340, L = 14, R = 14, top = 22, ph = 62, arrowY = 106, labY = 136;
  const n = hours.length, step = (W - L - R) / (n - 1);
  const gusts = hours.map((h) => (isNum(h.gust) ? Math.max(h.gust, h.wind) : h.wind));
  const vmax = Math.max(15, ...gusts) * 1.08;
  const y = (v) => top + ph - (v / vmax) * ph;
  const sp = hours.map((h, i) => [L + i * step, y(h.wind)]);
  const gp = hours.map((h, i) => [L + i * step, y(gusts[i])]);
  const base = top + ph;
  const line = smoothPath(sp);
  const area = `${line}L${sp[n - 1][0].toFixed(1)} ${base}L${sp[0][0].toFixed(1)} ${base}Z`;
  let ticks = '';
  hours.forEach((h, i) => {
    if (i % 3) return;
    const x = L + i * step;
    const rot = (((h.dir ?? 0) + 180) % 360).toFixed(0);
    ticks += `<text x="${x.toFixed(1)}" y="${(sp[i][1] - 7).toFixed(1)}" text-anchor="middle" class="tl">${f.wind(h.wind)}</text>
      <g transform="translate(${x.toFixed(1)} ${arrowY}) rotate(${rot})" class="wa"><path d="M0 -7 L5 6 L0 3 L-5 6Z"/></g>
      <text x="${x.toFixed(1)}" y="${labY}" text-anchor="middle" class="ax">${i === nowI ? 'Now' : hourLabel(h.date, h24)}</text>`;
  });
  const nowDot = nowI >= 0 && sp[nowI] ? `<circle cx="${sp[nowI][0].toFixed(1)}" cy="${sp[nowI][1].toFixed(1)}" r="3.6" fill="var(--line)" stroke="var(--card)" stroke-width="1.6"/>` : '';
  return `<svg class="hchart" viewBox="0 0 ${W} 146" role="img" aria-label="Wind speed, gusts and direction by hour">
    <defs><linearGradient id="wg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--line)" stop-opacity=".30"/><stop offset="1" stop-color="var(--line)" stop-opacity="0"/></linearGradient></defs>
    <g class="ax"><line x1="${W - 150}" x2="${W - 134}" y1="9" y2="9" stroke="var(--line)" stroke-width="2.4"/><text x="${W - 130}" y="12.5" class="ax">${f.windUnit}</text><line x1="${W - 92}" x2="${W - 76}" y1="9" y2="9" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="4 4"/><text x="${W - 72}" y="12.5" class="ax">gusts</text></g>
    <line x1="${L}" x2="${W - R}" y1="${base}" y2="${base}" class="axl"/>
    <path d="${area}" fill="url(#wg)"/>
    <path d="${smoothPath(gp)}" fill="none" stroke="var(--muted)" stroke-width="1.8" stroke-dasharray="4 4" stroke-linecap="round"/>
    <path d="${line}" fill="none" stroke="var(--line)" stroke-width="2.4" stroke-linecap="round"/>
    ${nowDot}${ticks}
  </svg>`;
}

function spark(vals, w = 100, h = 30) {
  const v = vals.filter(isNum);
  if (v.length < 2) return '';
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const pts = v.map((x, i) => [(i / (v.length - 1)) * w, h - 3 - ((x - min) / span) * (h - 6)]);
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${smoothPath(pts)}" fill="none" stroke="var(--line)" stroke-width="2" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
}

function tiles(hours, f) {
  const col = (k) => hours.map((h) => h[k]);
  const rng = (arr, fn) => { const a = arr.filter(isNum); return a.length ? `${fn(Math.min(...a))} – ${fn(Math.max(...a))}` : ''; };
  const hum = mean(col('humidity')), cloud = mean(col('cloud')), dew = mean(col('dew')), pres = col('pressure').filter(isNum);
  const pAvg = mean(pres), pDelta = pres.length ? pres[pres.length - 1] - pres[0] : 0;
  const trend = pDelta >= 2 ? 'Rising' : pDelta <= -2 ? 'Falling' : 'Steady';
  const tile = (k, v, sub, vals) => `<div class="tile"><div class="tk">${k}</div><div class="tv">${v}</div><div class="ts">${sub}</div>${spark(vals)}</div>`;
  return `<div class="tiles">
    ${tile('Humidity', isNum(hum) ? Math.round(hum) + '%' : '–', rng(col('humidity'), (x) => Math.round(x) + '%'), col('humidity'))}
    ${tile('Cloud cover', isNum(cloud) ? Math.round(cloud) + '%' : '–', rng(col('cloud'), (x) => Math.round(x) + '%'), col('cloud'))}
    ${tile('Dew point', isNum(dew) ? f.temp(dew) + '°' : '–', rng(col('dew'), (x) => f.temp(x) + '°'), col('dew'))}
    ${tile('Pressure', isNum(pAvg) ? f.pressure(pAvg / 10) : '–', trend, pres)}
  </div>`;
}

function modelTable(s, day, f) {
  const rows = modelBreakdown(s.raw, day.date);
  if (!rows.length) return '';
  const wetN = rows.filter((r) => r.wet).length;
  const his = rows.map((r) => r.hi);
  const agreeText = day.agreement === 3 ? 'models agree' : day.agreement === 2 ? 'models mostly agree' : 'models disagree';
  const dots = [1, 2, 3].map((k) => `<i class="${k <= day.agreement ? 'on' : ''}"></i>`).join('');
  const body = rows.map((r) => `<tr><td>${esc(r.label)}</td><td>${f.temp(r.hi)}°</td><td>${f.temp(r.lo)}°</td><td>${r.wet ? (r.snow > r.precip * 3 ? `${f.imp ? (r.snow / 2.54).toFixed(1) + ' in' : r.snow.toFixed(1) + ' cm'}` : `${f.precip(r.precip)} ${f.precipUnit}`) : '--'}</td></tr>`).join('');
  return `<details class="card models">
    <summary><span class="dots a${day.agreement}">${dots}</span> How sure are we? <small>${agreeText}</small></summary>
    <p class="fine">Highs range from ${f.temp(Math.min(...his))}° to ${f.temp(Math.max(...his))}°. ${wetN} of ${rows.length} models show precipitation. The numbers above are the consensus of these.</p>
    <table class="mtab"><thead><tr><th></th><th>High</th><th>Low</th><th>Precip</th></tr></thead><tbody>${body}
    <tr class="cons"><td>Consensus</td><td>${f.temp(day.hi)}°</td><td>${f.temp(day.lo)}°</td><td>${day.pop >= 0.1 ? `${pct10(day.pop)}%` : '--'}</td></tr></tbody></table>
  </details>`;
}

export function renderDayDetail(s, settings, date) {
  const f = fmt(settings.units), h24 = settings.clock24;
  const days = s.daily.slice(0, 7);
  const di = days.findIndex((d) => d.date === date);
  if (di < 0) return '';
  const day = days[di], next = s.daily[di + 1];
  const hours = s.hourly.filter((h) => h.time.startsWith(date));
  if (hours.length < 12) return '';
  const nextDate = addDay(date, 1);
  const dayHours = hours.filter((h) => h.day);
  const nightHours = s.hourly.filter((h) => !h.day && h.time >= date + 'T12:00' && h.time < nextDate + 'T12:00');
  const all = periodStats(s.raw, hours, true);
  const dp = periodStats(s.raw, dayHours, true);
  const np = periodStats(s.raw, nightHours, false);
  const curTime = s.hourly[s.nowIdx]?.time;
  const nowI = hours.findIndex((h) => h.time === curTime);
  const isToday = nowI >= 0;
  const dots = [1, 2, 3].map((k) => `<i class="${k <= day.agreement ? 'on' : ''}"></i>`).join('');
  const prev = days[di - 1], nxt = days[di + 1];
  const chev = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  return `
  <div class="dayview">
    <div class="daynav">
      <button class="dback" data-act="back" aria-label="Back to forecast">${chev('M15 5l-7 7 7 7')}<span>Back</span></button>
      <div class="dtitle"><b>${isToday ? 'Today' : longDay(date)}</b><small>${isToday ? longDay(date) + ', ' : ''}${shortDate(date)}</small></div>
      <div class="dpn">
        <button ${prev ? `data-day="${prev.date}"` : 'disabled'} aria-label="Previous day">${chev('M15 5l-7 7 7 7')}</button>
        <button ${nxt ? `data-day="${nxt.date}"` : 'disabled'} aria-label="Next day">${chev('M9 5l7 7-7 7')}</button>
      </div>
    </div>

    <section class="card sum">
      <div class="sum-top">
        <div class="sum-ico">${icon(day.cond.icon, true)}</div>
        <div class="sum-main">
          <div class="sum-cond">${esc(day.cond.label)}</div>
          <div class="sum-hl"><b>${f.temp(day.hi)}°</b> <span>/ ${f.temp(day.lo)}°</span></div>
          <div class="sum-agree"><span class="dots a${day.agreement}">${dots}</span></div>
        </div>
      </div>
      <p class="sum-text">${esc(summary(day, all, f, h24))}</p>
    </section>

    <div class="pgrid">
      ${periodCard('Day', `${clockTime(day.sunrise, h24)} – ${clockTime(day.sunset, h24)}`, dp, true, f, h24)}
      ${periodCard('Night', `${clockTime(day.sunset, h24)} – ${next?.sunrise ? clockTime(next.sunrise, h24) : '…'}`, np, false, f, h24)}
    </div>

    <section class="card"><h2>Hour by hour <small>wind in ${f.windUnit}</small></h2>
      ${hourlyStripFor(hours, f, h24, { nowI: isToday ? nowI : -1, id: 'dstrip' })}
    </section>

    <section class="card"><h2>Temperature &amp; precipitation <small>${hours.length > 1 ? 'hourly' : ''}</small></h2>
      ${hourlyChart(hours, f, h24, { nowI: isToday ? nowI : -1, feels: true })}
    </section>

    <section class="card"><h2>Wind <small>speed · gusts · direction</small></h2>
      ${windChart(hours, f, h24, isToday ? nowI : -1)}
    </section>

    <section class="card"><h2>Conditions <small>daily average · trend</small></h2>
      ${tiles(hours, f)}
    </section>

    ${sunMoon(s, h24, s.daily.find((d) => d.date === date), isToday, date)}
    ${modelTable(s, day, f)}
  </div>`;
}
