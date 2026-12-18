# AmeriDrive — Nationwide World Data & GIS Architecture

_Status: M0 geographic/data decisions are recorded in [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md) and [ADR 0004](docs/adr/0004-data-contracts-streaming.md), with budgets in [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md). **The synthetic Austin builder, generated artifacts, same-origin loader, codecs, and geo helpers landed and were locally verified on 2026-12-17 (unit + browser tests, deterministic rebuild); M0 sign-off awaits product-owner approval.** Verified results are in [GAME_STATE.md](GAME_STATE.md). Full source ingestion, terrain, workers, routing/search, production streaming, caches, and world building remain planned. Acceptance gates and open spikes are in [MILESTONES.md](MILESTONES.md); feature status is mapped in [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md)._

## 1. Scope and principles

- **Goal:** all 50 states, connected and genuinely drivable interstates, multi-LOD world streaming, offline routing/search/map, POIs as real world objects, and incremental state import without engine redesign. Austin, TX is the first vertical slice only.
- **One canonical dataset:** rendering, collision, routing, search, traffic lanes and POI access derive from the same normalized source graph.
- **Offline preprocessing:** Node/TypeScript CLI orchestrating `osmium-tool`, GDAL (`gdalwarp`, `gdal_translate`) and custom binary writers. Runtime loads compact binary artifacts from our own static storage/Cache Storage/OPFS. **No requests to public map tile, geocoding or OSM servers at runtime**; CSP `connect-src 'self'`.
- **Engine-agnostic data layer:** pure TypeScript contracts/workers with no PlayCanvas imports. Engine integration belongs to explicit adapters outside the geo/data/domain layer (graphics, physics, rendering/world building, UI, and composition root).
- **Deterministic, versioned, attributed:** pinned snapshots, content hashes, stable IDs, provenance and license metadata in every manifest.

## 2. Sources, licensing and offline workflow

**Decision:** OpenStreetMap/Geofabrik is authoritative for the routable graph, exits, ramps, POIs and road names; Census TIGER/Line supplies admin boundaries, places and address ranges; USGS 3DEP supplies terrain; MRLC NLCD supplies land cover; USGS NHD + OSM supply water; state DOT open data supplements exits/rest areas/tolls where verified. All layers are pinned by snapshot date and SHA-256 in an ingest lockfile.

| Layer                                                      | Source                                                                      | License                                                   | Workflow / size                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roads, ramps, exits, POIs, brands-as-OSM, water, buildings | Geofabrik state/region/US PBF                                               | **ODbL 1.0**                                              | Pin `texas-latest.osm.pbf` (**698 MB**) or national **11.5 GB** (Dec 2026). State cuts via Geofabrik or `osmium extract -p <state>.poly`; filter with `osmium tags-filter` (`highway=*`, `place=*`, `boundary=administrative`, POI tags, `building=*`, `landuse/natural/waterway`). State extract sizes range from ~21 MB (Delaware) to 1.2 GB (California); regional US extracts: South 3.9 GB, West 3.2 GB, Midwest 2.4 GB, Northeast 1.7 GB. |
| Admin boundaries, places, counties, ZCTAs, address ranges  | Census TIGER/Line (latest vintage)                                          | **Public domain**                                         | Per-state shapefiles (roads fallback, `ADDRFEAT`/address ranges, places/counties/ZCTA); national boundary/place files small. Use per-state, not national all-roads/address wholesale.                                                                                                                                                                                                                                                           |
| Terrain                                                    | USGS 3DEP 1 arc-second (~30 m) 1°×1° GeoTIFF                                | **Public domain**                                         | Download intersecting tiles, resample/downsample to our chunk grid, discard raw tiles. Texas ≈ **110–140 tiles (~3 GB raw, ~26 MB each)**; CONUS several hundred to ~900 tiles, tens of GB raw. 1/3 arc-second only for small local hero packs.                                                                                                                                                                                                 |
| Land cover / vegetation                                    | MRLC NLCD 30 m CONUS                                                        | **Public domain**                                         | ~1–2 GB raw; downsample to per-chunk land-cover class grid.                                                                                                                                                                                                                                                                                                                                                                                     |
| Water                                                      | USGS NHD + OSM water polygons                                               | **Public domain** / ODbL                                  | Normalize to water polygons/lines; NHD for completeness, OSM for local match.                                                                                                                                                                                                                                                                                                                                                                   |
| Exit lists, tolls, rest areas, traffic counts              | State DOT open data (TxDOT first), FHWA HPMS optional                       | **Varies — verify per dataset** (many public domain/open) | Optional enrichment adapter; store per-record provenance; never block core pipeline on unverified licenses.                                                                                                                                                                                                                                                                                                                                     |
| 2D map tiles                                               | **Self-generated** from normalized graph/places (no runtime public servers) | ODbL for OSM-derived; ours for styling                    | Offline generator z0–14; Geofabrik Shortbread TX (822 MB MVT) or `tilemaker` may be used as reference/validation, but shipped tiles come from our pipeline for schema consistency.                                                                                                                                                                                                                                                              |

**ODbL handling (important):**

- Keep OSM-derived artifacts clearly delimited (`states/<fips>/...`, `national/core`) with provenance tags.
- Ship `LICENSE-ODbL.txt`, `ATTRIBUTION.md`, and in-game attribution ("© OpenStreetMap contributors, ODbL 1.0") on the map, credits and attribution panel, alongside TIGER/USGS/MRLC/NHD credits.
- Offline state packs may distribute a derivative database. Conservative approach: license the data packs under ODbL 1.0, publish pack schema/source-offer path, keep code separate ("Produced Work" vs "Derivative Database" boundary needs legal review; no legal guarantee has been given).
- Do not merge proprietary or license-incompatible data into the OSM-derived database. Terrain, land cover, brand registry and traffic profiles live in separate files.
- Row `source`/provenance in datasets allows audit.

