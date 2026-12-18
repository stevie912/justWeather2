// Data fetching. Everything is free + keyless and runs straight from the browser.
//  - Open-Meteo:  multi-model forecasts (GEM/HRDPS, GFS, ICON, ECMWF, UKMO, Météo-France), geocoding
//  - ECCC (Environment and Climate Change Canada): live observations, official alerts

import { isNum } from './util.js';

export const MODELS = ['gem_seamless', 'gfs_seamless', 'icon_seamless', 'ecmwf_ifs025', 'ukmo_seamless', 'meteofrance_seamless'];
const HOURLY = [
  'temperature_2m', 'dew_point_2m', 'relative_humidity_2m', 'precipitation', 'snowfall',
  'cloud_cover', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'pressure_msl',
];

async function getJSON(url, timeoutMs = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error(`${r.status} ${url.split('?')[0]}`);
    return await r.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchForecast(lat, lon) {
  const q = new URLSearchParams({
    latitude: lat, longitude: lon,
    hourly: HOURLY.join(','),
    models: MODELS.join(','),
    forecast_days: 8,
    timezone: 'auto',
    wind_speed_unit: 'kmh', temperature_unit: 'celsius', precipitation_unit: 'mm',
  });
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
  return { ...j, models: MODELS };
}

/** Model-independent astronomy (sunrise/sunset, day/night flag). */
export async function fetchAstro(lat, lon) {
  const q = new URLSearchParams({
    latitude: lat, longitude: lon,
    daily: 'sunrise,sunset,daylight_duration',
    hourly: 'is_day',
    forecast_days: 8, timezone: 'auto',
  });
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${q}`);
  return { daily: j.daily, isDay: j.hourly.is_day, utcOffset: j.utc_offset_seconds, timezone: j.timezone };
}

const km = (aLat, aLon, bLat, bLon) => {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLon = (bLon - aLon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** Current observed conditions from ECCC (Canada only). Returns null elsewhere. */
export async function fetchECCC(lat, lon) {
  const d = 0.35;
  const url = `https://api.weather.gc.ca/collections/citypageweather-realtime/items?f=json&limit=20&bbox=${lon - d},${lat - d},${lon + d},${lat + d}`;
  const j = await getJSON(url, 10000);
  const feats = (j.features || [])
    .map((f) => ({ f, dist: km(lat, lon, f.geometry.coordinates[1], f.geometry.coordinates[0]) }))
    .filter((x) => x.f.properties?.currentConditions?.temperature)
    .sort((a, b) => a.dist - b.dist);
  if (!feats.length || feats[0].dist > 45) return null;
  const { f, dist } = feats[0];
  const c = f.properties.currentConditions;
  const v = (o) => (o && o.value ? o.value.en : null);
  const num = (x) => (isNum(+x) && x !== null && x !== '' ? +x : null);
  return {
    place: f.properties.name?.en,
    region: f.properties.region?.en,
    distKm: dist,
    station: c.station?.value?.en,
    time: c.timestamp?.en,
    condition: c.condition?.en || null,
    iconCode: c.iconCode?.value ?? null,
    temp: num(v(c.temperature)),
    dew: num(v(c.dewpoint)),
    humidity: num(v(c.relativeHumidity)),
    pressure: num(v(c.pressure)),
    wind: num(v(c.wind?.speed)),
    gust: num(v(c.wind?.gust)),
    dir: num(v(c.wind?.bearing)),
    windChill: num(v(c.windChill?.calculated)),
    humidex: num(v(c.humidex?.calculated)),
  };
}

/** Active ECCC alerts covering this point. */
export async function fetchAlerts(lat, lon) {
  const d = 0.01;
  const url = `https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=30&bbox=${lon - d},${lat - d},${lon + d},${lat + d}`;
  const j = await getJSON(url, 10000);
  const now = Date.now();
  const seen = new Set();
  const out = [];
  for (const f of j.features || []) {
    const p = f.properties || {};
    if (p.expiration_datetime && Date.parse(p.expiration_datetime) < now) continue;
    if (p.event_end_datetime && Date.parse(p.event_end_datetime) < now) continue;
    const key = `${p.alert_short_name_en}|${p.alert_type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: p.alert_name_en || p.alert_short_name_en,
      type: p.alert_type, // warning | watch | advisory | statement | ended
      text: p.alert_text_en,
      expires: p.event_end_datetime || p.expiration_datetime,
      colour: p.risk_colour_en,
    });
  }
  const rank = { warning: 0, watch: 1, advisory: 2, statement: 3 };
  return out.filter((a) => a.type !== 'ended').sort((a, b) => (rank[a.type] ?? 9) - (rank[b.type] ?? 9));
}

export async function searchPlaces(name) {
  const q = new URLSearchParams({ name, count: 8, language: 'en', format: 'json' });
  const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?${q}`, 10000);
  return (j.results || []).map((r) => ({
    id: `${r.latitude.toFixed(3)},${r.longitude.toFixed(3)}`,
    name: r.name,
    sub: [r.admin1, r.country].filter(Boolean).join(', '),
    lat: r.latitude,
    lon: r.longitude,
  }));
}
