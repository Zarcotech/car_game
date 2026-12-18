import type {
    AustinCorridorPack,
    CorridorEdge,
    CorridorPlaceKind,
    CorridorPoiCategory
} from '../data/contracts/austinCorridor.ts';
import { lonLatToWorld, worldToLonLat } from '../navigation/geo/worldProjection.ts';
import type { WorldPoint } from '../navigation/geo/worldProjection.ts';
import type { RouteTarget } from '../navigation/routing/types.ts';

export type SearchKind = 'place' | 'poi' | 'exit' | 'interstate' | 'category';

export interface SearchResult {
    id: string;
    kind: SearchKind;
    title: string;
    subtitle: string;
    world: [number, number];
    lon: number;
    lat: number;
    score: number;
    poiId?: number;
    exitId?: string;
}

export interface SearchOptions {
    near?: WorldPoint;
    limit?: number;
    kinds?: SearchKind[];
}

const DEFAULT_LIMIT = 10;
const NEAR_BONUS_WEIGHT = 30;
const NEAR_DECAY_M = 2500;
const CATEGORY_DISTANCE_SCALE_M = 1000;
const EXIT_NODE_FALLBACK = { lon: 0, lat: 0 };

const KIND_ORDER: Record<SearchKind, number> = {
    interstate: 0,
    place: 1,
    exit: 2,
    poi: 3,
    category: 4
};

const CATEGORY_LABELS: Record<CorridorPoiCategory, string> = {
    fuel: 'Gas Station',
    restaurant: 'Restaurant',
    hotel: 'Hotel',
    grocery: 'Grocery',
    convenience: 'Convenience Store',
    repair: 'Auto Repair',
    dealership: 'Car Dealership',
    parking: 'Parking',
    rest_area: 'Rest Area',
    truck_stop: 'Truck Stop',
    other: 'Place'
};

const CATEGORY_KEYWORDS: Record<CorridorPoiCategory, readonly string[]> = {
    fuel: [
        'gas',
        'fuel',
        'gasoline',
        'petrol',
        'diesel',
        'gas station',
        'fuel station',
        'fuel stop',
        'filling station',
        'station'
    ],
    restaurant: [
        'food',
        'restaurant',
        'eat',
        'dining',
        'fast food',
        'coffee',
        'cafe',
        'pizza',
        'burger',
        'taco',
        'diner',
        'breakfast',
        'lunch',
        'dinner'
    ],
    hotel: ['hotel', 'motel', 'lodging', 'inn', 'stay', 'rooms', 'accommodation'],
    grocery: ['grocery', 'supermarket', 'supercenter', 'market', 'food market'],
    convenience: [
        'convenience',
        'convenience store',
        'store',
        'corner store',
        'c store',
        'cstore',
        'mini mart',
        'minimart'
    ],
    repair: ['repair', 'auto repair', 'mechanic', 'auto shop', 'tire shop', 'tires', 'oil change', 'service center'],
    dealership: ['dealership', 'car dealer', 'auto dealer', 'car dealership', 'dealer'],
    parking: ['parking', 'parking lot', 'parking garage', 'parking structure'],
    rest_area: ['rest area', 'rest stop', 'restroom', 'restrooms', 'travel plaza', 'welcome center', 'picnic area'],
    truck_stop: ['truck stop', 'truckstop', 'truck plaza', 'truck parking', 'weigh station'],
    other: ['other']
};

const PLACE_KIND_LABELS: Record<CorridorPlaceKind, string> = {
    city: 'City',
    town: 'Town',
    state: 'State',
    interstate: 'Interstate',
    exit: 'Exit',
    landmark: 'Landmark'
};

