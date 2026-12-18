# ADR 0003: Coordinates, floating origin, tiles, and vertical datum

- **Status:** Accepted; M0 math/contracts implemented, world transaction integration planned
- **Date:** 2026-12-17
- **Related:** [ADR 0004](0004-data-contracts-streaming.md), [WORLD_DATA.md](../../WORLD_DATA.md) §3, [ARCHITECTURE.md](../../ARCHITECTURE.md) §7

## Context

Nationwide geographic coordinates cannot be fed directly to float32 rendering and physics. AmeriDrive needs one authoritative geographic representation, a precision-safe local simulation frame, stable tile identities across data products, explicit antimeridian behavior, and an unambiguous height datum.

Web Mercator is useful for hierarchical addressing but distorts ground scale. In particular, earlier planning text incorrectly said high-latitude tiles were “larger in Alaska”; the implemented formula shows the opposite.

## Decision

### 1. Geographic storage and runtime values

- Storage/interchange uses **WGS84, EPSG:4326**, with signed `int32` `lonE7`/`latE7` values in units of **1e-7 degrees**.
- Runtime geographic/session/routing values use JavaScript doubles. ECEF conversion and spherical haversine planning distances live in `src/geo/geodesy.ts`.
- Source metric lengths or geographic calculations define routing distance. Raw Web Mercator coordinates are never used for routing distances, telemetry, or physics.

### 2. Local engine frame

Each active origin defines a local east/north/up tangent frame in meters, converted to the right-handed PlayCanvas frame as:

| Axis | Meaning |
| ---- | ------- |
| `+X` | East    |
| `+Y` | Up      |
| `+Z` | South   |

North is `-Z`. Heading is degrees clockwise from north: **0° = north**, **90° = east**. Only origin-relative local values are passed to float32/PlayCanvas positions; geographic position remains authoritative for saves and session state.

### 3. Floating origin and stale work

`src/geo/floatingOrigin.ts` implements an origin anchor and revision counter:

- Default rebase threshold: **8,000 m**; `needsRebase` triggers at or beyond the threshold.
- A rebase changes the anchor and increments `revision`.
- `shiftLocal` is the new origin expressed in the old frame. Convert an old local position with **`newLocal = oldLocal - shiftLocal`**.
- Async requests/results carry their `originRevision`; `isStale` identifies results from any older revision for rejection.
- At the 8 km threshold, float32 position resolution is approximately 1 mm, before the much larger nationwide offsets would degrade precision.

M0 supplies the math and revision guard only. M2 must perform each rebase as one fixed-simulation-boundary transaction covering the vehicle/bodies, active static bodies, chunk roots, camera, and relevant velocity/raycast/suspension history. The M0 helper does not itself move a scene or physics world.

### 4. Tile identity and antimeridian behavior

Web Mercator XYZ **`z/x/y`** is the canonical addressing/hierarchy scheme for map, world, terrain, and routing artifacts. It is not a metric coordinate system.

The packed numeric key is evaluated with safe-integer arithmetic, not 32-bit JavaScript bitwise shifts:

```text
id = z * 2^38 + x * 2^19 + y
```

- `z` is an integer in **0..19**; `x` and `y` are integers in `0..2^z-1`.
- X and Y occupy 19 bits each; the resulting ID is checked with `Number.isSafeInteger`.
- String form is **`z/x/y`** for paths and hashing.
- X wraps across the antimeridian; neighbor queries past the Mercator poles return no tile.
- Longitude normalization maps **+180° to x = 0**, matching the -180° edge.
- Addressable latitude is limited to approximately **±85.05112878°**.

### 5. Correct high-latitude ground scaling

Approximate east-west ground width at latitude `lat` is:

```text
groundWidth = 2πR * cos(lat) / 2^z
```

Therefore, high-latitude tiles cover **less** ground, and **more** tiles fit inside a meter-based streaming radius. Values computed with the implemented geo module are:

| Location  |   Latitude | z15 width | z13 width |
| --------- | ---------: | --------: | --------: |
| Austin    | 30.2672° N |  ≈1,056 m |  ≈4,225 m |
| Anchorage | 61.2181° N |    ≈589 m |  ≈2,355 m |
| Fairbanks | 64.8378° N |    ≈520 m |  ≈2,080 m |
| Utqiaġvik | 71.2906° N |    ≈392 m |  ≈1,569 m |

Streaming radii remain meter-based and tile-to-ground scale is evaluated per tile. Chunk counts, memory, and prefetch queues still require Alaska measurement. **Zone-projected metric chunks remain the fallback** if tile-count or content variance violates streaming budgets.

### 6. Vertical datum

- USGS 3DEP production elevations are **orthometric**, not WGS84 ellipsoidal heights.
- Every dataset manifest declares `verticalDatum`; producers and consumers must not silently mix orthometric and ellipsoidal values.
- The synthetic M0 sample declares synthetic orthometric/NAVD88-style elevations; it is not surveyed terrain.
- M0 geodesy helpers pass altitude through and do **not** perform a geoid conversion. Any required conversion must be explicit in the data/build adapter.
- Bridge decks and tunnel road profiles override raw DEM elevation in the road profile; terrain collision/rendering must not pull those roads back onto the DEM.

## Alternatives considered

- **Global float32 world coordinates:** rejected because nationwide offsets lose meter/centimeter precision.
- **H3/S2/geohash as the universal key:** rejected for M0 because they do not align as directly with nested render/map quadtree LODs. POI-specific indexes may still use fit-for-purpose local structures.
- **Web Mercator for all calculations:** rejected because projected distance/area varies by latitude.
- **Implicit height units:** rejected because ellipsoidal/orthometric mixing creates vertical road and vehicle errors.

## Acceptance criteria

- E7 round trips, ENU axis/heading behavior, ECEF/local conversion, antimeridian wrapping, +180° handling, packed-key round trips, and stale-origin detection have deterministic unit coverage.
- No routing or physics path derives meters directly from Web Mercator coordinates.
- Rebase integration tests in M2 demonstrate no visible snap, missing collision, route discontinuity, or acceptance of stale async results.
- Dataset validation rejects missing/ambiguous vertical-datum metadata; bridge/tunnel profiles override DEM.
- Alaska streaming measurements either meet budgets with per-tile scaling or trigger the zone-metric fallback review.
