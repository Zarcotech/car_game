import type { WorldPoint } from '../../navigation/geo/worldProjection.ts';
import type { NavSnapshot, NavSession } from '../../navigation/NavSession.ts';
import type { SearchResult } from '../../search/CorridorSearch.ts';
import { formatDistanceShort, formatDurationShort } from '../hud/NavHud.ts';

import type { MapView, CorridorMapData } from './CorridorMapRenderer.ts';
import { drawCorridorMap, fitCorridorView } from './CorridorMapRenderer.ts';

export interface NavMapOverlayOptions {
    nav: NavSession;
    onVisibilityChange?: (open: boolean) => void;
    mapData: CorridorMapData;
    start: [number, number];
    getPlayer: () => WorldPoint & { headingDeg: number };
}

function formatOptionDuration(seconds: number): string {
    return formatDurationShort(seconds);
}

export class NavMapOverlay {
    private readonly overlay: HTMLElement;
    private readonly canvas: HTMLCanvasElement;
    private readonly ctx: CanvasRenderingContext2D | null;
    private readonly searchInput: HTMLInputElement;
    private readonly resultsPanel: HTMLElement;
    private readonly routePanel: HTMLElement;
    private readonly hint: HTMLElement;
    private readonly closeButton: HTMLButtonElement;
    private readonly nav: NavSession;
    private readonly onVisibilityChange: ((open: boolean) => void) | undefined;
    private readonly mapData: CorridorMapData;
    private readonly start: [number, number];
    private readonly getPlayer: () => WorldPoint & { headingDeg: number };
    private readonly quickContainer: HTMLElement;
    private view: MapView;
    private open = false;
    private dragging = false;
    private lastPointerX = 0;
    private lastPointerY = 0;
    private pointerMoved = false;
    private lastResults: SearchResult[] = [];
    private disposed = false;

    constructor(options: NavMapOverlayOptions) {
        this.nav = options.nav;
        this.onVisibilityChange = options.onVisibilityChange;
        this.mapData = options.mapData;
        this.start = options.start;
        this.getPlayer = options.getPlayer;
        const get = <T extends HTMLElement>(id: string): T => {
            const el = document.getElementById(id);
            if (!el) {
                throw new Error(`Map overlay element #${id} is missing from index.html`);
            }
            return el as T;
        };
        this.overlay = get<HTMLElement>('map-overlay');
        this.canvas = get<HTMLCanvasElement>('map-canvas');
        this.ctx = this.canvas.getContext('2d');
        this.searchInput = get<HTMLInputElement>('map-search-input');
        this.resultsPanel = get<HTMLElement>('map-search-results');
        this.routePanel = get<HTMLElement>('map-route-options');
        this.hint = get<HTMLElement>('map-hint');
        this.closeButton = get<HTMLButtonElement>('map-close');
        this.quickContainer = get<HTMLElement>('map-quick');
        this.view = fitCorridorView(this.mapData, this.canvas.width, this.canvas.height);
        this.installListeners();
        this.buildQuickButtons();
    }

    get isOpen(): boolean {
        return this.open;
    }

    toggle(): void {
        if (this.open) {
            this.close();
        } else {
            this.show();
        }
    }

    show(): void {
        this.open = true;
        this.overlay.hidden = false;
        this.searchInput.value = '';
        this.resultsPanel.hidden = true;
        this.resultsPanel.textContent = '';
        this.renderRouteOptions(this.nav.getSnapshot());
        this.draw();
        this.searchInput.focus();
        this.onVisibilityChange?.(true);
    }

    close(): void {
        if (!this.open) {
            return;
        }
        this.open = false;
        this.overlay.hidden = true;
        this.resultsPanel.hidden = true;
        this.onVisibilityChange?.(false);
    }

    update(): void {
        if (!this.open) {
            return;
        }
        this.draw();
        const nav = this.nav.getSnapshot();
        this.renderRouteOptions(nav);
    }

