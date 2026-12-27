import { MANIFEST } from '../courses';

export function isManifestCourse() {
    return MANIFEST.includes(decodeURIComponent(location.pathname.split('/')[1] || ''));
}

/** Resolve only the current resource, constrained to this course's directory. */
export async function readManifestResource(signal?: AbortSignal): Promise<Document> {
    const page = location.href;
    const base = new URL(`/${location.pathname.split('/')[1]}/`, location.href);
    const current = () => {
        if (signal?.aborted || location.href !== page) throw new Error('Course changed during manifest loading');
    };
    const read = async (url: URL) => {
        current();
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`Course manifest HTTP ${response.status}`);
        if (response.url && !response.url.startsWith(base.href)) throw new Error('Course resource redirected outside its directory');
        const text = await response.text();
        current();
        if (text.length > 2 * 1024 * 1024) throw new Error('Course resource is too large');
        const dom = new DOMParser().parseFromString(text, 'application/xml');
        if (dom.querySelector('parsererror')) throw new Error('Invalid course XML');
        return dom;
    };
    const identifier = decodeURIComponent(location.hash.slice(1).split('?')[0]);
    if (!identifier) throw new Error('Missing current manifest resource identifier');
    const manifest = await read(new URL('resource/manifest.xml', base));
    const resources = Array.from(manifest.querySelectorAll('resources > resource'))
        .filter(node => node.getAttribute('identifier') === identifier);
    const href = resources.length === 1 ? resources[0].querySelector('file')?.getAttribute('href') : undefined;
    if (!href) throw new Error('Current course resource was not found in the manifest');
    const url = new URL(href, base);
    if (url.username || url.password || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)
        || !url.pathname.endsWith('.xml') || url.search || url.hash)
        throw new Error('Unsupported manifest resource path');
    return read(url);
}
