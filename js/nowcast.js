// Radar nowcast: estimate how the precipitation echoes are moving and slide them forward.
//
//  1. Fetch the latest radar frames (Environment Canada GeoMet WMS, 300 km square around you).
//  2. Decode pixel colours to rain/snow rates with the calibrated palette.
//  3. Find the motion between frames by block matching (best shift of the pattern).
//  4. For each future minute, look UPSTREAM of you (location minus motion x time) to see what arrives.
//
// It assumes echoes keep their shape and intensity: it cannot predict storms forming, growing or fading,
// so it is only trustworthy for roughly the next 1-2 hours.

import { RAIN, SNOW } from './palette.js';

const GEOMET = 'https://geo.weather.gc.ca/geomet';
const LAYER = { rain: 'RADAR_1KM_RRAI', snow: 'RADAR_1KM_RSNO' };
const N = 256;            // analysis image size (px)
const HALF_KM = 150;      // analysis window: +/-150 km around you
const R_EARTH = 6378137;
const WET = 0.1;          // rate (mm/h or cm/h) that counts as an echo
const LEAD_MIN = 120, STEP_MIN = 6;
const COMPASS8 = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const PAL = {
  rain: RAIN.filter(([r, g, b]) => r + g + b > 40 && r + g + b < 740),
  snow: SNOW.filter(([r, g, b]) => r + g + b > 40 && r + g + b < 740),
};

const rad = Math.PI / 180;

export function geometry(lat, lon) {
  const cx = R_EARTH * lon * rad;
  const cy = R_EARTH * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2));
  const mPerKm = 1000 / Math.cos(lat * rad);      // Web-Mercator metres per true km at this latitude
  const half = HALF_KM * mPerKm;
  return { lat, lon, cx, cy, half, mPerKm, bbox: [cx - half, cy - half, cx + half, cy + half], pxKm: (2 * HALF_KM) / N };
}

const toLatLon = (x, y) => [((2 * Math.atan(Math.exp(y / R_EARTH)) - Math.PI / 2) / rad), (x / R_EARTH) / rad];

/** Leaflet-style [[south, west], [north, east]] bounds for the analysis window, optionally shifted by (dxKm, dyKm). */
export function boundsFor(g, dxKm = 0, dyKm = 0) {
  const [x0, y0, x1, y1] = g.bbox;
  const sx = dxKm * g.mPerKm, sy = dyKm * g.mPerKm;
  const sw = toLatLon(x0 + sx, y0 + sy), ne = toLatLon(x1 + sx, y1 + sy);
  return [sw, ne];
}

export function wmsUrl(kind, g, timeMs, size = N) {
  const q = new URLSearchParams({
    service: 'WMS', version: '1.3.0', request: 'GetMap', layers: LAYER[kind], styles: '', crs: 'EPSG:3857',
    bbox: g.bbox.map((v) => v.toFixed(1)).join(','), width: size, height: size, format: 'image/png', transparent: 'true',
    time: new Date(timeMs).toISOString().replace('.000Z', 'Z'),
  });
  return `${GEOMET}?${q}`;
}

export async function latestRadarTime(kind) {
  const r = await fetch(`${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${LAYER[kind]}`);
  if (!r.ok) throw new Error('radar capabilities ' + r.status);
  const xml = await r.text();
  const m = xml.match(/<Dimension[^>]*name="time"[^>]*>\s*([^<\s]+)\s*</i);
  if (!m) throw new Error('no radar time');
  const parts = m[1].split(',').pop().split('/');
  const end = Date.parse(parts[1] || parts[0]);
  if (!Number.isFinite(end)) throw new Error('bad radar time');
  return end;
}

const palCache = { rain: new Map(), snow: new Map() };
function rateOf(kind, r, g, b) {
  const key = (r << 16) | (g << 8) | b;
  const cache = palCache[kind];
  let v = cache.get(key);
  if (v !== undefined) return v;
  let best = Infinity; v = 0;
  for (const p of PAL[kind]) {
    const d = (p[0] - r) ** 2 + (p[1] - g) ** 2 + (p[2] - b) ** 2;
    if (d < best) { best = d; v = p[3]; }
  }
  if (best > 60 * 60) v = 0;   // not a palette colour (e.g. label text or noise)
  cache.set(key, v);
  return v;
}

async function loadGrid(kind, g, timeMs) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  const url = wmsUrl(kind, g, timeMs);
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('radar image failed')); img.src = url; });
  const cv = document.createElement('canvas');
  cv.width = N; cv.height = N;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, N, N);
  const d = ctx.getImageData(0, 0, N, N).data;
  const grid = new Float32Array(N * N);
  for (let i = 0, p = 0; i < grid.length; i++, p += 4) {
    if (d[p + 3] < 100) continue;
    grid[i] = rateOf(kind, d[p], d[p + 1], d[p + 2]);
  }
  return grid;
}