**Offline geocoding:** TIGER address ranges (street + left/right from/to + parity + state/county/city) plus OSM `addr:*` and places/interstates/exits compiled into per-state search packs and a national place/interstate/brand pack. No external geocoder or network calls.

**No runtime public servers:** all tiles/chunks/packs are static files on our origin/CDN under deterministic paths. Vite `base: './'` requires resolving via `import.meta.env.BASE_URL`/`document.baseURI`/`new URL(..., import.meta.url)`, never hardcoded `/data`.

## 3. Coordinate systems, precision and tile scheme

### 3.1 Coordinates and precision

The implemented M0 helper behavior and integration boundary are normative in [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md).

- **Storage/interchange:** EPSG:4326 WGS84, stored as `int32` × 1e-7° (`lonE7`, `latE7`; ≈1.11 cm latitude resolution; fits ±180°/±90°). Decoded to double precision at runtime.
- **Runtime authoritative state:** double-precision geodetic/ECEF for session, routing and saves. Distances computed from geographic/source metric lengths — **never raw Web Mercator distances**.
- **Engine:** per-chunk local ENU meters, right-handed Y-up: **+X east, +Y up, +Z south** (heading north = −Z; heading 0 = north, clockwise). Only chunk-relative positions go to `Float32Array`/PlayCanvas.
- **Floating origin:** the implemented default threshold is **8,000 m**, where float32 position resolution is approximately 1 mm. Rebase increments `originRevision`; `shiftLocal` is the new origin in the old frame, so old local positions become `oldLocal - shiftLocal`. Async results carrying stale revisions are discarded. M2 must apply the shift in one fixed-simulation transaction to the vehicle, static near bodies, chunk roots, camera, and relevant velocity/raycast/suspension state; the M0 helper does not itself move those systems. Saves store geographic position.
- **2D map addressing:** EPSG:3857 Web Mercator XYZ quadtree, for addressing only.
- **Vertical datum:** 3DEP heights are orthometric, not WGS84 ellipsoid heights. The manifest declares the vertical datum/geoid handling per dataset; never silently mix orthometric and ellipsoidal heights. M0 geodesy passes altitude through and performs no geoid conversion. Gameplay Y uses the declared orthometric height policy; bridge decks/tunnels override raw DEM in the road profile.

### 3.2 Tile scheme decision

**One canonical key everywhere:** `tileKey = z * 2^38 + x * 2^19 + y`, evaluated with safe-integer arithmetic (not 32-bit bitwise shifts). Zoom is 0..19, x/y occupy 19 bits, the result is checked with `Number.isSafeInteger`, and string form `z/x/y` is used for paths and hashing. See [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md).

- Aligns 2D map tiles and world chunks, gives free power-of-two LOD hierarchy/fallback and trivial bounds math.
- **Tradeoff analysis:** H3 gives equal-area hexes and uniform adjacency (good for POI proximity/coverage) but aperture-7 hierarchy does not nest cleanly for render/terrain quadtrees. S2 gives nested spherical quadtree cells (good for routing partitions) but does not align with map/render tiles. Geohash prefix queries are simple but distort with latitude and do not nest with render/map tiles. We therefore use the **Web Mercator quadtree for world/render/map/routing tile addressing** and a plain z14-tile + sorted-array index for POIs (sufficient; no second global indexing system).
- **Metric constraint:** Web Mercator is an addressing/indexing scheme only, never a distance or physics coordinate system. Antimeridian x-wrap is handled explicitly for the Aleutians, +180° longitude wraps to x=0, and Web Mercator is valid to ±85.0511°.
- **High-latitude correction:** ground width is `2πR·cos(lat)/2^z`; high-latitude tiles cover **less** ground, so **more** tiles fit within a meter-based streaming radius. Earlier wording saying tiles were “larger in Alaska” was backwards.

| Location               | z15 ground width | z13 ground width |
| ---------------------- | ---------------: | ---------------: |
| Austin (30.2672° N)    |         ≈1,056 m |         ≈4,225 m |
| Anchorage (61.2181° N) |           ≈589 m |         ≈2,355 m |
| Fairbanks (64.8378° N) |           ≈520 m |         ≈2,080 m |
| Utqiaġvik (71.2906° N) |           ≈392 m |         ≈1,569 m |

Streaming radii remain metric and tile→ground scale is computed per tile. Alaska tile counts/content variance still require measurement; **zone-projected metric chunks remain the fallback** if budgets are unacceptable.

### 3.3 Chunk/LOD hierarchy

Cell widths below are approximate at US mid-latitudes. They shrink with latitude according to §3.2; Alaska streaming must budget the resulting higher tile count for a fixed meter radius.

| Level             | Zoom    | Approx. cell width | Contents / use                                                                                                                                   |
| ----------------- | ------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **L0 Nationwide** | z7      | ~220–310 km        | Overview only: state boundaries, interstate/US-highway skeleton, city labels; map-only plus coarse globe backdrop.                               |
| **L1 Regional**   | z10–z11 | ~20–39 km          | Terrain 1–2 km grid/mesh; interstates + US/state highways + major roads simplified; cities, coarse water; streaming context.                     |
| **L2 Local**      | z13     | ~3.5–4.9 km        | All drivable roads, 60–90 m terrain, simplified building footprints, POIs/access links, vegetation instances, collision proxies.                 |
| **L3 Near**       | z15     | ~0.9–1.2 km        | Detailed road ribbons, bridges/overpasses, driveways, parking/fuel layouts, props/signs, 30 m terrain, interior triggers, high-detail collision. |
| **Routing tiles** | z12     | ~7–10 km           | Adaptive/occupancy-pruned graph tiles; split at state borders with boundary nodes and cross-tile connector edges.                                |