const SEARCH_STOP_WORDS: ReadonlySet<string> = new Set([
    'the',
    'a',
    'an',
    'in',
    'at',
    'on',
    'of',
    'to',
    'toward',
    'towards',
    'for',
    'near',
    'me',
    'nearby',
    'around',
    'here',
    'by',
    'my',
    'please',
    'find',
    'show',
    'get',
    'want',
    'need',
    'where',
    'is',
    'are',
    'there',
    'any',
    'and',
    'nearest',
    'closest'
]);

/** Extra conversational qualifiers ignored when detecting pure category queries. */
const CATEGORY_FILLERS: ReadonlySet<string> = new Set([
    ...SEARCH_STOP_WORDS,
    'open',
    'now',
    'best',
    'good',
    'top',
    'cheap',
    'cheapest',
    'i',
    'some'
]);

interface EntryField {
    text: string;
    tokens: string[];
    compact: string;
    weight: number;
}

interface SearchEntry {
    id: string;
    kind: SearchKind;
    title: string;
    subtitle: string;
    world: [number, number];
    lon: number;
    lat: number;
    fields: EntryField[];
    poiId?: number;
    exitId?: string;
    category?: CorridorPoiCategory;
    target: RouteTarget;
}

interface ScoredEntry {
    entry: SearchEntry;
    score: number;
    distance: number | undefined;
}

interface CategoryIntent {
    categories: CorridorPoiCategory[];
    remaining: string[];
}

function normalizeText(input: string): string {
    return input
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/&/g, ' and ')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function stripStopWords(tokens: readonly string[]): string[] {
    const result: string[] = [];
    for (const token of tokens) {
        if (token.length > 0 && !SEARCH_STOP_WORDS.has(token)) result.push(token);
    }
    return result;
}

/** Expands interstate/state-highway shorthands so "IH 35", "I-35" and "Interstate 35" match. */
function expandQueryTokens(tokens: readonly string[]): string[] {
    const expanded: string[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const next = tokens[i + 1];
        if ((token === 'interstate' || token === 'ih') && next !== undefined && /^\d+[a-z]?$/.test(next)) {
            expanded.push('i', next);
            i++;
            continue;
        }
        if (token === 'texas' && next !== undefined && /^\d+[a-z]?$/.test(next)) {
            expanded.push('tx', next);
            i++;
            continue;
        }
        const interstateCompact = /^(interstate|ih|i)(\d+[a-z]?)$/.exec(token);
        if (interstateCompact) {
            expanded.push('i', interstateCompact[2]);
            continue;
        }
        const usCompact = /^us(\d+[a-z]?)$/.exec(token);
        if (usCompact) {
            expanded.push('us', usCompact[1]);
            continue;
        }
        const texasCompact = /^(tx|sh)(\d+[a-z]?)$/.exec(token);
        if (texasCompact) {
            expanded.push('tx', texasCompact[2]);
            continue;
        }
        expanded.push(token);
    }
    return expanded;
}

function highwayKey(text: string | undefined): string {
    if (!text) return '';
    const normalized = normalizeText(text);
    if (!normalized) return '';
    return expandQueryTokens(normalized.split(' ')).join(' ');
}

function highwayAliases(ref: string | undefined, name: string | undefined): string[] {
    const aliases = new Set<string>();
    const add = (value: string | undefined): void => {
        const trimmed = value?.trim();
        if (trimmed) aliases.add(trimmed);
    };
    add(ref);
    add(name);
    const sources = [ref, name].filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0
    );
    for (const source of sources) {
        const trimmed = source.trim();
        const interstate = /^(?:interstate|ih|i)[-\s]*(\d+[a-z]?)$/i.exec(trimmed);
        if (interstate) {
            const suffix = interstate[1];
            aliases.add(`I-${suffix}`);
            aliases.add(`IH ${suffix}`);
            aliases.add(`I ${suffix}`);
            aliases.add(`I${suffix}`);
            aliases.add(`IH${suffix}`);
            aliases.add(`Interstate ${suffix}`);
            aliases.add(`Interstate${suffix}`);
        }
        const us = /^(?:us|u s|us route|us highway)[-\s]*(\d+[a-z]?)$/i.exec(trimmed);
        if (us) {
            const suffix = us[1];
            aliases.add(`US ${suffix}`);
            aliases.add(`US-${suffix}`);
            aliases.add(`US${suffix}`);
            aliases.add(`US Route ${suffix}`);
        }
        const tx = /^(?:tx|texas|sh|state highway)[-\s]*(\d+[a-z]?)$/i.exec(trimmed);
        if (tx) {
            const suffix = tx[1];
            aliases.add(`TX ${suffix}`);
            aliases.add(`TX-${suffix}`);
            aliases.add(`Texas ${suffix}`);
            aliases.add(`SH ${suffix}`);
            aliases.add(`State Highway ${suffix}`);
        }
    }
    return [...aliases];
}

