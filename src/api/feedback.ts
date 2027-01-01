import request from '@utils/polyfill/request';

export const questionKinds = {
    'wrong-answer': '答案有误',
    'missing-answer': '缺少答案',
    'wrong-binding': '填入位置错误',
    'fill-failure': '无法填入',
    'missing-material': '材料缺失',
    'save-failure': '保存失败',
    other: '其他问题',
};
export const appKinds = {
    'course-unrecognized': '课程无法识别',
    'app-unavailable': '助手无法使用',
    bug: '功能异常',
    suggestion: '功能建议',
    other: '其他问题',
};

type Context = {
    request_id: string;
    note: string;
    client_version?: string;
    client_type?: 'extension' | 'userscript';
    course_id?: string;
};
type QuestionContext = {
    question_key?: string;
    question_number?: string;
    page_key?: string;
    displayed_answer?: string;
    answer_version?: string;
    displayed_source?: string;
};
export type Feedback = Context & (
    | { scope: 'app'; kind: keyof typeof appKinds }
    | ({ scope: 'question'; kind: keyof typeof questionKinds } & QuestionContext)
);
export type QuestionFeedback = Context & QuestionContext & {
    question_key: string; kind: keyof typeof questionKinds;
};

const validKey = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
// Do not carry access data, pasted page fragments or signed links into a ticket.
const sensitive = /(?:\bwh_[\w-]{16,}|(?:密码|账号|密钥|password|cookie|authorization|token)\s*[:：=]\s*\S|bearer\s+\S+|https?:\/\/|<\s*\/?(?:script|input|form|html|div|textarea)\b|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\b1[3-9]\d{9}\b)/i;

export function feedbackNote(value: string) {
    const note = value.trim();
    if (!note || note.length > 2000) throw Error('请填写 1～2000 字的问题说明');
    if (sensitive.test(note) || /\b[a-f\d]{64}\b|thread_secret|\0/i.test(note))
        throw Error('请先移除说明里的账号、联系方式、链接或网页代码');
    return note;
}

export function feedbackBody(input: Feedback) {
    const note = feedbackNote(input.note);
    const single = input.scope === 'question';
    if (!uuid.test(input.request_id) || (!single && input.scope !== 'app') ||
        !Object.prototype.hasOwnProperty.call(single ? questionKinds : appKinds, input.kind))
        throw Error('请重新选择反馈类型');
    const pick = (value: string | undefined, pattern: RegExp) =>
        typeof value === 'string' && pattern.test(value) && !sensitive.test(value) ? value : undefined;
    const label = /^[\w:.+-]{1,128}$/;
    // Construct both payloads from an allow list. Never spread a log, page or settings object.
    return {
        scope: input.scope, request_id: input.request_id, kind: input.kind, note,
        client_version: pick(input.client_version, /^\d+\.\d+\.\d+$/),
        client_type: pick(input.client_type, /^(extension|userscript)$/),
        course_id: single || input.kind === 'course-unrecognized' ? pick(input.course_id, /^\d{1,12}$/) : undefined,
        ...(single ? {
            question_key: pick(input.question_key, validKey),
            question_number: pick(input.question_number, /^\d{1,6}$/),
            page_key: pick(input.page_key, validKey),
            displayed_source: pick(input.displayed_source, label),
            answer_version: pick(input.answer_version, label),
            displayed_answer: pick(input.displayed_answer, /^[^<>\u0000]{1,2000}$/),
        } : {}),
    };
}

export type Receipt = { id: string; state: string; replayed: boolean; thread?: boolean; localFailure?: boolean };
async function post(body: object) {
    const response = await request.post('/v2/feedback/', { body });
    const result = await response.json() as { status: boolean; data?: Receipt; error?: { message: string } };
    if (!result.status || !result.data?.id)
        throw Error(result.error?.message || '反馈尚未确认保存，请保留内容后重试');
    return result.data;
}

export function submitFeedback(input: Feedback, send: (body: ReturnType<typeof feedbackBody>) => Promise<Receipt> = post) {
    return send(feedbackBody(input));
}

// Clients using the legacy contract still send the original fields and request IDs.
export async function submitQuestionFeedback(input: QuestionFeedback) {
    const { request_id, question_key, kind, note, displayed_answer, answer_version, displayed_source } = input;
    if (!validKey.test(question_key) || !note.trim() || note.length > 2000)
        throw Error('请提供有效题目标识和 1～2000 字的问题说明');
    return post({ request_id, question_key, kind, note, displayed_answer, answer_version, displayed_source });
}
