const STAKE_STEP_IN = 12; // Snow stakes grow a foot at a time, so the biggest forecast always fits.

function formatIn(value) {
  return Number.isFinite(value) ? `${value}<small>″</small>` : "—";
}

function formatTemp(value) {
  if (!Number.isFinite(value)) return "—";
  return `${String(Math.round(value)).replace("-", "−")}<small>°F</small>`;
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
    depths: [["Summit", "summitDepthIn"], ["Lakeview", "lakeviewDepthIn"], ["Base", "baseDepthIn"]],
    snowfall: [["Lakeview", "lakeview"], ["Base", "base"]],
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
  if (!config || !Object.hasOwn(resortReports, id)) return "<section></section>".repeat(2);
  const [[mainLabel, mainKey], ...others] = config.depths;
  return `
    <section class="depth">
      <p class="figure">${formatIn(report?.[mainKey])}</p>
      <p>${mainLabel} snow depth</p>
    </section>
    <section class="readings">
      <dl>
        ${others.map(([label, key]) => row(`${label} depth`, formatIn(report?.[key]))).join("")}
        ${config.snowfall.map(([label, key]) => row(`New at ${label.toLowerCase().replace("lakeview", "Lakeview")}, last 24 hours`, formatIn(report?.snowfall24hIn?.[key]))).join("")}
      </dl>
      <p class="note${report?.stale ? " stale" : ""}"><a href="${config.url}">${config.source}</a> · ${reportNote(report)}</p>
    </section>
  `;
}

const PERIODS = [24, 48, 72];
const SCENE = { width: 120, height: 210, ground: 206, top: 26 }; // One stake's box, in SVG units.

function stakeHeight(resorts) {
  const most = Math.max(0, ...resorts.flatMap(r => PERIODS.map(h => r.snowfallIn?.[`h${h}`])).filter(Number.isFinite));
  return Math.max(1, Math.ceil(most / STAKE_STEP_IN)) * STAKE_STEP_IN;
}

// A marked stake in its own box, like a resort's snow-stake webcam. The snow meets it at the forecast.
function stakeScene(id, inches, full) {
  const { width, height, ground, top } = SCENE;
  const centre = width / 2;
  const y = value => ground - value / full * (ground - top);
  const known = Number.isFinite(inches);

  // Gentle wind ripples, level at the stake and too small to read as snow.
  const size = known ? Math.min(inches / full * 10, 1) * 2.4 : 0;
  const crest = known ? "M" + Array.from({ length: width / 4 + 1 }, (_, i) => {
    const away = (i * 4 - centre) / centre;
    return `${i * 4} ${(y(inches) + size * away * Math.sin(away * 2.6 + 0.6)).toFixed(1)}`;
  }).join("L") : "";
  const snow = `${crest}V${height}H0Z`;

  const marks = Array.from({ length: full - 1 }, (_, i) => i + 1)
    .filter(inch => full <= 24 || inch % 3 === 0)
    .map(inch => `<path d="M${centre - 5} ${y(inch)}h${inch % 6 === 0 ? 10 : inch % 3 === 0 ? 6 : 3}"/>`).join("");

  return `
    <svg viewBox="0 0 ${width} ${height}" aria-hidden="true">
      <defs>
        <linearGradient id="${id}-sky" x2="0" y2="1"><stop stop-color="#33211a"/><stop offset="1" stop-color="#57291a"/></linearGradient>
        <linearGradient id="${id}-metal"><stop stop-color="#8a705b"/><stop offset=".28" stop-color="#fff6e6"/><stop offset=".6" stop-color="#d9b999"/><stop offset="1" stop-color="#4f3829"/></linearGradient>
        <linearGradient id="${id}-cap"><stop stop-color="#7d2616"/><stop offset=".3" stop-color="#d9553f"/><stop offset=".6" stop-color="#a93220"/><stop offset="1" stop-color="#4d150c"/></linearGradient>
        <linearGradient id="${id}-snow" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${height}"><stop stop-color="#fffaf1"/><stop offset=".5" stop-color="#f3eadf"/><stop offset="1" stop-color="#cdb9a6"/></linearGradient>
        <clipPath id="${id}-drift"><path d="${known ? snow : ""}"/></clipPath>
        <filter id="${id}-grain" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency=".022 .07" numOctaves="5" seed="4"/>
          <feDiffuseLighting surfaceScale="1.5" lighting-color="#fff" result="light"><feDistantLight azimuth="235" elevation="58"/></feDiffuseLighting>
          <feComposite in="SourceGraphic" in2="light" operator="arithmetic" k1="1.12" k2=".05"/>
          <feComposite in2="SourceGraphic" operator="in"/>
        </filter>
        <filter id="${id}-soft"><feGaussianBlur stdDeviation="2.4"/></filter>
      </defs>
      <path d="M0 0H${width}V${height}H0Z" fill="url(#${id}-sky)"/>
      <path d="M0 ${ground}H${width}V${height}H0Z" fill="#1a110d" opacity=".55"/>
      <g${known ? "" : ' opacity="0.3"'}>
        <rect x="${centre - 5}" y="${top - 9}" width="10" height="${ground - top + 9}" rx="2" fill="url(#${id}-metal)"/>
        <path d="M${centre - 5} ${top}v-7a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v7z" fill="url(#${id}-cap)"/>
        <g stroke="#1a110d" stroke-width=".9">${marks}</g>
      </g>
      ${inches > 0 ? `
        <path d="${snow}" fill="url(#${id}-snow)" filter="url(#${id}-grain)"/>
        <g clip-path="url(#${id}-drift)"><path d="M${centre - 5} ${y(inches) - 3}h10l30 34h-16z" fill="#533a2d" opacity=".34" filter="url(#${id}-soft)"/></g>
        <path d="${crest}" fill="none" stroke="#fffaf1" stroke-width="1.2" stroke-linejoin="round"/>` : ""}
    </svg>`;
}

