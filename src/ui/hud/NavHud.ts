import type { NavGuidance, NavSnapshot } from '../../navigation/NavSession.ts';

const MANEUVER_ICONS: Record<NavGuidance['maneuver'], string> = {
    depart: '⬆',
    straight: '⬆',
    'slight-left': '↖',
    'turn-left': '↰',
    'slight-right': '↗',
    'turn-right': '↱',
    exit: '↗',
    merge: '⇉',
    fork: '⑂',
    arrive: '⚑'
};

export function formatDistanceShort(meters: number): string {
    if (meters >= 1000) {
        return `${(meters / 1000).toFixed(1)} km`;
    }
    return `${Math.max(0, Math.round(meters / 10) * 10)} m`;
}

export function formatDurationShort(seconds: number): string {
    const mins = Math.max(1, Math.round(seconds / 60));
    if (mins < 60) {
        return `${mins} min`;
    }
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;
    return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
}

export function formatManeuverIcon(maneuver: NavGuidance['maneuver']): string {
    return MANEUVER_ICONS[maneuver] ?? '⬆';
}

export class NavHud {
    private readonly banner: HTMLElement;
    private readonly icon: HTMLElement;
    private readonly instruction: HTMLElement;
    private readonly meta: HTMLElement;
    private readonly trip: HTMLElement;
    private readonly exit: HTMLElement;
    private readonly destination: HTMLElement;
    private readonly status: HTMLElement;

    constructor(doc: Document = document) {
        const get = (id: string): HTMLElement => {
            const el = doc.getElementById(id);
            if (!el) {
                throw new Error(`Nav HUD element #${id} is missing from index.html`);
            }
            return el;
        };
        this.banner = get('nav-banner');
        this.icon = get('nav-maneuver');
        this.instruction = get('nav-instruction-text');
        this.meta = get('nav-instruction-meta');
        this.trip = get('nav-trip');
        this.exit = get('nav-exit');
        this.destination = get('nav-destination');
        this.status = get('nav-status');
    }

    update(nav: NavSnapshot | null): void {
        if (!nav || nav.status === 'idle') {
            this.banner.hidden = true;
            return;
        }
        this.banner.hidden = false;
        this.banner.dataset.status = nav.status;
        this.destination.textContent = nav.destinationTitle ? `→ ${nav.destinationTitle}` : '';
        if (nav.status === 'arrived') {
            this.icon.textContent = '⚑';
            this.instruction.textContent = `Arrived at ${nav.destinationTitle ?? 'destination'}`;
            this.meta.textContent = 'Destination reached';
            this.trip.textContent = '0 km · 0 min';
            this.exit.textContent = '';
            this.status.textContent = 'Arrived';
            return;
        }
        if (nav.status === 'no-route') {
            this.icon.textContent = '⚠';
            this.instruction.textContent = nav.message ?? 'No route available';
            this.meta.textContent = 'Choose another destination';
            this.trip.textContent = '';
            this.exit.textContent = '';
            this.status.textContent = 'No route';
            return;
        }
        const current = nav.currentInstruction;
        if (current) {
            this.icon.textContent = formatManeuverIcon(current.maneuver);
            this.instruction.textContent = current.instruction;
            const next = nav.nextInstruction;
            const metaParts = [`in ${formatDistanceShort(current.distanceM)}`];
            if (next && next.maneuver !== 'arrive') {
                metaParts.push(`then ${next.instruction}`);
            }
            this.meta.textContent = metaParts.join(' · ');
            this.status.textContent = nav.offRoute
                ? 'Rerouting…'
                : nav.selectedAlternative > 0
                  ? `Alt ${nav.selectedAlternative}`
                  : 'Navigating';
        }
        this.trip.textContent = `${formatDistanceShort(nav.remainingDistanceM)} · ${formatDurationShort(nav.remainingDurationS)}`;
        if (nav.upcomingExit) {
            const exit = nav.upcomingExit;
            this.exit.textContent = `Exit ${exit.ref}${exit.name ? ` · ${exit.name}` : ''} in ${formatDistanceShort(exit.distanceM)}`;
        } else {
            this.exit.textContent = '';
        }
    }
}
