/** Data shared by the helper and the local editor. All remote text is rendered as text nodes. */
export type Channel = 'extension' | 'greasyfork' | 'scriptcat' | 'unknown';
export type Severity = 'normal' | 'recommended' | 'important';
export type Destinations = { github: string; docs: string; group: string };
export interface WelcomeLine {
    icon: string; text: string; suffix: string; link: keyof Destinations | 'none'; label: string; enabled: boolean;
}
export interface Announcement {
    id: string; title: string; body: string; level: Severity; enabled: boolean;
    frequency: 'once' | 'session' | 'always'; min_version: string; max_version: string;
    courses: string[]; start: number | null; end: number | null;
}
export interface ReleaseRule {
    version: string; level: Severity; summary: string;
    channels: Record<Exclude<Channel, 'unknown'>,boolean>;
}
export interface ClientConfig {
    links: Destinations; welcome: WelcomeLine[]; notices: Announcement[]; release: ReleaseRule; ai_pause: string;
}
export interface ClientContent { revision: number; updated_at: number; latest: string | null; config: ClientConfig }
export const repo = 'https://github.com/SSmJaE/WELearnHelper';
export const defaults: ClientConfig = {
    links: { github: repo, docs: repo+'#readme', group: 'https://jq.qq.com/?_wv=1027&k=Yx2NYt6a' },
    welcome: [
        { icon:'🚀', text:'如果助手帮到了你，欢迎点个 ', link:'github', label:'Star', suffix:'。', enabled:true },
        { icon:'📖', text:'初次使用？可以先看看', link:'docs', label:'使用文档', suffix:'。', enabled:true },
        { icon:'👀', text:'遇到问题，欢迎加入', link:'group', label:'交流群', suffix:'。', enabled:true },
    ],
    notices: [], ai_pause: '',
    release: { version:'', level:'normal', summary:'', channels:{extension:true,greasyfork:false,scriptcat:false} },
};

export function validContentLink(key: string, url: unknown): url is string {
    if (typeof url !== 'string' || url.length>256 || /[%<>"'\\\s\p{C}]/u.test(url)) return false;
    if (key === 'github') return /^https:\/\/github\.com\/SSmJaE\/[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/.test(url);
    if (key === 'group') return /^https:\/\/(?:jq\.qq\.com\/\?_wv=1027&k=|qm\.qq\.com\/q\/|t\.me\/(?:\+|joinchat\/)?)[A-Za-z0-9_-]+$/.test(url);
    if (key !== 'docs') return false;
    const raw = url.split('#',1)[0];
    if (raw.includes('?') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(raw)) return false;
    return /^https:\/\/ssmjae\.github\.io(?:\/|$)/.test(raw) ||
        (raw.startsWith(repo) && /^(?:\/?|\/wiki\/?|\/(?:wiki|blob|tree)\/.+)$/.test(raw.slice(repo.length)));
}
export function stableVersion(v: unknown): v is string {
    return typeof v === 'string' && /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/.test(v);
}
export function compareVersions(a: string, b: string) {
    const [a0,a1,a2] = a.split('.').map(Number), [b0,b1,b2] = b.split('.').map(Number);
    return a0-b0 || a1-b1 || a2-b2;
}
function record(value: unknown): value is Record<string,unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function plain(value: unknown, max: number, required=false) {
    return typeof value === 'string' && (!required || !!value.trim()) && value.length<=max*2 &&
        [...value].length<=max && !/[\0]|<(?:\/?[A-Za-z]|[!?])[^<>]*>/u.test(value);
}
function severity(value: unknown) {return value==='normal' || value==='important' || value==='recommended'}
function stamp(t: unknown): t is number {return typeof t==='number' && Number.isSafeInteger(t) && t>=0}
function notice(row: unknown) {
    if (!record(row)) return false;
    const {id,title,body,level,enabled,frequency,min_version:lo,max_version:hi,start,end,courses} = row;
    return typeof id==='string' && /^[A-Za-z0-9_-]{1,40}$/.test(id) && plain(title,36,true) &&
        plain(body,220,true) && severity(level) && typeof enabled==='boolean' &&
        (frequency==='once'||frequency==='session'||frequency==='always') &&
        (lo===''||stableVersion(lo)) && (hi===''||stableVersion(hi)) && (!lo||!hi||compareVersions(lo,hi)<=0) &&
        (start===null||stamp(start)) && (end===null||stamp(end)) && (start===null||end===null||start<end) &&
        Array.isArray(courses) && courses.length<=20 && courses.every(v=>typeof v==='string' && /^[0-9]{1,12}$/.test(v)) &&
        new Set(courses).size===courses.length;
}
function welcome(row: unknown) {
    return record(row) && typeof row.enabled==='boolean' && plain(row.text,100,true) && plain(row.icon,8,true) &&
        (row.link==='none'||row.link==='github'||row.link==='docs'||row.link==='group') &&
        plain(row.suffix,16) && plain(row.label,20,row.link!=='none');
}
export function isClientContent(value: unknown): value is ClientContent {
    if (!record(value) || !stamp(value.revision) || !value.revision || !stamp(value.updated_at) ||
        (value.latest!==null && !stableVersion(value.latest)) || !record(value.config)) return false;
    try {
        if (new TextEncoder().encode(JSON.stringify(value.config)).byteLength>12*1024) return false;
    } catch {return false}
    const {links,welcome:lines,notices,ai_pause,release} = value.config;
    if (!record(links) || !record(release) || !record(release.channels)) return false;
    const {channels} = release;
    return validContentLink('github',links.github) && validContentLink('docs',links.docs) &&
        validContentLink('group',links.group) && plain(ai_pause,100) &&
        Array.isArray(lines) && lines.length>0 && lines.length<=5 && lines.every(welcome) &&
        Array.isArray(notices) && notices.length<=8 && notices.every(notice) &&
        new Set(notices.map(n=>n.id)).size===notices.length &&
        (release.version===''||stableVersion(release.version)) && severity(release.level) && plain(release.summary,180) &&
        ['extension','greasyfork','scriptcat'].every(c=>typeof channels[c]==='boolean');
}

export function matchingNotices(config:ClientConfig, version:string, course:string, now:number) {
    const current=version.split('-')[0];
    return config.notices.filter(n=>n.enabled && (n.start==null || n.start<=now) && (n.end==null || now<n.end)
        && (!n.courses.length || n.courses.includes(course))
        && (!n.min_version || (stableVersion(current) && compareVersions(current,n.min_version)>=0))
        && (!n.max_version || (stableVersion(current) && compareVersions(current,n.max_version)<=0)));
}
export function matchingRelease(config:ClientConfig, latest:string|null, version:string, channel:Channel) {
    const current=version.split('-')[0];
    if (!stableVersion(latest)||!stableVersion(current)) return;
    const comparison=compareVersions(latest,current);
    if (comparison<0 || (comparison===0 && !version.includes('-'))) return;
    const rule=config.release.version===latest ? config.release : defaults.release;
    const allowed=channel==='unknown' ? rule.channels.greasyfork && rule.channels.scriptcat : rule.channels[channel];
    if (!allowed) return;
    const href=channel==='greasyfork' ? 'https://greasyfork.org/zh-CN/scripts/398601'
        : channel==='scriptcat' ? 'https://scriptcat.org/zh-CN/script-show-page/174' : repo+'/releases/tag/v'+latest;
    return {version:latest, level:rule.level, summary:rule.summary, href};
}
