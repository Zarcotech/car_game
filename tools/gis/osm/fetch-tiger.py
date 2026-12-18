#!/usr/bin/env python3
"""Fetch Census TIGERweb REST fixtures (counties, places, CDPs, primary/secondary roads).

Build-time only. Writes small, provenance-stamped JSON fixtures under
tools/gis/fixtures/osm/tiger/. Uses Python stdlib only.

Usage:
  python3 tools/gis/osm/fetch-tiger.py
"""
from __future__ import annotations

import json
import os
import time
import urllib.parse
import urllib.request

AOI = {"minLon": -97.86, "minLat": 30.05, "maxLon": -97.595, "maxLat": 30.555}
ENVELOPE = f"{AOI['minLon']},{AOI['minLat']},{AOI['maxLon']},{AOI['maxLat']}"
UA = "AmeriDrive-GIS-build/0.1 (offline data pipeline)"
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "fixtures", "osm", "tiger")


def fetch_json(url: str, retries: int = 3) -> dict:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            last_err = exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"failed to fetch {url}: {last_err}")


def query_url(service: str, layer: int, params: dict[str, str]) -> str:
    base = f"https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/{service}/MapServer/{layer}/query"
    return f"{base}?{urllib.parse.urlencode(params)}"


def spatial_params(extra: dict[str, str]) -> dict[str, str]:
    params = {
        "where": "1=1",
        "geometry": ENVELOPE,
        "geometryType": "esriGeometryEnvelope",
        "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "f": "json",
    }
    params.update(extra)
    return params


def write_fixture(name: str, service: str, layer: int, params: dict[str, str], extra_meta: dict) -> None:
    url = query_url(service, layer, params)
    payload = fetch_json(url)
    if "error" in payload:
        raise RuntimeError(f"TIGERweb error for {name}: {payload['error']}")
    features = payload.get("features", [])
    out = {
        "meta": {
            "retrievedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "source": "U.S. Census Bureau TIGERweb REST",
            "service": service,
            "layer": layer,
            "requestUrl": url,
            "aoiBbox": [AOI["minLon"], AOI["minLat"], AOI["maxLon"], AOI["maxLat"]],
            "license": "Public domain (U.S. Census Bureau TIGER/Line products)",
            **extra_meta,
        },
        "featureCount": len(features),
        "features": features,
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, name)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(out, fh, indent=2, sort_keys=False)
        fh.write("\n")
    print(f"wrote {path}: {len(features)} features ({os.path.getsize(path)} bytes)")


def main() -> int:
    write_fixture(
        "counties.json",
        "tigerWMS_Current",
        82,
        spatial_params(
            {
                "outFields": "GEOID,NAME,BASENAME,STATE,COUNTY,AREALAND,AREAWATER",
                "returnGeometry": "true",
                "outSR": "4326",
                "maxAllowableOffset": "0.0005",
                "geometryPrecision": "5",
            }
        ),
        {"layerName": "Counties", "geometry": "simplified polygons, WGS84, maxAllowableOffset=0.0005 deg"},
    )
    write_fixture(
        "incorporated-places.json",
        "tigerWMS_Current",
        28,
        spatial_params(
            {
                "outFields": "GEOID,NAME,BASENAME,STATE,PLACE,AREALAND",
                "returnGeometry": "true",
                "outSR": "4326",
                "maxAllowableOffset": "0.0005",
                "geometryPrecision": "5",
            }
        ),
        {"layerName": "Incorporated Places", "geometry": "simplified polygons, WGS84, maxAllowableOffset=0.0005 deg"},
    )
    write_fixture(
        "census-designated-places.json",
        "tigerWMS_Current",
        30,
        spatial_params(
            {
                "outFields": "GEOID,NAME,BASENAME,STATE,PLACE,AREALAND",
                "returnGeometry": "false",
            }
        ),
        {"layerName": "Census Designated Places", "geometry": "none"},
    )
    write_fixture(
        "primary-roads.json",
        "Transportation",
        2,
        spatial_params({"outFields": "NAME,MTFCC,BASENAME", "returnGeometry": "false"}),
        {"layerName": "Primary Roads", "geometry": "none (tabulation only)"},
    )
    write_fixture(
        "secondary-roads.json",
        "Transportation",
        3,
        spatial_params({"outFields": "NAME,MTFCC,BASENAME", "returnGeometry": "false"}),
        {"layerName": "Secondary Roads Interstates and US Highways", "geometry": "none (tabulation only)"},
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
