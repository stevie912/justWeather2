// Small numeric helpers, unit conversion, moon phase.

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

export function median(vals) {
  const a = vals.filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

export function mean(vals) {
  const a = vals.filter(isNum);
  return a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
}

/** Mean wind direction (degrees) from speed+direction pairs, as a vector average. */
export function vectorDir(pairs) {
  let x = 0, y = 0, n = 0;
  for (const [spd, dir] of pairs) {
    if (!isNum(spd) || !isNum(dir)) continue;
    const w = Math.max(spd, 0.5);
    x += w * Math.sin((dir * Math.PI) / 180);
    y += w * Math.cos((dir * Math.PI) / 180);
    n++;
  }
  if (!n) return null;
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (deg) => (isNum(deg) ? COMPASS[Math.round(deg / 22.5) % 16] : '');

// ---- Units ---------------------------------------------------------------
// All internal data is metric: °C, km/h, mm (water equivalent), cm snow, kPa.
export function fmt(units) {
  const imp = units === 'imperial';
  return {
    imp,
    tempUnit: imp ? '°F' : '°C',
    windUnit: imp ? 'mph' : 'km/h',
    precipUnit: imp ? 'in' : 'mm',
    temp: (c) => (isNum(c) ? Math.round(imp ? c * 9 / 5 + 32 : c) : '–'),
    wind: (k) => (isNum(k) ? Math.round(imp ? k * 0.621371 : k) : '–'),
    precip: (mm) => {
      if (!isNum(mm)) return '–';
      if (mm <= 0) return '0';
      if (imp) { const i = mm / 25.4; return i < 0.01 ? '<0.01' : i.toFixed(2); }
      return mm < 0.1 ? '<0.1' : mm < 10 ? mm.toFixed(1) : String(Math.round(mm));
    },
    pressure: (kpa) => (isNum(kpa) ? (imp ? (kpa * 0.2953).toFixed(2) + ' inHg' : kpa.toFixed(1) + ' kPa') : '–'),
  };
}

// ---- Canadian "feels like" (wind chill / humidex) -------------------------
export function windChill(tC, vKmh) {
  if (!isNum(tC) || !isNum(vKmh) || tC > 0 || vKmh < 5) return null;
  const p = Math.pow(vKmh, 0.16);
  return 13.12 + 0.6215 * tC - 11.37 * p + 0.3965 * tC * p;
}

export function humidex(tC, dewC) {
  if (!isNum(tC) || !isNum(dewC) || tC < 20) return null;
  const e = 6.11 * Math.exp(5417.753 * (1 / 273.16 - 1 / (273.15 + dewC)));
  return tC + 0.5555 * (e - 10);
}

/** Feels-like temperature in °C using the Canadian indices; equals temp when neither applies. */
export function feelsLike(tC, vKmh, dewC) {
  const wc = windChill(tC, vKmh);
  if (wc !== null) return wc;
  const hx = humidex(tC, dewC);
  if (hx !== null && hx >= tC + 1) return hx;
  return tC;
}

// ---- Moon ------------------------------------------------------------------
const SYNODIC = 29.530588853;
const NEW_MOON_REF = Date.UTC(2000, 0, 6, 18, 14); // known new moon

export function moonPhase(date = new Date()) {
  const days = (date.getTime() - NEW_MOON_REF) / 86400000;
  const age = ((days % SYNODIC) + SYNODIC) % SYNODIC;
  const frac = age / SYNODIC;
  const illum = (1 - Math.cos(2 * Math.PI * frac)) / 2;
  const names = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];
  const name = names[Math.floor(frac * 8 + 0.5) % 8];
  return { age, frac, illum, name, waxing: frac < 0.5 };
}

// ---- Date helpers -----------------------------------------------------------
export const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "2026-12-18T14:00" (location local time, no zone) -> a Date whose UTC fields equal that wall time. */
export const wall = (s) => new Date(s + (s.length === 16 ? ':00Z' : 'Z'));

export function hourLabel(d, h24 = false) {
  const h = d.getUTCHours();
  if (h24) return String(h).padStart(2, '0');
  return h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : h - 12 + 'p';
}

export function timeLabel(s) {
  // s: "2026-12-18T07:45"
  const d = wall(s);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, '0');
  const ap = h < 12 ? 'AM' : 'PM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}
