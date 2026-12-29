import metadata from '@/metadata.json';
import { secureBackend } from './backend-policy';
import { randomId, validEvents, type Metric } from './telemetry-events';

const key = 'telemetryInstallationV1';
const lifetime = 30 * 86400000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type Storage = { read(key: string): Promise<unknown>; write(key: string, value: object): Promise<void> };
let pending: Promise<string> | undefined;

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

function browserInfo() {
    const match = /\b(Edg|Firefox|Chrome)\/(\d+)\b/.exec(navigator.userAgent.replace(/^.*(?=Edg\/)/, ''));
    if (!match || match[2].length > 3) return { browser: 'other', major: 0 };
    return { browser: match[1] === 'Edg' ? 'edge' : match[1].toLowerCase(), major: Number(match[2]) };
}

async function report(events: Metric[], session: string, client: string, storage: Storage) {
    const api = process.env.WELEARN_API_SERVER || metadata.apiServer;
    const version = metadata.projects.welearn.version;
    if (process.env.WELEARN_TELEMETRY !== '1' || process.env.COMPILE_PLATFORM !== 'welearn'
        || !secureBackend(api) || !validEvents(events) || typeof session !== 'string' || !uuid.test(session)
        || !/^\d{1,3}\.\d{1,3}\.\d{1,3}(-beta\.\d{1,3})?$/.test(version)) throw new Error();
    pending ??= installation(storage).finally(() => { pending = undefined; });
    const install = await pending;
    return {
        url: api + '/welearn/v2/telemetry',
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({ install, session, batch: randomId(), client, ...browserInfo(), version, events }),
    };
}

export async function sendExtensionReport(message: any, sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url || Object.keys(message).length !== 3
        || message.type !== 'welearnMetrics' || !metadata.projects.welearn.matches.some(pattern => {
            const url = new URL(sender.url!);
            return ['https:', 'http:'].includes(url.protocol) && pattern.replace(/^\*/, url.protocol.slice(0, -1)) === url.origin + '/*';
        })) throw new Error();
    const { url, headers, data } = await report(message.events, message.session, 'extension', {
        read: async k => (await chrome.storage.local.get(k))[k],
        write: (k, v) => chrome.storage.local.set({ [k]: v }),
    });
    await fetch(url, { method: 'POST', headers, body: data, credentials: 'omit', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(5000) });
}

// Script managers expose their info object without an additional permission.
declare const GM: { info?: { scriptHandler?: string } } | undefined;
export async function sendScriptReport(events: Metric[], session: string) {
    const { GM_getValue, GM_setValue, GM_xmlhttpRequest } = await import('$');
    const handler = typeof GM !== 'undefined' && GM?.info?.scriptHandler?.toLowerCase();
    const client = handler === 'tampermonkey' || handler === 'scriptcat' ? handler : 'other';
    const { url, headers, data } = await report(events, session, client, {
        read: async k => GM_getValue(k, null), write: async (k, v) => GM_setValue(k, v),
    });
    await new Promise<void>(resolve => {
        const done = () => resolve();
        GM_xmlhttpRequest({ method: 'POST', url, headers, data, anonymous: true, redirect: 'error',
            timeout: 5000, onload: done, onabort: done, onerror: done, ontimeout: done } as any);
    });
}
