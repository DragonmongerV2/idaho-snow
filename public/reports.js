const STAKE_IN = 12; // Top mark on the snow stake. Deeper forecasts bury it.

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

// Shared by every stake: cast metal, wind-packed snow lit from the upper left, and a fade into the dark.
const stakeDefs = `
  <svg class="stake-defs" width="0" height="0" aria-hidden="true">
    <linearGradient id="stake-metal">
      <stop offset="0" stop-color="#17181a"/><stop offset=".14" stop-color="#85888c"/><stop offset=".3" stop-color="#f2f4f5"/>
      <stop offset=".42" stop-color="#a4a7ab"/><stop offset=".68" stop-color="#3c3e41"/><stop offset=".88" stop-color="#9da0a4"/><stop offset="1" stop-color="#1d1e20"/>
    </linearGradient>
    <linearGradient id="stake-lens" x2="1" y2="1">
      <stop offset="0" stop-color="#8b8f94"/><stop offset=".45" stop-color="#1b1c1e"/><stop offset="1" stop-color="#050505"/>
    </linearGradient>
    <linearGradient id="stake-shade" x2="0" y2="1">
      <stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".8" stop-color="#000" stop-opacity=".5"/><stop offset="1" stop-color="#050505"/>
    </linearGradient>
    <linearGradient id="stake-snow" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="150">
      <stop offset="0" stop-color="#fff"/><stop offset=".05" stop-color="#e8edf0"/><stop offset=".2" stop-color="#939da5"/><stop offset=".5" stop-color="#3a4147"/><stop offset="1" stop-color="#0c0d0f"/>
    </linearGradient>
    <linearGradient id="stake-edge">
      <stop offset="0" stop-color="#000"/><stop offset=".22" stop-color="#fff"/><stop offset=".78" stop-color="#fff"/><stop offset="1" stop-color="#000"/>
    </linearGradient>
    <mask id="stake-fade" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="160"><rect width="100" height="160" fill="url(#stake-edge)"/></mask>
    <filter id="stake-grain" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency=".16 .3" numOctaves="4" seed="7"/>
      <feDiffuseLighting surfaceScale=".4" diffuseConstant="1.18" lighting-color="#fff" result="light"><feDistantLight azimuth="235" elevation="58"/></feDiffuseLighting>
      <feBlend in="SourceGraphic" in2="light" mode="multiply"/>
      <feComposite in2="SourceAlpha" operator="in"/>
    </filter>
  </svg>`;

// A machined stake like the ones resorts point a webcam at, with snow up to the forecast.
function stake(hours, inches) {
  const known = Number.isFinite(inches);
  const y = depth => 142 - depth * 9;
  // Numbers the snow would touch are left off, so none is cut in half.
  const marks = Array.from({ length: STAKE_IN }, (_, i) => i + 1).map(inch => inch % 3
    ? `<path class="tick" d="M44 ${y(inch)}h5"/>`
    : `<path class="tick" d="M43.6 ${y(inch)}h12.8"/>${inches > inch - 0.7 ? "" : `<path class="leader" d="M61 ${y(inch)}h7"/><text x="71" y="${y(inch) + 4}">${inch}</text>`}`).join("");
  // The head stands about 3 inches above the top mark. Anything deeper covers it.
  const level = known ? y(Math.max(0, Math.min(inches, STAKE_IN + 3.3))) : 0;
  return `
    <div class="stake${known ? "" : " is-unknown"}">
      <dd>
        <svg viewBox="0 -4 100 164" aria-hidden="true">
          <g>
            <path fill="url(#stake-metal)" d="M50 5C60 5 67 9.5 67 16C67 23 57.5 22 56.3 33L57 160H43L43.7 33C42.5 22 33 23 33 16C33 9.5 40 5 50 5Z"/>
            <path fill="url(#stake-shade)" d="M43.7 33H56.3L57 160H43Z"/>
            <ellipse class="lens" cx="50" cy="15" rx="12.5" ry="6.8"/>
            ${marks}
          </g>
          ${inches > 0 ? `<g mask="url(#stake-fade)">
            <path transform="translate(0 ${level})" fill="url(#stake-snow)" filter="url(#stake-grain)" d="M0 4C14 3 28 -1.5 43 0Q50 1.5 57 0C70 -2 84 2 100 1V160H0Z"/>
          </g>` : ""}
          ${known ? `<g class="sketch" transform="translate(50 ${level})">
            <path d="M-46 .4L45 -.5"/><ellipse rx="27" ry="4.6"/><ellipse rx="29" ry="4" transform="rotate(-2)"/><ellipse cx="1" rx="25.5" ry="5.3" transform="rotate(1.5)"/>
          </g>` : ""}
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
        <p class="note">Stakes are marked to ${STAKE_IN}″. A bigger storm buries them.</p>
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
