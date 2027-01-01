import request from '@utils/polyfill/request';
import { writingBody } from '@utils/setting/writing';
import { answerPermission } from '@utils/setting/answer-permissions';
import type { AnswerProvider, CourseReference, ExerciseQuestion } from '../projects/welearn/exercise/automation';
import { ordinaryReference, referenceRoute } from '../projects/welearn/exercise/reference-contract';
export { referenceRoute } from '../projects/welearn/exercise/reference-contract';
import { currentProvenance } from '../projects/welearn/provenance';
import type { IQuestionWithAnswer } from './welearn';
import { record } from './telemetry';
import { acceptQuota, refreshQuota, type AiQuota } from './ai-quota';
import type { Result } from './telemetry-events';

export interface AnswerJob { id?: string; question_key?: string; page_key?: string; answer_version?:string; status: string; answer?: string | null; answer_id?: string | null; source: string; error?: string; delivery?: 'new' | 'reuse' }
export type AnswerProgress = (phase: 'queued' | 'generating') => void;
function check(signal?: AbortSignal) { if (signal?.aborted) throw new Error('Exercise run cancelled'); }
function pause(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const done = () => { signal?.removeEventListener('abort', cancel); resolve(); };
        const timer = setTimeout(done, ms);
        const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(new Error('Exercise run cancelled')); };
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
    });
}
// One terminal event per attempted question. Polls, skipped rows and pre-cancelled calls
// must not inflate the number of attempts. Never forward a message, question or job ID.
function problem(error: unknown): Result<'supplement'> {
    const e = error as { status?: number; aiQuota?: boolean; message?: string } | null;
    if (e?.status === 401) return 'auth';
    if (e?.status === 403) return 'forbidden';
    if (e?.status === 429) return e.aiQuota ? 'quota' : 'rate';
    if (e?.status === 408 || e?.message === '后端请求超时') return 'timeout';
    if (e?.message === '无法连接后端服务' || e?.message === '扩展后端请求失败') return 'network';
    return 'error';
}
async function awaitAnswer(route: string, body: object, signal?: AbortSignal, progress?: AnswerProgress,
    scene: 'practice' | 'exam' = route === '/v2/answer/' ? 'practice' : 'exam'): Promise<AnswerJob> {
    check(signal);
    let outcome: Result<'supplement'> | undefined;
    try {
        const job = await readAnswer(route, body, signal, reason => { outcome = reason; },
            delivery => record({}, 'delivery', delivery, scene), progress);
        outcome = job.status === 'missing' || (!job.answer?.trim() && !job.answer_id)
            ? 'missing' : job.source === 'ai_candidate' ? 'ai' : 'reference';
        return job;
    } catch (error) {
        if ((error as { aiQuota?: boolean })?.aiQuota && !signal?.aborted) void refreshQuota(true);
        outcome = signal?.aborted ? 'cancelled' : outcome ?? problem(error);
        throw error;
    } finally {
        record({}, 'supplement', outcome ?? 'error', scene);
    }
}
async function readAnswer(route: string, body: object, signal: AbortSignal | undefined,
    observe: (result: Result<'supplement'>) => void, delivered: (kind: Result<'delivery'>) => void,
    progress?: AnswerProgress): Promise<AnswerJob> {
    const deadline = Date.now() + 50000;
    const result = await request.post(route, { body });
    let envelope = await result.json() as { status: boolean; data: AnswerJob; error?: { message: string } };
    let interval = 500;
    let jobId: string | undefined;
    let delivery: AnswerJob['delivery'];
    let lastStatus: string | undefined;
    for (;;) {
        check(signal);
        if (!envelope || typeof envelope.status !== 'boolean' || (envelope.status && !envelope.data)) {
            observe('invalid');
            throw new Error('Invalid answer response');
        }
        if (!envelope.status) throw new Error(envelope.error?.message || 'Answer service failed');
        const job = envelope.data;
        const quota = (job as AnswerJob & { quota?: AiQuota }).quota;
        if (!jobId && job.delivery === 'new' && quota) acceptQuota(quota, true);
        if (!jobId && (job.delivery === 'new' || job.delivery === 'reuse')) {
            delivery = job.delivery;
            delivered(delivery);
        }
        if (jobId && job.id !== jobId) {
            observe('invalid');
            throw new Error('Invalid answer job');
        }
        if (job.status === 'completed' || job.status === 'missing') {
            if ((job.answer != null && (typeof job.answer !== 'string' || job.answer.length > 20000)) ||
                (job.answer_id != null && typeof job.answer_id !== 'string') ||
                (job.status === 'missing' && (job.answer || job.answer_id))) {
                observe('invalid');
                throw new Error('Invalid answer response');
            }
            if (delivery === 'new' && !job.answer && !job.answer_id && job.status === 'completed')
                void refreshQuota(false, true);
            return delivery ? { ...job, delivery } : job;
        }
        if (job.status === 'failed') {
            if (delivery === 'new') void refreshQuota(false, true);
            observe('failed');
            throw new Error(job.error || 'AI answer failed');
        }
        if (!['queued', 'running'].includes(job.status) || typeof job.id !== 'string' ||
            !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.id)) {
            observe('invalid');
            throw new Error('Invalid answer job');
        }
        jobId = job.id;
        if (lastStatus !== job.status) {
            lastStatus = job.status;
            progress?.(job.status === 'queued' ? 'queued' : 'generating');
        }
        await pause(Math.max(0, Math.min(interval, deadline - Date.now())), signal);
        check(signal);
        if (Date.now() >= deadline) {
            observe('timeout');
            throw new Error('Answer is still being generated; retry this page later');
        }
        interval = Math.min(interval * 2, 3000);
        envelope = await (await request.get(`/v2/ai/jobs/${job.id}`)).json() as typeof envelope;
    }
}
// Each frame run owns one signal. Never carry a refusal over to another page or a new run.
const deniedRuns = new WeakSet<AbortSignal>();
function wireQuestion(question: ExerciseQuestion) {
    const provenance = question.provenance || currentProvenance();
    // The frame has already checked the exact live URL. Only send the publisher's content route.
    if (question.courseUrl?.startsWith('https://centercourseware.sflep.com/')
        && ['et-choice','et-select','et-blank','et-tof','choice','blank','manifest-choice','manifest-multiple'].includes(question.type)) {
        const courseUrl = referenceRoute(question.courseUrl);
        return { ...question, courseUrl, provenance: {version:1, page_url:courseUrl,
            host_url:provenance.host_url, evidence:provenance.evidence} };
    }
    return { ...question, provenance };
}
type ObservedProvider = ((question: ExerciseQuestion, signal?: AbortSignal, progress?: (phase: 'querying' | 'queued' | 'generating') => void,
    completed?: (job: AnswerJob) => void) => Promise<string | undefined>) & Pick<AnswerProvider, 'collect'>;
