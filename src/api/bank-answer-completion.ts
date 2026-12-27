import { backendBankAnswer } from './exercise-answers';
import type { IQuestionWithAnswer } from './welearn';

/** Keep existing references and each question's identity. One failed AI request must not hide the others. */
export async function completeBankAnswers(questions: IQuestionWithAnswer[], signal?: AbortSignal): Promise<IQuestionWithAnswer[]> {
    const results: IQuestionWithAnswer[] = [];
    for (const question of questions) {
        if (signal?.aborted) throw new Error('题目查询已取消');
        if (question.answer_text || question.answer_id || question.answer_text_gpt || ['conflict', 'quarantined'].includes(question.answer_source || '')) {
            results.push(question); continue;
        }
        try {
            const candidate = await backendBankAnswer(question.key || '', signal);
            if (signal?.aborted) throw new Error('题目查询已取消');
            const answer = candidate.answer?.trim();
            if (candidate.source === 'ai_candidate') results.push({ ...question, answer_text_gpt: answer, answer_version:candidate.answer_version, answer_source: 'ai_candidate', ai_attempted: true });
            else results.push({ ...question, answer_text: answer, answer_version:candidate.answer_version||question.answer_version, answer_id: candidate.answer_id || undefined, answer_source: candidate.source });
        } catch (error) {
            if (signal?.aborted) throw error;
            results.push({ ...question, ai_error: error instanceof Error ? error.message : String(error) });
        }
    }
    return results;
}
