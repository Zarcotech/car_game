# AmeriDrive Attribution and Content-Source Policy

_Last updated: 2026-12-17. This file distinguishes the synthetic M0 sample from planned production sources. It is an engineering attribution policy, not a legal opinion._

## M0 synthetic sample

The files under `public/data/v1/` are generated from `tools/gis/fixtures/austin-sample.source.json`, a **project-owned, hand-authored synthetic Austin I-35-corridor fixture** used only to validate the offline-to-browser pipeline.

Required sample notice:

> Synthetic Austin sample — project-owned M0 fixture; not real navigation data.

The fixture contains no OSM or third-party geographic data. Its coordinates, road names, elevations, and “Lone Star Travel Center (sample)” POI must not be presented as surveyed, authoritative, complete, or safe for real-world navigation.

The generated dataset also carries this notice in `public/data/v1/ATTRIBUTION.txt` and its manifest. See [ADR 0004](docs/adr/0004-data-contracts-streaming.md) for the data path.

## Planned production geographic sources

Production packs must carry source-specific attribution in the manifest, map/attribution panel, About/credits UI, downloadable packs, and any required source-offer page. Snapshot dates, product versions, URLs, and per-layer provenance must be recorded at ingest.

| Source / layer                                                                       | Planned credit and license treatment                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenStreetMap** roads, ramps, POIs, places, water, buildings, and derived products | **© OpenStreetMap contributors**, licensed under **Open Database License (ODbL) 1.0**. Link to <https://www.openstreetmap.org/copyright> and <https://opendatacommons.org/licenses/odbl/1-0/>. Preserve ODbL notices and share-alike/source obligations applicable to the distributed product. |
| **U.S. Census Bureau TIGER/Line** boundaries, places, and address ranges             | Credit **U.S. Census Bureau, TIGER/Line**, with vintage/year. U.S. Government source data is public domain; retain any source-use/disclaimer notices.                                                                                                                                          |
| **USGS 3D Elevation Program (3DEP)** terrain                                         | Credit **U.S. Geological Survey (USGS), 3D Elevation Program (3DEP)**, including resolution/source product. USGS source data is public domain unless a specific item states otherwise. Record orthometric vertical datum/geoid handling per dataset.                                           |
| **MRLC National Land Cover Database (NLCD)** land cover                              | Credit **Multi-Resolution Land Characteristics Consortium (MRLC), National Land Cover Database (NLCD)**, with product/year/version and any product-specific citation notice.                                                                                                                   |
| **USGS National Hydrography Dataset (NHD)** water                                    | Credit **U.S. Geological Survey (USGS), National Hydrography Dataset (NHD)**, with snapshot/version. USGS source data is public domain unless a specific item states otherwise. OSM-derived water remains separately ODbL-attributed.                                                          |
| **State DOT / FHWA enrichment** exits, tolls, rest areas, counts, or profiles        | License and required credit **vary by dataset**. Record agency, product, date, URL, license, and attribution per record/file. Do not ingest or ship an optional dataset until its terms are verified; never assume all DOT data is public domain.                                              |

Useful source portals include:

- USGS 3DEP: <https://www.usgs.gov/3d-elevation-program>
- USGS NHD: <https://www.usgs.gov/national-hydrography/national-hydrography-dataset>
- Census TIGER/Line: <https://www.census.gov/geographies/mapping-files/time-series/geo/tiger-line-file.html>
- MRLC NLCD: <https://www.mrlc.gov/data>

## ODbL production-pack policy

OpenStreetMap rights cover the database, not every separate asset or trademark. The conservative production policy is to:

1. Keep OSM-derived artifacts and provenance clearly delimited from code, terrain, land cover, brand assets, and other independent layers.
2. Ship the applicable ODbL text, attribution, pack schema, and a source-offer path with distributed derivative packs.
3. Preserve deterministic source snapshots and hashes so the corresponding source/build offer can be audited.
4. Avoid merging proprietary or license-incompatible data into the OSM-derived database.
5. Obtain legal review for whether each streamed/downloadable pack is a Derivative Database, Produced Work, or another distribution form, and for the exact share-alike/source-offer implementation.

**That legal review is not complete.** This policy must not be represented as a legal clearance or guarantee.

## Brands, logos, and trade dress

OSM/ODbL does not grant rights to business logos, trademarks, or trade dress.

- Real names may remain internal search/matching metadata where legally permissible.
- Runtime presentation defaults to **fictional names/logos and generic, parameterized business archetypes**.
- A real brand, logo, signage system, or distinctive trade dress may ship only with a recorded license-registry entry or documented legal clearance.
- Large travel centers are modular site/layout archetypes, not copies of a particular company's protected branding. References to real-world businesses in requirements do not imply affiliation or endorsement.
- All trademarks remain the property of their respective owners.

## Engine and physics credits

AmeriDrive uses the [PlayCanvas Engine](https://playcanvas.com/), pinned to 2.25.0, under its accompanying license.

The self-hosted Ammo payload is identified as **ammojs-typed@1.1.0**:

- `public/ammo/ammo.wasm.js` and `public/ammo/ammo.wasm.wasm` are vendored build artifacts.
- The ammo.js glue header states that ammo.js, a port of Bullet Physics, is **zlib licensed**.
- `public/ammo/LICENSE.ammojs-typed.md` contains the vendored package's **MIT License**, copyright © 2023 Alexander Gräfenstein.
- These notices must accompany the distributed payload. Exact artifact hashes are recorded in [ADR 0002](docs/adr/0002-ammo-physics.md).

Additional production asset, font, audio, and library credits must be added with their actual artifacts; no unlicensed commercial music or branding may be bundled.