const CATEGORY_LOOKUP = new Map<string, CorridorPoiCategory>();

function registerCategoryWord(word: string, category: CorridorPoiCategory): void {
    const normalized = normalizeText(word);
    if (!normalized) return;
    if (!CATEGORY_LOOKUP.has(normalized)) CATEGORY_LOOKUP.set(normalized, category);
    if (!normalized.includes(' ') && !normalized.endsWith('s')) {
        const plural = `${normalized}s`;
        if (!CATEGORY_LOOKUP.has(plural)) CATEGORY_LOOKUP.set(plural, category);
    }
}

for (const category of Object.keys(CATEGORY_KEYWORDS) as CorridorPoiCategory[]) {
    for (const keyword of CATEGORY_KEYWORDS[category]) {
        registerCategoryWord(keyword, category);
    }
    registerCategoryWord(category, category);
}

function makeField(text: string, weight: number): EntryField {
    const normalized = normalizeText(text);
    const tokens = stripStopWords(normalized.split(' '));
    return {
        text: tokens.join(' '),
        tokens,
        compact: tokens.join(''),
        weight
    };
}

function makeFields(entries: { text: string; weight: number }[]): EntryField[] {
    const fields: EntryField[] = [];
    for (const entry of entries) {
        const field = makeField(entry.text, entry.weight);
        if (field.tokens.length > 0) fields.push(field);
    }
    return fields;
}

function matchTokenInField(token: string, field: EntryField): number {
    if (field.tokens.length === 0 || token.length === 0) return 0;
    for (const fieldToken of field.tokens) {
        if (fieldToken === token) return 1;
    }
    let best = 0;
    for (const fieldToken of field.tokens) {
        if (fieldToken.length > token.length && fieldToken.startsWith(token)) {
            if (best < 0.85) best = 0.85;
        } else if (token.length > fieldToken.length && token.startsWith(fieldToken) && fieldToken.length >= 2) {
            if (best < 0.75) best = 0.75;
        } else if (token.length >= 2 && fieldToken.length >= 3 && fieldToken.includes(token)) {
            if (best < 0.65) best = 0.65;
        }
    }
    if (token.length >= 2 && field.compact.includes(token) && best < 0.7) best = 0.7;
    return best;
}

function wholeQueryBonus(field: EntryField, queryText: string, queryCompact: string): number {
    if (field.tokens.length === 0 || queryText.length === 0) return 0;
    if (field.text === queryText) return 70 * field.weight;
    if (field.text.startsWith(queryText)) return 35 * field.weight;
    if (queryCompact.length >= 2 && field.compact.startsWith(queryCompact)) return 30 * field.weight;
    if (queryText.length >= 2 && field.text.includes(queryText)) return 20 * field.weight;
    return 0;
}

