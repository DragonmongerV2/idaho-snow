"""Build the static 3D map files for a ski area (currently Bogus Basin).

    pip install numpy pillow pyarrow shapely
    python scripts/build_map.py

Writes public/map/<id>.bin (terrain) and public/map/<id>.json (runs, lifts, places).
The site only serves these files; it never calls the map sources at runtime.

Sources: AWS Terrain Tiles (USGS 3DEP in this area) and Overture Maps, whose
run, lift and building data here comes from OpenStreetMap (ODbL).
"""

import io
import json
import math
import re
import urllib.request
from collections import defaultdict
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as fs
import shapely
import shapely.wkb
from PIL import Image

RELEASE = "2026-12-16.0"
OUT = Path(__file__).resolve().parent.parent / "public" / "map"
ZOOM = 14
CELL_M = 20

AREA = {
    "id": "bogus-basin",
    "name": "Bogus Basin",
    "center": (-116.0862, 43.7688),
    "radii": (2900, 2500),  # The model is an ellipse: east-west, north-south metres.
}
# Corrections to names in the source data.
RENAME = {"Bitteroot": "Bitterroot"}
LODGES = {"J. R. Simplot Lodge": "Simplot Lodge", "Pioneer Lodge": "Pioneer Lodge", "Frontier Point Nordic Lodge": "Frontier Point Lodge"}
LEVEL = {"novice": "easy", "easy": "easy", "intermediate": "intermediate", "advanced": "advanced", "expert": "expert", "freeride": "park"}

lon0, lat0 = AREA["center"]
rx, ry = AREA["radii"]
M_LAT = 111132.95 - 559.85 * math.cos(2 * math.radians(lat0))
M_LON = 111412.84 * math.cos(math.radians(lat0)) - 93.5 * math.cos(3 * math.radians(lat0))
cols, rows = 2 * math.ceil(rx / CELL_M) + 1, 2 * math.ceil(ry / CELL_M) + 1


def to_xy(coords):
    """Lon/lat to metres east and north of the centre."""
    a = np.asarray(coords, dtype=float)[:, :2]
    return np.column_stack([(a[:, 0] - lon0) * M_LON, (a[:, 1] - lat0) * M_LAT])


