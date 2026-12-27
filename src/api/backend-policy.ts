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
    if (method !== 'POST' || !/^\/(version|catalog|query|collect)\/$/.test(route) ||
        !secureBackend(address)) return {};
    const key = 'quotaV1:' + address;
    let work = initializations.get(key);
    if (!work) {
        work = (async () => {
            let value = await read(key);
            if (!fresh(value)) {
                await write(key, { id: crypto.randomUUID(), expires: Date.now() + day });
                value = await read(key);
            }
            return fresh(value) ? value.id : '';
        })().finally(() => initializations.delete(key));
        initializations.set(key, work);
    }
    // Old clients and browsers with disabled storage use the server's IP fallback.
    const id = await work.catch(() => '');
    return id ? { 'X-WELearn-Install': id } : {};
}
