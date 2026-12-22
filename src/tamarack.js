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
  function reading(label, required = true) {
    const matches = rows.filter(row => row.label.trim() === label);
    const value = matches.length === 1 && /^(\d{1,3}(?:\.\d+)?)\s*(?:["”″]|&quot;|&#34;|&#8243;|&Prime;|in\.?)$/i.exec(matches[0].value.trim());
    if (!value && required) throw new Error(`Missing or invalid ${label}`);
    return value ? Number(value[1]) : null;
  }
  return {
    summitDepthIn: reading("Summit Base Depth"),
    midDepthIn: reading("Mid Base Depth"),
    snowfall24hIn: { summit: reading("24 HRS Summit", false), mid: reading("24 HRS Mid", false) },
    reportedAt,
    stale: false,
  };
}
