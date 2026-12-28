import request from '@utils/polyfill/request';
import { currentProvenance } from '../projects/welearn/provenance';
import type { ICommonResponse } from './types';
import type { IQuestionWithAnswer } from './welearn';

const protocol = 'dom-v1';
const pages = new Map<string, { handle: string; until: number }>();
type Reply = ICommonResponse<IQuestionWithAnswer[]> & {
    compact?: string;
    page_handle?: string;
    miss?: boolean;
};

async function fingerprint(html: string, source: ReturnType<typeof currentProvenance>) {
    if (html.length > 131072) return;
    try {
        const bytes = new TextEncoder().encode(JSON.stringify([html, source]));
        const hash = await crypto.subtle.digest('SHA-256', bytes);
        return String.fromCharCode(...new Uint8Array(hash));
    } catch {
        // Insecure contexts and older browsers retain the original DOM request.
        return undefined;
    }
}

async function query(body: Record<string, unknown>) {
    const response = await request.post<Reply>('/query/', { body });
    return response.json();
}

export async function queryDom(html: string, signal?: AbortSignal) {
    const provenance = currentProvenance();
    const key = await fingerprint(html, provenance);
    const page = key && pages.get(key);
    signal?.throwIfAborted();
    if (page && Date.now() < page.until) {
        const result = await query({ query_type: 2, compact: protocol, page_handle: page.handle });
        if (result.status !== false || result.compact !== protocol || result.miss !== true ||
            'error' in result || 'data' in result) return result;
        signal?.throwIfAborted();
    }

    if (key) pages.delete(key);
    // Start before upload and expire locally ahead of the server's 120 seconds.
    const until = Date.now() + 105_000;
    const result = await query({ query_type: 2, dom_string: html, provenance, ...(key && { compact: protocol }) });
    if (key && result.status === true && result.compact === protocol &&
        typeof result.page_handle === 'string' && /^[0-9a-f]{48}$/.test(result.page_handle)) {
        pages.set(key, { handle: result.page_handle, until });
        if (pages.size > 64) pages.delete(pages.keys().next().value);
    }
    return result;
}
