#!/usr/bin/env python3
"""Extract a bbox-scoped, normalized OSM subset from a Geofabrik Texas PBF.

Requires pyosmium (installed in a throwaway venv, e.g. /tmp/opencode/venv).
Output is written to tools/gis/osm/cache/osm-corridor.extract.json and is a
build-time cache only (never committed).

Usage:
  python tools/gis/osm/extract-osm.py \
      --pbf tools/gis/osm/cache/texas-latest.osm.pbf \
      --out tools/gis/osm/cache/osm-corridor.extract.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from collections import Counter

import osmium
import osmium.osm

AOI = {
    "minLon": -97.86,
    "minLat": 30.05,
    "maxLon": -97.595,
    "maxLat": 30.555,
}

DRIVABLE_HIGHWAYS = {
    "motorway",
    "motorway_link",
    "trunk",
    "trunk_link",
    "primary",
    "primary_link",
    "secondary",
    "secondary_link",
    "tertiary",
    "tertiary_link",
    "unclassified",
    "residential",
    "living_street",
    "service",
    "road",
}

POI_TAG_KEYS = ("amenity", "shop", "tourism", "leisure", "historic", "place", "office", "craft")
SPECIAL_NODE_HIGHWAYS = {"motorway_junction", "rest_area", "services"}


def tags_to_dict(tags) -> dict[str, str]:
    return {t.k: t.v for t in tags}


def is_interesting_node(tags: dict[str, str]) -> bool:
    if not tags:
        return False
    if tags.get("highway") in SPECIAL_NODE_HIGHWAYS:
        return True
    if tags.get("place") in {"city", "town", "village", "suburb", "neighbourhood"}:
        return True
    for key in POI_TAG_KEYS:
        if key in tags:
            return True
    return False


def is_poi_way(tags: dict[str, str]) -> bool:
    if "highway" in tags:
        return False
    if not tags.get("name"):
        return False
    for key in ("amenity", "shop", "tourism", "leisure", "historic"):
        if key in tags:
            return True
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pbf", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--min-lon", type=float, default=AOI["minLon"])
    parser.add_argument("--min-lat", type=float, default=AOI["minLat"])
    parser.add_argument("--max-lon", type=float, default=AOI["maxLon"])
    parser.add_argument("--max-lat", type=float, default=AOI["maxLat"])
    args = parser.parse_args()

    min_lon, min_lat, max_lon, max_lat = args.min_lon, args.min_lat, args.max_lon, args.max_lat
    t0 = time.time()

    coords: dict[int, tuple[float, float]] = {}
    tagged_nodes: dict[int, dict[str, str]] = {}
    tagged_node_ids: list[int] = []

    fp = osmium.FileProcessor(args.pbf, entities=osmium.osm.NODE)
    header = fp.header
    pbf_timestamp = ""
    try:
        pbf_timestamp = header.get("timestamp") or ""
    except Exception:
        pbf_timestamp = ""
    count_in_bbox = 0
    for node in fp:
        try:
            loc = node.location
            if not loc.valid():
                continue
        except Exception:
            continue
        lon, lat = loc.lon, loc.lat
        if lon < min_lon or lon > max_lon or lat < min_lat or lat > max_lat:
            continue
        count_in_bbox += 1
        coords[node.id] = (lon, lat)
        tags = tags_to_dict(node.tags)
        if is_interesting_node(tags):
            tagged_nodes[node.id] = tags
            tagged_node_ids.append(node.id)
    print(f"pass1 nodes: {count_in_bbox} in bbox, {len(tagged_nodes)} tagged  ({time.time()-t0:.1f}s)", file=sys.stderr)

    needed_nodes: set[int] = set()
    ways_out: list[dict] = []
    poi_ways: list[dict] = []
    highway_counts: Counter[str] = Counter()
    skipped_outside = 0

    for way in osmium.FileProcessor(args.pbf, entities=osmium.osm.WAY):
        node_ids = [n.ref for n in way.nodes]
        inside = [nid for nid in node_ids if nid in coords]
        if not inside:
            skipped_outside += 1
            continue
        tags = tags_to_dict(way.tags)
        hw = tags.get("highway")
        if hw in DRIVABLE_HIGHWAYS:
            needed_nodes.update(inside)
            ways_out.append({"id": way.id, "nodes": node_ids, "tags": tags})
            highway_counts[hw] += 1
            continue
        if is_poi_way(tags):
            lon_sum = sum(coords[n][0] for n in inside)
            lat_sum = sum(coords[n][1] for n in inside)
            count = len(inside)
            poi_ways.append(
                {
                    "id": way.id,
                    "lon": lon_sum / count,
                    "lat": lat_sum / count,
                    "tags": tags,
                }
            )
    print(
        f"pass2 ways: {len(ways_out)} drivable, {len(poi_ways)} poi ways  ({time.time()-t0:.1f}s)",
        file=sys.stderr,
    )
    print(f"highway counts: {dict(highway_counts)}", file=sys.stderr)

    all_node_ids = sorted(set(needed_nodes) | set(tagged_nodes.keys()))
    nodes_out = []
    for nid in all_node_ids:
        lon, lat = coords[nid]
        entry = {"id": nid, "lon": round(lon, 7), "lat": round(lat, 7)}
        if nid in tagged_nodes:
            entry["tags"] = tagged_nodes[nid]
        nodes_out.append(entry)

    out = {
        "meta": {
            "source": "OpenStreetMap via Geofabrik texas-latest.osm.pbf",
            "sourceUrl": "https://download.geofabrik.de/north-america/us/texas/texas-latest.osm.pbf",
            "extractedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "pbfHeaderTimestamp": pbf_timestamp,
            "pbfBytes": os.path.getsize(args.pbf),
            "pbfMtimeUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(os.path.getmtime(args.pbf))),
            "aoi": {"minLon": min_lon, "minLat": min_lat, "maxLon": max_lon, "maxLat": max_lat},
            "bboxNodeCount": count_in_bbox,
            "drivableWayCount": len(ways_out),
            "poiWayCount": len(poi_ways),
            "highwayCounts": dict(sorted(highway_counts.items())),
        },
        "nodes": nodes_out,
        "ways": ways_out,
        "poiWays": poi_ways,
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"), sort_keys=False)
    print(f"wrote {args.out} ({os.path.getsize(args.out)} bytes) in {time.time()-t0:.1f}s", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
