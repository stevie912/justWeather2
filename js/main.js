import { fetchForecast, fetchAstro, fetchECCC, fetchAlerts, searchPlaces } from './api.js';
import { buildHourly, buildDaily } from './consensus.js';
import { feelsLike } from './util.js';
import { renderWeather, esc } from './ui.js';
import { renderDayDetail } from './day.js';
import { skyHtml, loadAurora, setAstroPlace } from './astro.js';
import { renderHyper, leaveHyper, resetHyper, hyperClick, hyperSlider } from './hyper.js';
import { fmt } from './util.js';
import { UI_ICONS } from './icons.js';
import { getSettings, setSettings, savePlace, removePlace, loadCache, saveCache, requestPersistence } from './store.js';
import { showRadar, hideRadar, setRadarTheme, initRadarControls } from './radar.js';

const $ = (id) => document.getElementById(id);
const TORONTO = { lat: 43.65, lon: -79.38 };
const REFRESH_AFTER_MS = 10 * 60 * 1000;

const app = { place: null, data: null, view: 'weather', fetching: false, lastFetch: 0, gpsNote: '', day: null, hyper: false, hyperKind: null, mainScroll: 0 };

// ---- theme ---------------------------------------------------------------------
const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
// Sky mode: photo backgrounds. Daytime picks one of three at random (on open and on every refresh);
// night uses the dusk photo. The glass tint (light/dark) follows whether it is day or night at the place.
const SKY = {
  day: ['bkgs/sky_grad_day_s.jpg', 'bkgs/sky_grad_day_k.jpg', 'bkgs/sky_grad_day.jpg'],
  night: ['bkgs/sky_grad_tab_v.jpg'],
};
const skyPick = { day: SKY.day[0], night: SKY.night[0] };
let skyShown = '';

function rerollSky() {
  const others = SKY.day.filter((u) => u !== skyPick.day); // never the same photo twice in a row
  skyPick.day = others[Math.floor(Math.random() * others.length)];
  skyPick.night = SKY.night[Math.floor(Math.random() * SKY.night.length)];
}

const currentTone = () => {
  const h = app.data?.hourly?.[app.data.nowIdx];
  return h ? (h.day ? 'day' : 'night') : (getSettings().lastTone || 'day');
};

const isDark = () => {
  const t = getSettings().theme;
  return t === 'dark' || (t === 'auto' && darkMQ.matches) || (t === 'sky' && currentTone() === 'night');
};

function applySky() {
  const root = document.documentElement;
  const tone = currentTone();
  root.setAttribute('data-tone', tone);
  if (getSettings().theme !== 'sky') return;
  if (app.data && !app.data.error && getSettings().lastTone !== tone) setSettings({ lastTone: tone });
  const url = skyPick[tone];
  if (url === skyShown) return;
  const img = new Image();
  img.onload = () => {
    if (skyPick[currentTone()] !== url) return; // superseded while loading
    const layers = [...document.querySelectorAll('#skybg .skyl')];
    const next = layers.find((l) => !l.classList.contains('on')) || layers[0];
    next.style.backgroundImage = `url("${url}")`;
    layers.forEach((l) => l.classList.toggle('on', l === next));
    skyShown = url;
  };
  img.src = url;
}

function applyTheme() {
  const t = getSettings().theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  applySky();
  const light = t === 'sky' ? '#cfe0f3' : '#eef2f7';
  const dark = t === 'sky' ? '#0e1628' : '#121d33';
  document.querySelector('meta[name="theme-color"]').setAttribute('content', isDark() ? dark : light);
  setRadarTheme(false); // radar maps stay light in every mode
}
darkMQ.addEventListener('change', () => { applyTheme(); if (app.view === 'radar') openRadar(); });

// ---- location ---------------------------------------------------------------------
const round2 = (n) => Math.round(n * 100) / 100;

function getGps() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: round2(p.coords.latitude), lon: round2(p.coords.longitude) }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 9000, maximumAge: 10 * 60 * 1000 },
    );
  });
}

