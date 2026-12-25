import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const get = path => exports.default.fetch(`https://example.com${path}`);
const levels = new Set(["easy", "intermediate", "advanced", "expert", "freeride"]);

it.each([
  ["bogus-basin", ["Bitterroot", "Coach", "Deer Point Express", "Morning Star Express", "Pine Creek Express", "Showcase", "Superior Express"]],
  ["brundage", ["Bear Chair", "Bluebird Express", "Centennial Express", "Easy Street", "Lakeview Lift"]],
  ["tamarack", ["Buttercup Chair", "Discovery Chair", "Summit Express", "Tamarack Express", "Wildwood Express"]],
])("serves %s map data that matches its terrain grid", async (id, chairs) => {
  const [metaResponse, terrainResponse] = await Promise.all([get(`/map/${id}.json`), get(`/map/${id}.bin`)]);
  expect(metaResponse.status).toBe(200);
  expect(terrainResponse.status).toBe(200);
  const map = await metaResponse.json();
  // Each cell is a 16-bit height plus one byte each for trees, night lighting and water.
  expect((await terrainResponse.arrayBuffer()).byteLength).toBe(map.cols * map.rows * 5);
  expect(map.lifts.filter(lift => lift.kind === "chair").map(lift => lift.name).sort()).toEqual(chairs);
  expect(map.runs.length).toBeGreaterThan(80);
  expect(map.runs.every(run => levels.has(run.level) && run.lines.length + run.areas.length > 0)).toBe(true);
});
