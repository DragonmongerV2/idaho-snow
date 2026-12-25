# Idaho Snow

Public dashboard for **Bogus Basin**, **Brundage**, and **Tamarack**, with an interactive 3D map of each mountain. It shows current temperature, chance of snow, 24/48/72-hour snowfall, base depth, snowpack, and sunrise/sunset.

No weather API keys are required.

## Data sources

| Field | Source |
| --- | --- |
| Temperature, chance of snow, 24/48/72 hr snowfall, sunrise/sunset | [Open-Meteo](https://open-meteo.com/) (free, no key) |
| Tamarack summit and mid-mountain base depth | [Tamarack Resort snow report](https://tamarackidaho.com/the-mountain/snow-report) |
| Bogus Basin summit snow depth | [Bogus Basin snow totals](https://bogusbasin.org/your-mountain/conditions-webcams/#snow-totals-1) |
| Brundage base, Lakeview, and summit snow depths | [Brundage snow report](https://brundage.com/on-the-mountain/snow-report/) |
| Snowpack | USDA SNOTEL snow water equivalent (SWE) |

Nearby SNOTEL stations:

- Bogus Basin → Bogus Basin (978), 6,370 ft
- Brundage → Brundage Reservoir (370), 6,280 ft
- Tamarack → Long Valley (1016), 4,890 ft

A Cloudflare Worker refreshes the snapshot at **6:00 AM and 1:00 PM Mountain Time** (or on the next visit if a refresh is due). A SQLite-backed Durable Object stores the last successful snapshot. If Open-Meteo is unavailable, the dashboard shows the saved snapshot and its original timestamp, or a temporary-unavailability message if no snapshot has been saved yet. Visitors do not hit the weather APIs directly. The Wrangler configuration declares the storage binding and migration; no manual binding setup is needed for a Wrangler deployment.

## 3D map

The maps are static. For each resort, `public/map/<id>.bin` holds the terrain and `<id>.json` holds the runs, lifts, lodges and peaks. `public/map.js` draws it. Nothing is fetched from map providers when someone visits.

- **Refresh the map data** (new runs, renamed lifts): set `RELEASE` in `scripts/build_map.py` to a current [Overture release](https://docs.overturemaps.org/release/latest/), then run `pip install numpy pillow pyarrow shapely` and `python scripts/build_map.py`.
- **Link straight to a mountain**: add `?mountain=brundage` or `?mountain=tamarack` to the address.
- **Update three.js**: change its version in `package.json`, then run `npm install` and `npm run vendor:three`. This rebuilds `public/vendor/three.js`.

Runs, lifts and buildings come from OpenStreetMap contributors under the ODbL, so keep the credit in the page footer. Terrain is USGS 3DEP data from AWS Terrain Tiles. Night lighting and difficulty are as mapped in OpenStreetMap, not live status from the resort.

## Run locally

The lightweight Python preview works without extra packages but does not fetch official resort depths. Use the Worker preview below to test that integration.

```bash
cd idaho-snow
python preview.py
```

Open http://127.0.0.1:8787

For Cloudflare, install [Node.js](https://nodejs.org/), then:

```bash
npm install
npx wrangler login
npm run dev
```

## Test refresh behavior

With Node.js 22.22 or newer, run `npm ci` and `npm test`. The tests run the real Worker, HTML parsers, and local Durable Object storage with a fixed clock and simulated upstream responses. They need no Cloudflare account and do not contact the resorts or production.

After a deploy, smoke-test in your browser:

1. Open the dashboard and `/api/snapshot`. Expect usable forecast data and separate resort depth, reported snowfall, forecast snowfall, and station SWE fields. Unavailable values should show a dash; genuine zeros should show `0`.
2. Check the three cards against their source links. The resort-reported past 24 hours are separate from the forecast next 24 hours. If the current refresh slot was already cached before deployment, the new totals may not appear until the next slot. Bogus Basin and Tamarack show the resort's published report time; Brundage shows the last successful check.
3. Reopen `/api/snapshot` within the same refresh slot, then again after the next 6 AM or 1 PM Mountain Time refresh. Brundage's check time should stay stable within a slot and advance after a successful new fetch. A resort's published time may stay the same if the resort hasn't issued a new report. Run failure scenarios locally, not against production.

## Deploy to Cloudflare

```bash
npm run deploy
```

That publishes a Worker with the static page attached. After deploy, Cloudflare gives you a `*.workers.dev` URL. You can later attach a custom domain in the Cloudflare dashboard.

Cron is already set. The worker wakes up every hour and only fetches new data when local Mountain Time is 6:00 AM or 1:00 PM, so daylight saving is handled.

## Notes

- August will show 0" snow and 0% chance of snow. That is expected.
- Each resort report is fetched once per refresh slot and cached separately. If a fetch or parse fails, the last successful report is labeled stale; if none exists, the resort depths are unavailable. Bogus Basin and Tamarack show their published update times. Brundage shows when Idaho Snow last checked successfully because its depth section does not publish an update time. SNOTEL SWE and forecast snowfall are separate from resort snow depths; neither is a substitute.
- Snowpack is SWE (water stored in the snow), which is the usual SNOTEL “snowpack” number.
- Anthropic is not used in this baseline.
