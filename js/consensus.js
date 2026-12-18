// Turns several weather models' output into ONE answer per item.
//
//  - temperature, wind, cloud, humidity: MEDIAN across models (ignores a rogue model)
//  - wind direction: vector average
//  - precip probability: share of models that produce precipitation
//  - precip amount: mean across models (the "expected" amount, consistent with the probability)
//  - precip type: share of the precipitation that falls as snow
//  - agreement: how tightly the models cluster (shown as a small indicator)

import { median, mean, vectorDir, isNum, feelsLike, wall, DAY } from './util.js';

export const WET_HOURLY_MM = 0.1; // a model "has precipitation" this hour at >= this
export const WET_DAILY_MM = 0.2;
const SNOW_CM_PER_MM = 7.7;       // Open-Meteo: snowfall cm / 7.7 = water equivalent mm

const perModel = (raw, models, v, i) => models.map((m) => raw.hourly[`${v}_${m}`]?.[i]);

function snowShare(snowCm, precipMm) {
  if (!isNum(precipMm) || precipMm <= 0) return 0;
  return Math.min(1, Math.max(0, (snowCm || 0) / SNOW_CM_PER_MM / precipMm));
}

export function skyFromCloud(c, day = true) {
  if (!isNum(c)) return { code: 'unknown', label: '–' };
  if (c < 12) return { code: 'clear', label: day ? 'Sunny' : 'Clear' };
  if (c < 35) return { code: 'mostly-clear', label: day ? 'Mostly sunny' : 'Mostly clear' };
  if (c < 65) return { code: 'partly', label: 'Partly cloudy' };
  if (c < 88) return { code: 'mostly-cloudy', label: 'Mostly cloudy' };
  return { code: 'overcast', label: 'Overcast' };
}

export function precipKind(snowFrac) {
  return snowFrac >= 0.7 ? 'snow' : snowFrac <= 0.3 ? 'rain' : 'mixed';
}

function intensityLabel(kind, mmPerH) {
  // thresholds on water-equivalent mm/h
  const lvl = mmPerH < 0.6 ? 'Light' : mmPerH < 4 ? 'Moderate' : 'Heavy';
  const noun = kind === 'snow' ? 'snow' : kind === 'mixed' ? 'rain/snow' : 'rain';
  return `${lvl} ${noun}`;
}

/** The single condition (icon + label) for an hour or a day. */
export function condition({ cloud, pop, amount, snowFrac, day = true, perHour = true }) {
  const sky = skyFromCloud(cloud, day);
  const wet = perHour ? pop >= 0.4 && amount >= 0.1 : pop >= 0.5 && amount >= 0.2;
  if (wet) {
    const kind = precipKind(snowFrac);
    const base = kind === 'snow' ? 'snow' : kind === 'mixed' ? 'mixed precip.' : 'rain';
    const label = perHour ? intensityLabel(kind, amount) : (amount < 2 ? 'Light ' + base : base[0].toUpperCase() + base.slice(1));
    return { icon: kind, kind, label, sky, wet: true };
  }
  if (pop >= 0.25 && amount >= 0.05) {
    const kind = precipKind(snowFrac);
    return { icon: 'chance-' + kind, kind, label: `Chance of ${kind === 'snow' ? 'snow' : kind === 'mixed' ? 'mixed precip.' : 'rain'}`, sky, wet: false };
  }
  return { icon: sky.code, kind: null, label: sky.label, sky, wet: false };
}

// ---------------------------------------------------------------------------

export function buildHourly(raw, astro) {
  const models = raw.models.filter((m) => raw.hourly[`temperature_2m_${m}`]?.some(isNum));
  const times = raw.hourly.time;
  const out = [];
  for (let i = 0; i < times.length; i++) {
    const get = (v) => perModel(raw, models, v, i);
    const temps = get('temperature_2m');
    if (!temps.some(isNum)) continue;
    const temp = median(temps);
    const wind = median(get('wind_speed_10m'));
    const dew = median(get('dew_point_2m'));
    const precips = get('precipitation').map((v) => (isNum(v) ? v : null));
    const snows = get('snowfall');
    const nWith = precips.filter(isNum).length || 1;
    const wetModels = precips.filter((v) => isNum(v) && v >= WET_HOURLY_MM).length;
    const sumP = precips.filter(isNum).reduce((s, v) => s + v, 0);
    const sumS = snows.filter(isNum).reduce((s, v) => s + v, 0);
    out.push({
      idx: i,
      time: times[i],
      date: wall(times[i]),
      temp,
      feels: feelsLike(temp, wind, dew),
      dew,
      humidity: median(get('relative_humidity_2m')),
      cloud: median(get('cloud_cover')),
      wind,
      gust: median(get('wind_gusts_10m')),
      dir: vectorDir(get('wind_speed_10m').map((s, k) => [s, get('wind_direction_10m')[k]])),
      pressure: median(get('pressure_msl')),
      popRaw: wetModels / nWith,
      amount: sumP / nWith,
      snowFrac: snowShare(sumS, sumP),
      snowAmt: sumS / nWith,
      day: astro?.isDay?.[i] !== 0,
      models: nWith,
    });
  }
  // Blur probability a little in time (models disagree on timing as much as on occurrence).
  out.forEach((h, i) => {
    const p = out[i - 1]?.popRaw ?? h.popRaw;
    const n = out[i + 1]?.popRaw ?? h.popRaw;
    h.pop = 0.5 * h.popRaw + 0.25 * p + 0.25 * n;
    h.cond = condition({ cloud: h.cloud, pop: h.pop, amount: h.amount, snowFrac: h.snowFrac, day: h.day });
  });
  return out;
}