function parseCategoryIntent(tokens: readonly string[]): CategoryIntent {
    const categories = new Set<CorridorPoiCategory>();
    const remaining: string[] = [];
    let i = 0;
    while (i < tokens.length) {
        let matchedPhrase = false;
        for (let span = 3; span >= 2; span--) {
            if (i + span > tokens.length) continue;
            const phrase = tokens.slice(i, i + span).join(' ');
            const category = CATEGORY_LOOKUP.get(phrase);
            if (category) {
                categories.add(category);
                i += span;
                matchedPhrase = true;
                break;
            }
        }
        if (matchedPhrase) continue;
        const token = tokens[i];
        const category = CATEGORY_LOOKUP.get(token);
        if (category) {
            categories.add(category);
            i++;
            continue;
        }
        if (!CATEGORY_FILLERS.has(token)) remaining.push(token);
        i++;
    }
    return { categories: [...categories], remaining };
}

function compareStrings(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

function cloneTarget(target: RouteTarget): RouteTarget {
    if ('poiId' in target) return { poiId: target.poiId };
    if ('placeId' in target) return { placeId: target.placeId };
    if ('exitId' in target) return { exitId: target.exitId };
    if ('edgeId' in target) {
        return target.offsetM === undefined
            ? { edgeId: target.edgeId }
            : { edgeId: target.edgeId, offsetM: target.offsetM };
    }
    return { point: { x: target.point.x, z: target.point.z } };
}

/**
 * Offline place/exit/POI/category search over an {@link AustinCorridorPack}.
 *
 * Pure, deterministic and worker-friendly: no DOM, engine or network access.
 * Query normalization handles case, punctuation, diacritics, `&` → `and` and
 * highway shorthands (`I-35`, `IH 35`, `Interstate 35`). Results can be biased
 * toward a world-space `near` position with exponential distance decay.
 */
export class CorridorSearch {
    private readonly entries: SearchEntry[];
    private readonly entriesById: Map<string, SearchEntry>;

    constructor(pack: AustinCorridorPack) {
        const entries: SearchEntry[] = [];
        const coveredHighwayKeys = new Set<string>();

        const nodeWorld = new Map<number, { world: [number, number]; lon: number; lat: number }>();
        for (const node of pack.nodes) {
            if (!Number.isFinite(node.lon) || !Number.isFinite(node.lat)) continue;
            const world = lonLatToWorld(node.lon, node.lat);
            nodeWorld.set(node.id, { world: [world.x, world.z], lon: node.lon, lat: node.lat });
        }
        const edgesById = new Map<number, CorridorEdge>();
        for (const edge of pack.edges) {
            if (!edgesById.has(edge.id)) edgesById.set(edge.id, edge);
        }

        // Places (including interstate places).
        for (const place of pack.places) {
            if (!Number.isFinite(place.lon) || !Number.isFinite(place.lat)) continue;
            const world = lonLatToWorld(place.lon, place.lat);
            const worldTuple: [number, number] = [world.x, world.z];
            if (place.kind === 'interstate') {
                const title = place.ref?.trim() || place.name;
                const subtitle = place.name && place.name !== title ? place.name : 'Interstate';
                const aliasList = highwayAliases(place.ref ?? place.name, place.name ?? place.ref);
                const fields = makeFields([
                    { text: title, weight: 1 },
                    ...aliasList.map((alias) => ({ text: alias, weight: 0.95 }))
                ]);
                entries.push({
                    id: `place:${place.id}`,
                    kind: 'interstate',
                    title,
                    subtitle,
                    world: worldTuple,
                    lon: place.lon,
                    lat: place.lat,
                    fields,
                    target: { placeId: place.id }
                });
                const refKey = highwayKey(place.ref ?? place.name);
                if (refKey) coveredHighwayKeys.add(refKey);
                const nameKey = highwayKey(place.name);
                if (nameKey) coveredHighwayKeys.add(nameKey);
                continue;
            }
            const kindLabel = PLACE_KIND_LABELS[place.kind] ?? 'Place';
            const subtitle = place.ref?.trim() ? `${kindLabel} · ${place.ref.trim()}` : kindLabel;
            const fieldInputs: { text: string; weight: number }[] = [{ text: place.name, weight: 1 }];
            if (place.ref?.trim()) fieldInputs.push({ text: place.ref, weight: 0.9 });
            fieldInputs.push({ text: kindLabel, weight: 0.35 });
            entries.push({
                id: `place:${place.id}`,
                kind: 'place',
                title: place.name,
                subtitle,
                world: worldTuple,
                lon: place.lon,
                lat: place.lat,
                fields: makeFields(fieldInputs),
                target: { placeId: place.id }
            });
        }

        // Synthesize interstate/highway entries when no interstate place covers the edge ref.
        const synthesizedKeys = new Set<string>();
        for (const edge of pack.edges) {
            if (edge.roadClass !== 'motorway' && edge.roadClass !== 'trunk') continue;
            const ref = edge.ref?.trim();
            if (!ref) continue;
            if (!/^(?:I|IH|US|TX|SH|RM|FM)[-\s]?\d+[A-Za-z]?$/i.test(ref)) continue;
            const key = highwayKey(ref);
            if (!key || coveredHighwayKeys.has(key) || synthesizedKeys.has(key)) continue;
            synthesizedKeys.add(key);
            let world: [number, number] = [0, 0];
            let lon = 0;
            let lat = 0;
            if (Array.isArray(edge.shape) && edge.shape.length >= 2) {
                const first = edge.shape[0];
                const last = edge.shape[edge.shape.length - 1];
                const mid = lonLatToWorld((first[0] + last[0]) / 2, (first[1] + last[1]) / 2);
                world = [mid.x, mid.z];
                const ll = worldToLonLat(mid);
                lon = ll.lon;
                lat = ll.lat;
            }
            const isInterstate = /^i(?:h)?[-\s]?\d/i.test(ref);
            const aliasList = highwayAliases(ref, undefined);
            entries.push({
                id: `interstate:${key.replace(/\s+/g, '-')}`,
                kind: 'interstate',
                title: ref,
                subtitle: isInterstate ? 'Interstate' : 'Highway',
                world,
                lon,
                lat,
                fields: makeFields([
                    { text: ref, weight: 1 },
                    ...aliasList.map((alias) => ({ text: alias, weight: 0.95 }))
                ]),
                target: { point: { x: world[0], z: world[1] } }
            });
        }

        // Exits.
        for (const exit of pack.exits) {
            const edge = edgesById.get(exit.edgeId);
            const edgeRef = edge?.ref?.trim();
            let position = nodeWorld.get(exit.nodeId);
            if (!position && Array.isArray(edge?.shape) && edge.shape.length > 0) {
                const first = edge.shape[0];
                if (Number.isFinite(first[0]) && Number.isFinite(first[1])) {
                    const world = lonLatToWorld(first[0], first[1]);
                    position = { world: [world.x, world.z], lon: first[0], lat: first[1] };
                }
            }
            if (!position) {
                position = {
                    world: [0, 0],
                    lon: EXIT_NODE_FALLBACK.lon,
                    lat: EXIT_NODE_FALLBACK.lat
                };
            }
            const title = `Exit ${exit.ref}`;
            const subtitleParts: string[] = [];
            if (edgeRef) subtitleParts.push(edgeRef);
            if (exit.name?.trim()) subtitleParts.push(exit.name.trim());
            if (exit.destinations?.trim()) subtitleParts.push(`toward ${exit.destinations.trim()}`);
            const subtitle = subtitleParts.join(' · ') || 'Highway exit';
            const fieldInputs: { text: string; weight: number }[] = [
                { text: title, weight: 1 },
                { text: exit.ref, weight: 1 }
            ];
            if (exit.name?.trim()) fieldInputs.push({ text: exit.name, weight: 0.85 });
            if (exit.destinations?.trim()) fieldInputs.push({ text: exit.destinations, weight: 0.55 });
            if (edgeRef) fieldInputs.push({ text: edgeRef, weight: 0.3 });
            entries.push({
                id: `exit:${exit.id}`,
                kind: 'exit',
                title,
                subtitle,
                world: [position.world[0], position.world[1]],
                lon: position.lon,
                lat: position.lat,
                fields: makeFields(fieldInputs),
                exitId: exit.id,
                target: { exitId: exit.id }
            });
        }

        // POIs.
        for (const poi of pack.pois) {
            if (!Number.isFinite(poi.lon) || !Number.isFinite(poi.lat)) continue;
            const world = lonLatToWorld(poi.lon, poi.lat);
            const label = CATEGORY_LABELS[poi.category] ?? 'Place';
            const brand = poi.brand?.trim();
            const subtitleParts: string[] = [];
            if (brand && !poi.name.toLowerCase().includes(brand.toLowerCase())) subtitleParts.push(brand);
            subtitleParts.push(label);
            if (poi.address?.trim()) subtitleParts.push(poi.address.trim());
            const subtitle = subtitleParts.join(' · ');
            const fieldInputs: { text: string; weight: number }[] = [{ text: poi.name, weight: 1 }];
            if (brand) fieldInputs.push({ text: brand, weight: 0.95 });
            const keywords = CATEGORY_KEYWORDS[poi.category] ?? [];
            fieldInputs.push({
                text: [label, poi.category, ...keywords].join(' '),
                weight: 0.6
            });
            if (poi.address?.trim()) fieldInputs.push({ text: poi.address, weight: 0.28 });
            if (poi.amenities && poi.amenities.length > 0) {
                fieldInputs.push({ text: poi.amenities.join(' '), weight: 0.2 });
            }
            entries.push({
                id: `poi:${poi.id}`,
                kind: 'poi',
                title: poi.name,
                subtitle,
                world: [world.x, world.z],
                lon: poi.lon,
                lat: poi.lat,
                fields: makeFields(fieldInputs),
                poiId: poi.id,
                category: poi.category,
                target: { poiId: poi.id }
            });
        }

        this.entries = entries;
        this.entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    }

    /** Searches places, exits, interstates, POIs and POI categories. */
    search(query: string, opts?: SearchOptions): SearchResult[] {
        if (typeof query !== 'string') return [];
        const normalized = normalizeText(query);
        if (!normalized) return [];
        const rawLimit = opts?.limit;
        const limit =
            rawLimit === undefined || !Number.isFinite(rawLimit) ? DEFAULT_LIMIT : Math.max(0, Math.floor(rawLimit));
        if (limit === 0) return [];

        const near = opts?.near;
        const allowedKinds = opts?.kinds ? new Set<SearchKind>(opts.kinds) : null;
        const rawTokens = normalized.split(' ').filter((token) => token.length > 0);

        // Pure category queries ("gas", "fuel near me", "truck stop", "hotels").
        const categoryIntent = parseCategoryIntent(rawTokens);
        if (categoryIntent.categories.length > 0 && categoryIntent.remaining.length === 0) {
            if (allowedKinds && !allowedKinds.has('poi')) return [];
            return this.searchCategory(categoryIntent.categories, near, limit);
        }

        const queryTokens = stripStopWords(expandQueryTokens(rawTokens));
        if (queryTokens.length === 0) return [];
        const queryText = queryTokens.join(' ');
        const queryCompact = queryTokens.join('');

        const scored: ScoredEntry[] = [];
        for (const entry of this.entries) {
            if (allowedKinds && !allowedKinds.has(entry.kind)) continue;
            let tokenTotal = 0;
            let matchedAll = true;
            for (const token of queryTokens) {
                let best = 0;
                for (const field of entry.fields) {
                    const match = matchTokenInField(token, field) * field.weight;
                    if (match > best) best = match;
                }
                if (best <= 0) {
                    matchedAll = false;
                    break;
                }
                tokenTotal += best;
            }
            if (!matchedAll) continue;

            let score = (tokenTotal / queryTokens.length) * 80;
            let bonus = 0;
            for (const field of entry.fields) {
                const fieldBonus = wholeQueryBonus(field, queryText, queryCompact);
                if (fieldBonus > bonus) bonus = fieldBonus;
            }
            score += bonus;

            let distance: number | undefined;
            if (near) {
                distance = Math.hypot(entry.world[0] - near.x, entry.world[1] - near.z);
                score += NEAR_BONUS_WEIGHT * Math.exp(-distance / NEAR_DECAY_M);
            }
            scored.push({ entry, score, distance });
        }

        scored.sort((a, b) => {
            if (a.score !== b.score) return b.score - a.score;
            if (a.distance !== undefined && b.distance !== undefined && a.distance !== b.distance) {
                return a.distance - b.distance;
            }
            const kindDiff = KIND_ORDER[a.entry.kind] - KIND_ORDER[b.entry.kind];
            if (kindDiff !== 0) return kindDiff;
            return compareStrings(a.entry.id, b.entry.id);
        });

        const results: SearchResult[] = [];
        for (const item of scored.slice(0, limit)) {
            results.push(this.toResult(item.entry, item.score));
        }
        return results;
    }

    /** Alias for prefix/autocomplete queries. */
    suggest(prefix: string, opts?: SearchOptions): SearchResult[] {
        return this.search(prefix, opts);
    }

    /** Resolves a search result id (or raw place/exit/POI id) to a planner target. */
    resolveDestination(resultId: string): RouteTarget | null {
        if (typeof resultId !== 'string' || resultId.length === 0) return null;
        const direct = this.entriesById.get(resultId);
        if (direct) return cloneTarget(direct.target);
        const asPlace = this.entriesById.get(`place:${resultId}`);
        if (asPlace) return cloneTarget(asPlace.target);
        const asExit = this.entriesById.get(`exit:${resultId}`);
        if (asExit) return cloneTarget(asExit.target);
        const numeric = Number(resultId);
        if (Number.isInteger(numeric)) {
            const asPoi = this.entriesById.get(`poi:${numeric}`);
            if (asPoi) return cloneTarget(asPoi.target);
        }
        return null;
    }

    private searchCategory(
        categories: readonly CorridorPoiCategory[],
        near: WorldPoint | undefined,
        limit: number
    ): SearchResult[] {
        const wanted = new Set(categories);
        const matches: { entry: SearchEntry; distance: number | undefined }[] = [];
        for (const entry of this.entries) {
            if (entry.kind !== 'poi' || !entry.category || !wanted.has(entry.category)) continue;
            const distance = near ? Math.hypot(entry.world[0] - near.x, entry.world[1] - near.z) : undefined;
            matches.push({ entry, distance });
        }
        matches.sort((a, b) => {
            if (near && a.distance !== undefined && b.distance !== undefined && a.distance !== b.distance) {
                return a.distance - b.distance;
            }
            const titleCompare = compareStrings(a.entry.title.toLowerCase(), b.entry.title.toLowerCase());
            if (titleCompare !== 0) return titleCompare;
            return compareStrings(a.entry.id, b.entry.id);
        });
        return matches.slice(0, limit).map(({ entry, distance }) => {
            const score = distance !== undefined ? 100 / (1 + distance / CATEGORY_DISTANCE_SCALE_M) : 100;
            return this.toResult(entry, score);
        });
    }

    private toResult(entry: SearchEntry, score: number): SearchResult {
        const result: SearchResult = {
            id: entry.id,
            kind: entry.kind,
            title: entry.title,
            subtitle: entry.subtitle,
            world: [entry.world[0], entry.world[1]],
            lon: entry.lon,
            lat: entry.lat,
            score
        };
        if (entry.poiId !== undefined) result.poiId = entry.poiId;
        if (entry.exitId !== undefined) result.exitId = entry.exitId;
        return result;
    }
}