- Graph/road edges crossing chunk boundaries are cut at a deterministic boundary node; each tile knows neighbor connectors so rendering and routing stay continuous.
- Map tiles: z0–14 (z0–8 national overview pack; z9–14 per state); custom compact vector format.
- **Versioned chunk key:** dataset version + tile ID + LOD/representation + payload schema version (architect requirement; paths under `data/v1/...` alone are insufficient for cache/version safety).

## 4. Data schemas (TypeScript-friendly)

The implemented M0 container is **ADR1**: little-endian, a 16-byte header (`magic`, container version `u16`, flags `u16`, section count `u16`, payload schema version `u16`, total length `u32`), 16-byte section entries (type/flags/offset/length/count), and 4-byte-aligned payload offsets. Section IDs are Strings=1, Nodes=2, Edges=3, POIs=4, Shape=5. The sample graph v1 uses fixed-width Node 20 B, Edge 44 B, POI 32 B, and ShapePoint 8 B records; its normative enums and validation live in `src/data/formats/sampleGraph.ts`. Exact contracts and current gzip requirements are in [ADR 0004](docs/adr/0004-data-contracts-streaming.md).

The production schemas below are planned extensions, not formats already emitted by the synthetic builder. Bulk artifacts use versioned binary sections; JSON is reserved for small manifests, attribution, brand registry, and config. Current M0 gzip decoding requires `DecompressionStream('gzip')` and fails explicitly if unavailable.

### 4.1 Road graph (columnar, directed edges)

```text
Node:   id u32, lonE7 i32, latE7 i32, elevM f32 (opt), flags u16, tile u32
Edge:   id u32, from u32, to u32, reverseEdge u32|0xFFFFFFFF,
        class u8 (motorway, trunk, primary, secondary, tertiary, unclassified,
                  residential, service, living_street, track, ramp, ferry),
        flags u16 (oneway, toll, bridge, tunnel, ramp, roundabout, divided,
                   private, unpaved, connector, restricted, hov),
        lengthCm u32, speedKph u8, lanes u8, surface u8, access u8,
        refId u32, nameId u32, destRefId u32, shapeOff u32, shapeLen u16,
        junctionId u32|0xFFFFFFFF, stateFips u8
Shape:  relative lonE7/latE7 deltas or local i16/i32 meter deltas per edge
```

- One directed edge per direction; shared geometry referenced by `shapeOff`.
- Attributes cover `lanes`, `maxspeed`, `oneway`, `surface`, `toll`, `bridge`, `tunnel`, `access`, `ref`, `name`.
- `motorway_junction` nodes and `destination`/`exit_to` tags feed exits.
- Turn restrictions come from `type=restriction` relations and apply at junction nodes during search expansion; barriers/access respected.
- **Model choice:** centerline graph, not nationwide lane-level graph. Lane counts and optional `turn:lanes` hints drive lane geometry/guidance where tagged; full lane-level routing across the USA is too large and unreliable. Curated/local hero areas may add richer lane metadata without changing the schema contract.

### 4.2 Interchange, exit and ramp

```text
Interchange: id, nodeId, type u8 (diamond, cloverleaf, stack, trumpet, parclo,
             SPUI, DDI, roundabout, other), exitRef string, name string,
             motorwayEdgeIds[], rampEdgeIds[], destinations[],
             facilities flags (restArea, servicePlaza, weighStation, fuel),
             toll bool, split bool (A/B), stateFips
```

- Ramps are normal edges (`class=ramp`, `junctionId`) so routing uses the same graph.
- Frontage/service roads keep their own class/flags and are linked to the motorway corridor/interchange where tagged.
- Exits carry `ref`, `name`, `destinations`, direction, split A/B and confidence (tagged vs inferred). Inferred exits are flagged, never silently fabricated.
- Rest areas, service plazas, truck stops and welcome centers are represented as POIs/facilities linked to exits or motorway rest-area access (where mapped) with dedicated enum `restArea`/`servicePlaza`/`truckStop`/`welcomeCenter`.

### 4.3 Places and admin areas

```text
Place: id, name, kind (state|county|city|town|cdp|zcta), adminLevel,
       stateFips, countyFips, population u32, lonE7, latE7,
       bbox[4], polygonRef (simplified boundary)
```

### 4.4 POIs, businesses and brands

```text
Poi: id u64, source u8, kind u8 (fuel, evCharging, restaurant, fastFood, cafe,
     hotel, grocery, convenience, repair, dealership, parking, truckStop,
     restArea, pharmacy, hospital, retail, attraction, ...),
     tags u32 (bitfield + extensible tag table), brandId u16|null,
     name, address{houseNumber,street,city,state,postal,full},
     lonE7, latE7, elevM f32,
     access{nodeId, edgeId, drivewayPolylineRef, snapDistCm},
     parking{spaces u16, surface u8, layoutHint u8},
     fuel{pumpCount u8, canopy bool, diesel bool, truckLanes u8},
     amenities u32 (restrooms, showers, air, wifi, ATM, carWash, propane,
                    truckParking, foodCourt, ...),
     hours u16 (encoded days/time), phone, buildingRef, interiorPackId,
     quality u8, searchBlobOff u32

Brand: brandId, category, canonicalName, displayName, licensed bool,
       fictionalName, archetype, palette, logoAsset (only if licensed/fictional)
```

