import { endpoint } from './policy';
import type { Catalog } from './read';

export async function fingerprint(text: string) {
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).join('.');
}

export function sender(base: string) {
    const target = endpoint(base);
    const seen = new Map<string, number>();
    let inflight = 0;
    return async (batch: Catalog) => {
        if (!target || inflight >= 4) return;
        const body = JSON.stringify(batch);
        if (new TextEncoder().encode(body).length > 1000000) return;
        const key = await fingerprint(body);
        if ((seen.get(key) || 0) > Date.now() || inflight >= 4) return;
        if (seen.size >= 256) seen.delete(seen.keys().next().value);
        seen.set(key, Infinity);
        inflight++;
        try {
            const response = await fetch(target, { method: 'POST', credentials: 'omit', redirect: 'error',
                referrerPolicy: 'no-referrer', headers: { 'Content-Type': 'application/json' }, body,
                signal: AbortSignal.timeout(5000) });
            if (!response.ok) throw new Error();
        } catch { seen.set(key, Date.now() + 30000); }
        finally { inflight--; }
    };
}
