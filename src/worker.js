import { DurableObject } from "cloudflare:workers";
import { loadTamarackReport } from "./tamarack.js";

const RESORTS = [
  {
    id: "bogus-basin",
    name: "Bogus Basin",
    area: "Boise",
    lat: 43.764,
    lon: -116.104,
    elevationFt: 6150,
    snotel: { triplet: "978:ID:SNTL", name: "Bogus Basin", elevationFt: 6370 },
  },
  {
    id: "brundage",
    name: "Brundage",
    area: "McCall",
    lat: 45.005,
    lon: -116.155,
    elevationFt: 5840,
    snotel: { triplet: "370:ID:SNTL", name: "Brundage Reservoir", elevationFt: 6280 },
  },
  {
    id: "tamarack",
    name: "Tamarack",
    area: "Donnelly",
    lat: 44.671,
    lon: -116.123,
    elevationFt: 4900,
    snotel: { triplet: "1016:ID:SNTL", name: "Long Valley", elevationFt: 4890 },
  },
];

const TZ_NAME = "America/Denver";
const SNAPSHOT_KEY = "latest";
const TAMARACK_REPORT_KEY = "tamarack-report";
const REFRESH_HOURS = [6, 13];
const FAILURE_COOLDOWN_MS = 60_000;
const LOCAL_CLOCK = new Intl.DateTimeFormat("en-US", {
  timeZone: TZ_NAME, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", hourCycle: "h23",
});

function refreshSlot(date) {
  const parts = Object.fromEntries(LOCAL_CLOCK.formatToParts(date).map(({ type, value }) => [type, value]));
  const hour = Number(parts.hour);
  if (hour < REFRESH_HOURS[0]) {
    // Before 6 AM, eight hours back is in the previous day's afternoon/evening slot.
    return refreshSlot(new Date(date.getTime() - 8 * 3_600_000));
  }
  const slot = hour < REFRESH_HOURS[1] ? REFRESH_HOURS[0] : REFRESH_HOURS[1];
  return `${parts.year}-${parts.month}-${parts.day}/${slot}`;
}
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);

function mountainDate(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ_NAME,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = fmt.formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function mountainHour() {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ_NAME,
    hour: "numeric",
    hour12: false,
  });
  return parseInt(fmt.formatToParts(new Date()).find((p) => p.type === "hour").value, 10);
}

async function fetchJson(url, { retry525 = false } = {}) {
  const host = new URL(url).hostname;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "idaho-snow" },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) return res.json();

    const upstreamRay = res.headers.get("CF-Ray");
    console.warn("Weather upstream request failed", { host, status: res.status, upstreamRay, attempt });
    await res.body?.cancel().catch(() => {});
    if (res.status !== 525 || !retry525 || attempt !== 1) {
      throw new Error(`HTTP ${res.status} from ${host}`);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}

function latestNumber(row, code) {
  for (const item of row.data || []) {
    if (item.stationElement?.elementCode !== code) continue;
    const values = item.values || [];
    for (let i = values.length - 1; i >= 0; i--) {
      const value = values[i].value;
      if (typeof value === "number" && value > -900) return value;
    }
  }
  return null;
}

function currentHourIndex(times, currentTime) {
  if (!times || !times.length) return 0;
  const now = currentTime ? new Date(currentTime) : new Date();
  let index = 0;
  for (let i = 0; i < times.length; i++) {
    if (new Date(times[i]) <= now) index = i;
    else break;
  }
  return index;
}

function sumSnowInches(hourly, start, hours) {
  const values = hourly.snowfall || [];
  let totalCm = 0;
  const end = Math.min(start + hours, values.length);
  for (let i = start; i < end; i++) {
    totalCm += parseFloat(values[i] || 0);
  }
  return totalCm / 2.54;
}

function chanceOfSnow(hourly, start, hours) {
  const temps = hourly.temperature_2m || [];
  const probs = hourly.precipitation_probability || [];
  const codes = hourly.weather_code || [];
  const snow = hourly.snowfall || [];
  let maximum = 0;
  const end = Math.min(start + hours, probs.length);
  for (let i = start; i < end; i++) {
    const snowy =
      parseFloat(snow[i] || 0) > 0 ||
      SNOW_CODES.has(codes[i]) ||
      (temps[i] !== undefined ? temps[i] : 99) <= 34;
    if (snowy) maximum = Math.max(maximum, parseInt(probs[i] || 0, 10));
  }
  return maximum;
}

function roundNum(value, digits) {
  if (value === null || value === undefined) return null;
  return Math.round(parseFloat(value) * 10 ** digits) / 10 ** digits;
}