    dispose(): void {
        if (this.disposed) {
            return;
        }
        this.disposed = true;
        window.removeEventListener('keydown', this.onKeyDown);
        document.removeEventListener('keydown', this.onKeyDown);
        this.closeButton.removeEventListener('click', this.onCloseClick);
        this.canvas.removeEventListener('pointerdown', this.onPointerDown);
        this.canvas.removeEventListener('pointermove', this.onPointerMove);
        this.canvas.removeEventListener('pointerup', this.onPointerUp);
        this.canvas.removeEventListener('pointercancel', this.onPointerUp);
        this.canvas.removeEventListener('wheel', this.onWheel);
        this.searchInput.removeEventListener('input', this.onSearchInput);
        this.searchInput.removeEventListener('keydown', this.onSearchKeyDown);
    }

    private installListeners(): void {
        window.addEventListener('keydown', this.onKeyDown);
        this.closeButton.addEventListener('click', this.onCloseClick);
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointermove', this.onPointerMove);
        this.canvas.addEventListener('pointerup', this.onPointerUp);
        this.canvas.addEventListener('pointercancel', this.onPointerUp);
        this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
        this.searchInput.addEventListener('input', this.onSearchInput);
        this.searchInput.addEventListener('keydown', this.onSearchKeyDown);
    }

    private readonly onKeyDown = (event: KeyboardEvent): void => {
        const target = event.target as HTMLElement | null;
        const typing =
            target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable === true;
        if (event.code === 'KeyM' && !typing) {
            event.preventDefault();
            this.toggle();
        } else if (event.code === 'Escape' && this.open) {
            event.preventDefault();
            this.close();
        }
    };

    private readonly onCloseClick = (): void => {
        this.close();
    };

    private readonly onPointerDown = (event: PointerEvent): void => {
        this.dragging = true;
        this.pointerMoved = false;
        this.lastPointerX = event.clientX;
        this.lastPointerY = event.clientY;
        this.canvas.setPointerCapture(event.pointerId);
    };

    private readonly onPointerMove = (event: PointerEvent): void => {
        if (!this.dragging) {
            return;
        }
        const dx = event.clientX - this.lastPointerX;
        const dy = event.clientY - this.lastPointerY;
        this.lastPointerX = event.clientX;
        this.lastPointerY = event.clientY;
        if (Math.abs(dx) + Math.abs(dy) > 0) {
            this.pointerMoved = true;
            this.view.centerX -= dx / this.view.scale;
            this.view.centerZ -= dy / this.view.scale;
        }
    };

    private readonly onPointerUp = (event: PointerEvent): void => {
        this.dragging = false;
        if (this.pointerMoved) {
            this.canvas.releasePointerCapture?.(event.pointerId);
            return;
        }
        // Click on map: choose nearest POI if close enough (within 14 px).
        const rect = this.canvas.getBoundingClientRect();
        const sx = ((event.clientX - rect.left) / rect.width) * this.canvas.width;
        const sy = ((event.clientY - rect.top) / rect.height) * this.canvas.height;
        const worldX = this.view.centerX + (sx - this.canvas.width / 2) / this.view.scale;
        const worldZ = this.view.centerZ + (sy - this.canvas.height / 2) / this.view.scale;
        const poi = this.nav.getNearestPoi({ x: worldX, z: worldZ }, 140);
        if (poi) {
            const player = this.getPlayer();
            if (this.nav.planToPoi(poi.id, { x: player.x, z: player.z }, { alternatives: 2 })) {
                this.resultsPanel.hidden = true;
                this.renderRouteOptions(this.nav.getSnapshot());
            }
        }
    };

    private readonly onWheel = (event: WheelEvent): void => {
        event.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = ((event.clientX - rect.left) / rect.width) * this.canvas.width;
        const sy = ((event.clientY - rect.top) / rect.height) * this.canvas.height;
        const beforeX = this.view.centerX + (sx - this.canvas.width / 2) / this.view.scale;
        const beforeZ = this.view.centerZ + (sy - this.canvas.height / 2) / this.view.scale;
        const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
        this.view.scale = Math.max(0.006, Math.min(0.6, this.view.scale * factor));
        this.view.centerX = beforeX - (sx - this.canvas.width / 2) / this.view.scale;
        this.view.centerZ = beforeZ - (sy - this.canvas.height / 2) / this.view.scale;
    };