- **Category extensibility:** `kind` is backed by a registry/string table, so new business categories can be added without schema redesign.
- `layoutHint` enumerates site archetypes: `frontLot`, `sideLot`, `pumpsUnderCanopy`, `pullThroughTravelCenter`, `stackedRestaurant`, `parkingGarage`, plus travel-center parameters.
- **Buc-ee's-class travel centers:** `travelCenter` archetype with variant parameters (pump island count 60–120, store footprint, car wash, food counters, EV canopy, pull-through lanes, parking fields), generated modularly rather than one bespoke model. Do not make every location identical.
- Access: POIs snap to nearest drivable edge (≤80 m urban, ≤300 m rural), preferring existing `service=driveway|parking_aisle`; otherwise synthesize a non-public access link (`connector`) and mark it. Every POI must be reachable from the graph via its access link. Real OSM building footprints are used when available; archetype pads are the fallback.
- **Brand policy:** OSM names may contain trademarks; ODbL does not license logos/trade dress. Unlicensed real brands are stored only as internal matching metadata; runtime displays fictional names/logos and generic trade dress. Real branding requires a license registry entry/clearance.

### 4.5 World/render chunk payloads

Each world chunk contains sectioned payloads: road render geometry/attributes (ribbon centerline, class, width, lanes, bridge/tunnel/layer), terrain height grid, water polygons, land-cover classes, simplified building footprints, POI prop anchors/sign data, deterministic scatter seeds, collision proxies, traffic/speed hints and POI/interior metadata where applicable.

- **Vertex budgets:** z13 chunk ≤ 80k vertices; z15 chunk ≤ 150k vertices; terrain 65×65 or 129×129 grid at z13/z15.
- Positions quantized `uint16` against chunk-anchor bounds with mesh origin at chunk anchor; indices `uint16` where possible.
- Do not pre-bake every road as one global mesh; serialize edges/attributes and build ribbons in workers/loader, caching generated buffers.
- Collision proxies are engine-agnostic: road ribbon collider + terrain heightfield + simplified building boxes/convex hulls + bridge/barrier proxies; the PlayCanvas/Ammo adapter converts them.
- Road elevation is sampled from 3DEP and stores bridge deck interpolation/tunnel bore profile; terrain is conformed to the road bed near carriageways and has outer-edge skirts.
- Terrain uses **one global deterministic grid** sampled bilinearly at chunk boundaries to prevent seams. DEM voids/water fill nearest valid.

### 4.6 2D map tiles (`.admt`)

Custom compact vector format with layers: water, landuse, boundaries, roads by class, shields, labels, POIs; generalized per zoom z0–14 (z0–8 national, z9–14 per state). Rendered by our Canvas2D map; no MapLibre/MVT runtime dependency required (MVT/tilemaker may serve as build reference/validation).

## 5. Offline preprocessing pipeline

The full production stages below are planned. M0 implements only the deterministic synthetic fixture → sample graph/manifest/attribution path described in [ADR 0004](docs/adr/0004-data-contracts-streaming.md); it does not ingest OSM, TIGER, 3DEP, NLCD, NHD, or DOT data.

Stages (deterministic given pinned inputs: sorted IDs, stable hashing, no timestamps in payloads):

1. **Fetch & pin:** download PBF/state, TIGER, 3DEP tiles, NLCD; write `ingest.lock.json` (URL, date, SHA-256). Cache raws outside repo.
2. **Extract/filter:** `osmium extract` state polygon with **~5 km border buffer** (so cross-border roads exist), `osmium tags-filter`; route-independent output.
3. **Normalize graph:** parse nodes/ways/relations; classify drivable ways; split at shared nodes/endpoints/intersections; create directed edges and shape arrays; map tags to schema; exclude foot/cycle-only; derive `bridge/tunnel/toll/access/lanes/speed/surface/ref/name`. State extracts clip at borders, so border ways are stitched in the national build with coordinate-based deterministic joins and dedupe by OSM way ID.
4. **Topology/connectivity:** link `motorway_junction` nodes to interchanges/ramps; verify motorway ramp reachability; apply turn restrictions/barriers; grade-separated crossings without shared nodes stay disconnected. **Validation:** largest strongly connected component per state and national core; report isolated ramps, dead-end interstates, zero-length/duplicate edges, illegal oneway flips, border stubs, POI snapping outliers.
5. **POI & access snapping:** normalize POIs; attach to nearest drivable edge; prefer driveways/parking aisles; synthesize access connector otherwise; link building footprints; assign parking/fuel layout hints; ensure reachability.
6. **Routing tiles + hierarchy:** partition into z12 routing tiles; extract boundary nodes/connectors and cross-tile connector edges; build **Core CH** over motorway/trunk/primary (national, offline) and per-tile local edge arrays. Local routing uses A* over on-demand tiles; Core CH handles long distance. Validate CH query equals A* on sampled OD pairs; check weight symmetry/oneway.
7. **Search/geocoding index:** normalize names (diacritics, St/Street, N/North, "I-35"/"IH 35"/"Interstate 35", brand aliases); build national places/interstates/exits/brands/category dictionary and per-state address/POI packs. Address index: TIGER range records keyed by normalized street + city with parity/from-to/side interpolation plus OSM address points; prefix buckets + sorted term table. Offline reverse geocode = nearest edge + address range.
8. **World/render chunks:** generate terrain chunks from 3DEP on one global grid; road render geometry per z13/z15 (ribbons by class/lanes; separate bridge decks; tunnel bores/portals; lane markings procedural via UV/attributes); simplify building footprints; vegetation from NLCD/OSM; quantized meshes, collision proxies, POI anchors, sign data. Enforce vertex budgets.
9. **2D map tiles:** custom `.admt` vector tiles z0–14 with generalization per zoom.
10. **Traffic data:** no live feed. Per-edge static speed model from class/speed limit + **synthetic** time-of-day factors, flagged `synthetic: true`; schema supports optional DOT historical profile import later.
11. **Package/validate:** per-state pack + national core with manifest, hashes, license/provenance, deterministic build ID; run validators and sampled route tests in CI.

