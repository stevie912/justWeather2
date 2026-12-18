// Minimal "things to look for in the sky" notes: big meteor showers, eclipses, northern lights.
import { moonPhase } from './util.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Annual meteor showers: [name, month, evening-of-peak day, rate note, best-time note]
const SHOWERS = [
  ['Quadrantid meteor shower', 1, 3, 'up to ~80 an hour, but the peak is brief', 'best after midnight'],
  ['Lyrid meteor shower', 4, 22, 'about 15–20 an hour', 'best after midnight'],
  ['Eta Aquariid meteor shower', 5, 5, 'about 20–30 an hour', 'best just before dawn'],
  ['Perseid meteor shower', 8, 12, 'up to ~60–100 an hour', 'best after midnight'],
  ['Orionid meteor shower', 10, 21, 'about 15–20 an hour', 'best after midnight'],
  ['Leonid meteor shower', 11, 17, 'about 15 an hour', 'best after midnight'],
  ['Geminid meteor shower', 12, 13, 'the year’s best — up to ~100+ an hour', 'good from about 9 pm on'],
  ['Ursid meteor shower', 12, 22, 'about 10 an hour', 'best after midnight'],
];

// Eclipses and other one-offs visible from North America. Date = local evening the event begins.
const ONE_OFFS = [
  { date: '2026-03-02', span: 1, kind: 'Eclipse', title: 'Total lunar eclipse', note: 'The Moon turns red just before dawn on Mar 3' },
  { date: '2026-08-27', span: 1, kind: 'Eclipse', title: 'Partial lunar eclipse', note: 'Around midnight, night of Aug 27–28' },
  { date: '2029-06-25', span: 1, kind: 'Eclipse', title: 'Total lunar eclipse', note: 'Late evening of Jun 25' },
  { date: '2029-12-20', span: 1, kind: 'Eclipse', title: 'Total lunar eclipse', note: 'Evening of Dec 20, as the Moon rises' },
];

const dayNum = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const ymdOf = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function moonNote(ymd) {
  const ill = moonPhase(new Date(ymd + 'T23:00:00Z')).illum;
  if (ill < 0.25) return 'Dark Moon — ideal viewing';
  if (ill < 0.6) return `Moon ${Math.round(ill * 100)}% lit — decent viewing`;
  return `Bright Moon (${Math.round(ill * 100)}% lit) — washes out the fainter ones`;
}

/** Events whose window touches [from, from+ahead] (calendar days, 'YYYY-MM-DD'). */
export function staticEvents(from, ahead) {
  const a = dayNum(from), b = a + ahead, out = [];
  const y0 = Number(from.slice(0, 4));
  for (const [name, mo, d, rate, when] of SHOWERS) {
    for (const y of [y0, y0 + 1]) {
      const date = ymdOf(y, mo, d), n = dayNum(date);
      if (n + 1 < a || n - 1 > b) continue;
      out.push({ kind: 'Meteors', n, span: 1, title: name, date, note: `Peaks night of ${monthDay(date)} · ${rate}; ${when}. ${moonNote(date)}.` });
    }
  }
  for (const e of ONE_OFFS) {
    const n = dayNum(e.date);
    if (n + e.span < a || n - e.span > b) continue;
    out.push({ ...e, n, note: e.note });
  }
  return out.sort((x, y) => x.n - y.n);
}

