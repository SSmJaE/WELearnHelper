export interface RefreshSettings {
    autoRefresh: boolean;
    loopRefresh: boolean;
    randomRefresh: boolean;
    refreshIntervalFixed?: number;
    refreshIntervalMin: number;
    refreshIntervalMax: number;
}
type Navigation = 'advanced' | 'complete' | 'busy';
export type RefreshState = { status: 'stopped' | 'waiting' | 'busy' | 'complete' | 'error'; nextAt?: number; error?: string; pages: number };

export function intervalMs(settings: RefreshSettings, random = Math.random) {
    const { refreshIntervalMin: min, randomRefresh } = settings;
    // Older clients used the upper bound in fixed mode.
    const max = randomRefresh ? settings.refreshIntervalMax : settings.refreshIntervalFixed ?? settings.refreshIntervalMax;
    // Invalid or enormous browser timeouts can otherwise become immediate loops.
    if (!Number.isFinite(max) || max <= 0 || max > 1440 ||
        (settings.randomRefresh && (!Number.isFinite(min) || min <= 0 || min > max)))
        throw new Error('切换间隔必须大于0且不超过1440分钟，随机下限不能大于上限');
    return (settings.randomRefresh ? min + random() * (max - min) : max) * 60000;
}

/** One cancellable timer; local navigation state is never claimed as credited study time. */
export class RefreshScheduler {
    private timer?: ReturnType<typeof setTimeout>;
    private controller?: AbortController;
    private generation = 0;
    private settings?: RefreshSettings;
    private state: RefreshState = { status: 'stopped', pages: 0 };
    constructor(private navigate: (loop: boolean, signal: AbortSignal) => Promise<Navigation>,
        private onChange: (state: RefreshState) => void = () => {}) {}
    get snapshot(): RefreshState { return { ...this.state }; }
    private update(state: RefreshState) { this.state = state; this.onChange(this.snapshot); }
    stop() {
        this.generation++;
        clearTimeout(this.timer); this.timer = undefined;
        this.controller?.abort(); this.controller = undefined;
        this.update({ status: 'stopped', pages: this.state.pages });
    }
    configure(settings: RefreshSettings) {
        this.stop();
        this.settings = { ...settings };
        if (!settings.autoRefresh) return;
        this.schedule(this.generation);
    }
    private schedule(generation: number, busy = false) {
        try {
            const ms = busy ? 1000 : intervalMs(this.settings!);
            this.update({ status: busy ? 'busy' : 'waiting', pages: this.state.pages, nextAt: Date.now() + ms });
            this.timer = setTimeout(() => { void this.tick(generation); }, ms);
        } catch (error) { this.fail(error); }
    }
    private fail(error: unknown) { this.update({ status: 'error', pages: this.state.pages, error: String(error) }); }
    private async tick(generation: number) {
        this.timer = undefined;
        if (generation !== this.generation) return;
        const controller = this.controller = new AbortController();
        this.update({ status: 'busy', pages: this.state.pages });
        try {
            const result = await this.navigate(this.settings!.loopRefresh, controller.signal);
            if (generation !== this.generation || controller.signal.aborted) return;
            if (result === 'complete') { this.update({ status: 'complete', pages: this.state.pages }); return; }
            if (result === 'advanced') this.state.pages++;
            this.schedule(generation, result === 'busy');
        } catch (error) { if (generation === this.generation && !controller.signal.aborted) this.fail(error); }
        finally { if (this.controller === controller) this.controller = undefined; }
    }
}
