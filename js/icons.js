// Inline SVG icons (48x48 grid). Colours come from CSS variables so they follow light/dark theme.

const SUN = (cx = 24, cy = 24, r = 8, rays = true) => {
  let s = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#FFB703"/>`;
  if (rays) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4, r1 = r + 3.5, r2 = r + 7;
      s += `<line x1="${(cx + r1 * Math.cos(a)).toFixed(1)}" y1="${(cy + r1 * Math.sin(a)).toFixed(1)}" x2="${(cx + r2 * Math.cos(a)).toFixed(1)}" y2="${(cy + r2 * Math.sin(a)).toFixed(1)}" stroke="#FFB703" stroke-width="2.4" stroke-linecap="round"/>`;
    }
  }
  return s;
};
const MOON = (cx = 24, cy = 24, s = 1) =>
  `<g transform="translate(${cx - 24 * s} ${cy - 24 * s}) scale(${s})"><path d="M31 8.5A15.5 15.5 0 1 0 40 35.5 12.5 12.5 0 0 1 31 8.5z" fill="var(--moon)"/></g>`;
const CLOUD = (dx = 0, dy = 0, s = 1, dark = false) =>
  `<g transform="translate(${dx} ${dy}) scale(${s})"><path d="M13 37h22a8.5 8.5 0 0 0 .8-17 11 11 0 0 0-21-1.5A9.3 9.3 0 0 0 13 37z" fill="var(${dark ? '--cloud-dark' : '--cloud'})" stroke="var(--cloud-stroke)" stroke-width="1.1" stroke-linejoin="round"/></g>`;
const dropAt = (x, y) =>
  `<line x1="${x}" y1="${y}" x2="${x - 2.4}" y2="${y + 6}" stroke="#4DA3FF" stroke-width="2.6" stroke-linecap="round"/>`;
const flakeAt = (x, y) =>
  `<circle cx="${x}" cy="${y}" r="2.2" fill="#BFE3FF" stroke="#7DB9E8" stroke-width=".8"/>`;
const DROPS = (n = 3, y = 40) => {
  const xs = n === 3 ? [16, 24, 32] : n === 2 ? [19, 29] : [24];
  return xs.map((x, i) => dropAt(x, y + (i % 2) * 2)).join('');
};
const FLAKES = (n = 3, y = 42) => {
  const xs = n === 3 ? [16, 24, 32] : n === 2 ? [19, 29] : [24];
  return xs.map((x, i) => flakeAt(x, y + (i % 2) * 2.5)).join('');
};

const svg = (inner) => `<svg viewBox="0 0 48 48" aria-hidden="true">${inner}</svg>`;

export function icon(code, day = true) {
  const body = (x, y, r, rays) => (day ? SUN(x, y, r, rays) : MOON(x, y, r / 8.5));
  switch (code) {
    case 'clear': return svg(day ? SUN(24, 24, 9) : MOON(24, 24, 1));
    case 'mostly-clear': return svg(body(21, 20, 8.5, true) + CLOUD(9, 9, 0.62));
    case 'partly': return svg(body(18, 17, 7, true) + CLOUD(0, -2, 1));
    case 'mostly-cloudy': return svg(body(15, 15, 5.5, false) + CLOUD(0, -1, 1) + CLOUD(5, 5, 0.85, true));
    case 'overcast': return svg(CLOUD(-3, -4, 0.9, true) + CLOUD(3, 2, 0.95));
    case 'fog': return svg(CLOUD(0, -6, 0.9) + '<g stroke="var(--cloud-dark)" stroke-width="2.4" stroke-linecap="round"><line x1="10" y1="34" x2="38" y2="34"/><line x1="14" y1="40" x2="42" y2="40"/></g>');
    case 'rain': return svg(CLOUD(0, -6, 1, true) + DROPS(3));
    case 'snow': return svg(CLOUD(0, -6, 1, true) + FLAKES(3));
    case 'mixed': return svg(CLOUD(0, -6, 1, true) + dropAt(18, 40) + flakeAt(30, 43));
    case 'chance-rain': return svg(body(14, 14, 5.5, false) + CLOUD(0, -3, 1) + DROPS(2, 38));
    case 'chance-snow': return svg(body(14, 14, 5.5, false) + CLOUD(0, -3, 1) + FLAKES(2, 40));
    case 'chance-mixed': return svg(body(14, 14, 5.5, false) + CLOUD(0, -3, 1) + dropAt(19, 38) + flakeAt(29, 41));
    default: return svg(CLOUD(0, 0, 1));
  }
}

/** Map an ECCC condition text ("Mostly Cloudy", "Light Snow") to one of our icon codes. */
export function iconFromText(text) {
  const t = (text || '').toLowerCase();
  if (/thunder|storm/.test(t)) return 'rain';
  if (/freezing|ice pellet|sleet|rain and snow|wet snow|mix/.test(t)) return 'mixed';
  if (/snow|flurr|blizzard|squall/.test(t)) return 'snow';
  if (/rain|drizzle|shower/.test(t)) return 'rain';
  if (/fog|mist|haze|smoke/.test(t)) return 'fog';
  if (/mostly cloudy|mainly cloudy|considerable cloud/.test(t)) return 'mostly-cloudy';
  if (/partly|a mix of sun|periods of|variable cloud|cloudy periods|increasing cloud|clearing/.test(t)) return 'partly';
  if (/cloudy|overcast/.test(t)) return 'overcast';
  if (/mainly sunny|mostly sunny|mainly clear|mostly clear|a few clouds/.test(t)) return 'mostly-clear';
  if (/sunny|clear/.test(t)) return 'clear';
  return 'partly';
}

export function windArrow(dirFrom, cls = '') {
  // Meteorological direction is where the wind comes FROM; the arrow points where it is going.
  const rot = Number.isFinite(dirFrom) ? (dirFrom + 180) % 360 : 0;
  return `<svg class="warrow ${cls}" viewBox="0 0 24 24" style="transform:rotate(${rot}deg)" aria-hidden="true"><path d="M12 3 L18 20 L12 16 L6 20 Z" fill="currentColor"/></svg>`;
}

/** Moon phase drawing. illum 0..1, waxing boolean. */
export function moonIcon({ illum, waxing }, size = 44) {
  const r = 20, c = 24;
  let lit = '';
  if (illum > 0.985) lit = `<circle cx="${c}" cy="${c}" r="${r}" fill="var(--moon)"/>`;
  else if (illum > 0.015) {
    const rx = (r * Math.abs(1 - 2 * illum)).toFixed(2);
    const outer = waxing ? 1 : 0;
    const term = waxing ? (illum > 0.5 ? 1 : 0) : (illum > 0.5 ? 0 : 1);
    lit = `<path d="M${c} ${c - r} A${r} ${r} 0 0 ${outer} ${c} ${c + r} A${rx} ${r} 0 0 ${term} ${c} ${c - r}z" fill="var(--moon)"/>`;
  }
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" fill="var(--moon-dark)"/>${lit}<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="var(--moon-ring)" stroke-width="1"/></svg>`;
}

export const UI_ICONS = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.6" fill="currentColor"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  weather: '<svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .4-8A5.5 5.5 0 0 0 7 9a4.6 4.6 0 0 0 0 9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  hyper: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 3"/><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>',
  radar: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 12l6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  gps: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v5M12 18v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" fill="currentColor"/></svg>',
};
