import metadata from '@/metadata.json';
import { secureBackend } from './backend-policy';
import { randomId, validEvents, type Metric } from './telemetry-events';
import { versionCache, type Download, type Storage } from './telemetry-policy';

const key = 'telemetryInstallationV1';
const lifetime = 30 * 86400000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
let pending: Promise<string> | undefined;
const api = (process.env.WELEARN_API_SERVER || metadata.apiServer).replace(/\/$/, '');
const version = metadata.projects.welearn.version;
let cache: ReturnType<typeof versionCache> | undefined;

const extensionStore: Storage = {
    read: async k => (await chrome.storage.local.get(k))[k],
    write: (k, v) => chrome.storage.local.set({ [k]: v }),
};
function extensionCache() {
    return cache ??= versionCache(api, version, extensionStore, async (url, tag) => {
        const response = await fetch(url, {
            credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
            headers: tag ? { 'If-None-Match': tag } : {}, signal: AbortSignal.timeout(5000),
        });
        return { status: response.status, text: await response.text(), tag: response.headers.get('etag') ?? undefined };
    });
}
export async function publicExtensionVersion() {
    if (process.env.WELEARN_TELEMETRY === '1' && process.env.COMPILE_PLATFORM === 'welearn' && secureBackend(api))
        return extensionCache().forPage();
}

async function scriptTransport() {
    const { GM_getValue, GM_setValue, GM_xmlhttpRequest } = await import('$');
    const storage: Storage = {
        read: async k => GM_getValue(k, null), write: async (k, v) => GM_setValue(k, v),
    };
    const download: Download = (url, tag) => new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
            method: 'GET', url, anonymous: true, redirect: 'error', timeout: 5000, nocache: true,
            headers: tag ? { 'If-None-Match': tag } : {},
            onload: (r: {status:number; responseText:string; responseHeaders:string; finalUrl?:string}) => {
                if (r.finalUrl && r.finalUrl !== url) return reject(new Error());
                resolve({
                    status: r.status, text: r.responseText,
                    tag: /^etag:[ \t]*([^\r\n]+)/im.exec(r.responseHeaders)?.[1].trim(),
                });
            },
            onerror: reject, onabort: reject, ontimeout: reject,
        } as any);
    });
    const policy = cache ??= versionCache(api, version, storage, download, process.env.WELEARN_TELEMETRY_MODULE === '1');
    return { policy, storage, download, GM_xmlhttpRequest };
}

export async function scriptModule() {
    if (process.env.CRX || process.env.WELEARN_TELEMETRY !== '1' || process.env.WELEARN_TELEMETRY_MODULE !== '1' || !secureBackend(api)) return;
    const { storage, download, policy } = await scriptTransport();
    const selected = await policy.forModule();
    if (!selected) return;
    const { rule, revision } = selected;
    if (rule.sample < 100 && !await sampled(storage, rule.sample)) return;
    return { api, revision, storage, download, diagnostics: rule.features.includes('module') };
}
export async function publicScriptVersion() {
    if (!process.env.CRX && process.env.WELEARN_TELEMETRY === '1' && process.env.COMPILE_PLATFORM === 'welearn' && secureBackend(api))
        return (await scriptTransport()).policy.forPage();
}

function fresh(value: any) {
    const now = Date.now();
    return typeof value?.id === 'string' && uuid.test(value.id) && Number.isSafeInteger(value.expires)
        && value.expires > now && value.expires <= now + lifetime;
}

async function installation(storage: Storage) {
    let saved: any = await storage.read(key);
    if (!fresh(saved)) {
        await storage.write(key, { id: randomId(), expires: Date.now() + lifetime });
        saved = await storage.read(key);
    }
    if (!fresh(saved)) throw new Error();
    return saved.id as string;
}

async function sampled(storage: Storage, sample: number) {
    pending ??= installation(storage).finally(() => { pending = undefined; });
    const install = await pending;
    if (parseInt(install.slice(0, 8), 16) % 100 < sample) return install;
}

function browserInfo() {
    const match = /\b(Edg|Firefox|Chrome)\/(\d+)\b/.exec(navigator.userAgent.replace(/^.*(?=Edg\/)/, ''));
    if (!match || match[2].length > 3) return { browser: 'other', major: 0 };
    return { browser: match[1] === 'Edg' ? 'edge' : match[1].toLowerCase(), major: Number(match[2]) };
}

async function report(events: Metric[], session: string, client: string, storage: Storage,
    policy: ReturnType<typeof versionCache>) {
    if (process.env.WELEARN_TELEMETRY !== '1' || process.env.COMPILE_PLATFORM !== 'welearn'
        || !secureBackend(api) || !validEvents(events) || typeof session !== 'string' || !uuid.test(session)
        || !/^\d{1,3}\.\d{1,3}\.\d{1,3}(-beta\.\d{1,3})?$/.test(version)) throw new Error();
    const rule = await policy.forEvents();
    if (!rule?.sample) return;
    events = events.filter(e => rule.features.includes(e.feature));
    if (!events.length) return;
    const install = await sampled(storage, rule.sample);
    if (!install) return;
    return {
        revision: rule.revision,
        url: api + '/welearn/v2/telemetry',
        headers: { 'Content-Type': 'application/json', 'X-WELearn-Policy': String(rule.revision) },
        data: JSON.stringify({ install, session, batch: randomId(), client, ...browserInfo(), version, events }),
    };
}

export async function sendExtensionReport(message: any, sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url || Object.keys(message).length !== 3
        || message.type !== 'welearnMetrics' || !metadata.projects.welearn.matches.some(pattern => {
            const url = new URL(sender.url!);
            return ['https:', 'http:'].includes(url.protocol) && pattern.replace(/^\*/, url.protocol.slice(0, -1)) === url.origin + '/*';
        })) throw new Error();
    const policy = extensionCache();
    const batch = await report(message.events, message.session, 'extension', extensionStore, policy);
    if (!batch) return;
    const accepted = await fetch(batch.url, { method: 'POST', headers: batch.headers, body: batch.data,
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000) })
        .then(response => response.status === 202, () => false);
    if (!accepted) await policy.rejected(batch.revision);
}

// Script managers expose their info object without an additional permission.
declare const GM: { info?: { scriptHandler?: string } } | undefined;
export async function sendScriptReport(events: Metric[], session: string) {
    if (process.env.CRX || process.env.WELEARN_TELEMETRY !== '1') return;
    const { storage, policy, GM_xmlhttpRequest } = await scriptTransport();
    const handler = typeof GM !== 'undefined' && GM?.info?.scriptHandler?.toLowerCase();
    const client = handler === 'tampermonkey' || handler === 'scriptcat' ? handler : 'other';
    const batch = await report(events, session, client, storage, policy);
    if (!batch) return;
    const status = await new Promise<number>(resolve => {
        const done = () => resolve(0);
        GM_xmlhttpRequest({ method: 'POST', url: batch.url, headers: batch.headers, data: batch.data,
            anonymous: true, redirect: 'error', timeout: 5000,
            onload: (r: {status:number}) => resolve(r.status), onabort: done, onerror: done, ontimeout: done } as any);
    });
    if (status !== 202) await policy.rejected(batch.revision);
}
