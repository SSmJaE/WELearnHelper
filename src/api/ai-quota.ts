import request from '@utils/polyfill/request';

export type AiQuota = {
    limit: number | null;
    remaining: number | null;
    reset_at: number;
    window_start: number;
    sampled_at: number;
    revision: number;
    state: 'available' | 'personal' | 'global' | 'disabled';
};

type Listener = (quota: AiQuota | undefined, charged: boolean) => void;
const listeners = new Set<Listener>();
let current: AiQuota | undefined;
let fetching: Promise<void> | undefined;
let generation = 0;
let lastRejectedCheck = 0;

export function watchQuota(listener: Listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}

export function currentQuota() {
    return current && Date.now() < current.reset_at ? current : undefined;
}

export function clearQuota() {
    generation++;
    current = undefined;
    fetching = undefined;
    lastRejectedCheck = 0;
    listeners.forEach(fn => fn(undefined, false));
}

export function acceptQuota(data: unknown, charged = false, fromBalance = false) {
    const q = data as AiQuota;
    if (!q || !['available','personal','global','disabled'].includes(q.state) ||
        ![q.reset_at, q.sampled_at, q.window_start, q.revision].every(Number.isSafeInteger) ||
        q.revision < 0 || q.reset_at <= q.sampled_at || q.window_start > q.sampled_at ||
        q.reset_at - q.sampled_at > 86400000 || q.reset_at <= Date.now()) return false;
    if (q.limit !== null || q.remaining !== null) {
        if (q.limit === null || q.remaining === null || !Number.isInteger(q.limit) || !Number.isInteger(q.remaining) ||
            q.limit < 0 || q.limit > 100000 || q.remaining < 0 || q.remaining > q.limit) return false;
    }
    // A newly sampled balance can include refunds. A late delivery or a tied
    // timestamp must never increase the balance within the same policy period.
    if (current && current.reset_at > Date.now() && (current.revision > q.revision ||
        current.revision === q.revision && (current.window_start > q.window_start ||
        current.window_start === q.window_start && (current.sampled_at > q.sampled_at ||
            (current.remaining ?? Infinity) < (q.remaining ?? Infinity) &&
            (!fromBalance || q.sampled_at === current.sampled_at))))) return false;
    current = q;
    listeners.forEach(fn => fn(q, charged));
    return true;
}

export function refreshQuota(rejected = false, settled = false): Promise<void> {
    if (fetching) {
        if (!settled) return fetching;
        const target = generation;
        // A balance requested before the worker settled can miss the refund.
        // Concurrent completions wait for that read and share the next request.
        return fetching.then(() => { if (target === generation) return refreshQuota(); });
    }
    if (rejected && Date.now() - lastRejectedCheck < 15000) return Promise.resolve();
    if (rejected) lastRejectedCheck = Date.now();
    const epoch = generation, before = current;
    const pending = (async () => {
        try {
            const result = await request.get('/v2/ai/quota');
            const envelope = await result.json() as { status: boolean; data?: AiQuota };
            if (epoch !== generation) return;
            if (envelope?.status === true && (acceptQuota(envelope.data, false, true) || currentQuota())) return;
        } catch { /* An older service may have no quota endpoint. Lookup remains independent. */ }
        if (epoch === generation && before === current) {
            current = undefined;
            listeners.forEach(fn => fn(undefined, false));
        }
    })();
    fetching = pending;
    return pending.finally(() => { if (fetching === pending) fetching = undefined; });
}

export function quotaPercent(q: AiQuota) {
    if (q.limit === null || q.remaining === null) return null;
    if (!q.limit || !q.remaining) return 0;
    if (q.remaining === q.limit) return 100;
    return Math.min(99, Math.max(1, Math.round(100 * q.remaining / q.limit)));
}

export function resetTime(q: AiQuota) {
    const beijing = (n: number) => new Date(n + 8 * 3600000).toISOString();
    const next = beijing(q.reset_at);
    return (next.slice(0, 10) === beijing(Date.now()).slice(0, 10) ? '今天' : '明天') +
        ' ' + next.slice(11, 16) + '（北京时间）恢复';
}

export function quotaNote(q: AiQuota) {
    if (q.state === 'disabled') return 'AI 生成已暂停，仍可查询已有答案。';
    if (q.state === 'global') return '全站今日次数已用完，' + resetTime(q) + '。';
    if (q.remaining === 0) return '今日次数已用完，' + resetTime(q) + '。';
    return '补答、写作和换稿共用次数。';
}