function monthDay(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

// ---- northern lights ---------------------------------------------------------------------------------
let kpData = null, kpAt = 0, place = { lat: 43.7, lon: -79.4 };
export const setAstroPlace = (lat, lon) => { place = { lat, lon }; };

// Approximate geomagnetic latitude (centred-dipole pole at 80.7°N, 72.7°W).
function geomagLat(lat, lon) {
  const r = Math.PI / 180, pl = 80.7 * r, po = -72.7 * r;
  return Math.asin(Math.sin(lat * r) * Math.sin(pl) + Math.cos(lat * r) * Math.cos(pl) * Math.cos(lon * r - po)) / r;
}
// Equatorward edge of the auroral oval by Kp (approx., NOAA).
const OVAL = [66.5, 64.5, 62.4, 60.4, 58.3, 56.3, 54.2, 52.2, 50.1, 48.1];

function neededKp() {
  const gl = geomagLat(place.lat, place.lon);
  for (let k = 0; k <= 9; k++) if (OVAL[k] <= gl + 3) return k; // oval reaches within ~3° → glow on the northern horizon
  return 10; // never, realistically
}

export async function loadAurora(force = false) {
  if (!force && kpData && Date.now() - kpAt < 30 * 60000) return kpData;
  try {
    const r = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json', { cache: 'no-store' });
    const j = await r.json();
    const rows = Array.isArray(j[0]) ? j.slice(1).map((x) => ({ t: x[0], kp: x[1] })) : j.map((x) => ({ t: x.time_tag, kp: x.kp }));
    kpData = rows.map((x) => ({ t: Date.parse(String(x.t).replace(' ', 'T') + (/Z|\+/.test(String(x.t)) ? '' : 'Z')), kp: Number(x.kp) })).filter((x) => Number.isFinite(x.t) && Number.isFinite(x.kp));
    kpAt = Date.now();
  } catch { kpAt = Date.now(); /* keep whatever we had; retry in 30 min */ }
  return kpData;
}

/** Aurora note for the night starting on local date `ymd` (or the next 3 nights when null). */
function auroraEvent(ymd) {
  if (!kpData?.length) return null;
  const need = neededKp();
  if (need > 9) return null;
  let lo, hi;
  if (ymd) { lo = dayNum(ymd) * 86400000 + 21 * 3600000; hi = lo + 15 * 3600000; } // roughly dusk to dawn in North America
  else { lo = Date.now(); hi = lo + 72 * 3600000; }
  const rows = kpData.filter((x) => x.t >= lo - 3 * 3600000 && x.t <= hi);
  if (!rows.length) return null;
  const peak = rows.reduce((a, b) => (b.kp > a.kp ? b : a));
  const kp = Math.round(peak.kp * 10) / 10;
  if (kp >= need) return { kind: 'Aurora', title: 'Northern lights possible', note: `Geomagnetic activity forecast to reach Kp ${kp} — enough to see a glow on the northern horizon here on a clear, dark night${ymd ? '' : ' (within 3 days)'}.` };
  if (kp >= need - 1 && need >= 2) return { kind: 'Aurora', title: 'Faint chance of northern lights', note: `Activity up to Kp ${kp}; usually it takes Kp ${need} to see them from here. Check on a clear night away from city lights.`, weak: true };
  return null;
}

/** HTML for the sky-events block. `date` = a specific day (day view) or null for the overview (next ~10 days). */
export function skyHtml(s, date = null) {
  const today = s.daily?.[0]?.date;
  if (!today) return '';
  let list;
  if (date) {
    list = staticEvents(date, 10); // same look-ahead as the overview, counted from the day being viewed
    const a = auroraEvent(date); if (a) list.unshift(a);
  } else {
    list = staticEvents(today, 10);
    const a = auroraEvent(null); if (a) list.unshift(a);
  }
  if (!list.length) return '';
  const when = (e) => {
    if (!e.n) return '';
    const d = e.n - dayNum(date || today);
    return d <= 0 ? (date && date !== today ? 'that night' : 'tonight') : d === 1 ? 'tomorrow' : `in ${d} days`;
  };
  return `<div class="astro"><h3>In the night sky</h3>${list.map((e) => `<div class="ae k-${e.kind.toLowerCase()}${e.weak ? ' weak' : ''}"><span class="ak">${e.kind}</span><div><b>${esc(e.title)}</b>${when(e) ? ` <em>${when(e)}</em>` : ''}<small>${esc(e.note)}</small></div></div>`).join('')}</div>`;
}
