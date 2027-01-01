import type { CourseReference } from './automation';

const sources = new Map([
    ['et-blank', ['ET']], ['et-tof', ['ET']], ['et-choice', ['ET']], ['et-select', ['ET']],
    ['blank', ['DATA_SOLUTION', 'MANIFEST']], ['choice', ['DATA_SOLUTION']],
    ['manifest-choice', ['MANIFEST']], ['manifest-multiple', ['MANIFEST']],
]);

// Reject the entire record on unsafe or incomplete content. Substitution or
// truncation could merge different questions, materials or option labels.
function safe(value: string, max: number) {
    return typeof value === 'string' && value.length <= max && !!value.trim()
        && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f<>@]|https?:\/\/|(?:\d[ -]?){10,}|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:[\da-f]{0,4}:){2,}[\da-f]{0,4}|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/iu.test(value)
        && !/\bBearer\s+|(?:cookie|authorization|password|passwd|pwd|secret|token|api[_-]?key|密码|口令|账号|学号|姓名|(?:device|install(?:ation)?|student|user)[_-]?(?:name|id)?)["']?\s*[:=：]/i.test(value);
}

const restricted = /test|exam|quiz|assessment|paper|sheetid|sttid|测验|测试|考试|试卷/i;
export function referenceRoute(raw: string) {
    const url = new URL(raw);
    if (url.origin !== 'https://centercourseware.sflep.com' || url.username || url.password)
        throw new Error('Unsupported course origin');
    const [hash, query] = url.hash.split('?');
    const route = decodeURIComponent(url.pathname + hash);
    if (restricted.test(route) || !/^[/\p{L}\p{N}_.!~# -]+$/u.test(route)
        || /(?:^|[/#])(?:user|student|account|session|token|login|profile)(?:[/#._-]|$)/i.test(route)
        || !safe(route, 2048) || (hash && !/^#[\w./%!-]*$/.test(hash))) throw new Error('Unsupported course route');
    const seen = new Map<string, string>();
    const keep = (params: URLSearchParams) => {
        const out = new URLSearchParams();
        params.forEach((value, name) => {
            if (restricted.test(name.replace(/[_-]/g, ''))) throw new Error('Unsupported course route');
            if (!/^(cid|courseid|sco|scoid|unit|lesson|page|itemid|courseurl)$/i.test(name)) return;
            if (!/^[a-z0-9][\w.-]{0,159}$/i.test(value) || restricted.test(value) || !safe(value, 160))
                throw new Error('Invalid content identifier');
            const field = name.toLowerCase().replace(/^courseid$/, 'cid').replace(/^scoid$/, 'sco');
            if (seen.has(field) && seen.get(field) !== value) throw new Error('Ambiguous course identifier');
            seen.set(field, value);
            out.append(name.toLowerCase(), value);
        });
        out.sort();
        return out.toString() ? '?' + out.toString() : '';
    };
    return url.origin + url.pathname + keep(url.searchParams) + hash + keep(new URLSearchParams(query || ''));
}

/** The identity must not depend on whether the component currently exposes its key. */
export function ordinaryQuestion(kind: string, raw: CourseReference['question']): CourseReference['question'] | undefined {
    const { id, type, context, courseUrl, options, context_text } = raw;
    if (!sources.get(type)?.includes(kind) || !safe(id, 1000) || !/^[\w.:-]+$/.test(id)
        || !safe(context, 23999) || !/\p{L}/u.test(context)
        || context_text !== undefined && !safe(context_text, 24000)) return;
    const question: CourseReference['question'] = { id, type, context, courseUrl: referenceRoute(courseUrl) };
    if (context_text !== undefined) question.context_text = context_text;
    if (type === 'et-tof' || type === 'blank' || type === 'et-blank') {
        if (options !== undefined) return;
    } else {
        if (!Array.isArray(options) || options.length < 2 || options.length > 100
            || !Array.from(options).every(o => safe(o, 2000) && o.trim() === o)
            || new Set(options.map(o => o.replace(/\s+/g, ' '))).size !== options.length) return;
        question.options = [...options];
    }
    return question;
}

/** Allowlist at both boundaries, before postMessage and before the HTTP request. */
export function ordinaryReference(item: CourseReference): CourseReference | undefined {
    if (!item?.question || !safe(item.answer, 20000)) return;
    const { kind, answer } = item;
    const question = ordinaryQuestion(kind, item.question);
    if (!question) return;
    const { type, options } = question;
    if (!options) {
        if (type === 'et-tof' ? !/^[tf]$/i.test(answer) : answer.length > 160 || !/\p{L}/u.test(answer)
            || /^\(?\s*(?:open|answers? (?:may|will) vary|undefined|null|n\/a)\.?\s*\)?$/i.test(answer.trim())) return;
    } else {
        if (kind === 'ET') {
            const positions = answer.split(',');
            if (type === 'et-select' && positions.length !== 1 || new Set(positions).size !== positions.length
                || positions.some(p => !/^[1-9]\d{0,2}$/.test(p) || Number(p) > options.length)) return;
        } else {
            const multiple = type === 'manifest-multiple';
            const selected = multiple ? answer.split('、') : [answer];
            if (multiple && options.some(o => o.includes('、')) || new Set(selected).size !== selected.length
                || selected.some(o => !options.includes(o))) return;
        }
    }
    return { kind, answer, question };
}
