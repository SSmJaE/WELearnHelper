export function secureBackend(address: string) {
    const url = new URL(address);
    return !url.username && !url.password && (url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname));
}
export function credentialHeaders(route: string, token: unknown, address: string): Record<string, string> {
    if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return {};
    if (typeof token !== 'string' || !token) return {};
    if (!secureBackend(address)) throw new Error('访问令牌只能用于 HTTPS 或本机后端');
    if (!/^wh_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('后端访问令牌格式不正确');
    return { Authorization: `Bearer ${token}` };
}
export function isBackendRequest(url: string, address: string, platform: string) {
    const target = new URL(url), base = new URL(address);
    const prefix = `${base.pathname.replace(/\/$/, '')}/${platform}/`;
    return target.origin === base.origin && !target.username && !target.password && target.pathname.startsWith(prefix);
}
export function isFeedbackPost(route: string, method: string) {
    return method === 'POST' && (route === '/v2/feedback/' || route === '/v2/feedback');
}

export function isPracticePost(route: string, method: string) {
    return method === 'POST' && /^\/v2\/unified\/(?:plan|parse|sample|page|result)\/?$/.test(route);
}

// Installation quota only. Do not link this value to analytics, accounts or hardware.
const day = 86_400_000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
type Bucket = { id: string; expires: number };
const initializations = new Map<string, Promise<string>>();
function fresh(value: unknown): value is Bucket {
    const b = value as Bucket | undefined;
    const now = Date.now();
    return typeof b?.id === 'string' && uuid.test(b.id) &&
        Number.isSafeInteger(b.expires) && b.expires > now && b.expires <= now + day;
}

export async function quotaHeaders(
    route: string, method: string, address: string,
    read: (key: string) => Promise<unknown>,
    write: (key: string, value: Bucket) => Promise<void>,
): Promise<Record<string, string>> {
    const feedback = isFeedbackPost(route, method);
    const stable = feedback || (method === 'GET' && route === '/v2/ai/quota') ||
        (method === 'POST' && /^\/v2\/(bank\/)?answer\/$/.test(route)) ||
        (method === 'GET' && /^\/v2\/ai\/jobs\/[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(route));
    if (!stable && !isPracticePost(route, method) && (method !== 'POST' || !/^\/(version|catalog|query|collect)\/$/.test(route))) return {};
    if (!secureBackend(address)) {
        if (feedback) throw new Error('反馈尚未确认保存，请保留内容后重试');
        return {};
    }
    // Feedback retries and job polls can cross a daily reset. Neither uses the analytics ID.
    const key = (stable ? 'aiQuotaV1:' : 'quotaV1:') + address;
    function valid(value: unknown): value is Bucket {
        const stored = value as Bucket | undefined;
        return stable ? stored?.expires === 0 && typeof stored.id === 'string' && uuid.test(stored.id) : fresh(value);
    }
    let work = initializations.get(key);
    if (!work) {
        work = (async () => {
            let value = await read(key);
            if (!valid(value)) {
                await write(key, { id: crypto.randomUUID(), expires: stable ? 0 : Date.now() + day });
                value = await read(key);
            }
            return valid(value) ? value.id : '';
        })().finally(() => initializations.delete(key));
        initializations.set(key, work);
    }
    // Storage failure keeps ordinary lookup available. Paid work requires a valid owner.
    const id = await work.catch(() => '');
    // A userscript request without headers would also lose its anonymous transport flag.
    if (feedback && !id) throw new Error('反馈尚未确认保存，请保留内容后重试');
    return id ? { 'X-WELearn-Install': id } : {};
}
