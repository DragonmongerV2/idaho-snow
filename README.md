# Idaho Snow

Public dashboard for **Bogus Basin**, **Brundage**, and **Tamarack**. It shows current temperature, chance of snow, 24/48/72-hour snowfall, base depth, snowpack, and sunrise/sunset.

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
