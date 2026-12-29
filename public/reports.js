const STAKE_IN = 12; // Height of the snow stake. Deeper forecasts bury it.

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

// A marked stake like the ones resorts point a webcam at, with snow up to the forecast.
function stake(hours, inches) {
  const known = Number.isFinite(inches);
  const y = depth => 132 - depth * 9;
  const marks = Array.from({ length: STAKE_IN - 1 }, (_, i) => i + 1).map(inch => inch % 3
    ? `<path class="tick" d="M37 ${y(inch)}h7"/>`
    : `<path class="tick" d="M37 ${y(inch)}h11"/><text x="61" y="${y(inch) - 1}">${inch}</text>`).join("");
  // Past the top of the stake, the snow stops just above it.
  const level = known ? y(Math.min(inches, STAKE_IN + 0.8)) : 0;
  return `
    <div class="stake${known ? "" : " is-unknown"}">
      <dd>
        <svg viewBox="0 0 100 146" aria-hidden="true">
          <rect class="sky" width="100" height="150"/>
          <path class="ground" d="M0 132H100V150H0Z"/>
          <rect class="board" x="37" y="${y(STAKE_IN)}" width="26" height="${STAKE_IN * 9 + 4}"/>
          <rect class="cap" x="37" y="${y(STAKE_IN)}" width="26" height="5"/>
          ${marks}
          ${inches > 0 ? `<path class="snow" d="M0 ${level + 2}Q20 ${level - 2} 37 ${level}H63Q82 ${level + 1} 100 ${level - 2}V150H0Z"/><path class="drift" d="M0 ${level + 16}Q30 ${level + 5} 58 ${level + 13}T100 ${level + 11}V150H0Z"/>` : ""}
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
        <dl class="frieze">${[24, 48, 72].map(hours => stake(hours, resort.snowfallIn?.[`h${hours}`])).join('<i aria-hidden="true"></i>')}</dl>
        <dl>${row("Chance of snow, next 24 hours", Number.isFinite(chance) ? `${chance}%` : "—")}</dl>
        <p class="note">Each stake is ${STAKE_IN}″ tall. More snow than that buries it.</p>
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
