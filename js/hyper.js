// Hyperlocal view: radar nowcast (next 2 h) + high-resolution model (next 6 h) within ~100 km.

import { runNowcast, boundsFor, wmsUrl } from './nowcast.js';
import { UI_ICONS, icon } from './icons.js';
import { isNum, wall, mean } from './util.js';
import { esc, smoothPath } from './ui.js';

const L = window.L;
const rad = Math.PI / 180;
const BEARINGS = [0, 45, 90, 135, 180, 225, 270, 315];
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const RINGS = [50, 100];
const SLOTS = 24;                 // 15-minute slots = 6 hours
const MAX_AGE_MS = 5 * 60 * 1000;

let cache = null;                 // { key, at, data }
let token = 0;                    // invalidates in-flight loads when the view changes
let ui = { mode: 'precip', ring: 100, kind: null };
let map = null, overlay = null, timer = null, anim = { frames: [], i: 0, playing: true };

// ---- model data ---------------------------------------------------------------------------
function destination(lat, lon, km, bearing) {
  const d = km / 6371, b = bearing * rad, p1 = lat * rad, l1 = lon * rad;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / rad, ((l2 / rad + 540) % 360) - 180];
}

async function fetchModelGrid(lat, lon) {
  const pts = [[lat, lon]];
  for (const ring of RINGS) for (const b of BEARINGS) pts.push(destination(lat, lon, ring, b));
  const base = {
    latitude: pts.map((p) => p[0].toFixed(3)).join(','),
    longitude: pts.map((p) => p[1].toFixed(3)).join(','),
    minutely_15: 'precipitation,snowfall,temperature_2m,wind_speed_10m,wind_direction_10m',
    forecast_minutely_15: SLOTS + 2,
    timezone: 'auto',
  };
  const go = async (models) => {
    const q = new URLSearchParams(models ? { ...base, models } : base);
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
    if (!r.ok) throw new Error('model ' + r.status);
    const j = await r.json();
    return Array.isArray(j) ? j : [j];
  };
  let res = await go('gem_hrdps_continental');
  let model = 'Canadian HRDPS (2.5 km)';
  if (!res[0]?.minutely_15?.temperature_2m?.some(isNum)) { res = await go(null); model = 'best available model'; }
  const offset = res[0].utc_offset_seconds || 0;
  const nowL = Date.now() + offset * 1000;
  const t = res[0].minutely_15.time;
  const i0 = Math.max(0, t.findIndex((s) => wall(s).getTime() + 15 * 60000 > nowL)); // the 15-minute slot we are in
  const slice = (arr) => (arr || []).slice(i0, i0 + SLOTS);
  const series = res.map((p) => {
    const m = p.minutely_15;
    return {
      lat: p.latitude, lon: p.longitude,
      rate: slice(m.precipitation).map((v) => (isNum(v) ? v * 4 : null)),     // mm per 15 min -> mm/h
      snow: slice(m.snowfall).map((v) => (isNum(v) ? v * 4 : null)),          // cm/h
      temp: slice(m.temperature_2m),
      wind: slice(m.wind_speed_10m),
      dir: slice(m.wind_direction_10m),
    };
  });
  return { model, times: slice(t), series, offset };
}