**Curated overrides:** support deterministic, versioned patch inputs (e.g., interchange/exit fixes, POI/brand seeds, access repairs) applied after OSM normalization with provenance; never edit runtime data by hand.

**Incremental state import:** drop/rebuild one `states/<fips>/` directory, regenerate state search/map/world; rebuild national Core CH only if motorway/trunk/primary or border connectors changed. Border cells/corridors use the national/regional extract and overlap buffers; dedupe by OSM IDs and deterministic cell ownership. Build packs by spatial cell, bundled per state for download.

### 5.1 Artifact layout

```text
data/v1/manifest.json                    # versions, state packs, hashes, licenses
data/v1/attribution.json, licenses/*
data/v1/national/
  core-graph.adrg  core-ch.adch
  places.adpl  interstates.adix  exits.adix  brands.adbr  search-national.adsi
  map/z0..8/*.admt
data/v1/states/tx/                       # <fips> pack
  pack.json
  graph/z12/{x}/{y}.adrg.gz              # routing tiles
  search/address.adsi.gz  pois.adsi.gz  places.adsi.gz
  world/z13/{x}/{y}.adwc.gz              # road/POI/building/collision render chunk
  world/z15/{x}/{y}.adwc.gz              # near chunk
  terrain/z13/{x}/{y}.adht.gz  terrain/z15/{x}/{y}.adht.gz
  map/z9..14/{x}/{y}.admt.gz
  pois/{x}/{y}.adpoi.gz
```

### 5.2 Size estimates (planning targets — full Texas/3DEP spike remains open)

| Artifact                            | Estimate (compressed unless noted)    | Notes                                                                                                                                                                                                                        |
| ----------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TX raw PBF                          | **698 MB**                            | + neighbor corridor extracts if not using national build: NM 131 MB, OK 164 MB, AR 96.7 MB, LA 141 MB (~1.23 GB); plus TIGER (~200–500 MB), 3DEP TX (~3 GB raw), NLCD (~1–2 GB CONUS). Build scratch 15–30 GB, RAM 16–32 GB. |
| TX filtered/normalized intermediate | ~150–300 MB                           | Before final packing.                                                                                                                                                                                                        |
| **Austin metro starter slice**      | **25–60 MB**                          | M2 vertical slice.                                                                                                                                                                                                           |
| **Texas state pack**                | **~200–350 MB** (gate ≤400 MB)        | Graph 20–40 MB, terrain 40–80 MB (90–120 m regional + 30 m near populated areas), POIs/buildings 30–80 MB, search 15–30 MB, map 20–40 MB.                                                                                    |
| **Nationwide core pack**            | **~80–200 MB**                        | Core CH + places + exits + search + z0–8 map; loaded lazily/on demand.                                                                                                                                                       |
| **All 50 states fully enriched**    | **~8–20 GB total**                    | Optional per-state packs; never required at once.                                                                                                                                                                            |
| Typical streamed chunk              | 0.25–1 MB, hard review threshold 2 MB | Architect gate.                                                                                                                                                                                                              |

Full-USA raw PBF = **11.5 GB**; raw inputs are build-time only and never shipped to the browser. Runtime never loads the country wholesale.

## 6. Runtime architecture

This section is the production design. M0 implements the single synthetic dataset loader, validation, and boot progress—not the streamer, workers, routing/search services, caches, or world builder below. Request identity, lifecycle, and ownership requirements are summarized in [ADR 0004](docs/adr/0004-data-contracts-streaming.md).

### 6.1 Streaming manager

- Runs on the main thread for orchestration only; parsing/meshing in **2–4 workers** (`hardwareConcurrency` capped; Chromebooks often 2 workers).
- Inputs: player geodetic pose + velocity + active route.
- Residency starting values: near L3 (z15) radius **~1.5–2 km**, prefetch cone **300–600 m ahead** at highway speed / **6–10 s lookahead**, plus next 1–2 z13 chunks along the route; local L2 (z13) radius **~4–6 km**; regional L1 (z10–11) radius **~30–50 km**. Separate collision/interior radii are configured independently (architect).
- Hysteresis: load at R, unload at **1.5R**; keep one-ring neighbors; priority = route distance-ahead × class × visibility; cancellation via `AbortController`/request tokens; strict budgets (bytes, chunk count, worker queue).
- Parent-LOD fallback: always render parent chunk (e.g., z13→z11 coarse) until child ready; no blank pop.
- Main-thread integration budget **~2–4 ms/frame**, time-sliced; no synchronous parse. Progress uses manifest byte counts and download/decode/upload stages.

### 6.2 Caching and storage

- **Cache Storage** for immutable, content-hashed streamed chunks/tiles (cache name per data version, LRU cap by quota, **default 1 GB, user-configurable**). Planned for production; not used by the M0 sample loader.
- **OPFS** for user-downloaded full state packs and generated buffers; LRU cleanup and quota checks.
- **IndexedDB** only for small mutable state: user POIs, settings, save games, pack registry.
- Stream chunks individually for local driving; do not block on a full-state download. An offline state pack is optional and installed before a trip when internet-free operation is needed.
- Handle `navigator.storage.estimate()`, persistence request/denial, quota exhaustion, eviction, corrupt/incomplete downloads; verify pack hash; fall back to per-chunk network streaming if quota is low.
- **Atomic versioning:** graph, CH, search, chunks and manifest never mix versions; Core CH mismatch falls back to tiled A*.

