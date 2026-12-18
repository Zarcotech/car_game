/**
 * M2 Austin vertical-slice corridor dataset contract.
 * Geographic coordinates are WGS84 degrees; world placement uses the downtown
 * Austin anchor in src/geo/austinAnchor.ts (+X east, +Z south, metres).
 */

export type CorridorRoadClass =
    | 'motorway'
    | 'motorway_link'
    | 'trunk'
    | 'trunk_link'
    | 'primary'
    | 'primary_link'
    | 'secondary'
    | 'tertiary'
    | 'residential'
    | 'service'
    | 'frontage'
    | 'ramp';

export type CorridorPoiCategory =
    | 'fuel'
    | 'restaurant'
    | 'hotel'
    | 'grocery'
    | 'convenience'
    | 'repair'
    | 'dealership'
    | 'parking'
    | 'rest_area'
    | 'truck_stop'
    | 'other';

export type CorridorPlaceKind = 'city' | 'town' | 'state' | 'interstate' | 'exit' | 'landmark';

export interface CorridorNode {
    id: number;
    lon: number;
    lat: number;
    elevM?: number;
}

export interface CorridorEdge {
    id: number;
    from: number;
    to: number;
    /** Optional paired opposite-direction edge id (0/undefined for one-way). */
    reverseEdge?: number;
    roadClass: CorridorRoadClass;
    ref?: string;
    name?: string;
    lanes: number;
    speedKph: number;
    oneway: boolean;
    bridge?: boolean;
    tunnel?: boolean;
    toll?: boolean;
    lengthM: number;
    /** Polyline including endpoints as [lon, lat] pairs. */
    shape: [number, number][];
}

export interface CorridorExit {
    id: string;
    nodeId: number;
    /** Motorway carriageway edge nearest the exit. */
    edgeId: number;
    ref: string;
    name?: string;
    destinations?: string;
    direction?: 'N' | 'S' | 'E' | 'W';
}

export interface CorridorPoi {
    id: number;
    name: string;
    category: CorridorPoiCategory;
    brand?: string;
    lon: number;
    lat: number;
    /** Public/frontage edge used to reach the POI. */
    accessEdgeId: number;
    accessOffsetM: number;
    address?: string;
    amenities?: string[];
    /** Optional visit/interaction hint for the world builder. */
    siteHint?:
        'fuel_canopy' | 'restaurant_pad' | 'hotel_lot' | 'retail_lot' | 'repair_shop' | 'parking_lot' | 'rest_area';
}

export interface CorridorPlace {
    id: string;
    name: string;
    kind: CorridorPlaceKind;
    lon: number;
    lat: number;
    ref?: string;
}

export interface CorridorAttribution {
    layer: string;
    source: string;
    license: string;
    text?: string;
}

export interface AustinCorridorPack {
    format: 'ameridrive-austin-corridor';
    schemaVersion: 1;
    datasetId: 'austin-corridor';
    source: {
        name: string;
        snapshot: string;
        license: string;
        provenance: string;
        curated: boolean;
    };
    anchor: { lon: number; lat: number };
    bounds: { minLon: number; minLat: number; maxLon: number; maxLat: number };
    attribution: CorridorAttribution[];
    nodes: CorridorNode[];
    edges: CorridorEdge[];
    exits: CorridorExit[];
    pois: CorridorPoi[];
    places: CorridorPlace[];
}

export const AUSTIN_CORRIDOR_FORMAT = 'ameridrive-austin-corridor';
export const AUSTIN_CORRIDOR_SCHEMA_VERSION = 1;
