"""Local preview server. Use wrangler for Cloudflare deploys."""

from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

ROOT = Path(__file__).parent
PUBLIC = ROOT / "public"
TZ_NAME = "America/Denver"
PORT = 8787

RESORTS = [
    {
        "id": "bogus-basin",
        "name": "Bogus Basin",
        "area": "Boise",
        "lat": 43.764,
        "lon": -116.104,
        "elevationFt": 6150,
        "snotel": {"triplet": "978:ID:SNTL", "name": "Bogus Basin", "elevationFt": 6370},
    },
    {
        "id": "brundage",
        "name": "Brundage",
        "area": "McCall",
        "lat": 45.005,
        "lon": -116.155,
        "elevationFt": 5840,
        "snotel": {
            "triplet": "370:ID:SNTL",
            "name": "Brundage Reservoir",
            "elevationFt": 6280,
        },
    },
    {
        "id": "tamarack",
        "name": "Tamarack",
        "area": "Donnelly",
        "lat": 44.671,
        "lon": -116.123,
        "elevationFt": 4900,
        "snotel": {"triplet": "1016:ID:SNTL", "name": "Long Valley", "elevationFt": 4890},
    },
]

SNOW_CODES = {71, 73, 75, 77, 85, 86}
CACHE = {"snapshot": None, "lock": threading.Lock()}


def mountain_date(offset_days: int = 0) -> str:
    utc = datetime.now(timezone.utc) + timedelta(days=offset_days)
    mountain = utc - timedelta(hours=6)
    return mountain.strftime("%Y-%m-%d")


def fetch_json(url: str) -> object:
    req = Request(url, headers={"Accept": "application/json", "User-Agent": "idaho-snow"})
    with urlopen(req, timeout=20) as response:
        return json.load(response)


def latest_number(row: dict, code: str):
    for item in row.get("data") or []:
        if item.get("stationElement", {}).get("elementCode") != code:
            continue
        for point in reversed(item.get("values") or []):
            value = point.get("value")
            if isinstance(value, (int, float)) and value > -900:
                return value
    return None


def current_hour_index(times: list[str], current_time: str | None) -> int:
    if not times:
        return 0
    now = datetime.fromisoformat(current_time) if current_time else datetime.now()
    index = 0
    for i, stamp in enumerate(times):
        if datetime.fromisoformat(stamp) <= now:
            index = i
        else:
            break
    return index


def sum_snow_inches(hourly: dict, start: int, hours: int) -> float:
    values = hourly.get("snowfall") or []
    total_cm = sum(float(values[i] or 0) for i in range(start, min(start + hours, len(values))))
    return total_cm / 2.54


def chance_of_snow(hourly: dict, start: int, hours: int) -> int:
    temps = hourly.get("temperature_2m") or []
    probs = hourly.get("precipitation_probability") or []
    codes = hourly.get("weather_code") or []
    snow = hourly.get("snowfall") or []
    maximum = 0
    end = min(start + hours, len(probs))
    for i in range(start, end):
        snowy = (
            float(snow[i] or 0) > 0
            or codes[i] in SNOW_CODES
            or (temps[i] if i < len(temps) else 99) <= 34
        )
        if snowy:
            maximum = max(maximum, int(probs[i] or 0))
    return maximum


def round_num(value, digits):
    if value is None:
        return None
    return round(float(value), digits)


def build_snapshot() -> dict:
    latitudes = ",".join(str(r["lat"]) for r in RESORTS)
    longitudes = ",".join(str(r["lon"]) for r in RESORTS)
    weather_url = "https://api.open-meteo.com/v1/forecast?" + urlencode(
        {
            "latitude": latitudes,
            "longitude": longitudes,
            "current": "temperature_2m,precipitation_probability,weather_code,snowfall,snow_depth",
            "hourly": "temperature_2m,precipitation_probability,snowfall,weather_code",
            "daily": "sunrise,sunset",
            "temperature_unit": "fahrenheit",
            "forecast_days": "4",
            "timezone": TZ_NAME,
        }
    )
    forecasts = fetch_json(weather_url)
    if not isinstance(forecasts, list):
        forecasts = [forecasts]

    triplets = ",".join(r["snotel"]["triplet"] for r in RESORTS)
    snow_url = (
        "https://wcc.sc.egov.usda.gov/awdbRestApi/services/v1/data"
        f"?stationTriplets={triplets}&elements=SNWD,WTEQ&duration=DAILY"
        f"&beginDate={mountain_date(-5)}&endDate={mountain_date(0)}"
    )
    snowpack = {}
    try:
        for row in fetch_json(snow_url):
            snowpack[row["stationTriplet"]] = {
                "baseDepthIn": latest_number(row, "SNWD"),
                "snowpackSweIn": latest_number(row, "WTEQ"),
            }
    except Exception:
        pass

    resorts = []
    for index, resort in enumerate(RESORTS):
        forecast = forecasts[index]
        current = forecast.get("current") or {}
        hourly = forecast.get("hourly") or {}
        daily = forecast.get("daily") or {}
        start = current_hour_index(hourly.get("time") or [], current.get("time"))
        pack = snowpack.get(resort["snotel"]["triplet"]) or {}
        base = pack.get("baseDepthIn")
        if base is None and isinstance(current.get("snow_depth"), (int, float)):
            base = round(current["snow_depth"] * 39.3700787)
        resorts.append(
            {
                "id": resort["id"],
                "name": resort["name"],
                "area": resort["area"],
                "elevationFt": resort["elevationFt"],
                "temperatureF": round_num(current.get("temperature_2m"), 0),
                "chanceOfSnowPct": chance_of_snow(hourly, start, 24),
                "snowfallIn": {
                    "h24": round_num(sum_snow_inches(hourly, start, 24), 1),
                    "h48": round_num(sum_snow_inches(hourly, start, 48), 1),
                    "h72": round_num(sum_snow_inches(hourly, start, 72), 1),
                },
                "baseDepthIn": base,
                "snowpackSweIn": pack.get("snowpackSweIn"),
                "sunrise": (daily.get("sunrise") or [None])[0],
                "sunset": (daily.get("sunset") or [None])[0],
                "snotel": resort["snotel"],
            }
        )

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "timezone": TZ_NAME,
        "refreshHours": [6, 13],
        "sources": [
            {"name": "Open-Meteo", "url": "https://open-meteo.com/"},
            {"name": "USDA SNOTEL", "url": "https://www.nrcs.usda.gov/"},
        ],
        "resorts": resorts,
    }


def get_snapshot() -> dict:
    with CACHE["lock"]:
        if CACHE["snapshot"] is None:
            CACHE["snapshot"] = build_snapshot()
        return CACHE["snapshot"]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC), **kwargs)

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/snapshot":
            body = json.dumps(get_snapshot()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        return super().do_GET()

    def log_message(self, format, *args):
        print(f"{self.address_string()} {args[0]}")


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Idaho Snow preview: http://127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