function agreementLevel(tempRange, popFrac) {
  let score = 0;
  if (tempRange > 5) score += 2; else if (tempRange > 2.5) score += 1;
  if (popFrac > 0.2 && popFrac < 0.8) score += 1;
  if (popFrac > 0.35 && popFrac < 0.65) score += 1;
  return score <= 0 ? 3 : score === 1 ? 2 : 1; // 3 = models agree, 1 = models disagree
}

export function buildDaily(raw, astro, hourly) {
  const models = raw.models.filter((m) => raw.hourly[`temperature_2m_${m}`]?.some(isNum));
  const times = raw.hourly.time;
  const byDate = new Map();
  times.forEach((t, i) => {
    const d = t.slice(0, 10);
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(i);
  });

  const days = [];
  for (const [date, idx] of byDate) {
    if (idx.length < 20) continue; // skip partial trailing day
    const dayIdx = idx.filter((i) => { const h = +times[i].slice(11, 13); return h >= 6 && h <= 20; });
    const hi = [], lo = [], sumP = [], sumS = [], cloud = [], windAvg = [], gustMax = [], dirPairs = [];
    for (const m of models) {
      const g = (v) => raw.hourly[`${v}_${m}`];
      const T = idx.map((i) => g('temperature_2m')?.[i]).filter(isNum);
      if (!T.length) continue;
      hi.push(Math.max(...T)); lo.push(Math.min(...T));
      sumP.push(idx.reduce((s, i) => s + (g('precipitation')?.[i] || 0), 0));
      sumS.push(idx.reduce((s, i) => s + (g('snowfall')?.[i] || 0), 0));
      cloud.push(mean(dayIdx.map((i) => g('cloud_cover')?.[i])));
      const W = dayIdx.map((i) => g('wind_speed_10m')?.[i]);
      windAvg.push(mean(W));
      gustMax.push(Math.max(...idx.map((i) => g('wind_gusts_10m')?.[i]).filter(isNum), 0));
      dirPairs.push([mean(W), vectorDir(dayIdx.map((i) => [g('wind_speed_10m')?.[i], g('wind_direction_10m')?.[i]]))]);
    }
    const n = hi.length || 1;
    const popFrac = sumP.filter((v) => v >= WET_DAILY_MM).length / n;
    const amount = mean(sumP);
    const snowFrac = snowShare(mean(sumS), amount);
    const cond = condition({ cloud: median(cloud), pop: popFrac, amount, snowFrac, day: true, perHour: false });
    const tempRange = Math.max(...hi) - Math.min(...hi);
    const dayAstro = astro?.daily?.time?.indexOf(date);
    days.push({
      date,
      dow: DAY[wall(date + 'T12:00').getUTCDay()],
      hi: median(hi),
      lo: median(lo),
      pop: popFrac,
      amount,
      snowAmt: mean(sumS),
      snowFrac,
      cloud: median(cloud),
      wind: median(windAvg),
      gust: median(gustMax),
      dir: vectorDir(dirPairs.map(([s, d]) => [s, d])),
      sunrise: dayAstro >= 0 ? astro.daily.sunrise[dayAstro] : null,
      sunset: dayAstro >= 0 ? astro.daily.sunset[dayAstro] : null,
      cond,
      agreement: agreementLevel(tempRange, popFrac),
      tempSpread: tempRange,
    });
  }
  return days;
}

