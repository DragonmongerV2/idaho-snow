import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, ExtrudeGeometry, Group, Line, LineBasicMaterial, LineMaterial,
  LineSegments2, LineSegmentsGeometry, MOUSE, Mesh, OrbitControls, PerspectiveCamera, Scene, ShaderMaterial, Shape,
  TOUCH, Vector2, Vector3, WebGLRenderer,
} from "./vendor/three.js";

const UNIT = 100; // Metres per scene unit.
const RELIEF = 1.35; // Vertical exaggeration, disclosed in the map note.
const BASE_M = 90; // Depth of the plinth below the lowest ground.
const FT = 3.28084;
const LEVELS = {
  easy: { label: "Green", color: "#0c9a57", width: 3.2 },
  intermediate: { label: "Blue", color: "#1565e0", width: 3.2 },
  advanced: { label: "Black", color: "#0b0b0d", width: 3.2 },
  expert: { label: "Double black", color: "#0b0b0d", width: 3.2 },
  park: { label: "Terrain park", color: "#e8611c", width: 3.2 },
};
const LIFT_COLOR = "#ff2b2b";
const LIT_COLOR = "#ffd9a0";
const CONNECTOR = /cat track|parking|grooming|connector|cut-? ?off|traverse/i; // Labelled only when there is room.
const START = { azimuth: -128, polar: 57 }; // Degrees; azimuth is a compass-style angle around the model.

const stage = document.getElementById("map-stage");
const canvas = document.getElementById("map-canvas");
const labelLayer = document.getElementById("map-labels");
const detail = document.getElementById("map-detail");
const status = document.getElementById("map-status");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

start().catch(error => {
  console.error(error);
  stage.dataset.state = "failed";
  status.textContent = "The 3D map couldn’t load on this device. Snow reports are below.";
});

