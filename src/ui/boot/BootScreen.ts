export type BootPhaseLabel = 'loading' | 'ready' | 'error';

export interface BootProgressView {
    phase: string;
    loadedBytes: number;
    totalBytes: number;
    fraction: number;
    detail: string;
}

function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return '0 B';
    }
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export class BootScreen {
    private readonly overlay: HTMLDivElement;
    private readonly status: HTMLParagraphElement;
    private readonly progress: HTMLDivElement;
    private readonly progressFill: HTMLDivElement;
    private readonly progressText: HTMLParagraphElement;
    private readonly detail: HTMLParagraphElement;
    private readonly errorPanel: HTMLDivElement;
    private readonly errorMessage: HTMLParagraphElement;
    private readonly retryButton: HTMLButtonElement;
    private readonly attribution: HTMLParagraphElement;
    private readonly hud: HTMLElement;
    private readonly hudBackend: HTMLElement;
    private readonly hudQuality: HTMLElement;
    private readonly hudDataset: HTMLElement;
    private readonly hudAttribution: HTMLElement;

    constructor(doc: Document = document) {
        const get = <T extends HTMLElement>(id: string): T => {
            const element = doc.getElementById(id);
            if (!element) {
                throw new Error(`Boot UI element #${id} is missing from index.html`);
            }
            return element as T;
        };
        this.overlay = get<HTMLDivElement>('boot-overlay');
        this.status = get<HTMLParagraphElement>('boot-status');
        this.progress = get<HTMLDivElement>('boot-progress');
        this.progressFill = get<HTMLDivElement>('boot-progress-fill');
        this.progressText = get<HTMLParagraphElement>('boot-progress-text');
        this.detail = get<HTMLParagraphElement>('boot-detail');
        this.errorPanel = get<HTMLDivElement>('boot-error');
        this.errorMessage = get<HTMLParagraphElement>('boot-error-message');
        this.retryButton = get<HTMLButtonElement>('boot-retry');
        this.attribution = get<HTMLParagraphElement>('boot-attribution');
        this.hud = get<HTMLElement>('hud');
        this.hudBackend = get<HTMLElement>('hud-backend');
        this.hudQuality = get<HTMLElement>('hud-quality');
        this.hudDataset = get<HTMLElement>('hud-dataset');
        this.hudAttribution = get<HTMLElement>('hud-attribution');
    }

    setLoading(status: string, detail = ''): void {
        this.overlay.classList.remove('is-hidden');
        this.overlay.classList.remove('is-error');
        this.overlay.removeAttribute('aria-hidden');
        this.errorPanel.hidden = true;
        this.progress.hidden = false;
        this.status.textContent = status;
        if (detail) {
            this.detail.textContent = detail;
        }
    }

    setProgress(progress: BootProgressView): void {
        const percent = Math.max(0, Math.min(100, Math.round(progress.fraction * 100)));
        this.progressFill.style.width = `${percent}%`;
        this.progress.setAttribute('aria-valuenow', String(percent));
        this.status.textContent =
            progress.phase === 'manifest'
                ? 'Loading dataset manifest'
                : progress.phase === 'download'
                  ? 'Downloading Austin sample'
                  : progress.phase === 'verify'
                    ? 'Verifying artifact integrity'
                    : progress.phase === 'decode'
                      ? 'Decoding road graph'
                      : 'Ready';
        this.detail.textContent = progress.detail;
        this.progressText.textContent =
            progress.totalBytes > 0
                ? `${formatBytes(progress.loadedBytes)} / ${formatBytes(progress.totalBytes)} · ${percent}%`
                : `${formatBytes(progress.loadedBytes)} received`;
    }

    setReady(view: { backend: string; quality: string; dataset: string; attribution: string }): void {
        this.hud.hidden = false;
        this.hudBackend.textContent = view.backend;
        this.hudQuality.textContent = view.quality;
        this.hudDataset.textContent = view.dataset;
        this.hudAttribution.textContent = view.attribution;
        this.attribution.textContent = view.attribution;
        this.status.textContent = 'Boot complete';
        this.detail.textContent = `${view.dataset} · ${view.backend} · quality ${view.quality}`;
        this.overlay.classList.add('is-hidden');
        this.overlay.setAttribute('aria-hidden', 'true');
    }

    showError(message: string, onRetry: () => void): void {
        this.overlay.classList.remove('is-hidden');
        this.overlay.classList.add('is-error');
        this.overlay.removeAttribute('aria-hidden');
        this.status.textContent = 'Startup failed';
        this.detail.textContent = 'AmeriDrive could not finish booting.';
        this.progress.hidden = true;
        this.errorPanel.hidden = false;
        this.errorMessage.textContent = message;
        this.retryButton.onclick = () => onRetry();
        this.retryButton.focus();
    }
}
