/** Structural identifiers only. Never retain learner IDs, cookies or full query strings. */
export const ID_FIELDS: Record<string, string> = { cid: 'course_id', courseid: 'course_id', sco: 'sco_id', scoid: 'sco_id', classid: 'class_id', testid: 'test_id', schooltestid: 'school_test_id', ttid: 'test_template_id', sheetid: 'sheet_id', sttid: 'student_test_id' };
export interface PageProvenance { version: 1; page_url?: string; host_url?: string; evidence: { field: string; value: string; method: string }[] }
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,159}$/.test(value);
const allowedHost = (url: URL) => url.protocol === 'https:' && ['welearn.sflep.com', 'wetest.sflep.com', 'centercourseware.sflep.com'].includes(url.hostname) && !url.username && !url.password && !url.port;
export function captureProvenance(doc: Document | undefined, href: string): PageProvenance {
    const result: PageProvenance = { version: 1, evidence: [] };
    const add = (name: string, value: unknown, method: string) => {
        const field = ID_FIELDS[name.replace(/[_-]/g, '').toLowerCase()];
        if (field && validId(value) && result.evidence.length < 64 && !result.evidence.some(e => e.field === field && e.value === value && e.method === method)) result.evidence.push({ field, value, method });
    };
    try {
        const url = new URL(href);
        if (!allowedHost(url)) return result;
        const route = url.hash.split('?')[0];
        result.page_url = url.origin + url.pathname + route;
        for (const [key, value] of url.searchParams) add(key, value, 'url');
        for (const [key, value] of new URLSearchParams(url.hash.split('?')[1] || '')) add(key, value, 'hash');
    } catch { return result; }
    for (const node of Array.from(doc?.querySelectorAll?.('input[type=hidden]') || [])) {
        if (node.closest('.xm_question_info,.xm_answer,.xm_ai_answer,.answer_errors,[data-welearn-helper],#welearn-helper,#eocs-helper')) continue;
        const value = node.getAttribute('value');
        add(node.getAttribute('name') || '', value, 'hidden'); add(node.id, value, 'hidden');
    }
    for (const name of Object.keys(ID_FIELDS)) {
        for (const node of Array.from(doc?.querySelectorAll?.(`[data-${name}]`) || []).slice(0, 10)) {
            if (!node.closest('.xm_question_info,.xm_answer,.xm_ai_answer,.answer_errors,[data-welearn-helper],#welearn-helper,#eocs-helper')) add(name, node.getAttribute(`data-${name}`), 'attribute');
        }
    }
    // Literal assignment/property extraction only; never execute scripts or inspect arbitrary globals.
    for (const script of Array.from(doc?.querySelectorAll?.('head script:not([src])') || []).slice(0, 30)) {
        const text = (script.textContent || '').slice(0, 200000);
        const pattern = /(?:\b|["'])(cid|courseid|scoid|sco|classid|testid|schooltestid|ttid|sheetid|sttid)["']?\s*[:=]\s*(?:["']([A-Za-z0-9][A-Za-z0-9_.-]{0,159})["']|(\d+)(?=\s*[,;}]))/gi;
        for (const match of text.matchAll(pattern)) add(match[1], match[2] || match[3], 'script-literal');
    }
    return result;
}
let hostContext: { page: string; value: PageProvenance } | undefined;
/** Called only after course-runner verifies parent Window, exact origin and current frame URL. */
export function receiveHostProvenance(page: string, value: PageProvenance) { hostContext = { page, value }; }
/** Only explicit course coordinates from the parent bound to this exact frame URL. */
export function hostCoordinates(page: string) {
    if (hostContext?.page !== page || !Array.isArray(hostContext.value.evidence)) return [];
    return hostContext.value.evidence.filter(e => e && ['course_id','sco_id'].includes(e.field)
        && ['url','hash','hidden','attribute'].includes(e.method) && validId(e.value));
}
export function currentProvenance(): PageProvenance {
    const page = typeof location === 'undefined' ? '' : location.href;
    const own = captureProvenance(typeof document === 'undefined' ? undefined : document, page);
    if (hostContext?.page === page) {
        own.host_url = hostContext.value.page_url;
        own.evidence = [...own.evidence, ...(hostContext.value.evidence || []).map(e => ({ ...e, method: 'host:' + e.method }))].slice(0, 64);
    }
    return own;
}