function renderResort(resort, full) {
  const chance = resort.chanceOfSnowPct;
  const inches = PERIODS.map(hours => resort.snowfallIn?.[`h${hours}`]);
  const { ground, top, height } = SCENE;
  const scale = [1, 0.5].map(part => `<b style="top:${(ground - part * (ground - top)) / height * 100}%">${full * part}″</b>`).join("");
  return `
    <article class="resort" id="${resort.id}">
      <header>
        <h3>${resort.name}</h3>
        <p>${resort.area}, ${resort.elevationFt.toLocaleString()} ft</p>
      </header>
      ${renderResortReport(resort)}
      <section class="forecast">
        <h4>Forecast snowfall</h4>
        <dl class="stakes">${inches.map((value, i) => `
          <div class="stake">
            <dt>Next ${PERIODS[i]} hours</dt>
            <dd>${formatIn(value)}</dd>
            <dd class="scene" aria-hidden="true">${stakeScene(`${resort.id}-${PERIODS[i]}`, value, full)}${scale}</dd>
          </div>`).join("")}</dl>
      </section>
      <section class="conditions">
        <dl>
          ${row("Chance of snow, next 24 hours", Number.isFinite(chance) ? `${chance}<small>%</small>` : "—")}
          ${row("Temperature", formatTemp(resort.temperatureF))}
          ${row("Sunrise", formatTime(resort.sunrise))}
          ${row("Sunset", formatTime(resort.sunset))}
          ${row("Snow water equivalent", formatIn(resort.snowpackSweIn))}
        </dl>
        <p class="note">Snow water is measured at ${resort.snotel.name} SNOTEL station. It is the water held in the snowpack, not snow depth.</p>
      </section>
      <button type="button" data-resort="${resort.id}" aria-label="View ${resort.name} in 3D">View in 3D</button>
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
    const full = stakeHeight(data.resorts);
    grid.innerHTML = data.resorts.map(resort => renderResort(resort, full)).join("");
    snapshot = data;
    renderHero(data.resorts.find(resort => resort.id === document.documentElement.dataset.resort));
    const timestamp = new Date(data.updatedAt).toLocaleString(undefined, { timeZone: data.timezone, dateStyle: "medium", timeStyle: "short" });
    updated.textContent = `${data.stale ? "Showing last available data. " : ""}Updated ${timestamp} Mountain Time`;
    const links = data.sources.map(s => `<a href="${s.url}" target="_blank" rel="noopener">${s.name}</a>`).join(" · ");
    footer.innerHTML = `Snow and weather: ${links}`;
    // The resorts did not exist when the browser first looked for the link target.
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
