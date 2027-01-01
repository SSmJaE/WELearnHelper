import { observations, queueEvents, randomId, validFact, type Fact, type Result } from './telemetry-events';
import { deferredRecorder, loadModule } from './telemetry-module';
import { scriptModule, sendScriptReport } from './telemetry-transport';

export const enabled = process.env.WELEARN_TELEMETRY === '1' && process.env.COMPILE_PLATFORM === 'welearn';

function createRecorder(): ReturnType<typeof observations> {
    if (enabled && process.env.CRX) {
        try {
            const port = document.createElement('span');
            document.currentScript?.dispatchEvent(new MouseEvent('welearn-connect', { relatedTarget: port }));
            return observations((fact: Fact) => {
                port.dispatchEvent(new CustomEvent('welearn-event', { detail: JSON.stringify(withCourse(fact)) }));
            });
        } catch { /* Fail closed when the extension port is unavailable. */ }
    }
    if (enabled && !process.env.CRX) {
        let session: string;
        // Public channels distribute the audited code with the script. The gateway sends data only.
        if (process.env.WELEARN_TELEMETRY_MODULE !== '1') {
            const enqueue = queueEvents(events => sendScriptReport(events, session ||= randomId()));
            return observations(fact => enqueue(withCourse(fact)));
        }
        const offer = deferredRecorder(async () => {
            const ctx = await scriptModule();
            if (!ctx) return;
            const diagnose = (result: Result<'module'>) => sendScriptReport([{
                feature: 'module', result, op: 1, kind: 'unknown', filled: 0, course: 0, unit: 0,
            }], randomId());
            return loadModule({ ...ctx, diagnose: ctx.diagnostics ? diagnose : undefined },
                events => sendScriptReport(events, session ||= randomId()));
        });
        return (subject, feature, result, kind = 'unknown', filled = 0, course = 0, unit = 0) => {
            try {
                const fact = { feature, result, kind, filled, course, unit };
                if (feature !== 'module' && validFact(fact)) offer(subject, withCourse(fact));
            } catch { /* Never let statistics interrupt the helper. */ }
        };
    }
    return () => {};
}

// Use only explicit numeric course/unit parameters in this page, including its hash route.
// Cross-origin frames with no such information remain unclassified.
function withCourse(fact: Fact): Fact {
    if (typeof location === 'undefined' || fact.course || fact.unit) return fact;
    const course = new Set<string>(), unit = new Set<string>();
    for (const raw of [location.search, location.hash?.split('?')[1]]) {
        if (!raw) continue;
        new URLSearchParams(raw).forEach((v, k) => {
            if (/^(cid|courseid)$/i.test(k)) course.add(v);
            if (/^unit$/i.test(k)) unit.add(v);
        });
    }
    const one = (values: Set<string>, max: number) => {
        const [v] = values;
        return values.size === 1 && /^\d{1,6}$/.test(v) && Number(v) <= max ? Number(v) : 0;
    };
    return { ...fact, course: one(course, 999999), unit: one(unit, 999) };
}

export const record = createRecorder();

// Stable positions within a page/part. Neither page addresses nor question IDs
// are needed to collapse repeated queries, retries and redraws.
const positions = new WeakMap<object, Map<number, object>>();
export function position(page: object, index: number) {
    if (!enabled) return page;
    let slots = positions.get(page);
    if (!slots) positions.set(page, slots = new Map());
    let slot = slots.get(index);
    if (!slot) slots.set(index, slot = {});
    return slot;
}

export function cause(subject: object, error: unknown) {
    if (!enabled || !(error instanceof Error)) return;
    switch (error.message) {
        case '请先在「题库访问」填写助手访问令牌。':
        case '访问令牌无效或已过期，请在“题库访问”中更换或清除。':
        case 'Client credential required':
        case '后端请求失败（HTTP 401）': return record(subject, 'cause', 'auth');
        case 'Origin denied':
        case 'Origin not allowed': return record(subject, 'cause', 'origin');
        case 'Host denied':
        case '后端请求失败（HTTP 403）': return record(subject, 'cause', 'forbidden');
        case '你今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。北京时间早上 8 点重置。':
        case '你今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。':
        case '全站今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。':
        case 'AI 补答暂时关闭。':
        case '全站今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。北京时间早上 8 点重置。':
        case 'AI queue full':
        case 'Parser queue full':
        case 'Request rate exceeded':
        case 'Too many active clients':
        case '后端请求失败（HTTP 429）': return record(subject, 'cause', 'rate');
        case '无法连接后端服务':
        case '后端请求超时': return record(subject, 'cause', 'network');
        case 'Invalid answer response':
        case 'Invalid answer job': return record(subject, 'cause', 'invalid');
        default: return record(subject, 'cause', 'other');
    }
}