async function resolvePlace() {
  const s = getSettings();
  if (s.selected !== 'gps') {
    const p = s.places.find((x) => x.id === s.selected);
    if (p) { app.gpsNote = ''; return { ...p, isGps: false }; }
  }
  let g = await getGps();
  app.gpsNote = '';
  if (g) setSettings({ lastGps: g });
  else if (s.lastGps) { g = s.lastGps; app.gpsNote = 'Using last known location'; }
  else { g = TORONTO; app.gpsNote = 'Location unavailable — showing Toronto'; }
  const cached = loadCache('gps');
  return { id: 'gps', name: cached?.placeName || 'Current location', lat: g.lat, lon: g.lon, isGps: true };
}

// ---- data ---------------------------------------------------------------------------
function build(payload) {
  const hourly = buildHourly(payload.raw, payload.astro);
  const daily = buildDaily(payload.raw, payload.astro, hourly);
  const nowL = Date.now() + payload.astro.utcOffset * 1000;
  let nowIdx = 0;
  hourly.forEach((h, i) => { if (h.date.getTime() <= nowL) nowIdx = i; });
  // Nowcast correction: nudge the next few hours by (observed - modelled) so "now" matches reality,
  // fading out over ~4 hours as the models regain authority.
  const obs = payload.eccc?.temp;
  if (typeof obs === 'number' && hourly[nowIdx]) {
    const delta = obs - hourly[nowIdx].temp;
    if (Math.abs(delta) <= 6) {
      for (let k = 0; k < 12 && hourly[nowIdx + k]; k++) {
        const h = hourly[nowIdx + k];
        h.temp += delta * Math.exp(-k / 4);
        h.feels = feelsLike(h.temp, h.wind, h.dew);
      }
    }
  }
  return { ...payload, hourly, daily, nowIdx };
}

async function fetchAll(place) {
  const [fc, astro, eccc, alerts] = await Promise.allSettled([
    fetchForecast(place.lat, place.lon),
    fetchAstro(place.lat, place.lon),
    fetchECCC(place.lat, place.lon),
    fetchAlerts(place.lat, place.lon),
  ]);
  if (fc.status !== 'fulfilled' || astro.status !== 'fulfilled') throw (fc.reason || astro.reason);
  return {
    place: { id: place.id, lat: place.lat, lon: place.lon },
    raw: fc.value,
    astro: astro.value,
    eccc: eccc.status === 'fulfilled' ? eccc.value : null,
    alerts: alerts.status === 'fulfilled' ? alerts.value : [],
    alertsOk: alerts.status === 'fulfilled',
    fetchedAt: Date.now(),
  };
}

async function load(place, { force = false } = {}) {
  if (app.fetching) return;
  if (force) resetHyper();
  app.place = place;
  const cached = loadCache(place.id);
  const sameSpot = cached && Math.abs(cached.place.lat - place.lat) < 0.2 && Math.abs(cached.place.lon - place.lon) < 0.2;
  if (sameSpot) {
    try {
      app.data = { ...build(cached), stale: true };
      renderAll();
    } catch { /* corrupt cache; fall through to fetch */ }
    if (!force && Date.now() - cached.fetchedAt < 2 * 60 * 1000) { app.data.stale = false; renderAll(); return; }
  } else {
    app.data = null;
    renderAll();
  }
  app.fetching = true; $('refresh').classList.add('spin');
  try {
    const fresh = await fetchAll(place);
    const name = place.isGps ? (fresh.eccc?.place || place.name) : place.name;
    fresh.placeName = name;
    if (place.isGps) place.name = name;
    saveCache(place.id, fresh);
    app.data = build(fresh);
    app.lastFetch = Date.now();
  } catch (err) {
    console.warn('fetch failed', err);
    if (app.data) { app.data.offline = true; app.data.stale = true; }
    else { app.data = { error: true }; }
  } finally {
    app.fetching = false; $('refresh').classList.remove('spin');
  }
  renderAll();
}

