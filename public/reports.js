const PORTHOLE_FULL_IN = 12; // Forecast snowfall that fills a porthole.

function formatIn(value) {
  return Number.isFinite(value) ? `${value}″` : "—";
}

function formatTemp(value) {
  if (!Number.isFinite(value)) return "—";
  return `${Math.round(value)}°F`;
}

function formatTime(value) {
  if (!value) return "—";
  const d = new Date(value);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

const resortReports = {
  "bogus-basin": {
    url: "https://bogusbasin.org/your-mountain/conditions-webcams/#snow-totals-1",
    source: "Bogus Basin snow totals",
    depths: [["Summit", "summitDepthIn"]],
    snowfall: [["Summit", "summit"]],
  },
  brundage: {
    url: "https://brundage.com/on-the-mountain/snow-report/",
    source: "Brundage snow report",
    depths: [["Base", "baseDepthIn"], ["Lakeview", "lakeviewDepthIn"], ["Summit", "summitDepthIn"]],
    snowfall: [["Base", "base"], ["Lakeview", "lakeview"]],
  },
  tamarack: {
    url: "https://tamarackidaho.com/the-mountain/snow-report",
    source: "Tamarack Resort snow report",
    depths: [["Summit", "summitDepthIn"], ["Mid-mountain", "midDepthIn"]],
    snowfall: [["Summit", "summit"], ["Mid-mountain", "mid"]],
  },
};

// The mountain on the 3D map, with the readings shown beside its name.
const heroReadings = {
  "bogus-basin": { depth: "summitDepthIn", snowfall: ["Last 24 hours", "summit"] },
  brundage: { depth: "summitDepthIn", snowfall: ["Last 24 hours, Lakeview", "lakeview"] },
  tamarack: { depth: "summitDepthIn", snowfall: ["Last 24 hours", "summit"] },
};
const resortButtons = document.querySelectorAll(".mountains [data-resort]");
let snapshot = null;

function showResort(id) {
  document.documentElement.dataset.resort = id;
  for (const button of resortButtons) {
    const current = button.dataset.resort === id;
    button.setAttribute("aria-pressed", current);
    if (current) document.getElementById("hero-title").textContent = button.textContent;
  }
  renderHero(snapshot?.resorts.find(resort => resort.id === id));
  dispatchEvent(new CustomEvent("resortchange", { detail: id }));
}

function reportNote(report) {
  if (!report) return "Resort readings unavailable";
  const stale = report.stale ? "Stale · " : "";
  if (typeof report.reportedAt === "string" && /^[a-z0-9 :,]+$/i.test(report.reportedAt)) {
    return stale + (report.stale ? "Last available report: " : "Reported: ") + report.reportedAt + " MT";
  }
  if (typeof report.checkedAt === "string" && Number.isFinite(Date.parse(report.checkedAt))) {
    const checked = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Denver", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short",
    }).format(new Date(report.checkedAt));
    return stale + "Last checked: " + checked;
  }
  return stale.trim();
}

function row(label, value) {
  return `<div class="row"><dt>${label}</dt><dd>${value}</dd></div>`;
}

function renderResortReport({ id, resortReport: report }) {
  const config = resortReports[id];
  if (!config || !Object.hasOwn(resortReports, id)) return "";
  const depths = config.depths.map(([label, key]) => `<div><dd>${formatIn(report?.[key])}</dd><dt>${label}</dt></div>`).join("");
  const snowfall = config.snowfall.map(([label, key]) => row(label, formatIn(report?.snowfall24hIn?.[key]))).join("");
  return `
    <section class="depth">
      <h4>Snow depth</h4>
      <dl class="big">${depths}</dl>
      <h4>Resort-reported snowfall, last 24 hours</h4>
      <dl>${snowfall}</dl>
      <p class="note${report?.stale ? " stale" : ""}"><a href="${config.url}">${config.source}</a> · ${reportNote(report)}</p>
    </section>
  `;
}

// A round window that fills with light as the forecast grows.
function porthole(id, hours, inches) {
  const fill = Number.isFinite(inches) ? Math.min(inches / PORTHOLE_FULL_IN, 1) : 0;
  const level = 92 - fill * 84;
  return `
    <div class="porthole">
      <dd>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <clipPath id="${id}-${hours}"><circle cx="50" cy="50" r="42"/></clipPath>
          <circle class="glass" cx="50" cy="50" r="42"/>
          ${fill ? `<path class="fill" clip-path="url(#${id}-${hours})" d="M0 ${level}Q25 ${level - 5} 50 ${level}T100 ${level}V100H0Z"/>` : ""}
          <circle class="rim" cx="50" cy="50" r="45"/>
        </svg>
        <span>${formatIn(inches)}</span>
      </dd>
      <dt>Next ${hours} hours</dt>
    </div>
  `;
}

