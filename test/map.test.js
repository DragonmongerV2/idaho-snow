import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const get = path => exports.default.fetch(`https://example.com${path}`);

it("serves Bogus Basin map data that matches its terrain grid", async () => {
  const [metaResponse, terrainResponse] = await Promise.all([get("/map/bogus-basin.json"), get("/map/bogus-basin.bin")]);
  expect(metaResponse.status).toBe(200);
  expect(terrainResponse.status).toBe(200);
  const map = await metaResponse.json();
  // Each cell is a 16-bit height plus one byte each for trees and night lighting.
  expect((await terrainResponse.arrayBuffer()).byteLength).toBe(map.cols * map.rows * 4);
  expect(map.lifts.filter(lift => lift.kind === "chair").map(lift => lift.number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  const levels = new Set(["easy", "intermediate", "advanced", "expert", "park"]);
  expect(map.runs.length).toBeGreaterThan(100);
  expect(map.runs.every(run => levels.has(run.level) && run.lines.length + run.areas.length > 0)).toBe(true);
});
