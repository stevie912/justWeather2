// Animated radar: Environment and Climate Change Canada radar (WMS) over a Leaflet map.
// Shows the past ~2 hours as a looping animation. Rain/snow layer is chosen automatically by temperature.

import { UI_ICONS } from './icons.js';

const L = window.L;
const GEOMET = 'https://geo.weather.gc.ca/geomet';
const LAYERS = { rain: 'RADAR_1KM_RRAI', snow: 'RADAR_1KM_RSNO' };
const SPAN_MIN = 120, STEP_MIN = 12;

let map, baseLayer, labelLayer, marker;
let frames = [], layers = [], idx = 0, timer = null, playing = true;
let state = { lat: null, lon: null, kind: 'rain', dark: false, visible: false, loadedKind: null, loadToken: 0 };

const $ = (id) => document.getElementById(id);

// Esri gray canvas basemaps: keyless and a good quiet backdrop for radar.
function tileUrls(dark) {
  const v = dark ? 'Dark' : 'Light';
  const root = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas';
  return {
    base: `${root}/World_${v}_Gray_Base/MapServer/tile/{z}/{y}/{x}`,
    labels: `${root}/World_${v}_Gray_Reference/MapServer/tile/{z}/{y}/{x}`,
  };
}

function ensureMap() {
  if (map) return;
  map = L.map('map', { zoomControl: false, attributionControl: true, minZoom: 4, maxZoom: 11 }).setView([state.lat, state.lon], 8);
  map.attributionControl.setPrefix('');
  map.createPane('radar').style.zIndex = 250;
  map.createPane('labels').style.zIndex = 350;
  map.getPane('labels').style.pointerEvents = 'none';
  applyBasemap();
  L.control.zoom({ position: 'topright' }).addTo(map);
}

function applyBasemap() {
  if (!map) return;
  const t = tileUrls(state.dark);
  baseLayer?.remove(); labelLayer?.remove();
  baseLayer = L.tileLayer(t.base, { maxNativeZoom: 12, attribution: 'Map © Esri, HERE, Garmin, OpenStreetMap contributors · Radar © ECCC' }).addTo(map);
  labelLayer = L.tileLayer(t.labels, { maxNativeZoom: 12, pane: 'labels' }).addTo(map);
}

function setMarker() {
  marker?.remove();
  marker = L.marker([state.lat, state.lon], {
    interactive: false,
    icon: L.divIcon({ className: 'loc-dot', html: '<span></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
  }).addTo(map);
}

async function fetchLatest(layer) {
  const r = await fetch(`${GEOMET}?service=WMS&version=1.3.0&request=GetCapabilities&layer=${layer}`);
  const xml = await r.text();
  const m = xml.match(/<Dimension[^>]*name="time"[^>]*>\s*([^<\s]+)\s*</i);
  if (!m) throw new Error('no time dimension');
  const parts = m[1].split(',').pop().split('/');
  const end = Date.parse(parts[1] || parts[0]);
  if (!Number.isFinite(end)) throw new Error('bad time');
  return end;
}

function clearFrames() {
  stop();
  layers.forEach((l) => l.remove());
  layers = []; frames = [];
}

async function loadFrames() {
  const kind = state.kind;
  const token = ++state.loadToken;
  setStatus('Loading radar…');
  let end;
  try { end = await fetchLatest(LAYERS[kind]); } catch { setStatus('Radar unavailable right now'); return; }
  if (token !== state.loadToken) return;
  clearFrames();
  for (let t = end - SPAN_MIN * 60000; t <= end + 1000; t += STEP_MIN * 60000) frames.push(Math.min(t, end));
  if (frames[frames.length - 1] !== end) frames.push(end);
  frames.forEach((t, i) => {
    const l = L.tileLayer.wms(GEOMET, {
      layers: LAYERS[kind], format: 'image/png', transparent: true, version: '1.3.0',
      time: new Date(t).toISOString().replace('.000Z', 'Z'), uppercase: true,
      opacity: 0, pane: 'radar', className: 'radar-frame', attribution: '',
    });
    l.addTo(map);
    layers.push(l);
  });
  state.loadedKind = kind;
  const slider = $('radarSlider');
  slider.max = frames.length - 1;
  show(frames.length - 1);
  playing = true; syncPlayBtn();
  start();
}

function setStatus(t) { $('radarTime').textContent = t; }

function show(i) {
  idx = i;
  layers.forEach((l, k) => l.setOpacity(k === i ? 0.72 : 0));
  $('radarSlider').value = i;
  const t = new Date(frames[i]);
  const ago = Math.round((frames[frames.length - 1] - frames[i]) / 60000);
  $('radarTime').textContent = `${t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${ago ? ` · ${ago} min earlier` : ' · latest'}`;
}

function start() {
  stop();
  if (!playing || !frames.length) return;
  timer = setTimeout(function tick() {
    if (!playing || !state.visible) return;
    const next = (idx + 1) % frames.length;
    show(next);
    timer = setTimeout(tick, next === frames.length - 1 ? 1600 : 450);
  }, 450);
}
function stop() { clearTimeout(timer); timer = null; }
function syncPlayBtn() { $('radarPlay').innerHTML = playing ? UI_ICONS.pause : UI_ICONS.play; $('radarPlay').setAttribute('aria-label', playing ? 'Pause' : 'Play'); }

function syncKindButtons() {
  document.querySelectorAll('#radarKind button').forEach((b) => b.classList.toggle('on', b.dataset.kind === state.kind));
}

export function initRadarControls() {
  $('radarPlay').addEventListener('click', () => { playing = !playing; syncPlayBtn(); playing ? start() : stop(); });
  $('radarSlider').addEventListener('input', (e) => { playing = false; syncPlayBtn(); stop(); show(+e.target.value); });
  $('radarKind').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.kind = b.dataset.kind; syncKindButtons();
    if (state.loadedKind !== state.kind) loadFrames();
  });
  $('radarMe').addEventListener('click', () => map?.setView([state.lat, state.lon], 8));
}

/** Show the radar for a place. kindHint: 'rain' | 'snow' chosen from the current temperature. */
export function showRadar({ lat, lon, dark, kindHint }) {
  const placeChanged = state.lat !== lat || state.lon !== lon;
  const themeChanged = state.dark !== dark;
  state.lat = lat; state.lon = lon; state.dark = dark; state.visible = true;
  ensureMap();
  setTimeout(() => map.invalidateSize(), 50);
  if (placeChanged) { map.setView([lat, lon], map.getZoom() < 6 ? 8 : map.getZoom()); setMarker(); }
  if (!marker) setMarker();
  if (themeChanged) applyBasemap();
  if (!state.userPickedKind && kindHint && state.loadedKind === null) state.kind = kindHint;
  syncKindButtons();
  if (state.loadedKind === null) loadFrames();
  else { playing = true; syncPlayBtn(); start(); }
}

export function hideRadar() { state.visible = false; stop(); }

export function setRadarTheme(dark) {
  if (state.dark === dark) return;
  state.dark = dark;
  if (map) applyBasemap();
}
