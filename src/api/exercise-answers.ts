import request from '@utils/polyfill/request';
import type { AnswerProvider, ExerciseQuestion } from '../projects/welearn/exercise/automation';
import { currentProvenance } from '../projects/welearn/provenance';

export interface AnswerJob { id?: string; answer_version?:string; status: string; answer?: string | null; answer_id?: string | null; source: string; error?: string }
function check(signal?: AbortSignal) { if (signal?.aborted) throw new Error('Exercise run cancelled'); }
function pause(signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const done = () => { signal?.removeEventListener('abort', cancel); resolve(); };
        const timer = setTimeout(done, 500);
        const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(new Error('Exercise run cancelled')); };
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
    });
}
async function awaitAnswer(route: string, body: object, signal?: AbortSignal): Promise<AnswerJob> {
    check(signal);
    const result = await request.post(route, { body });
    let envelope = await result.json() as { status: boolean; data: AnswerJob; error?: { message: string } };
    const deadline = Date.now() + 50000;
    for (;;) {
        check(signal);
        if (!envelope.status) throw new Error(envelope.error?.message || 'Answer service failed');
        const job = envelope.data;
        if (job.status === 'completed' || job.status === 'missing') {
            if (job.answer != null && (typeof job.answer !== 'string' || job.answer.length > 20000)) throw new Error('Invalid answer response');
            return job;
        }
        if (job.status === 'failed') throw new Error(job.error || 'AI answer failed');
        if (!['queued', 'running'].includes(job.status) || !job.id || !/^[a-f0-9-]{36}$/.test(job.id)) throw new Error('Invalid answer job');
        if (Date.now() >= deadline) throw new Error('Answer is still being generated; retry this page later');
        await pause(signal); check(signal);
        envelope = await (await request.get(`/v2/ai/jobs/${job.id}`)).json() as typeof envelope;
    }
}
export const backendAnswerProvider: AnswerProvider = async (question: ExerciseQuestion, signal?: AbortSignal) =>
    (await awaitAnswer('/v2/answer/', { question: { ...question, provenance: question.provenance || currentProvenance() }, allow_ai: true }, signal)).answer?.trim() || undefined;
// Keep the content route for matching. Never include a student's query string or host metadata.
export function referenceRoute(raw: string) {
    const url = new URL(raw);
    if (url.origin !== 'https://centercourseware.sflep.com' || url.username || url.password) throw new Error('Unsupported course origin');
    const keep = (params: URLSearchParams) => {
        const out = new URLSearchParams();
        params.forEach((value, name) => {
            if (/^(cid|courseid|sco|scoid|unit|lesson|page|itemid)$/i.test(name) && /^[\w.-]{1,160}$/.test(value)) out.append(name.toLowerCase(), value);
        });
        out.sort();
        return out.toString() ? '?' + out.toString() : '';
    };
    const [hash, query] = url.hash.split('?');
    if (hash && !/^#[\w./%!-]*$/.test(hash)) throw new Error('Unsupported course route');
    return url.origin + url.pathname + keep(url.searchParams) + hash + keep(new URLSearchParams(query || ''));
}
backendAnswerProvider.collect = async (references, signal) => {
    check(signal);
    const records = references.map(({ kind, answer, question: { id, type, context, courseUrl } }) =>
        ({ kind, answer, question: { id, type, context, courseUrl: referenceRoute(courseUrl) } }));
    const response = await request.post('/collect/', { body: { course_references: records } });
    const result = await response.json() as { status: boolean; error?: { message: string } };
    check(signal);
    if (!result.status) throw new Error(result.error?.message || 'Course reference collection failed');
};

export function backendBankAnswer(questionKey: string, signal?: AbortSignal) {
    if (!/^[a-f0-9]{64}$/.test(questionKey)) return Promise.reject(new Error('后端未提供有效的题目标识'));
    return awaitAnswer('/v2/bank/answer/', { question_key: questionKey, allow_ai: true }, signal);
}