// ---- colours / formatting ---------------------------------------------------------------------
const STOPS = [[0.1, '#a9d6ff'], [0.5, '#62b4ff'], [1, '#2f8cf0'], [2.5, '#12b76a'], [5, '#e6c200'], [10, '#ff8a00'], [20, '#e5173f'], [50, '#a4189d']];
function rateColor(r, kind = 'rain') {
  const v = kind === 'snow' ? r * 1.6 : r;
  if (!isNum(v) || v < 0.1) return null;
  let c = STOPS[0][1];
  for (const [t, col] of STOPS) if (v >= t) c = col;
  return c;
}
function tempColor(t, lo, hi) {
  if (!isNum(t)) return 'transparent';
  const k = hi === lo ? 0.5 : (t - lo) / (hi - lo);
  const h = 215 - k * 205;                     // blue -> red
  return `hsl(${h.toFixed(0)} 75% 55% / .55)`;
}
const hhmm = (s, h24) => {
  const d = wall(s), h = d.getUTCHours(), m = String(d.getUTCMinutes()).padStart(2, '0');
  return h24 ? `${String(h).padStart(2, '0')}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}`;
};
const hourOnly = (s, h24) => { const h = wall(s).getUTCHours(); return h24 ? String(h).padStart(2, '0') : h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : h - 12 + 'p'; };
const dist = (f, km) => (f.imp ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`);
const speedTxt = (f, kmh) => `${Math.round(f.imp ? kmh * 0.621371 : kmh)} ${f.windUnit}`;

// ---- words from the model ---------------------------------------------------------------------
function modelSummary(data, f, h24) {
  const c = data.series[0];
  const wet = c.rate.map((r) => isNum(r) && r >= 0.1);
  if (!c.rate.some(isNum)) return { head: 'High-resolution model not available here', detail: '' };
  const kindAt = (i) => (c.snow[i] > 0 && (c.snow[i] / 7.7) >= 0.6 * c.rate[i] ? 'snow' : 'rain');
  const noun = (k) => (k === 'snow' ? 'Snow' : 'Rain');
  const now = wet[0];
  const flip = wet.findIndex((w) => w !== now);
  const peak = Math.max(...c.rate.filter(isNum));
  const peakTxt = `peaking near ${f.precip(peak)} ${f.precipUnit}/h`;
  if (now && flip < 0) return { head: `${noun(kindAt(0))} through the next 6 hours`, detail: peakTxt };
  if (now) return { head: `${noun(kindAt(0))} until about ${hhmm(data.times[flip], h24)}`, detail: peakTxt };
  if (flip >= 0) {
    let end = wet.findIndex((w, i) => i > flip && !w);
    const k = kindAt(flip);
    return { head: `${noun(k)} possible from about ${hhmm(data.times[flip], h24)}`, detail: `${end < 0 ? 'lasting beyond 6 hours' : 'until about ' + hhmm(data.times[end], h24)}, ${peakTxt}` };
  }
  return { head: 'Dry for the next 6 hours', detail: '' };
}

// ---- HTML pieces --------------------------------------------------------------------------------
const chev = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function nav(f) {
  return `<div class="daynav">
    <button class="dback" data-act="back" aria-label="Back to forecast">${chev('M15 5l-7 7 7 7')}<span>Back</span></button>
    <div class="dtitle"><b>Hyperlocal</b><small>${f.imp ? '60 mi' : '100 km'} · next 6 h</small></div>
    <div class="dpn"></div>
  </div>`;
}

function skeletonHtml(f) {
  return `<div class="dayview">${nav(f)}<div class="skel card-s"></div><div class="skel card-s tall"></div><div class="skel card-s"></div></div>`;
}

function headline(radar, radarErr, model, f, h24) {
  const r = radar?.summary;
  const ic = !r ? 'partly' : r.state.startsWith('wet') ? (radar.kind === 'snow' ? 'snow' : 'rain') : r.state === 'dry-starting' ? (radar.kind === 'snow' ? 'chance-snow' : 'chance-rain') : 'mostly-clear';
  const m = modelSummary(model, f, h24);
  return `<section class="card sum hy-head">
    <div class="sum-top">
      <div class="sum-ico">${icon(ic, true)}</div>
      <div class="sum-main">
        <div class="hy-k">Next 2 hours · radar</div>
        <div class="sum-cond">${esc(r ? r.head : 'Radar unavailable')}</div>
        <div class="hy-d">${esc(r ? r.detail : (radarErr || 'Radar nowcast needs coverage near this location.'))}</div>
      </div>
    </div>
    <div class="hy-model"><span class="hy-k">Next 6 hours · high-res model</span><b>${esc(m.head)}</b>${m.detail ? `<small>${esc(m.detail)}</small>` : ''}</div>
  </section>`;
}

function mapCard(radar, f) {
  if (!radar) return '';
  const m = radar.motion;
  const mv = m && m.certain && m.speed >= 4
    ? `Echoes moving ${DIRS[Math.round(m.toDeg / 45) % 8]} at ~${speedTxt(f, m.speed)}`
    : (radar.echoPx >= 60 ? 'Little movement detected' : 'No precipitation echoes nearby');
  return `<section class="card"><h2>Radar nowcast <small>${esc(mv)}</small></h2>
    <div class="hy-mapwrap"><div id="hymap" class="hy-map"></div><div class="hy-badge" id="hyBadge">Now</div></div>
    <div class="hy-ctrl">
      <button id="hyPlay" class="iconbtn round" data-hy="play" aria-label="Pause">${UI_ICONS.pause}</button>
      <input id="hySlider" type="range" min="0" max="20" value="0" aria-label="Minutes ahead">
      <div class="seg mini" id="hyKind"><button data-hy="kind" data-v="rain" class="${radar.kind === 'rain' ? 'on' : ''}">Rain</button><button data-hy="kind" data-v="snow" class="${radar.kind === 'snow' ? 'on' : ''}">Snow</button></div>
    </div>
    <p class="fine">Radar echoes (from ${new Date(radar.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}) slid forward at their current speed. Rings: ${f.imp ? '30 and 60 mi' : '50 and 100 km'}. Assumes no growth or decay, so trust it less the further ahead you look.</p>
  </section>`;
}

function radarStrip(radar) {
  if (!radar) return '';
  const tl = radar.timeline;
  const cells = tl.map((p) => {
    const col = p.wet ? rateColor(p.rate, radar.kind) : null;
    return `<i style="${col ? `background:${col}` : ''}" title="+${p.t} min"></i>`;
  }).join('');
  return `<section class="card"><h2>At your location <small>next 2 hours</small></h2>
    <div class="tstrip">${cells}</div>
    <div class="tlab"><span>Now</span><span>+30</span><span>+60</span><span>+90</span><span>+2 h</span></div>
  </section>`;
}

function modelChart(data, f, h24) {
  const c = data.series[0];
  const n = c.temp.length;
  if (n < 4) return '';
  const W = 340, L0 = 14, R0 = 14, step = (W - L0 - R0) / (n - 1);
  const temps = c.temp.filter(isNum);
  const tmin = Math.min(...temps) - 1, tmax = Math.max(...temps) + 1;
  const y = (t) => 18 + ((tmax - t) / (tmax - tmin || 1)) * 44;
  const pts = c.temp.map((t, i) => [L0 + i * step, y(isNum(t) ? t : temps[0])]);
  const maxR = Math.max(2, ...c.rate.filter(isNum));
  let bars = '', lab = '', tl = '';
  c.rate.forEach((r, i) => {
    if (!isNum(r) || r < 0.1) return;
    const hgt = Math.max(2.5, (Math.min(r, maxR) / maxR) * 26);
    bars += `<rect x="${(L0 + i * step - step * 0.4).toFixed(1)}" y="${(96 - hgt).toFixed(1)}" width="${(step * 0.8).toFixed(1)}" height="${hgt.toFixed(1)}" rx="1.5" fill="${rateColor(r) || 'var(--rain)'}"/>`;
  });
  data.times.forEach((t, i) => {
    if (wall(t).getUTCMinutes() === 0 && i % 4 === 0) {
      const x = L0 + i * step;
      lab += `<text x="${x.toFixed(1)}" y="114" text-anchor="middle" class="ax">${i === 0 ? 'Now' : hourOnly(t, h24)}</text>`;
      tl += `<text x="${x.toFixed(1)}" y="${(pts[i][1] - 7).toFixed(1)}" text-anchor="middle" class="tl">${f.temp(c.temp[i])}°</text>`;
    }
  });
  const line = smoothPath(pts);
  return `<svg class="hchart" viewBox="0 0 340 122" role="img" aria-label="Temperature and precipitation rate, next 6 hours">
    <path d="${line}" fill="none" stroke="var(--line)" stroke-width="2.4" stroke-linecap="round"/>
    ${tl}
    <line x1="${L0}" x2="${W - R0}" y1="97" y2="97" class="axl"/>
    ${bars}
    <text x="${L0}" y="72" class="ax">Precipitation rate (${f.precipUnit}/h)</text>
    ${lab}
  </svg>`;
}

function modelStrip(data, f) {
  const c = data.series[0];
  const cells = c.rate.map((r, i) => {
    const col = rateColor(r, c.snow[i] > 0 && c.snow[i] / 7.7 >= 0.6 * r ? 'snow' : 'rain');
    return `<i style="${col ? `background:${col}` : ''}"></i>`;
  }).join('');
  return `<div class="tstrip m">${cells}</div>`;
}

function modelSection(data, f, h24) {
  return `<section class="card"><h2>Next 6 hours <small>${esc(data.model)}</small></h2>
    ${modelChart(data, f, h24)}
    ${modelStrip(data, f)}
  </section>`;
}

function gridSection(data, f, h24) {
  const rowsIdx = [0, ...BEARINGS.map((_, k) => 1 + (ui.ring === 100 ? 8 : 0) + k)];
  const labels = ['Here', ...DIRS];
  const cols = SLOTS / 2;
  const allT = rowsIdx.flatMap((ri) => data.series[ri].temp.filter(isNum));
  const lo = Math.min(...allT), hi = Math.max(...allT);
  let head = '<div></div>';
  for (let j = 0; j < cols; j++) {
    const t = data.times[j * 2];
    head += `<div class="gh">${t && wall(t).getUTCMinutes() < 30 && j % 2 === 0 ? (j === 0 ? 'Now' : hourOnly(t, h24)) : ''}</div>`;
  }
  let body = '';
  rowsIdx.forEach((ri, r) => {
    const s = data.series[ri];
    body += `<div class="gl">${labels[r]}</div>`;
    for (let j = 0; j < cols; j++) {
      const a = j * 2, b = a + 2;
      if (ui.mode === 'precip') {
        const rate = mean(s.rate.slice(a, b)) ?? 0;
        const snowy = mean(s.snow.slice(a, b)) > 0 && mean(s.snow.slice(a, b)) / 7.7 >= 0.6 * rate;
        const col = rateColor(rate, snowy ? 'snow' : 'rain');
        body += `<div class="gc" style="${col ? `background:${col}` : ''}" title="${labels[r]} · ${f.precip(rate)} ${f.precipUnit}/h"></div>`;
      } else {
        const t = mean(s.temp.slice(a, b));
        body += `<div class="gc t" style="background:${tempColor(t, lo, hi)}">${isNum(t) ? f.temp(t) : ''}</div>`;
      }
    }
  });
  const ringTxt = (km) => (f.imp ? `${Math.round(km * 0.621371)} mi` : `${km} km`);
  return `<section class="card"><h2>Around you <small>${ui.mode === 'precip' ? 'where precipitation is' : 'temperature'}</small></h2>
    <div class="hy-seg">
      <div class="seg mini">${[['precip', 'Precip'], ['temp', 'Temp']].map(([v, l]) => `<button data-hy="mode" data-v="${v}" class="${ui.mode === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="seg mini">${RINGS.map((k) => `<button data-hy="ring" data-v="${k}" class="${ui.ring === k ? 'on' : ''}">${ringTxt(k)}</button>`).join('')}</div>
    </div>
    <div class="hgrid" style="--cols:${cols}">${head}${body}</div>
    <p class="fine">Each row is the high-resolution forecast at a point ${ringTxt(ui.ring)} from you in that direction (30-minute steps). Rain upwind of you is what may arrive next.</p>
  </section>`;
}

function fullHtml(ctx, data) {
  const { f, h24 } = ctx;
  return `<div class="dayview">
    ${nav(f)}
    ${headline(data.radar, data.radarErr, data.model, f, h24)}
    ${mapCard(data.radar, f)}
    ${radarStrip(data.radar)}
    ${modelSection(data.model, f, h24)}
    ${gridSection(data.model, f, h24)}
    <p class="fine hy-foot">Radar: Environment and Climate Change Canada. Model: ${esc(data.model.model)} via Open-Meteo. Nowcasts are most reliable for steady precipitation over the next hour or two; popup showers and fast-changing storms can differ.</p>
  </div>`;
}

// ---- map + animation ------------------------------------------------------------------------------
function stopAnim() { clearTimeout(timer); timer = null; }

function destroyMap() {
  stopAnim();
  if (map) { map.remove(); map = null; overlay = null; }
}

function setFrame(radar, i) {
  anim.i = i;
  const t = radar.timeline[i]?.t ?? i * 6;
  const m = radar.motion;
  const dE = m ? (m.vE * t) / 60 : 0, dN = m ? (m.vN * t) / 60 : 0;
  overlay?.setBounds(boundsFor(radar.geom, dE, dN));
  const badge = document.getElementById('hyBadge'), slider = document.getElementById('hySlider');
  if (badge) badge.textContent = t === 0 ? 'Now' : `+${t} min`;
  if (slider) slider.value = i;
}

function loop(radar) {
  stopAnim();
  if (!anim.playing || !radar.motion) return;
  const last = radar.timeline.length - 1;
  timer = setTimeout(function tick() {
    if (!anim.playing || !map) return;
    const next = anim.i >= last ? 0 : anim.i + 1;
    setFrame(radar, next);
    timer = setTimeout(tick, next === last ? 1400 : next === 0 ? 700 : 260);
  }, 700);
}

function mountMap(data, dark) {
  const el = document.getElementById('hymap');
  destroyMap();
  const radar = data.radar;
  if (!el || !radar || !L) return;
  const g = radar.geom;
  map = L.map(el, { zoomControl: false, attributionControl: true, dragging: false, touchZoom: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false });
  map.attributionControl.setPrefix('');
  map.createPane('radar').style.zIndex = 250;
  map.createPane('labels').style.zIndex = 350;
  map.getPane('labels').style.pointerEvents = 'none';
  const v = dark ? 'Dark' : 'Light';
  const root = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
  L.tileLayer(`${root}/World_${v}_Gray_Base/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 12, attribution: 'Map © Esri, HERE, Garmin, OSM · Radar © ECCC' }).addTo(map);
  L.tileLayer(`${root}/World_${v}_Gray_Reference/MapServer/tile/{z}/{y}/{x}`, { maxNativeZoom: 12, pane: 'labels' }).addTo(map);
  const ctr = [g.lat, g.lon];
  const big = L.circle(ctr, { radius: 100000, color: dark ? '#9bb4d4' : '#2f4f7a', weight: 1.2, fill: false, dashArray: '4 5', opacity: .7 }).addTo(map);
  L.circle(ctr, { radius: 50000, color: dark ? '#9bb4d4' : '#2f4f7a', weight: 1, fill: false, dashArray: '2 5', opacity: .5 }).addTo(map);
  const dLat = 100 / 111.32, dLon = 100 / (111.32 * Math.cos((g.lat * Math.PI) / 180));
  map.fitBounds([[g.lat - dLat, g.lon - dLon], [g.lat + dLat, g.lon + dLon]], { padding: [4, 4], animate: false });
  overlay = L.imageOverlay(wmsUrl(radar.kind, g, radar.time, 512), boundsFor(g), { opacity: 0.78, pane: 'radar', interactive: false }).addTo(map);
  L.marker(ctr, { interactive: false, icon: L.divIcon({ className: 'loc-dot', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map);
  anim = { i: 0, playing: !!radar.motion, frames: radar.timeline };
  const slider = document.getElementById('hySlider');
  if (slider) { slider.max = radar.timeline.length - 1; slider.disabled = !radar.motion; }
  const play = document.getElementById('hyPlay');
  if (play) { play.innerHTML = anim.playing ? UI_ICONS.pause : UI_ICONS.play; if (!radar.motion) play.disabled = true; }
  setFrame(radar, 0);
  loop(radar);
  setTimeout(() => map && map.invalidateSize(), 60);
}

// ---- public API ---------------------------------------------------------------------------------------
function rerender(container, ctx) {
  container.innerHTML = fullHtml(ctx, cache.data);
  mountMap(cache.data, ctx.dark);
}

/** Render (and load, if needed) the hyperlocal view into `container`. */
export async function renderHyper(container, ctx) {
  const { place, f } = ctx;
  const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)}`;
  if (cache && cache.key === key && Date.now() - cache.at < MAX_AGE_MS && cache.kind === ctx.kind) { rerender(container, ctx); return; }
  const my = ++token;
  container.innerHTML = skeletonHtml(f);
  ui.kind = ctx.kind;
  const [radar, model] = await Promise.allSettled([runNowcast(place.lat, place.lon, ctx.kind, f.imp), fetchModelGrid(place.lat, place.lon)]);
  if (my !== token) return;       // user left or changed place while loading
  if (model.status !== 'fulfilled') {
    container.innerHTML = `<div class="dayview">${nav(f)}<div class="card errcard"><b>Couldn’t load the high-resolution forecast.</b><p>Check your connection and try again.</p></div></div>`;
    return;
  }
  cache = { key, at: Date.now(), kind: ctx.kind, data: { radar: radar.status === 'fulfilled' ? radar.value : null, radarErr: radar.status === 'rejected' ? 'Radar is unavailable right now.' : '', model: model.value } };
  rerender(container, ctx);
}

export function leaveHyper() { token++; destroyMap(); }
export function resetHyper() { cache = null; }

/** Click handling for [data-hy] controls. Returns true if handled. */
export function hyperClick(e, container, ctx, onKind) {
  const b = e.target.closest('[data-hy]');
  if (!b || !cache) return false;
  const act = b.dataset.hy, v = b.dataset.v;
  if (act === 'play') {
    anim.playing = !anim.playing;
    b.innerHTML = anim.playing ? UI_ICONS.pause : UI_ICONS.play;
    if (anim.playing) loop(cache.data.radar); else stopAnim();
    return true;
  }
  if (act === 'kind') { if (v !== cache.data.radar?.kind) onKind(v); return true; }
  if (act === 'mode') ui.mode = v;
  if (act === 'ring') ui.ring = +v;
  const sec = b.closest('section');
  const tmp = document.createElement('div');
  tmp.innerHTML = gridSection(cache.data.model, ctx.f, ctx.h24);
  sec.replaceWith(tmp.firstElementChild);
  return true;
}

export function hyperSlider(e) {
  if (e.target.id !== 'hySlider' || !cache?.data.radar) return false;
  anim.playing = false; stopAnim();
  const play = document.getElementById('hyPlay'); if (play) play.innerHTML = UI_ICONS.play;
  setFrame(cache.data.radar, +e.target.value);
  return true;
}
