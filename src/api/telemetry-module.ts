import type { Fact, Metric, Result, observations } from './telemetry-events';
import type { Download, Storage } from './telemetry-policy';

type RecordEvent = ReturnType<typeof observations>;
type Send = (events: Metric[]) => Promise<void>;
type Failure = Result<'module'>;
type Context = {
    api: string; revision: number; storage: Storage; download: Download;
    diagnose?: (reason: Failure) => Promise<void>;
};
type Package = { api: 1; revision: number; source: string; signature: string };
const trust = process.env.WELEARN_TELEMETRY_TRUST || '';
const cooldown = 60_000;

function bytes(encoded: string) {
    return Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
}

async function verified(doc: any): Promise<Package | undefined> {
    try {
        if (!doc || Object.keys(doc).sort().join(',') !== 'api,revision,signature,source' || doc.api !== 1 ||
            !Number.isInteger(doc.revision) || doc.revision < 1 || doc.revision > 2147483647 ||
            typeof doc.signature !== 'string' || typeof doc.source !== 'string' || !doc.source || doc.source.length > 65536)
            return;
        const encoder = new TextEncoder();
        if (encoder.encode(doc.source).length > 65536) return;
        const data = encoder.encode('WELearn/telemetry/1\n' + doc.revision + '\n' + doc.source);
        if (trust.startsWith('ed25519:') && /^[A-Za-z0-9+/]{86}==$/.test(doc.signature)) {
            const key = await crypto.subtle.importKey('spki', bytes(trust.slice(8)), 'Ed25519', false, ['verify']);
            if (await crypto.subtle.verify('Ed25519', key, bytes(doc.signature), data)) return doc;
        } else if (trust.startsWith('sha256:') && doc.revision === 1 && doc.signature === '') {
            const hash = await crypto.subtle.digest('SHA-256', data);
            if (btoa(String.fromCharCode(...new Uint8Array(hash))) === trust.slice(7)) return doc;
        }
    } catch { /* Missing Web Crypto or malformed bytes. */ }
}

async function instantiate(source: string, send: Send): Promise<RecordEvent> {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
        const module = await import(/* @vite-ignore */ url);
        if (module.api !== 1 || typeof module.create !== 'function') throw new Error();
        const record = module.create(send);
        if (typeof record !== 'function') throw new Error();
        return record;
    } finally {
        URL.revokeObjectURL(url);
    }
}

export async function loadModule(ctx: Context, send: Send, start = instantiate) {
    const { api, revision, storage, download, diagnose } = ctx;
    if (!trust) return;
    const key = 'welearn.module.v1:' + api + ':' + trust;
    const stagedKey = key + ':staged';
    const retryKey = key + ':retry';
    const counted = new Set<Failure>();
    async function failure(reason: Failure) {
        if (counted.has(reason)) return;
        counted.add(reason);
        // Only bounded counters and a throttle timestamp. Never retain exception details.
        try {
            const id = key + ':' + reason;
            const prev: any = await storage.read(id);
            const count = Number.isInteger(prev?.count) && prev.count > 0 ? prev.count : 0;
            const now = Date.now();
            const recent = Number.isSafeInteger(prev?.at) && prev.at <= now && now - prev.at < 900_000;
            await storage.write(id, { count: Math.min(count + 1, 2147483647), at: recent ? prev.at : now });
            if (!recent && diagnose) void diagnose(reason).catch(() => {});
        } catch { /* Never block the helper on diagnostic storage. */ }
    }
    async function run(doc: Package) {
        try { return await start(doc.source, send); }
        catch { await failure('import'); }
    }
    async function current(slot = key): Promise<Package | undefined> {
        const saved = await storage.read(slot);
        if (slot === stagedKey && (saved as { empty?: boolean } | null)?.empty === true) return;
        const good = saved ? await verified(saved) : undefined;
        if (saved && !good) await failure('verify');
        return good;
    }
    async function cooling() {
        const retry: any = await storage.read(retryKey);
        const remaining = retry?.at - Date.now();
        return retry?.revision === revision && remaining > 0 && remaining <= cooldown;
    }
    async function fetchRevision() {
        let reason: Failure = 'download';
        try {
            const reply = await download(api + '/welearn/v2/telemetry/module?revision=' + revision);
            if (reply.status !== 200 || !reply.text) throw new Error();
            reason = 'verify';
            if (reply.text.length > 98304) throw new Error();
            const doc = await verified(JSON.parse(reply.text));
            if (!doc || doc.revision !== revision) throw new Error();
            return doc;
        } catch {
            await failure(reason);
            try { await storage.write(retryKey, { revision, at: Date.now() + cooldown }); }
            catch { await failure('storage'); }
        }
    }
    async function refresh() {
        const old = await current();
        if (old && old.revision >= revision) return run(old);
        if (await cooling()) return old && run(old);
        // CSP is page-specific. Keep verified, unstarted bytes separate from the last usable module.
        const staged = await current(stagedKey);
        const candidate = staged?.revision === revision ? staged : await fetchRevision();
        if (!candidate) return old && run(old);
        const latest = await current();
        if (latest && latest.revision >= revision) return run(latest);
        const record = await run(candidate);
        try {
            if (record) {
                await storage.write(key, candidate);
                if (staged) await storage.write(stagedKey, { empty: true });
            } else if (candidate !== staged) await storage.write(stagedKey, candidate);
        } catch { await failure('storage'); }
        return record ?? (latest && run(latest));
    }
    try {
        const cached = await current();
        if (cached && cached.revision >= revision) return run(cached);
        if (trust.startsWith('sha256:') && revision !== 1) return cached && run(cached);
        if (await cooling()) return cached && run(cached);
        if (typeof navigator === 'undefined' || !navigator.locks) return await refresh();
        const queued = Date.now();
        return await navigator.locks.request(key, { signal: AbortSignal.timeout(6500) }, async () => {
            // Give the manager time to propagate a write from another tab.
            if (Date.now() - queued > 10) await new Promise(resolve => setTimeout(resolve, 100));
            return refresh();
        });
    } catch { await failure('storage'); }
}

// The remote processor gets only opaque identity tokens and the allowlisted scalar facts.
// Bound work during a cold load; no DOM object, answers, storage or GM API crosses this interface.
export function deferredRecorder(load: () => Promise<RecordEvent | undefined>) {
    const tokens = new WeakMap<object, object>();
    const waiting: [object, Fact][] = [];
    let record: RecordEvent | undefined;
    let loading = false;
    let retry = 0;
    function emit(token: object, f: Fact) {
        try { record?.(token, f.feature, f.result, f.kind, f.filled, f.course, f.unit); }
        catch { /* Isolate processor errors from the observed operation. */ }
    }
    return (subject: object, fact: Fact) => {
        if (Date.now() < retry || waiting.length >= 48) return;
        let token = tokens.get(subject);
        if (!token) tokens.set(subject, token = {});
        if (record) return emit(token, fact);
        waiting.push([token, fact]);
        if (loading) return;
        loading = true;
        void load().catch(() => undefined).then(next => {
            loading = false;
            record = next;
            if (!record) retry = Date.now() + cooldown;
            for (const [id, row] of waiting.splice(0)) emit(id, row);
        });
    };
}
