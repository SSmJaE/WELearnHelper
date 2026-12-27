import { proxy } from 'valtio';
import type { RefreshState } from './scheduler';

// Runtime state is separate from persisted settings and never represents LMS credit.
export const timeStatus = proxy<{ available: boolean; state: RefreshState }>({
    available: false, state: { status: 'stopped', pages: 0 },
});

export function receiveTimeState(value: unknown): boolean {
    const state = value as RefreshState | null;
    if (!state || !['stopped', 'waiting', 'busy', 'complete', 'error'].includes(state.status) ||
        !Number.isSafeInteger(state.pages) || state.pages < 0 ||
        (state.nextAt !== undefined && (!Number.isFinite(state.nextAt) || state.nextAt < 0)) ||
        (state.error !== undefined && typeof state.error !== 'string')) return false;
    timeStatus.state = { status: state.status, pages: state.pages, nextAt: state.nextAt, error: state.error };
    timeStatus.available = true;
    return true;
}