export const backendAnswerProvider: ObservedProvider = async (question, signal, progress, completed) => {
    check(signal);
    if (signal && deniedRuns.has(signal)) return;
    try {
        progress?.('querying');
        const job = await awaitAnswer('/v2/answer/', {
            question: wireQuestion(question), allow_ai: true,
            ...(['open', 'et-textarea', 'adl-fillinglong'].includes(question.type) && await writingBody(question.type)),
        }, signal, progress);
        if (!signal?.aborted) completed?.(job);
        return job.answer?.trim() || undefined;
    } catch (error) {
        const status = (error as {status?: number} | null)?.status;
        if (signal && (status === 401 || status === 403)) deniedRuns.add(signal);
        throw error;
    }
};
// In-memory, per host tab. Never keep questions, answers or an installation ID in the cache.
const confirmed = new Map<string, number>();
const sending = new Map<string, Promise<void>>();
async function sendReferences(records: CourseReference[], key?: string) {
    const response = await request.post('/collect/', { body: { course_references: records } });
    const result = await response.json() as { status: boolean; data?: { collected?: number }; error?: { message: string } };
    if (!result.status) throw new Error(result.error?.message || 'Course reference collection failed');
    if (key && result.data?.collected === records.length) {
        if (confirmed.size >= 128) confirmed.delete(confirmed.keys().next().value!);
        confirmed.set(key, Date.now() + 300000);
    }
}
backendAnswerProvider.collect = async (references, signal) => {
    check(signal);
    if (!Array.isArray(references) || references.length > 100) throw new Error('Invalid course reference batch');
    const records = references.map(ordinaryReference).filter((r): r is CourseReference => !!r);
    if (!records.length) return;
    let key: string | undefined;
    try {
        const bytes = new TextEncoder().encode(JSON.stringify(records));
        key = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), x=>x.toString(16).padStart(2,'0')).join('');
    } catch { /* Without Web Crypto, keep collecting without local suppression. */ }
    check(signal);
    if (!key) return sendReferences(records);
    const now = Date.now();
    for (const [hash, until] of confirmed) if (until <= now) confirmed.delete(hash);
    if (confirmed.has(key)) return;
    let pending = sending.get(key);
    if (!pending) {
        const hash = key;
        pending = sendReferences(records, hash).finally(()=>{ sending.delete(hash); });
        sending.set(key, pending);
    }
    await pending;
    check(signal);
};

export async function backendBankAnswer(questionKey: string, signal?: AbortSignal, row?: IQuestionWithAnswer, progress?: AnswerProgress) {
    if (!/^[a-f0-9]{64}$/.test(questionKey)) return Promise.reject(new Error('后端未提供有效的题目标识'));
    const body = { question_key: questionKey, allow_ai: true,
        ...(row?.question_type === 7 && await writingBody(row.question_type)) };
    if (row && (row.question_type === 4 || row.question_type === 7) && row.key === questionKey && /^[a-f0-9]{64}$/.test(row.choice_proof || '')) {
        const { question_id, question_type, question_text, context_text, options, options_mapping } = row;
        const parsed_choice = question_type === 7 ? { question_id, question_type, question_text }
            : { question_id, question_type, question_text, context_text, options, options_mapping };
        return awaitAnswer('/v2/bank/answer/', { ...body, choice_proof: row.choice_proof,
            parsed_choice }, signal, progress);
    }
    return awaitAnswer('/v2/bank/answer/', body, signal, progress);
}

/** A revision is explicit, single-question and idempotent across transport retries. */
export async function reviseAnswer(questionKey: string, kind: number | string, enabled: boolean,
    signal?: AbortSignal, progress?: AnswerProgress) {
    if (!/^[a-f0-9]{64}$/.test(questionKey) || ![7, 8, 11, 'open', 'et-textarea', 'adl-fillinglong'].includes(kind) ||
        !await answerPermission('backendAnswers', enabled)) throw Object.assign(new Error(), { status: 403 });
    const options = await writingBody(kind, crypto.randomUUID().replace(/-/g, ''));
    check(signal);
    const job = await awaitAnswer('/v2/bank/answer/', {
        question_key: questionKey, allow_ai: true, ...options,
    }, signal, progress, typeof kind === 'number' ? 'exam' : 'practice');
    check(signal);
    if (job.question_key && job.question_key !== questionKey || !job.answer?.trim() || job.source !== 'ai_candidate')
        throw new Error('No new draft');
    return job;
}