function renderResort(resort) {
  const chance = resort.chanceOfSnowPct;
  return `
    <article class="resort" id="${resort.id}">
      <header>
        <h3>${resort.name}</h3>
        <p>${resort.area}<br>${resort.elevationFt.toLocaleString()} ft</p>
        <button type="button" data-resort="${resort.id}">View in 3D</button>
      </header>
      ${renderResortReport(resort)}
      <section class="forecast">
        <h4>Forecast snowfall</h4>
        <dl class="frieze">${[24, 48, 72].map(hours => porthole(resort.id, hours, resort.snowfallIn?.[`h${hours}`])).join('<i aria-hidden="true"></i>')}</dl>
        <dl>${row("Chance of snow, next 24 hours", Number.isFinite(chance) ? `${chance}%` : "—")}</dl>
        <p class="note">A window is full at ${PORTHOLE_FULL_IN}″.</p>
      </section>
      <section class="conditions">
        <h4>Conditions</h4>
        <dl>
          ${row("Temperature", formatTemp(resort.temperatureF))}
          ${row("Sunrise", formatTime(resort.sunrise))}
          ${row("Sunset", formatTime(resort.sunset))}
          ${row("Snow water equivalent", formatIn(resort.snowpackSweIn))}
        </dl>
        <p class="note">Measured at ${resort.snotel.name} SNOTEL station. This is water held in the snowpack, not snow depth.</p>
      </section>
    </article>
  `;
}

function renderHero(resort) {
  const now = document.getElementById("hero-now");
  if (!resort) return now.replaceChildren();
  const report = resort.resortReport;
  const { depth, snowfall: [label, key] } = heroReadings[resort.id];
  now.innerHTML = [
    ["Summit depth", formatIn(report?.[depth])],
    [`${label}${report?.stale ? " (stale)" : ""}`, formatIn(report?.snowfall24hIn?.[key])],
    ["Temperature", formatTemp(resort.temperatureF)],
  ].map(([label, value]) => `<div><dd>${value}</dd><dt>${label}</dt></div>`).join("");
}

async function load() {
  const grid = document.getElementById("grid");
  const updated = document.getElementById("updated");
  const footer = document.getElementById("footer");
  try {
    const res = await fetch("/api/snapshot");
    if (res.status === 503) throw new Error("Weather data temporarily unavailable. Please try again shortly.");
    if (!res.ok) throw new Error(`Unable to load snapshot (HTTP ${res.status}).`);
    const data = await res.json();
    grid.innerHTML = data.resorts.map(renderResort).join("");
    snapshot = data;
    renderHero(data.resorts.find(resort => resort.id === document.documentElement.dataset.resort));
    const timestamp = new Date(data.updatedAt).toLocaleString(undefined, { timeZone: data.timezone, dateStyle: "medium", timeStyle: "short" });
    updated.textContent = `${data.stale ? "Showing last available data. " : ""}Updated ${timestamp} Mountain Time`;
    const links = data.sources.map(s => `<a href="${s.url}" target="_blank" rel="noopener">${s.name}</a>`).join(" · ");
    footer.innerHTML = `Snow and weather: ${links}`;
    // The sections did not exist when the browser first looked for the link target.
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch (err) {
    const error = document.createElement("p");
    error.className = "error";
    error.textContent = err.message;
    grid.replaceChildren(error);
    updated.textContent = "";
    footer.textContent = "";
  }
}

document.addEventListener("click", e => {
  const id = e.target.closest("[data-resort]:is(button)")?.dataset.resort;
  if (!id) return;
  showResort(id);
  // Keep the choice in the address so it can be shared or reloaded.
  history.replaceState(null, "", id === "bogus-basin" ? "/" : `/?mountain=${id}`);
  document.querySelector(".hero").scrollIntoView();
});

const requested = new URLSearchParams(location.search).get("mountain");
showResort(Object.hasOwn(resortReports, requested) ? requested : "bogus-basin");
load();
