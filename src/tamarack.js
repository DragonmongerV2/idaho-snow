export const TAMARACK_REPORT_URL = "https://tamarackidaho.com/the-mountain/snow-report";

export async function parseTamarackReport(response) {
  let reportedAt = "";
  const rows = [];
  const stat = ".sr-summary__inner .sr-stats--snow .sr-stat";
  const page = new HTMLRewriter()
    .on(".sr-summary__card .sr-summary__updated", { text(chunk) { reportedAt += chunk.text; } })
    .on(stat, { element() { rows.push({ label: "", value: "" }); } })
    .on(`${stat} .sr-stat__label`, { text(chunk) { rows.at(-1).label += chunk.text; } })
    .on(`${stat} .sr-stat__value`, { text(chunk) { rows.at(-1).value += chunk.text; } })
    .transform(response);
  // Consume the stream to run the handlers without buffering the rewritten HTML.
  await page.body.pipeTo(new WritableStream());
  reportedAt = reportedAt.trim().replace(/^Last update:\s*/i, "").replace(/\s+/g, " ");
  // Keep the resort's local time as published. Accept only plain date/time text.
  if (!/^(?:0?[1-9]|[12]\d|3[01]) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} at (?:0?[1-9]|1[0-2]):[0-5]\d [AP]M$/i.test(reportedAt)) {
    throw new Error("Resort report update time missing or unrecognized");
  }
  function depth(label) {
    const matches = rows.filter(row => row.label.trim() === label);
    const value = matches.length === 1 && /^(\d{1,3}(?:\.\d)?)\s*(?:["”″]|&quot;|&#34;|&Prime;|in\.?)$/i.exec(matches[0].value.trim());
    if (!value) throw new Error(`Missing or invalid ${label}`);
    return Number(value[1]);
  }
  return { summitDepthIn: depth("Summit Base Depth"), midDepthIn: depth("Mid Base Depth"), reportedAt, stale: false };
}

async function fetchTamarackReport() {
  const response = await fetch(TAMARACK_REPORT_URL, {
    headers: { Accept: "text/html", "User-Agent": "idaho-snow" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok || response.headers.get("cf-mitigated") === "challenge") {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Resort report unavailable (HTTP ${response.status})`);
  }
  return parseTamarackReport(response);
}

export async function loadTamarackReport(previous, fetchReport = fetchTamarackReport) {
  try {
    return await fetchReport();
  } catch (err) {
    console.warn("Tamarack snow report refresh failed:", err.message);
    return previous ? { ...previous, stale: true } : null;
  }
}