// ---- motion --------------------------------------------------------------------
const DS = 2; // downsample factor for the matching step
function downsample(grid) {
  const n = N / DS, out = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let s = 0;
    for (let j = 0; j < DS; j++) for (let i = 0; i < DS; i++) s += grid[(y * DS + j) * N + x * DS + i];
    out[y * n + x] = Math.log1p((s / (DS * DS)) * 3); // compress so heavy cores don't dominate
  }
  return out;
}

/** Displacement (px, full-res units) the pattern moved from `old` to `cur`, or null if it can't be determined. */
function estimateShift(cur, old, maxPx) {
  const n = N / DS, A = downsample(cur), B = downsample(old);
  const S = Math.ceil(maxPx / DS);
  const cost = (dx, dy) => {
    let sum = 0, cnt = 0;
    const x0 = Math.max(0, dx), x1 = Math.min(n, n + dx), y0 = Math.max(0, dy), y1 = Math.min(n, n + dy);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const a = A[y * n + x], b = B[(y - dy) * n + (x - dx)];
        if (a > 0 || b > 0) { sum += Math.abs(a - b); cnt++; }
      }
    }
    return cnt < 40 ? Infinity : sum / cnt + 0.002 * Math.hypot(dx, dy);
  };
  const costs = new Map();
  let best = { c: Infinity, dx: 0, dy: 0 };
  for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) {
    const c = cost(dx, dy); costs.set(dx + ',' + dy, c);
    if (c < best.c) best = { c, dx, dy };
  }
  if (!Number.isFinite(best.c)) return null;
  const zero = costs.get('0,0');
  // sub-pixel refinement (parabola through the minimum, per axis)
  const sub = (cm, c0, cp) => { const d = cm - 2 * c0 + cp; return Number.isFinite(d) && d > 1e-9 ? 0.5 * (cm - cp) / d : 0; };
  const gx = (dx, dy) => costs.get(dx + ',' + dy) ?? best.c;
  const sx = sub(gx(best.dx - 1, best.dy), best.c, gx(best.dx + 1, best.dy));
  const sy = sub(gx(best.dx, best.dy - 1), best.c, gx(best.dx, best.dy + 1));
  return { dx: (best.dx + Math.max(-1, Math.min(1, sx))) * DS, dy: (best.dy + Math.max(-1, Math.min(1, sy))) * DS, cost: best.c, zeroCost: zero };
}

// ---- helpers on the grid ------------------------------------------------------------
function cleanMask(grid) {
  // an echo pixel only counts if at least 3 of its 3x3 neighbourhood are echoes (drops speckle)
  const m = new Uint8Array(N * N);
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (grid[y * N + x] < WET) continue;
    let c = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (grid[(y + j) * N + x + i] >= WET) c++;
    if (c >= 4) m[y * N + x] = 1;
  }
  return m;
}

function sampleDisc(grid, mask, px, py, rPx) {
  // mean rate over wet pixels and wet fraction inside a disc
  let n = 0, wet = 0, sum = 0;
  const r = Math.max(1, rPx), r2 = r * r;
  for (let y = Math.floor(py - r); y <= Math.ceil(py + r); y++) for (let x = Math.floor(px - r); x <= Math.ceil(px + r); x++) {
    if ((x - px) ** 2 + (y - py) ** 2 > r2) continue;
    if (x < 0 || y < 0 || x >= N || y >= N) continue;
    n++;
    if (mask[y * N + x]) { wet++; sum += grid[y * N + x]; }
  }
  return n ? { frac: wet / n, rate: wet ? sum / wet : 0, outside: false } : { frac: 0, rate: 0, outside: true };
}

const bearingName = (deg) => COMPASS8[Math.round(deg / 45) % 8];

export function intensityWord(kind, rate) {
  const t = kind === 'snow' ? [1, 2.5] : [2.5, 7.6];
  return rate < t[0] ? 'Light' : rate < t[1] ? 'Moderate' : 'Heavy';
}

/**
 * Run the nowcast. kind: 'rain' | 'snow'.
 * Returns { kind, time, geom, motion, timeline, nearest, sectors, summary, ... }
 */