// ---- render ---------------------------------------------------------------------------
function renderAll() {
  const s = getSettings();
  const d = app.data;
  const name = app.place?.name || '…';
  $('placeName').textContent = name;
  $('placeSub').textContent = app.gpsNote || '';
  $('placeSub').hidden = !app.gpsNote;
  syncTabs();
  if (app.place) setAstroPlace(app.place.lat, app.place.lon);
  const w = $('weather');
  if (!d) { w.innerHTML = skeleton(); return; }
  if (d.error) { w.innerHTML = `<div class="card errcard"><b>Couldn’t load the forecast.</b><p>Check your connection and try again.</p><button class="btn" id="retry">Retry</button></div>`; return; }
  if (app.hyper) { renderHyper(w, hyperCtx()); if (s.theme === 'sky') applyTheme(); return; }
  leaveHyper();
  if (app.day) {
    const html = renderDayDetail(d, s, app.day);
    if (html) { w.innerHTML = html; centerStrip(); loadAurora().then(updateSky); if (s.theme === 'sky') applyTheme(); return; }
    app.day = null; // that day is no longer in the forecast
  }
  w.innerHTML = renderWeather(d, s);
  loadAurora().then(updateSky);
  if (s.theme === 'sky') applyTheme();
  document.body.dataset.sky = w.querySelector('.hero')?.className.split(' ').pop() || '';
}

function updateSky() {
  if (!app.data || app.data.error) return;
  document.querySelectorAll('.astrow').forEach((el) => { el.innerHTML = skyHtml(app.data, el.dataset.date || null); });
}

// ---- single-day detail ------------------------------------------------------------------
function centerStrip() {
  const st = document.getElementById('dstrip');
  const now = st?.querySelector('.hr.now');
  if (now) st.scrollLeft = Math.max(0, now.offsetLeft - 24);
}

function hyperCtx() {
  const s = getSettings();
  const cur = app.data?.hourly?.[app.data.nowIdx];
  const t = app.data?.eccc?.temp ?? cur?.temp;
  return { place: app.place, f: fmt(s.units), h24: s.clock24, dark: false, kind: app.hyperKind || (t !== undefined && t <= 0.5 ? 'snow' : 'rain') };
}

// A "detail" is either a single-day view ({day}) or the hyperlocal view ({hyper}).
function showDetail(state, push) {
  const had = app.day || app.hyper;
  if (!had) app.mainScroll = $('weather').scrollTop;
  app.day = state.day || null;
  app.hyper = !!state.hyper;
  if (push) { if (had) history.replaceState(state, ''); else history.pushState(state, ''); }
  renderAll();
  $('weather').scrollTop = 0;
}
const showDay = (date, push) => showDetail({ day: date }, push);
const showHyper = (push) => showDetail({ hyper: true }, push);

function hideDetail() {
  if (!app.day && !app.hyper) return;
  app.day = null; app.hyper = false;
  renderAll();
  $('weather').scrollTop = app.mainScroll || 0;
}

function closeDay() { if (history.state?.day || history.state?.hyper) history.back(); else hideDetail(); }

const skeleton = () => `<div class="skel hero-s"></div><div class="skel card-s"></div><div class="skel card-s tall"></div>`;

// ---- views ---------------------------------------------------------------------------------
function setView(v) {
  app.view = v;
  document.body.dataset.view = v;
  syncTabs();
  if (v === 'radar') openRadar(); else hideRadar();
}

function syncTabs() {
  const cur = app.view === 'radar' ? 'radar' : app.hyper ? 'hyper' : 'weather';
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === cur));
}

function openRadar() {
  const p = app.place; if (!p) return;
  const cur = app.data?.hourly?.[app.data.nowIdx];
  const t = app.data?.eccc?.temp ?? cur?.temp;
  showRadar({ lat: p.lat, lon: p.lon, dark: false, kindHint: t !== undefined && t <= 0.5 ? 'snow' : 'rain' });
}