async function buildSnapshot() {
  const latitudes = RESORTS.map((r) => r.lat).join(",");
  const longitudes = RESORTS.map((r) => r.lon).join(",");
  const params = new URLSearchParams({
    latitude: latitudes,
    longitude: longitudes,
    current: "temperature_2m,precipitation_probability,weather_code,snowfall,snow_depth",
    hourly: "temperature_2m,precipitation_probability,snowfall,weather_code",
    daily: "sunrise,sunset",
    temperature_unit: "fahrenheit",
    forecast_days: "4",
    timezone: TZ_NAME,
  });

  const weatherUrl = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const forecasts = await fetchJson(weatherUrl, { retry525: true });
  if (!Array.isArray(forecasts) || forecasts.length !== RESORTS.length ||
      forecasts.some(forecast => !forecast?.current?.time || !forecast?.hourly?.time?.length)) {
    throw new Error("Open-Meteo returned an incomplete forecast");
  }

  const triplets = RESORTS.map((r) => r.snotel.triplet).join(",");
  const snowUrl =
    "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data" +
    `?stationTriplets=${triplets}&elements=SNWD,WTEQ&duration=DAILY` +
    `&beginDate=${mountainDate(-5)}&endDate=${mountainDate(0)}`;

  let snowpack = {};
  try {
    for (const row of await fetchJson(snowUrl)) {
      snowpack[row.stationTriplet] = {
        baseDepthIn: latestNumber(row, "SNWD"),
        snowpackSweIn: latestNumber(row, "WTEQ"),
      };
    }
  } catch (err) {
    console.error("SNOTEL fetch failed:", err);
  }

  const resorts = [];
  for (let i = 0; i < RESORTS.length; i++) {
    const resort = RESORTS[i];
    const forecast = forecasts[i] || {};
    const current = forecast.current || {};
    const hourly = forecast.hourly || {};
    const daily = forecast.daily || {};
    const start = currentHourIndex(hourly.time, current.time);
    const pack = snowpack[resort.snotel.triplet] || {};

    let base = pack.baseDepthIn;
    if (base === null && typeof current.snow_depth === "number") {
      base = Math.round(current.snow_depth * 39.3700787);
    }

    resorts.push({
      id: resort.id,
      name: resort.name,
      area: resort.area,
      elevationFt: resort.elevationFt,
      temperatureF: roundNum(current.temperature_2m, 0),
      chanceOfSnowPct: chanceOfSnow(hourly, start, 24),
      snowfallIn: {
        h24: roundNum(sumSnowInches(hourly, start, 24), 1),
        h48: roundNum(sumSnowInches(hourly, start, 48), 1),
        h72: roundNum(sumSnowInches(hourly, start, 72), 1),
      },
      baseDepthIn: resort.id === "tamarack" ? null : base,
      snowpackSweIn: pack.snowpackSweIn,
      sunrise: (daily.sunrise || [null])[0],
      sunset: (daily.sunset || [null])[0],
      snotel: resort.snotel,
    });
  }

  return {
    updatedAt: new Date().toISOString(),
    timezone: TZ_NAME,
    refreshHours: [6, 13],
    sources: [
      { name: "Open-Meteo", url: "https://open-meteo.com/" },
      { name: "USDA SNOTEL", url: "https://www.nrcs.usda.gov/" },
    ],
    resorts,
  };
}

export class SnapshotStore extends DurableObject {
  pending = null;
  retryAfter = 0;

  getSnapshot() {
    if (!this.pending) {
      this.pending = this.#getOrRefresh().finally(() => { this.pending = null; });
    }
    return this.pending;
  }

  async #getOrRefresh() {
    const slot = refreshSlot(new Date());
    const [snapshot, resortReport] = await Promise.all([
      this.#getWeatherSnapshot(slot),
      this.#getTamarackReport(slot),
    ]);
    if (!snapshot) return null;
    return {
      ...snapshot,
      resorts: snapshot.resorts.map(resort => resort.id === "tamarack" ? {
        ...resort,
        baseDepthIn: null, // Older snapshots may still contain the valley depth.
        resortReport,
      } : resort),
    };
  }

  async #getWeatherSnapshot(slot) {
    const saved = await this.ctx.storage.get(SNAPSHOT_KEY);
    if (saved?.slot === slot) return saved.snapshot;

    if (Date.now() >= this.retryAfter) {
      try {
        const snapshot = await buildSnapshot();
        await this.ctx.storage.put(SNAPSHOT_KEY, { slot, snapshot });
        return snapshot;
      } catch (err) {
        this.retryAfter = Date.now() + FAILURE_COOLDOWN_MS;
        console.error("Snapshot refresh failed:", err);
      }
    }
    return saved ? { ...saved.snapshot, stale: true } : null;
  }

  async #getTamarackReport(slot) {
    const saved = await this.ctx.storage.get(TAMARACK_REPORT_KEY);
    if (saved?.slot === slot) return saved.report;
    // Cache attempts as well as successes so visitor traffic cannot hammer the resort site.
    const report = await loadTamarackReport(saved?.report);
    await this.ctx.storage.put(TAMARACK_REPORT_KEY, { slot, report });
    return report;
  }
}

function snapshotStore(env) {
  return env.SNAPSHOTS.getByName("idaho-snow");
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/snapshot") {
      try {
        const snapshot = await snapshotStore(env).getSnapshot();
        if (snapshot) return jsonResponse(snapshot);
      } catch (err) {
        console.error("Snapshot storage unavailable:", err);
      }
      return jsonResponse({ error: "Weather data temporarily unavailable." }, 503);
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env) {
    if (!REFRESH_HOURS.includes(mountainHour())) return;
    await snapshotStore(env).getSnapshot();
  },
};
