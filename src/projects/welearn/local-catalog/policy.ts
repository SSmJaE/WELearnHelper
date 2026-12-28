export function endpoint(base: string) {
    if (!/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::[1-9]\d{0,4})?\/api\/?$/.test(base)) return;
    try {
        return new URL(base).origin + '/api/welearn/v2/catalog/';
    } catch { return; }
}

export const assessment = /test|quiz|exam|assessment|midterm|final\b|测验|测试|考试|考核|试卷|模拟考|期中|期末|自测/i;
const structural = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;
const sensitive = /@|[<>\\/]|(?:https?|javascript|data|file|mailto):|www\.|\b[\w-]+\.[a-z]{2,}\b|\d{7}|\b(?:bearer|token|passwd|password|cookie|userid|username|authorization|session|studentid|uid)\b|\bwh_[\w-]+|学号|姓名|账号|帐号|密码|我的答案|参考答案|正确答案|\b(?:your answer|correct answer|answer key)\b|\{\{/i;
export function structureId(value: string | null | undefined): value is string {
    return !!value && structural.test(value) && !assessment.test(value)
        && !/^(?:wh_|uid|user|student|token|password|session|cookie|www\.)/i.test(value)
        && !/\.[a-z]{2,}$/i.test(value);
}

export function plain(value: string, limit: number) {
    const text = value.replace(/\s+/g, ' ').trim();
    if (text && text.length <= limit && !sensitive.test(text) && !/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/.test(text)) return text;
}

function trusted(url: URL, hostname: string) {
    return url.origin === 'https://' + hostname && !url.username && !url.password
        && !assessment.test(decodeURIComponent(url.pathname + url.search + url.hash));
}

export function hostCourse(url: URL) {
    if (!trusted(url, 'welearn.sflep.com') || url.hash
        || !/^\/(?:student\/(?:StudyCourse|course_info)|Course\/TryCourse)\.aspx$/i.test(url.pathname)) return;
    const ids: string[] = [];
    for (const [key, value] of url.searchParams) {
        if (/^(cid|courseid)$/i.test(key)) ids.push(value);
        else if (!/^(classid|sco|scoid|unit|lesson|page|nocache)$/i.test(key) || !structureId(value)) return;
    }
    if (new Set(ids).size === 1 && /^\d{1,9}$/.test(ids[0])) return ids[0];
}

// Only the two desktop layouts with recognizable static controls. A route
// identifies the current frame locally. It is never a catalog field.
export function exerciseRoute(url: URL) {
    if (!trusted(url, 'centercourseware.sflep.com')) return;
    const path = decodeURIComponent(url.pathname);
    const [route, query] = url.hash.slice(1).split('?');
    const et = /^\/[\w ()-]+\/index\.html$/i.test(path) && /^\/(?:[a-z\d_-]+\/){1,3}[a-z\d_-]+$/i.test(route);
    const adl = /^\/[\w ()-]+\/unit_\d+\/main\d*\.html$/i.test(path) && !url.hash;
    if (!et && !adl || url.hash.split('?').length > 2) return;
    for (const [key, value] of [...url.searchParams, ...new URLSearchParams(query)]) {
        if (key === 'nocache' && /^\d+(?:\.\d+)?$/.test(value)) continue;
        if (adl && /^\d+-\d+-[a-z\d_-]+$/i.test(key) && !value) continue;
        return;
    }
    return et ? 'et' : 'adl';
}
