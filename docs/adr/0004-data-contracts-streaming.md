# ADR 0004: Versioned data contracts and streaming boundary

- **Status:** Accepted; M0 synthetic sample path implemented, production streaming planned
- **Date:** 2026-12-17
- **Related:** [ADR 0003](0003-coordinates-origin-tiles.md), [ADR 0005](0005-budgets-and-browser-baseline.md), [WORLD_DATA.md](../../WORLD_DATA.md)

## Context

Rendering, collision, routing, search, lanes, and POI access must derive from one canonical, versioned geographic dataset. The browser must not depend on public OSM, map-tile, or geocoding services. Before nationwide production, M0 needs a small deterministic offline-to-browser path that proves binary layouts, integrity validation, relative URL handling, and useful loading progress.

The implemented sample schema is a pipeline contract, not a claim that the full nationwide graph, world renderer, router, or streamer already exists.

## Decision

### 1. Offline production and same-origin runtime

Nationwide source ingestion and compilation are offline Node/TypeScript/GIS-tool workflows. Runtime retrieves compact, versioned artifacts from studio-controlled static storage and, in later milestones, Cache Storage or installed OPFS packs.

- No runtime public tile, geocoding, or OSM API is part of the design.
- Current M0 URL resolution allows HTTP(S) **same-origin** relative paths only.
- The initial manifest resolves against `document.baseURI`; artifact paths resolve against the manifest URL. This supports Vite `base: './'` and subpath hosting rather than hardcoded `/data` paths.
- Production policy plans **CSP `connect-src 'self'`**. Any future cross-origin CDN exception requires a separate explicit decision.
- Cache Storage is planned for immutable streamed artifacts, OPFS for user-installed state packs/generated buffers, and IndexedDB for small mutable state. These stores are not implemented by the M0 sample loader.

### 2. ADR1 binary container

All multibyte fields are little-endian. ADR1 has a **16-byte header**:

| Offset | Field                  | Type    |
| -----: | ---------------------- | ------- |
|      0 | Magic `ADR1`           | 4 bytes |
|      4 | Container version = 1  | `u16`   |
|      6 | Flags                  | `u16`   |
|      8 | Section count          | `u16`   |
|     10 | Payload schema version | `u16`   |
|     12 | Total container length | `u32`   |

Each section-table entry is **16 bytes**:

| Relative offset | Field               | Type  |
| --------------: | ------------------- | ----- |
|               0 | Section type        | `u16` |
|               2 | Section flags       | `u16` |
|               4 | Payload offset      | `u32` |
|               8 | Payload byte length | `u32` |
|              12 | Record count        | `u32` |

Payload offsets are **4-byte aligned**. The encoder emits deterministic bytes for identical input; the decoder validates magic, version, total length, table bounds, alignment, and section ranges without copying section payloads.

M0 section type IDs are:

|  ID | Section      |
| --: | ------------ |
|   1 | Strings      |
|   2 | Nodes        |
|   3 | Edges        |
|   4 | POIs         |
|   5 | Shape points |

Container version and payload schema version are independent. Future world, terrain, map, search, and CH payloads require their own versioned schemas rather than overloading the sample graph implicitly.

### 3. Dataset manifest version 1

The JSON manifest declares:

- `format: "ameridrive-data-manifest"` and `manifestVersion: 1`;
- dataset ID/version, source snapshot, generator, and payload schema version;
- horizontal coordinate system, storage encoding, engine frame, tile addressing, and **vertical datum**;
- attribution/provenance records;
- a non-empty file list with unique IDs.

Each file entry contains:

| Field                | Contract                                                          |
| -------------------- | ----------------------------------------------------------------- |
| `id`, `path`, `kind` | Unique file identity, safe relative path, and payload role        |
| `bytes`              | Exact transferred artifact size                                   |
| `uncompressedBytes`  | Exact decoded size                                                |
| `encoding`           | `gzip` or `identity`                                              |
| `sha256`             | 64-character lowercase hex SHA-256 of the transferred artifact    |
| `schemaVersion`      | Payload schema, checked against the manifest for the sample graph |
| `tile`               | Optional validated `z/x/y` identity                               |

