import { env, exports } from "cloudflare:workers";
import { abortAllDurableObjects, reset, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker.js";
import { bogus, brundage, tamarack } from "./fixtures.js";

const morning = "2026-12-22T13:00:00Z"; // 6 AM MST
const afternoon = "2026-12-22T20:00:00Z"; // 1 PM MST
const store = () => env.SNAPSHOTS.getByName("idaho-snow");
const snapshot = () => exports.default.fetch("https://example.com/api/snapshot");
const forecast = { current: { time: "2026-12-22T06:00", temperature_2m: 14 }, hourly: { time: ["2026-12-22T06:00"], snowfall: [0] } };
const wteqZero = [{ stationTriplet: "1016:ID:SNTL", data: [{ stationElement: { elementCode: "WTEQ" }, values: [{ value: 0 }] }] }];
const fixtures = {
  "api.open-meteo.com": () => Response.json(Array(3).fill(forecast)),
  "wcc.sc.egov.usda.gov": () => Response.json(wteqZero),
  "bogusbasin.org": () => new Response(bogus()),
  "brundage.com": () => new Response(brundage()),
  "tamarackidaho.com": () => new Response(tamarack()),
};
const resorts = ["bogusbasin.org", "brundage.com", "tamarackidaho.com"];

function mockUpstreams(overrides = {}) {
  const fetchMock = vi.fn(async (url, options) => {
    const host = new URL(url).hostname;
    const respond = overrides[host] ?? fixtures[host];
    if (!respond) throw new Error(`Unexpected upstream: ${host}`);
    return respond(url, options);
  });
  vi.stubGlobal("fetch", fetchMock);
  return host => fetchMock.mock.calls.filter(([url]) => new URL(url).hostname === host).length;
}

async function getSnapshot() {
  const response = await snapshot();
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(morning));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await reset();
});

it("shares concurrent requests and keeps successful reports in storage across an instance restart", async () => {
  const attempts = mockUpstreams();
  const [first, second] = await Promise.all([getSnapshot(), getSnapshot()]);
  expect(first).toEqual(second);
  expect(first.resorts.map(r => r.resortReport.summitDepthIn)).toEqual([18, 40, 34]);
  expect(first.resorts.map(r => r.resortReport.snowfall24hIn)).toEqual([{ summit: 2 }, { base: 0, lakeview: 3 }, { summit: 0, mid: 1 }]);
  expect(first.resorts.map(r => r.snowpackSweIn)).toEqual([null, null, 0]);
  expect(first.resorts.every(r => r.baseDepthIn === null && r.snowfallIn.h24 === 0)).toBe(true);
  await abortAllDurableObjects();
  expect(await getSnapshot()).toEqual(first);
  expect(resorts.map(attempts)).toEqual([1, 1, 1]);
  expect(attempts("api.open-meteo.com")).toBe(1);
});

it("stores both unavailable and stale failures, then retries each resort next slot", async () => {
  let offline = true;
  const attempts = mockUpstreams({
    "bogusbasin.org": () => offline ? new Response(null, { status: 503 }) : new Response(bogus(0)),
    "tamarackidaho.com": () => offline ? new Response(tamarack("—")) : new Response(tamarack()),
  });
  const previous = { summitDepthIn: 30, midDepthIn: 21, snowfall24hIn: { summit: 4, mid: 0 }, reportedAt: "21 Dec 2026 at 1:00 PM", stale: false };
  await runInDurableObject(store(), async (_, state) => {
    await state.storage.put("tamarack-report", { slot: "2026-12-21/13", report: previous });
  });
  const first = await getSnapshot();
  expect(first.resorts[0].resortReport).toBeNull();
  expect(first.resorts[1].resortReport).toMatchObject({ summitDepthIn: 40, stale: false });
  expect(first.resorts[2].resortReport).toEqual({ ...previous, stale: true });
  expect(first.stale).toBeUndefined();
  await abortAllDurableObjects();
  offline = false;
  expect(await getSnapshot()).toEqual(first);
  expect(resorts.map(attempts)).toEqual([1, 1, 1]);
  vi.setSystemTime(new Date(afternoon));
  const next = await getSnapshot();
  expect(next.resorts[0].resortReport).toMatchObject({ summitDepthIn: 0, stale: false });
  expect(next.resorts[2].resortReport).toMatchObject({ summitDepthIn: 34, stale: false });
  expect(resorts.map(attempts)).toEqual([2, 2, 2]);
});

it("serves fresh resort depths even with stale weather and old cached depth fields", async () => {
  const attempts = mockUpstreams({ "api.open-meteo.com": () => new Response(null, { status: 503 }) });
  const updatedAt = "2026-12-21T20:00:00.000Z";
  await runInDurableObject(store(), async (_, state) => {
    await state.storage.put("latest", { slot: "2026-12-21/13", snapshot: {
      updatedAt, resorts: [{ id: "bogus-basin", baseDepthIn: 99 }],
    } });
  });
  const data = await getSnapshot();
  expect(data).toMatchObject({ updatedAt, stale: true, resorts: [{
    baseDepthIn: null, snowpackSweIn: null, resortReport: { summitDepthIn: 18, stale: false },
  }] });
  expect(await getSnapshot()).toEqual(data);
  expect(attempts("api.open-meteo.com")).toBe(1);
  expect(resorts.map(attempts)).toEqual([1, 1, 1]);
});

it("returns 503 when the forecast fails and no weather snapshot has been saved", async () => {
  mockUpstreams({ "api.open-meteo.com": () => new Response(null, { status: 503 }) });
  const response = await snapshot();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "Weather data temporarily unavailable." });
});

it.each([
  ["winter", "2026-12-22", 13, 20],
  ["summer", "2026-07-22", 12, 19],
])("refreshes at 6 AM and 1 PM Mountain Time in %s, not before", async (_, day, am, pm) => {
  const attempts = mockUpstreams();
  const at = (hour, minute) => vi.setSystemTime(new Date(`${day}T${hour}:${minute}:00Z`));
  const tick = () => worker.scheduled({}, env);
  const counts = () => resorts.map(attempts);
  at(am - 1, "59");
  await tick();
  expect(counts()).toEqual([0, 0, 0]);
  await getSnapshot(); // Before 6 AM, visitors use the previous day's afternoon slot.
  at(am, "00");
  await tick();
  expect(counts()).toEqual([2, 2, 2]);
  at(pm - 1, "59");
  await tick();
  await getSnapshot();
  expect(counts()).toEqual([2, 2, 2]);
  at(pm, "00");
  await tick();
  await getSnapshot();
  expect(counts()).toEqual([3, 3, 3]);
});
