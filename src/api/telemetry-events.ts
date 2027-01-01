// Mirror gateway/web/metrics.py. Never serialize the object used for local deduplication.
const outcomes = {
    view: ['open'],
    module: ['download', 'verify', 'import', 'storage'],
    auto: ['filled', 'partial', 'error'],
    query: ['bound', 'unbound', 'missing', 'error'],
    fill: ['filled', 'error'],
    practice: ['submitted', 'restored', 'missing', 'skipped', 'mobile', 'recording', 'uncertain', 'error', 'empty'],
    continuous: ['start', 'error'],
    timer: ['start', 'advanced', 'error'],
    page: ['ready', 'unsupported', 'error'],
    parse: ['ok', 'empty', 'no_prompt', 'error'],
    match: ['reference', 'ai', 'missing', 'conflict', 'error'],
    delivery: ['new', 'reuse'],
    practice_src: ['reference', 'sample', 'open', 'no_key', 'parse_gap', 'unsupported'],
    coverage: ['reference', 'ai_reuse', 'ai_new', 'ai_other', 'missing', 'conflict', 'error'],
    supplement: ['ai', 'reference', 'missing', 'auth', 'forbidden', 'quota', 'rate',
        'failed', 'timeout', 'network', 'invalid', 'cancelled', 'error'],
    bind: ['ok', 'missing', 'ambiguous', 'changed', 'error'],
    readback: ['ok', 'model', 'lost', 'unknown', 'error'],
    save: ['verified', 'accepted', 'unknown', 'failed', 'trial'],
    cause: ['auth', 'origin', 'forbidden', 'rate', 'network', 'invalid', 'other'],
} as const;
const kinds = ['unknown', 'choice', 'text', 'other', 'ET', 'MANIFEST', 'DATA_SOLUTION', 'APP_ONLY', 'practice', 'exam'] as const;
export type Kind = typeof kinds[number];
export type Feature = keyof typeof outcomes;
export function isFeature(value: unknown): value is Feature {
    return typeof value === 'string' && Object.prototype.hasOwnProperty.call(outcomes, value);
}
export type Result<F extends Feature> = typeof outcomes[F][number];
export interface Fact {
    feature: Feature;
    result: Result<Feature>;
    kind: Kind;
    course: number;
    unit: number;
    filled: number;
}
export type Metric = Fact & { op: number };

export function randomId(): string {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    return Array.from(bytes, (value, index) =>
        ([4, 6, 8, 10].includes(index) ? '-' : '') + value.toString(16).padStart(2, '0')).join('');
}

function integer(value: number, max: number) {
    return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function validFact(value: any): value is Fact {
    return !!value && typeof value === 'object' && !Array.isArray(value)
        && Object.keys(value).length === 6 && isFeature(value.feature)
        && (outcomes[value.feature as Feature] as readonly string[]).includes(value.result)
        && (value.feature !== 'module' || (value.kind === 'unknown' && value.course === 0 && value.unit === 0))
        && kinds.includes(value.kind) && integer(value.course, 999999) && integer(value.unit, 999)
        && integer(value.filled, value.feature === 'auto' || value.feature === 'practice' ? 200 : 0);
}

export function validEvents(events: any): events is Metric[] {
    if (!Array.isArray(events) || !events.length || events.length > 24) return false;
    let last = 0;
    for (const event of events) {
        if (!event || typeof event !== 'object') return false;
        const { op, ...fact } = event;
        if (!integer(op, 100000000) || op <= last || !validFact(fact)) return false;
        last = op;
    }
    return true;
}

export function queueEvents(send: (events: Metric[]) => Promise<void>) {
    const queue: Metric[] = [];
    let op = 0;
    let scheduled = false;
    async function drain() {
        try {
            await send(queue.splice(0, 24));
        } catch { /* Drop this batch. Never retry or log transport errors. */ }
        scheduled = false;
        if (queue.length) schedule();
    }
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        setTimeout(drain, 250);
    }
    return (fact: Fact) => {
        if (queue.length >= 48 || op >= 100000000 || !validFact(fact)) return;
        queue.push({ ...fact, op: ++op });
        schedule();
    };
}

export function observations(offer: (fact: Fact) => void) {
    const seen = new WeakMap<object, Set<Feature>>();
    return function record<F extends Feature>(subject: object, feature: F, result: Result<F>,
        kind: Kind = 'unknown', filled = 0, course = 0, unit = 0) {
        try {
            const fact = { feature, result, kind, filled, course, unit };
            if (!validFact(fact)) return;
            let stages = seen.get(subject);
            if (!stages) seen.set(subject, stages = new Set());
            if (stages.has(feature)) return;
            stages.add(feature);
            offer(fact);
        } catch { /* Reporting must not affect the action being observed. */ }
    };
}