// ---- sheets ----------------------------------------------------------------------------------
function openSheet(id) { $(id).classList.add('open'); $('scrim').classList.add('open'); document.body.classList.add('noscroll'); }
function closeSheets() {
  document.querySelectorAll('.sheet.open').forEach((e) => e.classList.remove('open'));
  $('scrim').classList.remove('open'); document.body.classList.remove('noscroll');
}

function seg(group, options, current) {
  return `<div class="seg" data-group="${group}">${options.map(([v, l]) => `<button data-val="${v}" class="${String(current) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}

function renderSettings() {
  const s = getSettings();
  $('settingsBody').innerHTML = `
    <div class="row"><span>Units</span>${seg('units', [['metric', '°C · km/h · mm'], ['imperial', '°F · mph · in']], s.units)}</div>
    <div class="row"><span>Appearance</span>${seg('theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark'], ['sky', 'Sky']], s.theme)}</div>
    <div class="row"><span>Clock</span>${seg('clock24', [[false, '12-hour'], [true, '24-hour']], s.clock24)}</div>
    <p class="fine">Forecast values are a consensus (median) of six weather models; precipitation chance is the share of models that produce precipitation. Settings and your last forecast are saved on this device.</p>`;
}

function renderLocations(results = null) {
  const s = getSettings();
  const row = (id, name, sub, active, removable) => `<div class="loc ${active ? 'active' : ''}" data-id="${esc(id)}"><button class="loc-main" data-pick="${esc(id)}"><b>${esc(name)}</b><small>${esc(sub || '')}</small></button>${removable ? `<button class="loc-x" data-del="${esc(id)}" aria-label="Remove ${esc(name)}">${UI_ICONS.close}</button>` : ''}</div>`;
  let html = `<button class="loc gpsrow ${s.selected === 'gps' ? 'active' : ''}" data-pick="gps"><span class="gi">${UI_ICONS.gps}</span><span><b>Current location</b><small>Use GPS</small></span></button>`;
  html += s.places.map((p) => row(p.id, p.name, p.sub, s.selected === p.id, true)).join('');
  $('savedList').innerHTML = html;
  const res = $('searchResults');
  if (results === null) res.innerHTML = '';
  else if (!results.length) res.innerHTML = '<p class="fine">No matches.</p>';
  else res.innerHTML = results.map((r) => `<button class="loc" data-add='${esc(JSON.stringify(r))}'><span><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></span><span class="plus">+</span></button>`).join('');
}

async function choose(id) {
  setSettings({ selected: id });
  closeSheets();
  const place = await resolvePlace();
  await load(place, { force: true });
  if (app.view === 'radar') openRadar();
}

// ---- events -------------------------------------------------------------------------------------
function bind() {
  $('placeBtn').addEventListener('click', () => { renderLocations(); $('searchInput').value = ''; openSheet('locSheet'); });
  $('settingsBtn').addEventListener('click', () => { renderSettings(); openSheet('settingsSheet'); });
  $('refresh').addEventListener('click', async () => { rerollSky(); applySky(); const p = await resolvePlace(); await load(p, { force: true }); if (app.view === 'radar') openRadar(); });
  $('scrim').addEventListener('click', closeSheets);
  document.querySelectorAll('.sheet .close').forEach((b) => b.addEventListener('click', closeSheets));
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const v = b.dataset.view;
    if (v === 'hyper') { if (app.view !== 'weather') setView('weather'); if (!app.hyper) showHyper(true); return; }
    if (v === 'weather' && app.view === 'weather' && (app.day || app.hyper)) { closeDay(); return; } // tapping the active tab goes back to the overview
    setView(v);
  });
  $('weather').addEventListener('click', (e) => {
    if (e.target.id === 'retry') { resolvePlace().then((p) => load(p, { force: true })); return; }
    if (app.hyper && hyperClick(e, $('weather'), hyperCtx(), (k) => { app.hyperKind = k; resetHyper(); renderAll(); })) return;
    if (e.target.closest('[data-act="back"]')) { closeDay(); return; }
    if (e.target.closest('[data-hyper]')) { showHyper(true); return; }
    const t = e.target.closest('[data-day]');
    if (t) showDay(t.dataset.day, true);
  });
  $('weather').addEventListener('input', (e) => { if (app.hyper) hyperSlider(e); });
  $('weather').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const h = e.target.closest?.('[data-hyper][role="button"]');
    if (h) { e.preventDefault(); showHyper(true); return; }
    const t = e.target.closest?.('[data-day][role="button"]');
    if (t) { e.preventDefault(); showDay(t.dataset.day, true); }
  });
  window.addEventListener('popstate', (e) => {
    if (e.state?.day || e.state?.hyper) showDetail(e.state, false);
    else hideDetail();
  });

  $('settingsBody').addEventListener('click', (e) => {
    const b = e.target.closest('.seg button'); if (!b) return;
    const group = b.parentElement.dataset.group;
    let val = b.dataset.val;
    if (group === 'clock24') val = val === 'true';
    setSettings({ [group]: val });
    if (group === 'theme') applyTheme();
    renderSettings();
    if (app.data && !app.data.error) renderAll();
  });

  $('savedList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) { removePlace(del.dataset.del); renderLocations(); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) choose(pick.dataset.pick);
  });

  let timer;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(timer);
    const q = e.target.value.trim();
    if (q.length < 2) { renderLocations(); return; }
    timer = setTimeout(async () => {
      try { renderLocations(await searchPlaces(q)); } catch { $('searchResults').innerHTML = '<p class="fine">Search unavailable offline.</p>'; }
    }, 300);
  });
  $('searchResults').addEventListener('click', (e) => {
    const b = e.target.closest('[data-add]'); if (!b) return;
    const r = JSON.parse(b.dataset.add);
    savePlace(r);
    choose(r.id);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !app.place) return;
    if (Date.now() - app.lastFetch > REFRESH_AFTER_MS) { rerollSky(); applySky(); resolvePlace().then((p) => load(p, { force: true }).then(() => { if (app.view === 'radar') openRadar(); })); }
    else if (app.data && !app.data.error) { app.data = { ...build(app.data), stale: false }; renderAll(); if (app.view === 'radar') openRadar(); }
  });
  window.addEventListener('online', () => app.place && resolvePlace().then((p) => load(p, { force: true })));
}