export async function runNowcast(lat, lon, kind, imp = false) {
  const g = geometry(lat, lon);
  const end = await latestRadarTime(kind);
  const gapMin = 24;
  const [cur, old] = await Promise.all([loadGrid(kind, g, end), loadGrid(kind, g, end - gapMin * 60000)]);
  const mask = cleanMask(cur);
  let echoPx = 0;
  for (let i = 0; i < mask.length; i++) echoPx += mask[i];

  // motion (needs enough echo to match on)
  let motion = null;
  if (echoPx >= 60) {
    const maxPx = (90 * (gapMin / 60)) / g.pxKm; // up to 90 km/h
    const sh = estimateShift(cur, old, maxPx);
    if (sh) {
      const hours = gapMin / 60;
      const vE = (sh.dx * g.pxKm) / hours, vN = (-sh.dy * g.pxKm) / hours; // km/h east, north (image y points south)
      const speed = Math.hypot(vE, vN);
      const toDeg = (Math.atan2(vE, vN) / rad + 360) % 360;      // direction the echoes move TOWARD
      const certain = sh.cost < 0.8 * sh.zeroCost || speed >= 8;
      motion = { vE, vN, speed, toDeg, fromDeg: (toDeg + 180) % 360, certain, pxPerMin: { x: sh.dx / gapMin, y: sh.dy / gapMin }, quality: sh.zeroCost > 0 ? sh.cost / sh.zeroCost : 1 };
    }
  }

  // timeline at your location: look upstream
  const c = N / 2;
  const timeline = [];
  for (let t = 0; t <= LEAD_MIN; t += STEP_MIN) {
    const ux = motion ? c - motion.pxPerMin.x * t : c, uy = motion ? c - motion.pxPerMin.y * t : c;
    const rKm = 2 + 0.035 * t;     // widen the look-around with lead time (motion error grows)
    const s = sampleDisc(cur, mask, ux, uy, rKm / g.pxKm);
    timeline.push({ t, rate: s.rate, frac: s.frac, wet: s.frac >= 0.3 && s.rate >= WET, outside: s.outside });
  }

  // nearest echo + per-sector peak within 100 km
  let nearest = null;
  const sectors = COMPASS8.map((name) => ({ name, max: 0, nearKm: null }));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    if (!mask[y * N + x]) continue;
    const ex = (x - c) * g.pxKm, ny = (c - y) * g.pxKm, d = Math.hypot(ex, ny);
    if (d > 100) continue;
    const b = (Math.atan2(ex, ny) / rad + 360) % 360;
    if (!nearest || d < nearest.km) nearest = { km: d, bearing: b, name: bearingName(b) };
    const sec = sectors[Math.round(b / 45) % 8];
    sec.max = Math.max(sec.max, cur[y * N + x]);
    sec.nearKm = sec.nearKm === null ? d : Math.min(sec.nearKm, d);
  }

  return {
    kind, time: end, geom: g, motion, timeline, nearest, sectors, echoPx,
    wetCoverage: echoPx ? echoPx / (N * N) : 0,
    summary: summarize(kind, timeline, motion, nearest, imp),
  };
}

// ---- words ---------------------------------------------------------------------------------
const mins = (t) => (t <= 3 ? 'within minutes' : `in about ${Math.round(t / 5) * 5 || 5} min`);

function summarize(kind, tl, motion, nearest, imp) {
  const distTxt = (km) => (imp ? `${Math.round(km * 0.621371)} mi` : `${Math.round(km)} km`);
  const spdTxt = (kmh) => (imp ? `${Math.round(kmh * 0.621371)} mph` : `${Math.round(kmh)} km/h`);
  const noun = kind === 'snow' ? 'snow' : 'rain';
  const word = (from, to) => {
    const rates = tl.filter((p) => p.t >= from && p.t <= to && p.wet).map((p) => p.rate);
    return intensityWord(kind, rates.length ? Math.max(...rates) : 0).toLowerCase();
  };
  const now = tl[0].wet;
  const flip = tl.find((p) => p.wet !== now);
  const upTo = tl[tl.length - 1].t;
  const speed = motion?.certain && motion.speed >= 5 ? ` Moving ${bearingName(motion.toDeg)} at about ${spdTxt(motion.speed)}.` : '';
  if (now) {
    const peak = word(0, upTo);
    if (flip) return { state: 'wet-ending', head: `${cap(peak)} ${noun} now, ending ${mins(flip.t)}`, detail: `Based on radar movement.${speed}` };
    return { state: 'wet', head: `${cap(peak)} ${noun} now, likely to continue for the next ${upTo / 60} hours`, detail: `Based on radar movement.${speed}` };
  }
  if (flip) {
    let endT = null;
    for (const p of tl) if (p.t > flip.t && !p.wet) { endT = p.t; break; }
    const w = word(flip.t, endT ?? upTo);
    const len = endT ? ` lasting about ${Math.max(6, Math.round((endT - flip.t) / 6) * 6)} min` : ', continuing past the next 2 hours';
    return { state: 'dry-starting', head: `${cap(w)} ${noun} arriving ${mins(flip.t)}`, detail: `Based on radar movement${len}.${speed}` };
  }
  if (nearest) {
    const away = motion?.certain && motion.speed >= 5 ? ` ${closing(nearest, motion) ? 'moving toward you' : 'not heading your way'}` : '';
    return { state: 'dry-near', head: `Dry for the next 2 hours`, detail: `Nearest ${noun}: about ${distTxt(nearest.km)} ${nearest.name}${away ? ', ' + away.trim() : ''}.${speed}` };
  }
  return { state: 'dry', head: `No ${noun} within 100 km`, detail: 'Nothing on radar nearby. Radar can’t see storms before they form.' };
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Is the nearest echo roughly heading toward the user? */
function closing(nearest, motion) {
  const toUser = (nearest.bearing + 180) % 360;      // direction from the echo to you
  const diff = Math.abs(((motion.toDeg - toUser + 540) % 360) - 180);
  return diff < 60;
}
