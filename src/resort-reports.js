import { parseTamarackReport, TAMARACK_REPORT_URL } from "./tamarack.js";

const number = /^(\d{1,3}(?:\.\d+)?)$/;
const inches = /^(\d{1,3}(?:\.\d+)?)\s*(?:["”″]|&quot;|&#34;|&#8243;|&Prime;|in\.?)$/i;

function findReading(rows, label, pattern, required = true) {
  const matches = rows.filter(row => row.label.trim().toLowerCase() === label.toLowerCase());
  const value = matches.length === 1 && pattern.exec(matches[0].value.trim());
  if (!value && required) throw new Error(`Missing or invalid ${label} depth`);
  return value ? Number(value[1]) : null;
}

export async function parseBogusBasinReport(response) {
  const block = ".site-post-snowzone-blocks-snow-totals";
  const row = `${block} > dl > div`;
  const rows = [];
  const timestamps = [];
  const date = `${block} > .last-updated > .date`;
  const page = new HTMLRewriter()
    .on(row, { element() { rows.push({ label: "", value: "" }); } })
    .on(`${row} > dt`, { text(chunk) { rows.at(-1).label += chunk.text; } })
    .on(`${row} > dd > .value`, { text(chunk) { rows.at(-1).value += chunk.text; } })
    .on(date, {
      element() { timestamps.push(""); },
      text(chunk) { timestamps[timestamps.length - 1] += chunk.text; },
    }).transform(response);
  await page.body.pipeTo(new WritableStream());
  const reportedAt = timestamps.length === 1 ? timestamps[0].trim().replace(/\s+/g, " ") : "";
  if (!/^(?:January|February|March|April|May|June|July|August|September|October|November|December) (?:[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?, (?:0?[1-9]|1[0-2]):[0-5]\d [AP]M$/i.test(reportedAt)) {
    throw new Error("Bogus Basin snow totals update time missing or unrecognized");
  }
  return {
    summitDepthIn: findReading(rows, "Total Depth", number),
    snowfall24hIn: { summit: findReading(rows, "24H", number, false) },
    reportedAt,
    stale: false,
  };
}

export async function parseBrundageReport(response, checkedAt = new Date().toISOString()) {
  const row = ".weather-conditions-snow-depths > ul > li";
  const rows = [];
  const spans = [];
  const locations = [];
  // Brundage publishes 24-hour totals by location separately from its depth panel.
  const location = ".weather-box-winter-locations > div";
  const recent = `${location} > ul > li`;
  const page = new HTMLRewriter()
    .on(location, { element() { locations.push({ name: "", totals: [] }); } })
    .on(`${location} > div`, { text(chunk) { locations.at(-1).name += chunk.text; } })
    .on(recent, {
      element() { locations.at(-1).totals.push(""); },
      text(chunk) {
        const totals = locations.at(-1).totals;
        totals[totals.length - 1] += chunk.text;
      },
    })
    .on(row, { element() { spans.push([]); } })
    .on(`${row} > span`, {
      element() { spans.at(-1).push(""); },
      text(chunk) { const cells = spans.at(-1); cells[cells.length - 1] += chunk.text; },
    }).transform(response);
  await page.body.pipeTo(new WritableStream());
  for (const [label, , value] of spans.filter(cells => cells.length === 3)) rows.push({ label, value });
  function snowfallAt(name) {
    const matches = locations.filter(loc => loc.name.trim().split(/\s*\(/, 1)[0].toLowerCase() === name);
    if (matches.length !== 1) return null;
    const values = matches[0].totals.flatMap(total => {
      const match = /^24\s+hours\s*:\s*(.*)$/i.exec(total.trim());
      return match ? [{ label: "24 Hours", value: match[1] }] : [];
    });
    return findReading(values, "24 Hours", inches, false);
  }
  // The depth panel has no reported time. Don't use the trail or page edit timestamp.
  return {
    baseDepthIn: findReading(rows, "Base", inches),
    lakeviewDepthIn: findReading(rows, "Lakeview", inches),
    summitDepthIn: findReading(rows, "Summit", inches),
    snowfall24hIn: { base: snowfallAt("base"), lakeview: snowfallAt("lakeview") },
    checkedAt,
    stale: false,
  };
}

const REPORTS = {
  "bogus-basin": ["https://bogusbasin.org/your-mountain/conditions-webcams/", parseBogusBasinReport],
  brundage: ["https://brundage.com/on-the-mountain/snow-report/", parseBrundageReport],
  tamarack: [TAMARACK_REPORT_URL, parseTamarackReport],
};

export async function loadResortReport(id, previous, fetchPage = fetch) {
  const [url, parse] = REPORTS[id];
  try {
    const response = await fetchPage(url, {
      headers: { Accept: "text/html", "User-Agent": "idaho-snow" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok || response.headers.get("cf-mitigated") === "challenge") {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Resort report unavailable (HTTP ${response.status})`);
    }
    return await parse(response);
  } catch (err) {
    console.warn(`${id} snow report refresh failed:`, err.message);
    return previous ? { ...previous, stale: true } : null;
  }
}