### 6.3 Routing worker

- **Core CH** (nationwide motorway/trunk/primary, compact typed arrays, loaded lazily on first route > ~20–30 km or after idle) + **local A\*** over loaded/on-demand **z12 routing tiles** (origin/destination tiles and core-access corridor).
- Core access: local A* from origin to nearest core node → CH query → local A* from destination core node. Short routes stay local.
- Alternatives: plateau/penalty reruns + via-node candidates; avoid options (tolls, unpaved, restricted) as edge filters; turn restrictions as node-expansion constraints.
- Reroute: off-route distance > 30–50 m sustained; targets **≤150 ms warm reroute, ≤500 ms cold** (excluding tile fetch; cached tile load ~50–300 ms). Core CH query target **≤50 ms**.
- Offline coverage: disconnected components (Alaska/Hawaii/Canada/islands) return structured `NO_ROUTE`/`DISCONNECTED` with reason. Local-tile fallback = A* only over cached tiles, reporting incomplete coverage. No route across water; explicit ferry/teleport is a game-layer feature, not a fake graph edge (ferry edges where modeled must be real ferry routes).
- CH writes are not incrementally updated in-browser: Core CH is rebuilt offline per release; state updates rebuild it only if high-class edges/border connectors changed.

### 6.4 Search worker

- Prefix lookup against national/state search indexes; category/brand/exit/interstate queries; reverse geocode; ranked candidates with center, kind, POI IDs and confidence.
- Load state address/POI packs on demand by viewport/state context; LRU memory cap.
- National gazetteer is always available; state shards enable statewide/nationwide POI/address search without holding everything in RAM.

### 6.5 2D navigation map

- Own Canvas2D renderer consuming `.admt` tiles plus direct routing/world data at high zoom; labels and POI markers from search/spatial index; route highlight from `RouteResult`; heading/player marker; locally generated interstate/US/state shield sprites; attribution corner; day/night styling via style swap (no proprietary Google assets/trademarks/data).
- Works offline once packs/chunks are cached; map data is independent of 3D chunk residency.

### 6.6 World builder (PlayCanvas side only)

- Consumes chunk payloads, builds PlayCanvas meshes/materials/colliders (Ammo adapter per architecture), places props/POIs/interiors, applies local-ENU→PlayCanvas transforms.
- Terrain/road height queries come from the data layer; road elevation overrides raw DEM for bridges (interpolate between approaches) and tunnels (terrain above, road profile below). Dam/river cuts and DEM voids: bilinear sample from global DEM grid; nearest-valid fill at borders.
- Shared materials/atlases and instancing; colliders only near the player.

### 6.7 Traffic and attribution

- No live traffic feed; synthetic time-of-day speed factors flagged `synthetic: true`. Optional future DOT historical profile import through the same interface.
- `AttributionService` exposes text/HTML and per-layer source/license records for the map, About and credits.

## 7. Engine-agnostic interfaces

Located in pure TS modules (`src/geo`, `src/data/contracts`, `src/world/streaming`, `src/navigation/workers`, `src/search`), consumed by the `src/world/spawning` adapter. No PlayCanvas types cross this boundary. **Reconciliation addition:** every pose/local query/result carries an `originRevision` so async results from a pre-rebase origin are rejected.