Absolute paths, URL schemes, empty/`.`/`..` path segments, duplicate file IDs, malformed hashes, and unsupported encodings are rejected.

Gzip decoding currently requires browser `DecompressionStream('gzip')`; lack of support is an explicit load error, not a silent fallback. SHA-256 uses Web Crypto.

### 4. Sample graph schema v1

`src/data/formats/sampleGraph.ts` owns the enums, flags, semantic validation, and fixed-width little-endian records:

| Record     | Bytes | Important content                                                                                   |
| ---------- | ----: | --------------------------------------------------------------------------------------------------- |
| Node       |    20 | ID, E7 longitude/latitude, elevation, flags, state                                                  |
| Edge       |    44 | Endpoints/reverse edge, metric length, class, lanes, speed, surface, access, names/ref, shape range |
| POI        |    32 | ID/name/kind/state, E7 position, access edge/offset, amenities                                      |
| ShapePoint |     8 | E7 longitude/latitude                                                                               |

Validation covers unique IDs, valid coordinates/enums, existing endpoints, positive lengths, reverse-edge symmetry, shape bounds, and POI access references.

### 5. Implemented Austin sample pipeline

The M0 path is:

```text
tools/gis/fixtures/austin-sample.source.json
  -> tools/gis/build-sample.ts / austinSampleBuilder.ts
  -> public/data/v1/manifest.json
  -> public/data/v1/ATTRIBUTION.txt
  -> public/data/v1/packs/tx/austin-sample/sample-graph.adrg.gz
  -> loadSampleDataset() in the browser
```

The fixture is **synthetic, project-owned, hand-authored Austin I-35-corridor test data**, not real navigation data and not an OSM extract. Deterministic output contains **7 nodes, 12 directed edges (8 motorway edges), 1 POI, and 24 shape points**. Its declared sample tile is **13/1871/3372** for downtown Austin.

`loadSampleDataset` validates the manifest, transferred/uncompressed sizes, SHA-256, gzip payload, ADR1 container, schema version, and graph semantics. It emits byte-weighted progress phases:

```text
manifest -> download -> verify -> decode -> complete
```

The M0 total weights the manifest plus declared artifact bytes. Boot displays these phases and byte counts, exposes diagnostics, and routes failures to an error screen with Retry.

### 6. Production streaming contract

Later streamers use dataset version + tile + representation/LOD + payload schema as the complete request identity. The planned lifecycle is:

```text
request -> fetch/cache -> worker decode -> main-thread stage/upload -> ready/failed -> dispose
```

Requests require bounded queues, cancellation, dataset-version and origin-revision stale-response rejection, route/velocity-aware priority, parent-LOD fallback, and one ownership record for all CPU/GPU/physics resources. Navigation data remains available independently of visual chunk residency.

Starting radii are near **1.5–2 km**, local **4–6 km**, and regional **30–50 km**, with separate collision/interior policy and measured high-latitude tile counts. These are production targets, not behavior of the M0 sample loader.

## Consequences

- Hash/size/schema failures stop loading instead of allowing mixed or corrupt datasets.
- JSON remains limited to small manifests/configuration/attribution; bulk arrays use versioned binary sections.
- Offline builders and browser decoders share contract code and semantic validation.
- The sample proves the transport and decode boundary only; production OSM ingestion, 3DEP terrain, workers, routing, search, Cache Storage/OPFS, and visual streaming remain milestone work.
- Full Texas/3DEP build scale and ODbL treatment of downloadable packs remain open spike/legal gates.

## Acceptance criteria

- `npm run data:verify` confirms committed sample artifacts match a deterministic rebuild.
- Browser loading rejects wrong sizes, hashes, encodings, container/schema versions, malformed records, and cross-origin URLs.
- Loading progress is byte-weighted and reaches `complete` only after graph validation.
- M0 runtime sample requests remain same-origin and no public GIS service is contacted.
- Before nationwide generation, production schemas and atomic dataset-version rules are extended without weakening ADR1 validation.
