const STAKE_IN = 12; // Top mark on the snow stake. Deeper forecasts fill it completely.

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

// A snow stake drawn as a leaded-glass window, after Frank Lloyd Wright. One pane up the middle is one inch.
const stakeY = inches => 142 - inches * 9;
const stakeInches = Array.from({ length: STAKE_IN }, (_, i) => i + 1);
const stakeLabels = stakeInches.filter(inch => inch % 3 === 0);

// Shared by every stake: the dark glass, the snow-filled glass, and the colored squares and leading over both.
const stakeDefs = `
  <svg class="stake-defs" width="0" height="0" aria-hidden="true">
    <linearGradient id="stake-dark" x2="0" y2="1"><stop offset="0" stop-color="#4b3f27"/><stop offset=".55" stop-color="#3a3423"/><stop offset="1" stop-color="#262a24"/></linearGradient>
    <linearGradient id="stake-amber" x2="0" y2="1"><stop offset="0" stop-color="#9a6420"/><stop offset="1" stop-color="#5c3a16"/></linearGradient>
    <linearGradient id="stake-opal" x2=".5" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset=".5" stop-color="#ece2d2"/><stop offset="1" stop-color="#cdbda8"/></linearGradient>
    <symbol id="stake-empty" viewBox="0 0 92 160">
      <path fill="url(#stake-dark)" d="M3 8H65V150H3Z"/>
      <path fill="url(#stake-amber)" d="M3 8H24V34L13.5 48L3 34ZM65 8H44V34L54.5 48L65 34Z"/>
      <path fill="#d9a04a" opacity=".16" d="${stakeInches.filter(inch => inch % 2).map(inch => `M24 ${stakeY(inch)}h20v9h-20Z`).join("")}"/>
    </symbol>
    <symbol id="stake-full" viewBox="0 0 92 160">
      <path fill="url(#stake-opal)" d="M3 8H65V150H3Z"/>
      <path fill="#a8967c" opacity=".26" d="M8 40.7L13.5 48V150H8ZM54.5 48L60 40.7V150H54.5Z${stakeInches.filter(inch => inch % 2).map(inch => `M24 ${stakeY(inch)}h20v9h-20Z`).join("")}"/>
    </symbol>
    <symbol id="stake-lead" viewBox="0 0 92 160">
      <path fill="#b5301c" d="${stakeLabels.map(inch => `M24 ${stakeY(inch)}h5v9h-5Z`).join("")}"/>
      <path fill="#d18a28" d="${stakeLabels.map(inch => `M39 ${stakeY(inch)}h5v9h-5Z`).join("")}"/>
      <path fill="none" stroke="#0f0a07" stroke-width="1.1" d="M24 8V150M44 8V150M8 41V150M13.5 28V150M19 41V150M49 41V150M54.5 28V150M60 41V150M3 34L13.5 48L24 34M44 34L54.5 48L65 34M3 24L13.5 38L24 24M44 24L54.5 38L65 24M3 14L13.5 28L24 14M44 14L54.5 28L65 14M3 142H65${stakeInches.map(inch => `M24 ${stakeY(inch)}H44`).join("")}${stakeLabels.map(inch => `M29 ${stakeY(inch)}v9M39 ${stakeY(inch)}v9`).join("")}"/>
      <path fill="none" stroke="#0f0a07" stroke-width="2.4" d="M3 8H65V150H3Z"/>
      <path fill="none" stroke="#9a7350" stroke-width=".9" d="M1.4 6.4H66.6V151.6H1.4Z"/>
    </symbol>
  </svg>`;

function stake(hours, inches) {
  const known = Number.isFinite(inches);
  const level = inches > STAKE_IN ? 8 : stakeY(inches);
  const whole = 'width="92" height="160"';
  return `
    <div class="stake${known ? "" : " is-unknown"}">
      <dd>
        <svg viewBox="-23 5 114 148" aria-hidden="true">
          <use href="#stake-empty" ${whole}/>
          ${inches > 0 ? `<svg y="${level}" width="92" height="${160 - level}" viewBox="0 ${level} 92 ${160 - level}"><use href="#stake-full" ${whole}/></svg>` : ""}
          <use href="#stake-lead" ${whole}/>
          ${inches > 0 && inches <= STAKE_IN ? `<path class="level" d="M0 ${level}H68"/>` : ""}
          ${stakeLabels.map(inch => `<path class="leader" d="M68 ${stakeY(inch)}h5"/><text x="76" y="${stakeY(inch) + 4}">${inch}</text>`).join("")}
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
        <dl class="frieze">${[24, 48, 72].map(hours => stake(hours, resort.snowfallIn?.[`h${hours}`])).join("")}</dl>
        <dl>${row("Chance of snow, next 24 hours", Number.isFinite(chance) ? `${chance}%` : "—")}</dl>
        <p class="note">White glass shows the snow, up to ${STAKE_IN}″. A bigger storm fills the whole window.</p>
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
    grid.innerHTML = stakeDefs + data.resorts.map(renderResort).join("");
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