/** Look ahead for the next change in precipitation within `hours`. */
export function nextChange(hourly, nowIdx, hours = 12, obsKind = null) {
  const cur = hourly[nowIdx];
  if (!cur) return null;
  const isWet = (h) => h.pop >= 0.4 && h.amount >= 0.1;
  const now = obsKind ? true : isWet(cur); // an observed precipitation type means it IS precipitating now
  const nowKind = obsKind || cur.cond.kind;
  for (let k = 1; k <= hours; k++) {
    const h = hourly[nowIdx + k];
    if (!h) break;
    if (isWet(h) !== now) {
      const kind = h.cond.kind === 'snow' ? 'snow' : h.cond.kind === 'mixed' ? 'mixed precipitation' : 'rain';
      const curKind = nowKind === 'snow' ? 'Snow' : nowKind === 'mixed' ? 'Mixed precipitation' : 'Rain';
      return now
        ? { text: `${curKind} ending ${k === 1 ? 'within the hour' : 'in about ' + k + ' h'}`, hours: k, type: 'end' }
        : { text: `${kind[0].toUpperCase() + kind.slice(1)} starting ${k === 1 ? 'within the hour' : 'in about ' + k + ' h'}`, hours: k, type: 'start' };
    }
  }
  return {
    text: now ? `${nowKind === 'snow' ? 'Snow' : nowKind === 'mixed' ? 'Mixed precipitation' : 'Rain'} continuing for ${hours}+ h` : `No precipitation expected for ${hours} h`,
    hours: null, type: now ? 'continues' : 'dry',
  };
}


// ---------------------------------------------------------------------------
// Day-detail helpers

export const MODEL_LABELS = {
  gem_seamless: 'Canadian (GEM/HRDPS)',
  gfs_seamless: 'US (GFS)',
  icon_seamless: 'German (ICON)',
  ecmwf_ifs025: 'European (ECMWF)',
  ukmo_seamless: 'UK Met Office',
  meteofrance_seamless: 'Météo-France',
};

/** Aggregate a run of consensus hours (e.g. a day, or one night) into one set of numbers. */
export function periodStats(raw, hours, isDay) {
  if (!hours?.length) return null;
  const models = raw.models.filter((m) => raw.hourly[`temperature_2m_${m}`]?.some(isNum));
  const sumP = [], sumS = [];
  for (const m of models) {
    sumP.push(hours.reduce((a, h) => a + (raw.hourly[`precipitation_${m}`]?.[h.idx] || 0), 0));
    sumS.push(hours.reduce((a, h) => a + (raw.hourly[`snowfall_${m}`]?.[h.idx] || 0), 0));
  }
  const n = sumP.length || 1;
  const pop = sumP.filter((v) => v >= WET_DAILY_MM).length / n;
  const amount = mean(sumP);
  const snowAmt = mean(sumS);
  const snowFrac = snowShare(snowAmt, amount);
  const col = (k) => hours.map((h) => h[k]).filter(isNum);
  const cloud = median(col('cloud'));
  const wet = hours.filter((h) => h.pop >= 0.4 && h.amount >= 0.1);
  return {
    hours,
    hi: Math.max(...col('temp')), lo: Math.min(...col('temp')),
    feelsHi: Math.max(...col('feels')), feelsLo: Math.min(...col('feels')),
    pop, amount, snowAmt, snowFrac, cloud,
    wind: median(col('wind')), gust: Math.max(...col('gust'), 0),
    dir: vectorDir(hours.map((h) => [h.wind, h.dir])),
    humidity: mean(col('humidity')), dew: mean(col('dew')),
    pressure: mean(col('pressure')),
    cond: condition({ cloud, pop, amount, snowFrac, day: isDay, perHour: false }),
    wetFrom: wet[0]?.date ?? null, wetTo: wet.length ? new Date(wet[wet.length - 1].date.getTime() + 3600000) : null,
    wetHours: wet.length,
  };
}

/** What each individual model says for one date (for the transparency table). */
export function modelBreakdown(raw, date) {
  const times = raw.hourly.time;
  const idx = [];
  times.forEach((t, i) => { if (t.startsWith(date)) idx.push(i); });
  return raw.models.map((m) => {
    const g = (v) => raw.hourly[`${v}_${m}`];
    const T = idx.map((i) => g('temperature_2m')?.[i]).filter(isNum);
    if (!T.length) return null;
    const precip = idx.reduce((a, i) => a + (g('precipitation')?.[i] || 0), 0);
    const snow = idx.reduce((a, i) => a + (g('snowfall')?.[i] || 0), 0);
    return { key: m, label: MODEL_LABELS[m] || m, hi: Math.max(...T), lo: Math.min(...T), precip, snow, wet: precip >= WET_DAILY_MM };
  }).filter(Boolean);
}