```ts
type LonLat = { lon: number; lat: number };
type GeoPose = LonLat & { altM: number; headingDeg: number; originRevision: number }; // 0=N, clockwise
type TileKey = { z: number; x: number; y: number };
type Vec3 = [number, number, number]; // local meters: +X east, +Y up, +Z south

interface GeoMath {
    tileKeyToId(t: TileKey): number;
    idToTileKey(id: number): TileKey;
    pointToTile(p: LonLat, z: number): TileKey;
    tileBounds(t: TileKey): { west: number; south: number; east: number; north: number };
    geoToLocal(origin: LonLat, p: LonLat, altM?: number): Vec3;
    localToGeo(origin: LonLat, v: Vec3): LonLat & { altM: number };
    meterPerDegLat(latDeg: number): number;
    meterPerDegLon(latDeg: number): number;
}

interface ChunkStreamer {
    update(pose: GeoPose, velocity: Vec3, route?: RouteHandle): void;
    request(key: TileKey, lod: 0 | 1 | 2 | 3, priority?: number): Promise<ChunkHandle>;
    cancel(key: number): void;
    subscribe(ev: 'chunkReady' | 'chunkEvicted' | 'progress', cb: (e: StreamEvent) => void): () => void;
    stats(): { resident: number; bytes: number; pending: number; cacheHitRate: number };
    configure(opts: { nearRadiusM: number; localRadiusM: number; cacheBudgetBytes: number; workers: number }): void;
}

interface TerrainService {
    heightAt(p: LonLat): Promise<number>; // meters MSL/orthometric; void → nearest valid
    heightLocal(origin: LonLat, v: Vec3): Promise<number>;
    normalAt(p: LonLat): Promise<Vec3>;
    roadHeightAt(edgeId: number, sMeters: number): number; // bridge/tunnel aware when loaded
    prefetch(keys: TileKey[]): void;
}

interface RoadQuery {
    nearestEdge(p: LonLat, opts?: { maxDistM?: number; classes?: RoadClass[] }): EdgeMatch | null;
    edgesInTile(key: TileKey): RoadEdge[];
    edgeGeometry(edgeId: number): LonLat[]; // shape, cached
    edgeAt(edgeId: number): RoadEdge;
    edgeSpeed(edgeId: number): number;
    isDrivable(edgeId: number): boolean;
}

interface RoutingService {
    route(req: RouteRequest): Promise<RouteResult>;
    reroute(req: RouteRequest, currentEdgeId: number, sMeters: number): Promise<RouteResult>;
    coverage(bbox: GeoBounds): RouteCoverage;
    cancelRoute(token: number): void;
}
type RouteRequest = {
    from: LonLat;
    to: LonLat;
    waypoints?: LonLat[];
    profile: 'car';
    avoid?: { tolls?: boolean; unpaved?: boolean; restricted?: boolean };
    alternatives?: number;
    timeBucket?: number;
};
type RouteResult =
    | {
          ok: true;
          distanceM: number;
          durationS: number;
          geometry: LonLat[];
          edges: { id: number; fromS: number; toS: number }[];
          steps: Maneuver[];
          exits: ExitInfo[];
          alternatives?: RouteSummary[];
      }
    | { ok: false; reason: 'NO_ROUTE' | 'DISCONNECTED' | 'NO_COVERAGE' };
type Maneuver = {
    kind: 'depart' | 'turn' | 'ramp' | 'merge' | 'exit' | 'fork' | 'roundabout' | 'arrive';
    instructionKey: string;
    params: Record<string, string | number>;
    at: LonLat;
    edgeId: number;
    distanceM: number;
    durationS: number;
    exitRef?: string;
};

interface SearchService {
    search(q: string, opts?: { near?: LonLat; limit?: number; kinds?: SearchKind[] }): Promise<SearchResult[]>;
    suggest(prefix: string, near?: LonLat): Promise<SearchResult[]>;
    reverse(p: LonLat): Promise<ReverseGeocode | null>;
    resolveAddress(addr: ParsedAddress): Promise<SearchResult[]>;
}
type SearchResult = {
    id: string;
    kind: 'place' | 'address' | 'poi' | 'interstate' | 'exit' | 'category' | 'brand' | 'state';
    title: string;
    subtitle: string;
    center: LonLat;
    score: number;
    poiId?: number;
    edgeId?: number;
    exitRef?: string;
    brandId?: number;
};

interface PoiService {
    query(
        bounds: GeoBounds | TileKey,
        filter?: { kinds?: number[]; brandIds?: number[]; amenities?: number }
    ): Promise<Poi[]>;
    get(id: number): Promise<Poi | null>;
    access(poiId: number): Promise<PoiAccess>;
    parkingLayout(poiId: number): Promise<ParkingLayout>;
    brandDisplay(brandId: number): BrandDisplay; // fictionalized unless licensed
}

interface TrafficService {
    speedFactor(edgeId: number, timeBucket: number): number; // 1.0 = free-flow
    setSynthetic(enabled: boolean): void;
}

interface MapTileService {
    tile(key: TileKey): Promise<MapTileData>;
    labelsFor(bounds: GeoBounds, zoom: number): Promise<LabelRecord[]>;
    attribution(): AttributionInfo;
}

interface AttributionInfo {
    text: string;
    html: string;
    layers: { layer: string; source: string; license: string; licenseUrl: string }[];
}
```

All methods are promise/callback-based and worker-backed. PlayCanvas code converts local `Vec3` to entities and renders.

## 8. Validation and QA gates

Unit/offline validators and CI:

- Zero-length edges, self-loops, duplicate edges; oneway/geometry direction consistency.
- Largest strongly connected component per state and for the national core; disconnected components reported.
- Interstate graph strongly connected across lower 48 and within each state; ramp endpoints attach to drivable network; motorway exit reachability rate reported (target ≥99.5% with documented exceptions).
- Cross-state/border connectivity: border ways stitched with matching coordinates/refs; stubs flagged; no seam gaps.
- `maxspeed`/lane sanity, bridge/tunnel/layer/surface consistency, access restrictions.
- POI snapping distance distribution and reachability via access link; layout hints valid.
- Address interpolation validity; search golden queries (places, interstates, exits, brands, categories, addresses, aliases).
- Terrain vs road elevation mismatch checks; chunk boundary seams.
- Golden route smoke tests: Austin→Dallas→Oklahoma City→Chicago, LA→NYC, Miami→Seattle, I-10/I-95 corridors; compare distance/time against reference A*/expected ranges.
- Tile completeness/LOD parity, manifest hash verification, size/memory budgets.
- Determinism: byte-identical outputs for same source snapshot and tool version (build timestamps only in manifest); hash all artifacts; verify on two independent machines.
- Runtime smoke: zero requests to non-self origins; offline pack operation; no dataset-version mixing.
- Spike measurements: TX edge counts, pack sizes, ramp connectivity rate, TIGER rural address coverage, core CH memory/build time, 2D map label/shield performance, long-route prefetch bandwidth.

## 9. Risks, unknowns and fallbacks

