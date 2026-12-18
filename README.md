# Weather (PWA)

A clean, ad-free personal weather app. Plain HTML/CSS/JS — no build step, no API keys, no backend.

## What it does
- **Current conditions** (observed by Environment Canada where available), **48-hour hourly** (chart + strip), **7-day** forecast, sunrise/sunset, moon phase.
- **One answer per item:** forecasts are a *consensus* of six models (GEM/HRDPS, GFS, ICON, ECMWF, UKMO, Météo-France) via Open-Meteo — median for temperature/wind/cloud, share-of-models for precipitation chance. A tiny three-dot indicator shows how well the models agree.
- Canadian "feels like" (wind chill / humidex), official Environment Canada alerts, animated radar (rain/snow).
- Search + save locations, metric/imperial, light/dark/auto, 12/24 h. Settings and the last forecast persist on the device.

## Run locally
```
python -m http.server 8765
```
then open http://localhost:8765 (geolocation works on localhost and on https).

## Put it on your phone (GitHub Pages, free)
1. Create a new **public** GitHub repo (e.g. `weather`) and push the *contents of this folder* to it (so `index.html` is at the repo root).
2. Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main` / `/ (root)` → Save.
3. After a minute it's live at `https://<your-username>.github.io/weather/`.
4. On the iPhone: open that URL in **Safari** → Share → **Add to Home Screen** (allow location when asked).
   Share the same link with friends; each person's settings stay on their own phone.

## Updating
Push changes to the repo. The app shell is cached by a service worker, so a change appears the **second** time the app is opened. To force an update for everyone, bump `VERSION` in `sw.js`.

## Data sources & attribution
- Forecast models: [Open-Meteo](https://open-meteo.com) (free for non-commercial use).
- Observations, alerts, radar: [Environment and Climate Change Canada](https://eccc-msc.github.io/open-data/) open data.
- Basemap: Esri Gray Canvas (© Esri, HERE, Garmin, OpenStreetMap contributors).
- Map library: Leaflet (BSD-2).

## Layout
```
index.html            app shell
css/style.css         themes + layout
js/main.js            app controller (location, caching, tabs, sheets)
js/api.js             Open-Meteo + ECCC fetching
js/consensus.js       multi-model consensus engine
js/ui.js              rendering
js/icons.js           weather / moon / UI icons
js/radar.js           animated radar
js/store.js           persisted settings + cache
js/util.js            maths, units, moon phase
sw.js, manifest.webmanifest, icons/   PWA plumbing
```