async function start() {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  const load = async (path, type) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response[type]();
  };
  const [data, buffer] = await Promise.all([load("/map/bogus-basin.json", "json"), load("/map/bogus-basin.bin", "arrayBuffer")]);

  // ---- Terrain -----------------------------------------------------------
  const { cols, rows, cell, radii: [rx, ry] } = data;
  const count = cols * rows;
  const raw = new DataView(buffer);
  const heights = Float32Array.from({ length: count }, (_, i) => raw.getUint16(i * 2, true) * data.scale); // Metres above data.low.
  const trees = new Uint8Array(buffer, count * 2, count);
  const glow = new Uint8Array(buffer, count * 3, count);

  function ground(east, north) {
    const c = Math.min(Math.max(east / cell + (cols - 1) / 2, 0), cols - 1.001);
    const r = Math.min(Math.max((rows - 1) / 2 - north / cell, 0), rows - 1.001);
    const c0 = Math.floor(c), r0 = Math.floor(r), fc = c - c0, fr = r - r0, i = r0 * cols + c0;
    return (heights[i] * (1 - fc) + heights[i + 1] * fc) * (1 - fr) + (heights[i + cols] * (1 - fc) + heights[i + cols + 1] * fc) * fr;
  }
  const place = (east, north, above = 0) => new Vector3(east / UNIT, (ground(east, north) + above) / UNIT * RELIEF, -north / UNIT);

  const scene = new Scene();
  const camera = new PerspectiveCamera(32, 1, 1, 400);
  const uniforms = {
    night: { value: 0 },
    radii: { value: new Vector2(rx / UNIT, ry / UNIT) },
    low: { value: data.low },
    toMetres: { value: UNIT / RELIEF },
    sun: { value: new Vector3(-0.62, 0.5, -0.45).normalize() },
  };

  const terrain = new BufferGeometry();
  const position = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    position[i * 3] = ((i % cols) - (cols - 1) / 2) * cell / UNIT;
    position[i * 3 + 1] = heights[i] / UNIT * RELIEF;
    position[i * 3 + 2] = (Math.floor(i / cols) - (rows - 1) / 2) * cell / UNIT;
  }
  const index = new Uint32Array((cols - 1) * (rows - 1) * 6);
  for (let r = 0, k = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c, b = a + cols;
      index.set([a, b, a + 1, b, b + 1, a + 1], k);
      k += 6;
    }
  }
  terrain.setAttribute("position", new BufferAttribute(position, 3));
  terrain.setAttribute("trees", new BufferAttribute(trees, 1, true));
  terrain.setAttribute("glow", new BufferAttribute(glow, 1, true));
  terrain.setIndex(new BufferAttribute(index, 1));
  terrain.computeVertexNormals();
  scene.add(new Mesh(terrain, new ShaderMaterial({
    uniforms,
    vertexShader: `
      attribute float trees; attribute float glow;
      varying vec3 vNormal; varying vec3 vPos; varying float vTrees; varying float vGlow;
      void main() {
        vNormal = normal; vPos = position; vTrees = trees; vGlow = glow;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float night, low, toMetres; uniform vec2 radii; uniform vec3 sun;
      varying vec3 vNormal; varying vec3 vPos; varying float vTrees; varying float vGlow;
      float contour(float feet, float every, float width) {
        float v = feet / every;
        float w = fwidth(v);
        float d = abs(fract(v - 0.5) - 0.5) / max(w, 1e-5);
        return (1.0 - smoothstep(width - 0.5, width + 0.5, d)) * (1.0 - smoothstep(0.15, 0.45, w));
      }
      void main() {
        vec2 e = vPos.xz / radii;
        if (dot(e, e) > 1.0) discard;
        vec3 n = normalize(vNormal);
        float lit = max(dot(n, sun), 0.0);
        float sky = 0.5 + 0.5 * n.y;
        vec3 snow = mix(vec3(0.36, 0.39, 0.45), vec3(1.06, 1.05, 1.03), smoothstep(0.08, 0.80, lit)) * (0.72 + 0.28 * sky);
        vec3 woods = snow * vec3(0.74, 0.745, 0.77);
        vec3 day = mix(snow, woods, vTrees);
        float feet = (vPos.y * toMetres + low) * 3.28084;
        float lines = max(contour(feet, 100.0, 0.5) * 0.22, contour(feet, 500.0, 0.9) * 0.5);
        day = mix(day, vec3(0.10, 0.10, 0.12), lines);
        vec3 dark = day * vec3(0.17, 0.19, 0.25);
        dark += day * vec3(1.0, 0.66, 0.34) * vGlow * 1.05 * (0.55 + 0.45 * n.y);
        dark = mix(dark, vec3(0.50, 0.16, 0.13), lines * 0.55 * (1.0 - vGlow));
        gl_FragColor = vec4(mix(day, dark, night), 1.0);
      }`,
  })));

  // ---- Plinth: the cut edge, laid in long horizontal courses --------------
  const steps = 420;
  const wall = new Float32Array((steps + 1) * 6), wallIndex = [];
  for (let i = 0; i <= steps; i++) {
    const a = i / steps * Math.PI * 2;
    const x = Math.cos(a) * rx, y = Math.sin(a) * ry;
    const top = place(x, y);
    wall.set([top.x, top.y, top.z, top.x, -BASE_M / UNIT * RELIEF, top.z], i * 6);
    if (i < steps) wallIndex.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const plinth = new BufferGeometry();
  plinth.setAttribute("position", new BufferAttribute(wall, 3));
  plinth.setIndex(wallIndex);
  scene.add(new Mesh(plinth, new ShaderMaterial({
    uniforms, side: DoubleSide,
    vertexShader: `varying vec3 vPos; void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float night; uniform vec2 radii; uniform vec3 sun; varying vec3 vPos;
      void main() {
        vec3 n = normalize(vec3(vPos.x / (radii.x * radii.x), 0.0, vPos.z / (radii.y * radii.y)));
        float v = vPos.y / 0.62;
        float joint = 1.0 - smoothstep(0.0, 0.06 + fwidth(v), abs(fract(v) - 0.5) * -1.0 + 0.5);
        float side = 0.5 + 0.5 * dot(n, normalize(vec3(sun.x, 0.0, sun.z)));
        vec3 color = mix(vec3(0.085, 0.075, 0.075), vec3(0.34, 0.27, 0.25), side * side);
        color = mix(color, vec3(0.03), joint * 0.6);
        gl_FragColor = vec4(color * mix(1.0, 0.45, night), 1.0);
      }`,
  })));

  // Loose red ellipses under the model, like the construction lines of a pencil sketch.
  const sketch = new Group();
  for (const [sx, sy, dx, dy, turn, opacity] of [
    [1.05, 1.06, 0, 0, 0, 0.95], [1.09, 1.05, 0.5, 0.1, 0.012, 0.6], [1.06, 1.11, -0.4, 0.3, -0.016, 0.5],
    [1.13, 1.09, 0.2, -0.4, 0.024, 0.34], [1.17, 1.15, -0.5, 0.2, -0.02, 0.2],
  ]) {
    const points = Array.from({ length: 241 }, (_, i) => {
      const a = i / 240 * Math.PI * 2;
      const x = Math.cos(a) * rx / UNIT * sx, z = Math.sin(a) * ry / UNIT * sy;
      return new Vector3(x * Math.cos(turn) - z * Math.sin(turn) + dx, -BASE_M / UNIT * RELIEF, x * Math.sin(turn) + z * Math.cos(turn) + dy);
    });
    sketch.add(new Line(new BufferGeometry().setFromPoints(points), new LineBasicMaterial({ color: LIFT_COLOR, transparent: true, opacity })));
  }
  scene.add(sketch);

  // ---- Buildings ----------------------------------------------------------
  const wood = new ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vNormal; void main() { vNormal = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform float night; uniform vec3 sun; varying vec3 vNormal;
      void main() {
        // The shape is extruded along z, then stood upright.
        vec3 n = normalize(vec3(vNormal.x, vNormal.z, -vNormal.y));
        vec3 day = vec3(0.62, 0.25, 0.13) * (0.45 + 0.75 * max(dot(n, sun), 0.0));
        vec3 dark = mix(vec3(1.0, 0.62, 0.25), vec3(0.16, 0.08, 0.06), step(0.5, n.y));
        gl_FragColor = vec4(mix(day, dark, night), 1.0);
      }`,
  });
  for (const outline of data.buildings) {
    const points = [];
    let floor = Infinity, top = -Infinity;
    for (let i = 0; i < outline.length; i += 2) {
      points.push(new Vector2(outline[i] / UNIT, outline[i + 1] / UNIT));
      const h = ground(outline[i], outline[i + 1]);
      floor = Math.min(floor, h);
      top = Math.max(top, h);
    }
    const mesh = new Mesh(new ExtrudeGeometry(new Shape(points), { depth: (top - floor + 11) / UNIT * RELIEF, bevelEnabled: false }), wood);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = floor / UNIT * RELIEF;
    scene.add(mesh);
  }

  // ---- Runs and lifts -----------------------------------------------------
  const lineMaterials = [];
  function fatLine(paths, options) {
    const segments = [];
    for (const path of paths) {
      for (let i = 1; i < path.length; i++) segments.push(...path[i - 1].toArray(), ...path[i].toArray());
    }
    const geometry = new LineSegmentsGeometry().setPositions(segments);
    const material = new LineMaterial({ transparent: true, ...options });
    lineMaterials.push(material);
    return new LineSegments2(geometry, material);
  }
  const drape = (flat, above, close) => {
    const path = [];
    for (let i = 0; i < flat.length; i += 2) path.push(place(flat[i], flat[i + 1], above));
    if (close) path.push(path[0]);
    return path;
  };

  const features = [];
  const layers = []; // One drawable per level and night-lighting state.
  for (const [level, style] of Object.entries(LEVELS)) {
    const buckets = { true: [], false: [] };
    for (const run of data.runs.filter(r => r.level === level)) {
      const lines = run.lines.map(l => ({ lit: l.lit, path: drape(l.p, 7) }));
      const areas = run.areas.map(a => ({ lit: a.lit, path: drape(a.p, 7, true) }));
      for (const part of [...lines, ...areas]) buckets[part.lit].push(part.path);
      const paths = [...lines, ...areas].map(p => p.path);
      const longest = (lines.length ? lines : areas).reduce((a, b) => (b.path.length > a.path.length ? b : a)).path;
      const anchor = lines.length ? longest[Math.floor(longest.length / 2)].clone()
        : longest.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(longest.length);
      if (!lines.length) anchor.copy(place(anchor.x * UNIT, -anchor.z * UNIT, 7));
      features.push({ ...run, type: "run", layer: level, paths, anchor, title: run.name ?? "Unnamed run", rank: (run.lengthM || 600) * (CONNECTOR.test(run.name) ? 0.1 : 1) });
    }
    for (const lit of [true, false]) {
      if (!buckets[lit].length) continue;
      const line = fatLine(buckets[lit], { color: style.color, linewidth: style.width });
      line.renderOrder = 1;
      layers.push({ line, level, lit, color: new Color(style.color) });
      scene.add(line);
    }
  }

  const cables = [], towers = [];
  for (const lift of data.lifts) {
    const chair = lift.kind === "chair";
    const ends = drape(lift.p, chair ? 9 : 4);
    const tops = chair ? drape(lift.towers, 13) : [];
    const knots = [ends[0], ...tops, ends.at(-1)];
    const path = [knots[0]];
    for (let i = 1; i < knots.length; i++) {
      // Subdivide each span so the cable clears any rise between towers.
      for (let s = 1; s <= 6; s++) {
        const p = knots[i - 1].clone().lerp(knots[i], s / 6);
        p.y = Math.max(p.y, place(p.x * UNIT, -p.z * UNIT, 5).y);
        path.push(p);
      }
    }
    cables.push(path);
    for (const top of tops) towers.push([place(top.x * UNIT, -top.z * UNIT), top]);
    features.push({ ...lift, type: "lift", layer: "lifts", paths: [path], anchor: path[Math.floor(path.length / 2)].clone(), title: lift.name, rank: chair ? 1e5 + lift.lengthM : 10 });
  }
  const liftLine = fatLine(cables, { color: LIFT_COLOR, linewidth: 2.6 });
  const towerLine = fatLine(towers, { color: "#5b1a16", linewidth: 1.8 });
  liftLine.renderOrder = 2;
  scene.add(liftLine, towerLine);

  for (const p of data.places) {
    features.push({ ...p, type: p.kind, layer: "places", paths: [], anchor: place(...p.p, p.kind === "peak" ? 4 : 16), title: p.name, rank: p.name === "Shafer Butte" ? 2e5 : 5e4 });
  }

  let highlight = null;

  // ---- Labels ------------------------------------------------------------
  const labels = features.filter(f => f.name).map(feature => {
    const interactive = feature.type === "run" || feature.type === "lift";
    const el = document.createElement(interactive ? "button" : "span");
    el.className = `map-label is-${feature.type}`;
    if (feature.type === "run") {
      const mark = document.createElement("i");
      mark.className = `mark mark-${feature.level}`;
      el.append(mark);
    } else if (feature.number) {
      const number = document.createElement("b");
      number.textContent = feature.number;
      el.append(number);
    }
    el.append(feature.title);
    if (feature.type === "peak") {
      const height = document.createElement("small");
      height.textContent = `${Math.round(feature.elevationM * FT).toLocaleString()} ft`;
      el.append(height);
    }
    if (interactive) {
      el.type = "button";
      el.addEventListener("click", () => select(feature));
    }
    labelLayer.append(el);
    return { feature, el, shown: false };
  }).sort((a, b) => b.feature.rank - a.feature.rank);
  await document.fonts.ready;
  const measure = () => labels.forEach(l => { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; });

  // ---- State -------------------------------------------------------------
  const visible = { easy: true, intermediate: true, advanced: true, expert: true, park: true, lifts: true };
  let selected = null, night = false, dirty = true, labelsDue = 0;
  const wake = () => { dirty = true; };
  const isShown = f => f.layer === "places" || visible[f.layer];

  function restyle() {
    const n = uniforms.night.value;
    for (const { line, level, lit, color } of layers) {
      line.visible = visible[level];
      const bright = new Color(LIT_COLOR);
      line.material.color.copy(color).lerp(lit ? bright : new Color("#3b3e48"), n);
    }
    liftLine.visible = towerLine.visible = visible.lifts;
    liftLine.material.opacity = 1 - n * 0.35;
    wake();
  }

  function select(feature) {
    selected = feature;
    if (highlight) {
      scene.remove(highlight);
      lineMaterials.splice(lineMaterials.indexOf(highlight.material), 1);
      highlight.geometry.dispose();
      highlight.material.dispose();
      highlight = null;
    }
    for (const l of labels) l.el.classList.toggle("is-selected", l.feature === feature);
    detail.hidden = !feature;
    if (feature) {
      highlight = fatLine(feature.paths, { color: "#ff7a1a", linewidth: 7 });
      highlight.renderOrder = 3;
      scene.add(highlight);
      resizeLines();
      renderDetail(feature);
      const box = feature.paths.flat();
      const centre = box.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(box.length);
      const reach = Math.max(...box.map(p => p.distanceTo(centre)));
      flyTo(centre, Math.min(Math.max(reach * 5.5, 16), orbit.getDistance()));
    }
    labelsDue = 0;
    wake();
  }

  const feet = metres => `${(Math.round(metres * FT / 10) * 10).toLocaleString()} ft`;
  const distance = metres => (metres * FT > 2640 ? `${(metres / 1609.34).toFixed(1)} mi` : feet(metres));
  function renderDetail(f) {
    detail.querySelector("h3").textContent = f.title;
    const kind = detail.querySelector(".detail-kind");
    const facts = [];
    kind.replaceChildren();
    if (f.type === "run") {
      const mark = document.createElement("i");
      mark.className = `mark mark-${f.level}`;
      kind.append(mark, f.level !== "park" ? `${LEVELS[f.level].label} run` : f.name ? "Terrain park" : "Freeride area");
      if (f.lengthM) facts.push(["Mapped length", distance(f.lengthM)]);
      facts.push(["Vertical drop", feet(f.dropM)], ["Night lighting", f.lit ? "Yes" : "Not marked"]);
    } else {
      kind.append(f.number ? `Chair ${f.number}` : "Magic carpet");
      facts.push(["Length", distance(f.lengthM)], ["Vertical rise", feet(f.riseM)]);
      if (f.seats) facts.push(["Seats", f.seats]);
      if (f.minutes) facts.push(["Ride time", `${f.minutes} min`]);
    }
    detail.querySelector("dl").replaceChildren(...facts.map(([term, value]) => {
      const row = document.createElement("div");
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = term;
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    }));
  }

  // ---- Camera ------------------------------------------------------------
  const orbit = new OrbitControls(camera, canvas);
  Object.assign(orbit, { enableDamping: true, dampingFactor: 0.08, minDistance: 7, maxPolarAngle: 1.45, minPolarAngle: 0.05, zoomSpeed: 0.8, rotateSpeed: 0.7 });
  orbit.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
  orbit.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_ROTATE };
  // One-finger vertical swipes keep scrolling the page; sideways swipes spin the model.
  canvas.style.touchAction = "pan-y";
  orbit.addEventListener("change", wake);
  orbit.addEventListener("start", () => { flight = null; });

  const home = new Vector3(0, 2.9, 0);
  let flight = null;
  const homeDistance = () => {
    const half = Math.tan(camera.fov * Math.PI / 360);
    return Math.max(rx / UNIT * 1.16 / (half * camera.aspect), ry / UNIT * 0.97 / half);
  };
  function offsetFor(azimuth, polar, length) {
    const a = azimuth * Math.PI / 180, p = polar * Math.PI / 180;
    return new Vector3(Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p)).multiplyScalar(length);
  }
  function fly(position, target, ms = 1100) {
    if (reducedMotion.matches) ms = 1;
    flight = { from: camera.position.clone(), to: position, fromTarget: orbit.target.clone(), toTarget: target, begin: performance.now(), ms };
    wake();
  }
  function flyTo(target, length) {
    const direction = camera.position.clone().sub(orbit.target).normalize();
    fly(target.clone().addScaledVector(direction, length), target);
  }
  function zoom(factor) {
    const length = Math.min(Math.max(orbit.getDistance() * factor, orbit.minDistance), orbit.maxDistance);
    fly(orbit.target.clone().add(camera.position.clone().sub(orbit.target).setLength(length)), orbit.target.clone(), 350);
  }
  function spin(degrees) {
    const offset = camera.position.clone().sub(orbit.target).applyAxisAngle(new Vector3(0, 1, 0), degrees * Math.PI / 180);
    fly(orbit.target.clone().add(offset), orbit.target.clone(), 450);
  }
  const goHome = ms => fly(home.clone().add(offsetFor(START.azimuth, START.polar, homeDistance())), home.clone(), ms);

  // Plain scrolling moves the page until the visitor has clicked into the map.
  let engaged = false;
  stage.addEventListener("pointerdown", e => { if (e.pointerType === "mouse") engaged = true; });
  stage.addEventListener("pointerleave", () => { engaged = false; });
  stage.addEventListener("wheel", e => { if (!engaged && !e.ctrlKey) e.stopPropagation(); }, { capture: true });

  // ---- Picking -----------------------------------------------------------
  const probe = new Vector3();
  function project(point) {
    probe.copy(point).project(camera);
    return { x: (probe.x + 1) / 2 * width, y: (1 - probe.y) / 2 * height, behind: probe.z > 1 };
  }
  const highest = Math.max(...data.places.filter(p => p.kind === "peak").map(p => p.elevationM - data.low)) + 20;
  function hidden(point) {
    const direction = camera.position.clone().sub(point);
    const length = direction.length();
    direction.divideScalar(length);
    for (let t = 0.5; t < length; t += 0.45) {
      const y = point.y + direction.y * t;
      const h = y / RELIEF * UNIT;
      if (h > highest) return false;
      const east = (point.x + direction.x * t) * UNIT, north = -(point.z + direction.z * t) * UNIT;
      if ((east / rx) ** 2 + (north / ry) ** 2 > 1) return false;
      if (ground(east, north) > h + 2) return true;
    }
    return false;
  }
  function pick(x, y, reach) {
    let best = null, bestDistance = reach;
    for (const f of features) {
      if (!f.paths.length || !isShown(f)) continue;
      for (const path of f.paths) {
        let a = project(path[0]);
        for (let i = 1; i < path.length; i++) {
          const b = project(path[i]);
          const dx = b.x - a.x, dy = b.y - a.y;
          const t = Math.min(Math.max(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0), 1);
          const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
          if (d < bestDistance && !a.behind && !b.behind && !hidden(path[i])) {
            best = f;
            bestDistance = d;
          }
          a = b;
        }
      }
    }
    return best;
  }
  let press = null, hoverAt = null;
  const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener("pointerdown", e => { press = e.isPrimary ? local(e) : null; });
  canvas.addEventListener("pointerup", e => {
    const p = local(e);
    if (press && Math.hypot(p.x - press.x, p.y - press.y) < 6) select(pick(p.x, p.y, e.pointerType === "mouse" ? 9 : 18));
    press = null;
  });
  canvas.addEventListener("pointermove", e => { if (e.pointerType === "mouse" && !e.buttons) hoverAt = local(e); });

  // ---- Label layout ------------------------------------------------------
  function layoutLabels(now) {
    const relayout = now > labelsDue;
    const taken = [];
    const closeness = homeDistance() / orbit.getDistance();
    let quota = Math.round((width < 700 ? 5 : 13) * closeness ** 1.7);
    const order = relayout ? [...labels].sort((a, b) => (b.feature === selected) - (a.feature === selected)) : labels;
    if (relayout) labelsDue = now + 140;
    for (const l of order) {
      const f = l.feature;
      const p = project(f.anchor);
      const x = Math.round(p.x - l.w / 2), y = Math.round(p.y - l.h - 8);
      if (relayout) {
        const chosen = f === selected;
        let ok = isShown(f) && !p.behind && x > 4 && y > 4 && x + l.w < width - 4 && y + l.h < height - 4;
        if (ok && !chosen && f.type === "run") ok = quota > 0 && (!night || f.lit);
        if (ok && !chosen && f.kind === "carpet") ok = closeness > 2;
        if (ok && !chosen) ok = !taken.some(t => x < t.x + t.w + 6 && x + l.w + 6 > t.x && y < t.y + t.h + 4 && y + l.h + 4 > t.y);
        if (ok && !chosen) ok = !hidden(f.anchor);
        if (ok) {
          taken.push({ x, y, w: l.w, h: l.h });
          if (f.type === "run") quota--;
        }
        if (ok !== l.shown) {
          l.shown = ok;
          l.el.classList.toggle("is-shown", ok);
        }
      }
      if (l.shown) l.el.style.transform = `translate(${x}px, ${y}px)`;
    }
  }

  // ---- Frame loop --------------------------------------------------------
  let width = 0, height = 0, onScreen = true, settle = 0;
  function resizeLines() {
    for (const m of lineMaterials) m.resolution.set(width, height);
  }
  function resize() {
    const atHome = !width || Math.abs(orbit.getDistance() - homeDistance()) < 0.5;
    width = stage.clientWidth;
    height = stage.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    orbit.maxDistance = homeDistance() * 1.25;
    resizeLines();
    measure();
    if (atHome && !flight) {
      camera.position.copy(home).add(offsetFor(START.azimuth, START.polar, homeDistance()));
      orbit.target.copy(home);
    }
    labelsDue = 0;
    wake();
  }
  function frame(now) {
    if (!onScreen) return;
    requestAnimationFrame(frame);
    if (flight) {
      const t = Math.min(Math.max((now - flight.begin) / flight.ms, 0), 1);
      const ease = 1 - (1 - t) ** 3;
      camera.position.lerpVectors(flight.from, flight.to, ease);
      orbit.target.lerpVectors(flight.fromTarget, flight.toTarget, ease);
      if (t === 1) flight = null;
      dirty = true;
    }
    orbit.update();
    // Keep the pivot on the model when the visitor pans.
    orbit.target.x = Math.min(Math.max(orbit.target.x, -rx / UNIT), rx / UNIT);
    orbit.target.z = Math.min(Math.max(orbit.target.z, -ry / UNIT), ry / UNIT);
    orbit.target.y = Math.min(Math.max(orbit.target.y, 0), 13);
    const nightTarget = night ? 1 : 0;
    if (uniforms.night.value !== nightTarget) {
      const step = reducedMotion.matches ? 1 : 0.05;
      const n = uniforms.night.value;
      uniforms.night.value = n < nightTarget ? Math.min(n + step, 1) : Math.max(n - step, 0);
      restyle();
    }
    if (hoverAt) {
      canvas.style.cursor = pick(hoverAt.x, hoverAt.y, 9) ? "pointer" : "grab";
      hoverAt = null;
    }
    if (dirty || now < settle) {
      if (dirty) settle = now + 200; // One more label pass once movement stops.
      dirty = false;
      camera.updateMatrixWorld();
      renderer.render(scene, camera);
      layoutLabels(now);
    }
  }

  // ---- Controls ----------------------------------------------------------
  for (const button of document.querySelectorAll("[data-layer]")) {
    button.addEventListener("click", () => {
      const layer = button.dataset.layer;
      visible[layer] = !visible[layer];
      button.setAttribute("aria-pressed", visible[layer]);
      if (selected && !isShown(selected)) select(null);
      labelsDue = 0;
      restyle();
    });
  }
  const nightButton = document.getElementById("map-night");
  nightButton.addEventListener("click", () => {
    night = !night;
    nightButton.setAttribute("aria-pressed", night);
    stage.classList.toggle("is-night", night);
    labelsDue = 0;
    wake();
  });
  const actions = {
    in: () => zoom(0.7), out: () => zoom(1.43), left: () => spin(-30), right: () => spin(30),
    home: () => { select(null); goHome(); }, close: () => select(null),
  };
  for (const button of document.querySelectorAll("[data-map]")) button.addEventListener("click", () => actions[button.dataset.map]());
  addEventListener("keydown", e => { if (e.key === "Escape" && selected) select(null); });

  new ResizeObserver(resize).observe(stage);
  resize();
  restyle();
  if (!reducedMotion.matches) {
    camera.position.copy(home).add(offsetFor(START.azimuth - 40, START.polar - 14, homeDistance() * 1.2));
    goHome(2200);
  }
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !onScreen) {
      onScreen = true;
      requestAnimationFrame(frame);
    }
    onScreen = entry.isIntersecting;
  }).observe(stage);
  requestAnimationFrame(frame);
  stage.dataset.state = "ready";
  document.getElementById("map-controls").inert = false;
}
