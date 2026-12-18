// Persistent settings + cached weather, kept in localStorage so the app never resets to square one.

const SETTINGS_KEY = 'wx.settings.v1';
const CACHE_PREFIX = 'wx.cache.v1.';

const DEFAULTS = {
  units: 'metric',      // 'metric' | 'imperial'
  theme: 'auto',        // 'auto' | 'light' | 'dark'
  clock24: false,
  selected: 'gps',      // 'gps' or a saved place id
  places: [],           // [{id, name, sub, lat, lon}]
  lastGps: null,        // {lat, lon}
  radarOn: true,
};

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
}
function write(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}

let settings = { ...DEFAULTS, ...(read(SETTINGS_KEY) || {}) };

export const getSettings = () => settings;

export function setSettings(patch) {
  settings = { ...settings, ...patch };
  write(SETTINGS_KEY, settings);
  return settings;
}

export function savePlace(p) {
  if (settings.places.some((x) => x.id === p.id)) return;
  setSettings({ places: [...settings.places, p] });
}

export function removePlace(id) {
  const places = settings.places.filter((p) => p.id !== id);
  setSettings({ places, selected: settings.selected === id ? 'gps' : settings.selected });
  try { localStorage.removeItem(CACHE_PREFIX + id); } catch { /* ignore */ }
}

export function loadCache(id) {
  return read(CACHE_PREFIX + id);
}

export function saveCache(id, data) {
  const ok = write(CACHE_PREFIX + id, data);
  if (!ok) {
    // Storage full: drop other caches and retry once.
    for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX) && k !== CACHE_PREFIX + id) localStorage.removeItem(k);
    write(CACHE_PREFIX + id, data);
  }
}

/** Ask the browser not to evict our storage (helps installed PWAs on iOS). */
export function requestPersistence() {
  try { navigator.storage?.persist?.(); } catch { /* ignore */ }
}