def tile_pixel(lon, lat):
    n = 256 * 2**ZOOM
    return (lon + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n


def bilinear(grid, x, y):
    x0 = np.clip(np.floor(x).astype(int), 0, grid.shape[1] - 2)
    y0 = np.clip(np.floor(y).astype(int), 0, grid.shape[0] - 2)
    fx, fy = x - x0, y - y0
    top = grid[y0, x0] * (1 - fx) + grid[y0, x0 + 1] * fx
    bottom = grid[y0 + 1, x0] * (1 - fx) + grid[y0 + 1, x0 + 1] * fx
    return top * (1 - fy) + bottom * fy


def load_heights():
    east = (np.arange(cols) - cols // 2) * CELL_M
    north = (rows // 2 - np.arange(rows)) * CELL_M  # Row 0 is the north edge.
    gx, gy = np.meshgrid(east, north)
    px, py = tile_pixel(lon0 + gx / M_LON, lat0 + gy / M_LAT)
    tx0, tx1 = int(px.min() // 256), int(px.max() // 256)
    ty0, ty1 = int(py.min() // 256), int(py.max() // 256)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{ZOOM}/{tx}/{ty}.png"
            with urllib.request.urlopen(url, timeout=60) as response:
                rgb = np.asarray(Image.open(io.BytesIO(response.read())).convert("RGB"), dtype=float)
            r, c = (ty - ty0) * 256, (tx - tx0) * 256
            mosaic[r:r + 256, c:c + 256] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    # Pixel values sit at pixel centres.
    return bilinear(mosaic, px - tx0 * 256 - 0.5, py - ty0 * 256 - 0.5), gx, gy


def overture(theme, kind):
    west, east = lon0 - rx / M_LON, lon0 + rx / M_LON
    south, north = lat0 - ry / M_LAT, lat0 + ry / M_LAT
    data = ds.dataset(
        f"overturemaps-us-west-2/release/{RELEASE}/theme={theme}/type={kind}/",
        filesystem=fs.S3FileSystem(anonymous=True, region="us-west-2"), format="parquet",
    )
    box = lambda key: pc.field("bbox", key)
    table = data.to_table(filter=(box("xmin") < east) & (box("xmax") > west) & (box("ymin") < north) & (box("ymax") > south))
    out = []
    for row in table.to_pylist():
        name = (row.get("names") or {}).get("primary")
        out.append({
            "name": name, "class": row.get("class"), "subtype": row.get("subtype"),
            "tags": dict(row.get("source_tags") or []), "geom": shapely.wkb.loads(row["geometry"]),
        })
    return sorted(out, key=lambda f: (f["name"] or "", f["geom"].wkt))


def inside(xy, margin=0.985):
    return (xy[:, 0] / rx) ** 2 + (xy[:, 1] / ry) ** 2 <= margin**2


def densify(xy, step=25):
    line = shapely.segmentize(shapely.LineString(xy), step)
    return np.asarray(line.coords)


def main():
    heights, gx, gy = load_heights()
    sample = lambda xy: bilinear(heights, xy[:, 0] / CELL_M + cols // 2, rows // 2 - xy[:, 1] / CELL_M)
    pack = lambda xy: [round(float(v), 1) for v in xy.ravel()]

    land_use = overture("base", "land_use")
    infra = overture("base", "infrastructure")
    land = overture("base", "land")
    buildings = overture("buildings", "building")

    # Join the mapped segments of each named run; unnamed segments stay separate.
    groups = defaultdict(list)
    for i, f in enumerate(f for f in land_use if f["class"] == "downhill"):
        name = re.sub(r"^#\d+\s+", "", f["name"]) if f["name"] else None
        level = LEVEL.get(f["tags"].get("piste:difficulty"), "intermediate")
        groups[(name or f"unnamed-{i}", level)].append((name, f))
    runs, lit_lines = [], []
    for (_, level), members in groups.items():
        lines, areas, zs, length = [], [], [], 0
        lit = [f["tags"].get("lit") == "yes" for _, f in members]
        for (_, f), is_lit in zip(members, lit):
            polygon = f["geom"].geom_type == "Polygon"
            coords = f["geom"].exterior.coords if polygon else f["geom"].coords
            xy = densify(to_xy(coords))
            if not inside(xy, 1).all():
                raise SystemExit(f"{f['name']} leaves the model; increase radii")
            z = sample(xy)
            zs.extend(z)
            (areas if polygon else lines).append({"p": pack(xy), "lit": is_lit})
            if not polygon:
                length += float(np.hypot(np.hypot(*np.diff(xy, axis=0).T), np.diff(z)).sum())
            if is_lit:
                lit_lines.append(shapely.LineString(xy))
        runs.append({
            "name": members[0][0], "level": level, "lit": any(lit), "lines": lines, "areas": areas,
            "lengthM": round(length), "dropM": round(max(zs) - min(zs)),
        })

    pylons = [to_xy([f["geom"].coords[0]])[0] for f in infra if f["class"] == "pylon" and f["geom"].geom_type == "Point"]
    lifts = []
    for f in infra:
        if f["class"] not in ("chair_lift", "magic_carpet"):
            continue
        xy = to_xy(f["geom"].coords)
        line = shapely.LineString(xy)
        z = sample(xy)
        name, _, number = re.sub(r"\s+Chair(?= #)", "", f["name"]).partition(" #")
        for wrong, right in RENAME.items():
            name = name.replace(wrong, right)
        along = sorted(line.project(shapely.Point(p)) for p in pylons if line.distance(shapely.Point(p)) < 8)
        towers = np.array([line.interpolate(d).coords[0] for d in along]).reshape(-1, 2)
        lifts.append({
            "name": name, "number": int(number) if number else None,
            "kind": "chair" if f["class"] == "chair_lift" else "carpet",
            "seats": int(f["tags"].get("aerialway:occupancy", 0)) or None,
            "minutes": int(f["tags"].get("aerialway:duration", 0)) or None,
            "p": pack(xy), "towers": pack(towers),
            "lengthM": round(line.length), "riseM": round(float(z.max() - z.min())),
        })
    lifts.sort(key=lambda l: (l["number"] or 99, l["name"]))

    peaks = []
    for f in land:
        if f["class"] == "peak" and f["name"]:
            xy = to_xy(f["geom"].coords)
            if inside(xy).all():
                # Use the terrain's own high point near the marker; mapped heights vary by a few metres.
                summit = float(heights[np.hypot(gx - xy[0, 0], gy - xy[0, 1]) < 60].max())
                peaks.append({"name": f["name"], "kind": "peak", "p": pack(xy), "elevationM": round(summit)})
    blocks = []
    for f in buildings:
        xy = to_xy(f["geom"].exterior.coords) if f["geom"].geom_type == "Polygon" else None
        if xy is None or not inside(xy).all():
            continue
        blocks.append(pack(xy[:-1]))
        if f["name"] in LODGES:
            c = np.asarray(f["geom"].centroid.coords)
            peaks.append({"name": LODGES[f["name"]], "kind": "lodge", "p": pack(to_xy(c)), "elevationM": round(float(sample(to_xy(c))[0]))})

    # Per-cell masks: tree cover, and light spilling from runs lit at night.
    grid = shapely.points(gx.ravel(), gy.ravel())
    to_local = lambda g: shapely.transform(g, to_xy)
    woods = shapely.union_all([shapely.make_valid(to_local(f["geom"])) for f in land if f["class"] == "wood"])
    trees = np.clip(0.5 - np.where(shapely.contains(woods, grid), -1, 1) * shapely.distance(grid, woods.boundary) / 30, 0, 1)
    light = np.exp(-(shapely.distance(grid, shapely.union_all(lit_lines)) / 55) ** 2)

    low, high = float(heights.min()), float(heights.max())
    scale = (high - low) / 65535
    packed = np.round((heights - low) / scale).astype("<u2").tobytes()
    masks = b"".join(np.round(m * 255).astype("u1").tobytes() for m in (trees, light))
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{AREA['id']}.bin").write_bytes(packed + masks)
    lift_z = np.concatenate([sample(np.array(l["p"]).reshape(-1, 2)) for l in lifts])
    meta = {
        "name": AREA["name"], "center": AREA["center"], "radii": AREA["radii"], "cell": CELL_M, "cols": cols, "rows": rows,
        "low": round(low, 2), "scale": scale, "liftLowM": round(float(lift_z.min())), "liftHighM": round(float(lift_z.max())),
        "runs": runs, "lifts": lifts, "places": peaks, "buildings": blocks,
    }
    (OUT / f"{AREA['id']}.json").write_text(json.dumps(meta, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"{cols}x{rows} cells, {low:.0f}-{high:.0f} m, {len(runs)} runs ({sum(r['lit'] for r in runs)} lit), {len(lifts)} lifts, {len(peaks)} places, {len(blocks)} buildings")
    for lift in lifts:
        print(f"  {lift['name']} #{lift['number']}: {lift['lengthM']} m long, {lift['riseM']} m rise, {len(lift['towers']) // 2} towers")


if __name__ == "__main__":
    main()