| Risk / unknown                                                            | Fallback / action                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Full-USA build scale/time** (11.5 GB PBF + TIGER + 3DEP)                | Per-state Geofabrik extracts with ~5 km buffers, parallel state builds, cached intermediates, discard raws; build core from regional extracts; never block gameplay on national build. Spike TX wall time/RAM first.                        |
| **OSM ramp/exit quality** (missing/inconsistent refs and ramps)           | Infer interchanges from geometry + topology, supplement with state DOT exit lists and TIGER; mark inferred exits with confidence; validator flags unmatched ramps; spike top 20 TX interchanges.                                            |
| **ODbL derived database**                                                 | Legal review; ODbL-license data packs, attribution everywhere, source-offer page, keep OSM-derived files separate. No legal guarantee yet.                                                                                                  |
| **Chromebook memory/storage** (4 GB CB-Low profile, eMMC, quota/eviction) | On-demand state packs, default 1 GB user-adjustable cache (lower caps may be configured), lower-detail L1 fallback, low-RAM worker caps, no whole-state residency, on-demand Core CH; physical CB-Low acquisition/measurement remains open. |
| **Borders/precision** (state extract clipping, NAD83/WGS84 ~1–2 m)        | Extract with 5 km buffer; merge border connectors in national build; deterministic coordinate resnap; 1e-7° ints; chunk-overlap skirts and shared global terrain sampling.                                                                  |
| **High-latitude tile scaling** (Web Mercator)                             | Corrected formula shows smaller ground tiles and more tiles per fixed meter radius in Alaska; measure tile counts/memory/prefetch and retain zone-projected metric chunks as fallback.                                                      |
| **Alaska/Hawaii/Canada**                                                  | Separate components; `DISCONNECTED` with UI explanation; Canada/Mexico excluded initially; border stubs marked `international` and not routed unless a future pack adds them; internal AK/HI networks supported.                            |
| **Bridges/tunnels vs DEM**                                                | Vertical-profile overrides (smooth deck interpolation, tunnel bore under terrain); road collider separate from terrain; avoid DEM poke-through near road bed.                                                                               |
| **CH incremental updates**                                                | Offline rebuild Core CH per release; rebuild only if high-class/border edges change; tiled A* fallback on version mismatch; atomic pack versioning.                                                                                         |
| **POI/brand licensing**                                                   | Default fictional names/logos and generic trade dress; real branding only via license registry; no copied Buc-ee's marks.                                                                                                                   |
| **Address coverage** (rural TIGER gaps)                                   | Interpolate from OSM address points/POI addresses and city centroid; surface confidence; report coverage.                                                                                                                                   |
| **Vite `base: './'` deployment**                                          | Relative URLs, worker URLs via `new URL(..., import.meta.url)`, content-hashed immutable files under `data/v1/`, verify subpath deployment/compression/cache version bumps, add no-external-origin smoke test.                              |
| **Remaining spike items**                                                 | TX edge counts & pack size; ramp connectivity rate; TIGER address coverage; 2D label/shield performance; core CH memory/build time; long-route prefetch bandwidth.                                                                          |

## 10. Reconciliation notes with ARCHITECTURE.md

| Topic                   | Architect                                                                                                                    | GIS                                                                                                            | Resolution recorded here                                                                                                                                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| World tile addressing   | Per-region metric CRS; Web Mercator never for telemetry/physics; explicit Alaska/Hawaii/antimeridian handling                | Web Mercator quadtree `z/x/y` for map/world/routing; local ENU engine frame; storage 1e-7° ints                | [ADR 0003](docs/adr/0003-coordinates-origin-tiles.md): addressing/hierarchy only; geographic/source distances; local ENU; antimeridian wrap; corrected smaller Alaska tiles/more tiles per radius; zone-metric fallback retained. |
| Precision               | Double WGS84; bounded local origin; origin revision on async results                                                         | 1e-7° ints stored; local ENU; floating-origin revision                                                         | Store 1e-7° ints/decode to doubles; implemented default rebase threshold 8,000 m; `shiftLocal`, revision increments, and stale-result guards per ADR 0003; M2 scene transaction remains.                                          |
| Physics/collision       | Ammo chosen; engine-agnostic proxies preferred                                                                               | Collision proxies "Rapier-compatible"                                                                          | Proxies stay engine-agnostic; Ammo adapter converts them.                                                                                                                                                                         |
| Chunk/streaming budgets | 0.25–1 MB typical, 2 MB review threshold, active decoded ≤256 MB, default cache 1 GB, separate near/interior/collision radii | z13/z15 chunks, 80k/150k vertex caps, radii 1.5–2 km near / 4–6 km local / 30–50 km regional                   | Adopt both as unmeasured starting targets per ADR 0005: GIS radii/vertex caps, architect byte gates, default 1 GB user-adjustable cache, and separate collision/interior radii.                                                   |
| Routing                 | Hierarchical routing (CH or boundary/shortcut), navigation independent of 3D chunks                                          | Core CH + local A* over z12 tiles                                                                              | Unified two-tier design.                                                                                                                                                                                                          |
| Frame/memory targets    | ~720p internal, 30 fps, p95 ≤40 ms, ≤512 MB JS heap (low preset)                                                             | 60 fps desktop / ≥30 fps Chromebook at 1080p display; ≤350 MB steady-state process proposal on 4 GB Chromebook | [ADR 0005](docs/adr/0005-budgets-and-browser-baseline.md) resolves display vs internal resolution and heap vs process scope. All are unmeasured targets; physical CB-Low and M1/M2 calibration remain open.                       |
| Directory layout        | `src/geo`, `src/data`, `src/world/streaming`, `src/navigation`, `src/search`                                                 | `src/gis/core`, `src/gis/streaming`, `src/gis/workers`                                                         | Mapped GIS modules onto architect tree; single engine-agnostic boundary (ARCHITECTURE.md §4).                                                                                                                                     |
| Vertical datum          | Manifest must record datum/geoid; never mix                                                                                  | 3DEP orthometric heights used as MSL                                                                           | Manifest declares vertical datum per dataset; M0 performs no geoid conversion; road decks/bridges/tunnels override DEM; no silent mixing.                                                                                         |
| Milestones              | M0–M9                                                                                                                        | M0–M3 + build nationwide core first                                                                            | Harmonized M0–M10 with cross-reference table in [MILESTONES.md](MILESTONES.md).                                                                                                                                                   |