// ---- start ------------------------------------------------------------------------------------------
async function start() {
  if (history.state?.day || history.state?.hyper) history.replaceState(null, ''); // a reload must not resurrect an old day view
  skyPick.day = SKY.day[Math.floor(Math.random() * SKY.day.length)];
  applyTheme();
  requestPersistence();
  $('refresh').innerHTML = UI_ICONS.refresh;
  $('settingsBtn').innerHTML = UI_ICONS.gear;
  $('pinIcon').innerHTML = UI_ICONS.pin;
  $('tabWeather').innerHTML = UI_ICONS.weather + '<span>Weather</span>';
  $('tabHyper').innerHTML = UI_ICONS.hyper + '<span>Hyperlocal</span>';
  $('tabRadar').innerHTML = UI_ICONS.radar + '<span>Radar</span>';
  $('radarMe').innerHTML = UI_ICONS.gps;
  $('radarPlay').innerHTML = UI_ICONS.pause;
  initRadarControls();
  bind();
  document.body.dataset.view = 'weather';
  // Paint from cache instantly (before GPS resolves) so the app never opens blank.
  const s = getSettings();
  const early = s.selected === 'gps' ? (s.lastGps && { id: 'gps', name: loadCache('gps')?.placeName || 'Current location', ...s.lastGps, isGps: true }) : s.places.find((p) => p.id === s.selected);
  if (early) { app.place = early; const c = loadCache(early.id); if (c) { try { app.data = { ...build(c), stale: true }; renderAll(); } catch { /* ignore */ } } }
  else renderAll();
  const place = await resolvePlace();
  app.data = early && app.data ? app.data : null;
  await load(place);
}

start();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
