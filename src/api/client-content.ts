import metadata from '@/metadata.json';
import { defaults, isClientContent, stableVersion, type ClientContent, type Channel } from './content-contract';

export const version = metadata.projects.welearn.version;
const cacheKey = 'wl:content:1:' + (process.env.WELEARN_API_SERVER || metadata.apiServer) + ':' + version;
const freshMs = 15 * 60_000;
const listeners = new Set<() => void>();
let current: ClientContent | undefined;
let received = 0;
let pending: Promise<void> | undefined;
let legacy = false;

export const snapshot = () => current;
export const isLegacy = () => legacy;
export const refreshDue = () => current && received <= Date.now() ? received + freshMs : 0;
export function watchContent(notify: () => void) {
    listeners.add(notify);
    return () => { listeners.delete(notify); };
}
export function acceptContent(value: unknown, old = false, cachedAt = Date.now()) {
    if (!isClientContent(value)) return false;
    current = value;
    received = cachedAt;
    legacy = old;
    for (const listener of listeners) listener();
    return true;
}

export const releaseLine = /^新版本 (\d{1,9}\.\d{1,9}\.\d{1,9}) 已发布/;
export function acceptVersion(envelope: {data:string[]; content?:unknown; checkedAt?:number}) {
    // Another tab may have supplied this response. Never extend its original freshness window.
    const now = Date.now();
    const at = typeof envelope.checkedAt === 'number' && Number.isSafeInteger(envelope.checkedAt) &&
        envelope.checkedAt <= now && envelope.checkedAt > now - freshMs ? envelope.checkedAt : now;
    if (!acceptContent(envelope.content, false, at)) {
        // Old servers send HTML links as text. Recover only a stable version, never the markup.
        const found = envelope.data.find(line => typeof line === 'string' && releaseLine.test(line));
        const tag = found && releaseLine.exec(found)?.[1];
        acceptContent({revision:1,updated_at:0,latest:stableVersion(tag) ? tag : null,config:defaults},true,at);
    }
    try {sessionStorage.setItem(cacheKey,JSON.stringify({at:received,content:current,legacy}));} catch { /* in memory */ }
}

/** A tab may move between multiple course pages. Deduplicate actual requests, not just render calls. */
export function checkContent(fetchVersion:()=>Promise<void>) {
    if (pending) return pending;
    const now = Date.now();
    if (!current) {
        try {
            const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
            if (Number.isSafeInteger(cached?.at) && cached.at<=now && now-cached.at<3600_000) {
                acceptContent(cached.content,cached.legacy === true,cached.at);
            }
        } catch { /* No persistent cache required */ }
    }
    if (current && received<=now && now-received<freshMs) return Promise.resolve();
    pending = Promise.resolve().then(fetchVersion).finally(()=>{pending=undefined;});
    return pending;
}

type SourceInfo = {script?: {downloadURL?:string; updateURL?:string; downloadUrl?:string; updateUrl?:string}};
declare const GM_info: SourceInfo | undefined;
export function installChannel(info?:SourceInfo):Channel {
    if (process.env.CRX) return 'extension';
    try {
        const script = (info || (typeof GM_info !== 'undefined' ? GM_info : undefined))?.script;
        const raw = script?.updateURL || script?.updateUrl || script?.downloadURL || script?.downloadUrl;
        if (!raw) return 'unknown';
        const url = new URL(raw);
        if (url.protocol !== 'https:' || url.username || url.password || url.port) return 'unknown';
        if (['greasyfork.org','update.greasyfork.org'].includes(url.hostname)) return 'greasyfork';
        if (['scriptcat.org','www.scriptcat.org'].includes(url.hostname)) return 'scriptcat';
    } catch { /* A manager is not evidence of the distribution site. */ }
    return 'unknown';
}
