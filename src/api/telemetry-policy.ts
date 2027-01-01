import { isClientContent, type ClientContent } from './content-contract';
import { isFeature, type Feature } from './telemetry-events';

export type Storage = {
    read(key: string): Promise<unknown>;
    write(key: string, value: object): Promise<void>;
};
type Policy = { format: 1; revision: number; sample: number; features: Feature[] };
type PublicVersion = { status: true; data: string[]; content?: ClientContent };
type Reply = { status: number; tag?: string; text?: string };
export type Download = (url: string, tag?: string) => Promise<Reply>;
type Entry = {
    at: number; tag?: string; version?: PublicVersion; policy: Policy | null;
    // Keep the revision high-water mark even if the server master switch is turned off.
    high: Policy | null; retryAt?: number; legacy?: boolean;
    moduleRevision?: number;
};
const ttl = 900_000;
const retryMs = 60_000;
function moduleNumber(value: unknown) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2147483647) return value;
}
const tagPattern = /^(?:W\/)?"[a-f0-9]{64}"$/;

export function validPolicy(value: any): value is Policy {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        Object.keys(value).sort().join(',') === 'features,format,revision,sample' && value.format === 1 &&
        Number.isSafeInteger(value.revision) && value.revision > 0 && value.revision <= 2147483647 &&
        Number.isInteger(value.sample) && value.sample >= 0 && value.sample <= 100 &&
        Array.isArray(value.features) && value.features.length <= 64 &&
        Boolean(value.sample) === Boolean(value.features.length) &&
        new Set(value.features).size === value.features.length && value.features.every(isFeature);
}
function same(a: Policy, b: Policy) {
    return a.revision === b.revision && a.sample === b.sample && a.features.join(',') === b.features.join(',');
}
function publicPart(value: any): PublicVersion | undefined {
    if (value?.status !== true || !Array.isArray(value.data) || value.data.length > 16 ||
        !value.data.every((x: unknown) => typeof x === 'string' && x.length <= 2048) ||
        (value.content !== undefined && !isClientContent(value.content))) return;
    return { status: true, data: value.data, ...(value.content && { content: value.content }) };
}
function decode(raw: any, now: number): Entry | undefined {
    if (!raw || !Number.isSafeInteger(raw.at) || raw.at < 0 || raw.at > now ||
        !(raw.high === null || validPolicy(raw.high)) ||
        !(raw.policy === null || (validPolicy(raw.policy) && raw.high && same(raw.policy, raw.high)))) return;
    if (raw.retryAt !== undefined) {
        if (!Number.isSafeInteger(raw.retryAt) || raw.retryAt > now + retryMs || raw.policy !== null) return;
        return { at: raw.at, high: raw.high, policy: null, retryAt: raw.retryAt, version: publicPart(raw.version) };
    }
    if (raw.legacy === true) return { at: raw.at, high: raw.high, policy: null, legacy: true };
    const version = publicPart(raw.version);
    if (!version || (raw.tag !== undefined && (typeof raw.tag !== 'string' || !tagPattern.test(raw.tag)))) return;
    return { at: raw.at, high: raw.high, tag: raw.tag, version, policy: raw.policy,
        moduleRevision: moduleNumber(raw.moduleRevision) };
}

/** Only privileged storage receives these entries. Page-provided data never sets a policy. */
export function versionCache(api: string, version: string, storage: Storage, download: Download, modules = false) {
    const key = 'welearn.public.v1:' + api + ':' + version + (modules ? ':esm1' : '');
    const url = api + '/welearn/version/?schema=1&version=' + encodeURIComponent(version) + (modules ? '&module_api=1' : '');
    let pending: Promise<Entry> | undefined;
    let unavailableUntil = 0;
    const read = async () => decode(await storage.read(key), Date.now());
    const fresh = (e: Entry) => e.retryAt !== undefined ? Date.now() < e.retryAt : Date.now() - e.at < ttl;
    async function refresh(): Promise<Entry> {
        const old = await read();
        if (old && fresh(old)) return old;
        const start = Date.now();
        let response: Reply;
        try {
            response = await download(url, old?.tag);
        } catch { response = { status: 0 }; }

        // A later response in another tab wins over this in-flight request.
        const latest = await read();
        if (latest && fresh(latest)) return latest;
        const high = latest?.high ?? old?.high ?? null;
        const store = async (entry: Entry) => {
            await storage.write(key, entry);
            return entry;
        };
        const failed = (publicVersion?: PublicVersion) => store({
            at: start, policy: null, high, retryAt: Date.now() + retryMs, version: publicVersion,
        });
        if ([401, 404, 405].includes(response.status)) {
            // Pre-policy gateways only support POST. Don't probe again on every page.
            return store({ at: start, policy: null, high, legacy: true });
        }
        if (response.status === 304 && old?.tag && response.tag === old.tag && latest?.tag === old.tag) {
            return store({ ...old, at: start });
        }
        if (response.status !== 200 || !response.text || response.text.length > 65536) return failed();
        let value;
        try { value = JSON.parse(response.text); } catch { return failed(); }
        const info = publicPart(value);
        if (!info) return failed();
        const rule = value.telemetry;
        if (rule !== null && (!validPolicy(rule) || (high && (rule.revision < high.revision ||
            (rule.revision === high.revision && !same(rule, high)))))) return failed(info);
        const tag = response.tag && tagPattern.test(response.tag) ? response.tag : undefined;
        const moduleRevision = modules && moduleNumber(value.telemetryModule);
        return store({ at: start, version: info, policy: rule, high: rule ?? high,
            ...(moduleRevision && { moduleRevision }), ...(tag && { tag }) });
    }
    async function coordinatedRefresh() {
        // An extension has one background worker. Scripts in different tabs have separate JS realms.
        // Only lock cold refreshes, and always reread manager storage inside the lock.
        if (typeof navigator === 'undefined' || !navigator.locks) return refresh();
        const current = await read();
        if (current && fresh(current)) return current;
        const queued = Date.now();
        return navigator.locks.request(key, { signal: AbortSignal.timeout(6000) }, async () => {
            // GM_setValue may return before the manager has propagated the write to waiting tabs.
            if (Date.now() - queued > 10) {
                for (const delay of [0, 25, 75, 150]) {
                    if (delay) await new Promise(done => setTimeout(done, delay));
                    const newer = await read();
                    if (newer && fresh(newer)) return newer;
                }
            }
            return refresh();
        });
    }
    async function load() {
        if (Date.now() < unavailableUntil) return;
        pending ??= coordinatedRefresh().finally(() => { pending = undefined; });
        try { return await pending; } catch {
            unavailableUntil = Date.now() + retryMs;
            return;
        }
    }
    return {
        async forPage() {
            const entry = await load();
            // Undefined means normal legacy POST. An outage must not double the request rate.
            if (!entry || entry.legacy) return;
            if (!entry.version) throw new Error('无法连接后端服务');
            return { ...entry.version, checkedAt: entry.at };
        },
        async forEvents() { return (await load())?.policy ?? null; },
        async forModule() {
            const entry = await load();
            if (entry?.policy?.sample && entry.moduleRevision)
                return { rule: entry.policy, revision: entry.moduleRevision };
        },
        async rejected(revision: number) {
            const entry = await read();
            if (entry?.policy?.revision !== revision) return;
            await storage.write(key, {
                at: Date.now(), high: entry.high, policy: null, retryAt: Date.now() + retryMs, version: entry.version,
            });
        },
    };
}