    private readonly onSearchInput = (): void => {
        const query = this.searchInput.value.trim();
        if (query.length < 1) {
            this.resultsPanel.hidden = true;
            this.resultsPanel.textContent = '';
            this.lastResults = [];
            return;
        }
        const player = this.getPlayer();
        const results = this.nav.searchPlaces(query, { x: player.x, z: player.z }, 8);
        this.lastResults = results;
        this.renderResults(results);
    };

    private readonly onSearchKeyDown = (event: KeyboardEvent): void => {
        if (event.code === 'Enter' || event.code === 'NumpadEnter') {
            event.preventDefault();
            if (this.lastResults.length > 0) {
                this.selectResult(this.lastResults[0]);
            }
        }
    };

    private buildQuickButtons(): void {
        const quick: { label: string; query: string }[] = [
            { label: "Buc-ee's Buda", query: "Buc-ee's Buda" },
            { label: "Love's Travel Stop", query: "Love's Travel Stop" },
            { label: 'Downtown Austin', query: 'Austin' },
            { label: 'Buda', query: 'Buda' }
        ];
        this.quickContainer.textContent = '';
        for (const item of quick) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = item.label;
            button.addEventListener('click', () => {
                const player = this.getPlayer();
                const results = this.nav.searchPlaces(item.query, { x: player.x, z: player.z }, 5);
                if (results.length > 0) {
                    this.selectResult(results[0]);
                }
            });
            this.quickContainer.appendChild(button);
        }
    }

    private renderResults(results: SearchResult[]): void {
        this.resultsPanel.textContent = '';
        if (results.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'map-result-empty';
            empty.textContent = 'No matching places, exits, POIs or categories';
            this.resultsPanel.appendChild(empty);
            this.resultsPanel.hidden = false;
            return;
        }
        for (const result of results) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'map-result';
            button.dataset.resultId = result.id;
            const title = document.createElement('strong');
            title.textContent = result.title;
            const subtitle = document.createElement('span');
            subtitle.textContent = result.subtitle;
            button.append(title, subtitle);
            button.addEventListener('click', () => this.selectResult(result));
            this.resultsPanel.appendChild(button);
        }
        this.resultsPanel.hidden = false;
    }

    private selectResult(result: SearchResult): void {
        const player = this.getPlayer();
        if (this.nav.planToResult(result.id, result.title, { x: player.x, z: player.z }, { alternatives: 2 })) {
            this.resultsPanel.hidden = true;
            this.renderRouteOptions(this.nav.getSnapshot());
            this.hint.textContent = `Route to ${result.title} · ${formatDistanceShort(this.nav.getSnapshot().totalDistanceM)}`;
        } else {
            this.hint.textContent = this.nav.getSnapshot().message ?? 'No route found';
        }
    }

    private renderRouteOptions(nav: NavSnapshot): void {
        const signature = `${nav.routeRevision}|${nav.selectedAlternative}|${nav.status}|${nav.destinationTitle ?? ''}`;
        if (this.routePanel.dataset.signature === signature) {
            return;
        }
        this.routePanel.dataset.signature = signature;
        this.routePanel.textContent = '';
        if (nav.routeOptions.length === 0) {
            return;
        }
        const header = document.createElement('p');
        header.className = 'map-route-title';
        header.textContent = `Routes to ${nav.destinationTitle ?? 'destination'}`;
        this.routePanel.appendChild(header);
        nav.routeOptions.forEach((option, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = index === nav.selectedAlternative ? 'map-route-option is-selected' : 'map-route-option';
            button.dataset.routeIndex = String(index);
            button.textContent = `${option.label} · ${formatDistanceShort(option.distanceM)} · ${formatOptionDuration(option.durationS)}`;
            button.addEventListener('click', () => {
                this.nav.selectAlternative(index);
                this.renderRouteOptions(this.nav.getSnapshot());
            });
            this.routePanel.appendChild(button);
        });
    }

    private draw(): void {
        if (!this.ctx) {
            return;
        }
        const player = this.getPlayer();
        const nav = this.nav.getSnapshot();
        drawCorridorMap(this.ctx, this.mapData, this.view, {
            player,
            route: nav,
            start: this.start,
            showLabels: true,
            showPois: true,
            showPlaces: true
        });
    }
}
