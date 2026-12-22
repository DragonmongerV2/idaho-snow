import { expect, it, vi } from "vitest";
import { loadResortReport, parseBogusBasinReport, parseBrundageReport } from "../src/resort-reports.js";
import { parseTamarackReport } from "../src/tamarack.js";
import { bogus, brundage, tamarack } from "./fixtures.js";

it.each([
  ["Bogus Basin", parseBogusBasinReport, bogus(0, undefined, 0), { summitDepthIn: 0, snowfall24hIn: { summit: 0 }, reportedAt: "December 22nd, 5:17 AM" }],
  ["Brundage", parseBrundageReport, brundage(0), { baseDepthIn: 0, lakeviewDepthIn: 42, summitDepthIn: 40, snowfall24hIn: { base: 0, lakeview: 3 }, checkedAt: "2026-12-22T20:00:00.000Z" }],
  ["Tamarack", parseTamarackReport, tamarack(0), { summitDepthIn: 34, midDepthIn: 0, snowfall24hIn: { summit: 0, mid: 1 }, reportedAt: "22 Dec 2026 at 6:40 AM" }],
])("parses %s's depth and 24-hour snowfall, preserving zero", async (_, parse, html, fields) => {
  expect(await parse(new Response(html), "2026-12-22T20:00:00.000Z")).toEqual({ ...fields, stale: false });
});

it.each([
  ["bogus-basin", bogus(18, "not a timestamp")],
  ["brundage", brundage("—")],
  ["tamarack", tamarack("—")],
])("rejects malformed %s reports instead of treating missing data as zero", async (id, html) => {
  const fetchPage = vi.fn(async () => new Response(html));
  expect(await loadResortReport(id, null, fetchPage)).toBeNull();
  expect(fetchPage).toHaveBeenCalledTimes(1);
});

it("does not parse even a successful HTTP response when Cloudflare marks it as a challenge", async () => {
  const previous = { summitDepthIn: 0, reportedAt: "December 22nd, 5:17 AM", stale: false };
  const fetchPage = vi.fn(async () => new Response(bogus(), { headers: { "cf-mitigated": "challenge" } }));
  expect(await loadResortReport("bogus-basin", previous, fetchPage)).toEqual({ ...previous, stale: true });
  expect(fetchPage).toHaveBeenCalledTimes(1);
});

it.each([
  ["Bogus Basin", parseBogusBasinReport, bogus().replace("24H</dt>", "Overnight</dt>"), { summitDepthIn: 18, snowfall24hIn: { summit: null } }],
  ["Brundage", parseBrundageReport, brundage().replace("24 Hours: 0&#8243;", "24 Hours: —"), { baseDepthIn: 28, snowfall24hIn: { base: null, lakeview: 3 } }],
  ["Tamarack", parseTamarackReport, tamarack().replace("24 HRS Summit", "48 HRS Summit"), { summitDepthIn: 34, snowfall24hIn: { summit: null, mid: 1 } }],
])("keeps %s depths when the 24-hour number is missing or invalid", async (_, parse, html, fields) => {
  expect(await parse(new Response(html))).toMatchObject({ ...fields, stale: false });
});
