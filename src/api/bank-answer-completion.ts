import { backendBankAnswer } from './exercise-answers';
import type { IQuestionWithAnswer } from './welearn';

// The exam parser calls us once per DOM block. One click owns one signal across all blocks.
const deniedQueries = new WeakMap<AbortSignal, { message: string; status: number }>();

export function needsSupplement(question: IQuestionWithAnswer) {
    return !question.answer_text && !question.answer_id && !question.answer_text_gpt &&
        !['conflict', 'quarantined'].includes(question.answer_source || '');
}

type Progress = (index: number, row: IQuestionWithAnswer, phase?: 'queued' | 'generating') => void;

/** Keep existing references and each question's identity. One failed AI request must not hide the others. */
export async function completeBankAnswers(questions: IQuestionWithAnswer[], signal?: AbortSignal, progress?: Progress): Promise<IQuestionWithAnswer[]> {
    const results: IQuestionWithAnswer[] = [];
    let denied = signal && deniedQueries.get(signal);
    for (const [index, question] of questions.entries()) {
        if (signal?.aborted) throw new Error('题目查询已取消');
        if (!needsSupplement(question)) {
            results.push(question); continue;
        }
        // This batch uses the same endpoint and credentials. Retry on the next explicit query.
        if (denied !== undefined) {
            results.push({ ...question, ai_error: denied.message, ai_status: denied.status });
            progress?.(index, results[index]);
            continue;
        }
        try {
            const candidate = await backendBankAnswer(question.key || '', signal, question, phase => {
                if (!signal?.aborted) progress?.(index, question, phase);
            });
            if (signal?.aborted) throw new Error('题目查询已取消');
            const answer = candidate.answer?.trim();
            if (candidate.source === 'ai_candidate') results.push({ ...question, answer_text_gpt: answer,
                answer_version: candidate.answer_version, answer_source: 'ai_candidate', ai_attempted: true,
                ...(candidate.delivery && { ai_delivery: candidate.delivery }) });
            else results.push({ ...question, answer_text: answer, answer_version:candidate.answer_version||question.answer_version, answer_id: candidate.answer_id || undefined, answer_source: candidate.source });
        } catch (error) {
            if (signal?.aborted) throw error;
            const message = error instanceof Error ? error.message : String(error);
            const status = (error as { status?: number } | null)?.status;
            if (status === 401 || status === 403) {
                denied = { message, status };
                if (signal) deniedQueries.set(signal, denied);
            }
            results.push({ ...question, ai_error: message, ai_status: status });
        }
        progress?.(index, results[index]);
    }
    return results;
}
