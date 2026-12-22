import { expect, it, vi } from "vitest";
import { loadResortReport, parseBogusBasinReport, parseBrundageReport } from "../src/resort-reports.js";
import { parseTamarackReport } from "../src/tamarack.js";
import { bogus, brundage, tamarack } from "./fixtures.js";

it.each([
  ["Bogus Basin", parseBogusBasinReport, bogus(0), { summitDepthIn: 0, reportedAt: "December 22nd, 5:17 AM" }],
  ["Brundage", parseBrundageReport, brundage(0), { baseDepthIn: 0, lakeviewDepthIn: 42, summitDepthIn: 40, checkedAt: "2026-12-22T20:00:00.000Z" }],
  ["Tamarack", parseTamarackReport, tamarack(0), { summitDepthIn: 34, midDepthIn: 0, reportedAt: "22 Dec 2026 at 6:40 AM" }],
])("parses %s's depth panel and preserves zero", async (_, parse, html, fields) => {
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
