import { getValue, setValue } from '@utils/polyfill';

export type AnswerPermission = 'backendAnswers' | 'unifiedPractice';
export const isAnswerPermission = (id: unknown): id is AnswerPermission => id === 'backendAnswers' || id === 'unifiedPractice';

// The settings panel is in the course iframe, while requests originate from its host.
// Only an explicit edit writes the AI preference. A stale tab cannot re-enable it.
const key = (id: AnswerPermission) => 'welearn.permission.' + id;
type Saved = { enabled: boolean | null };
async function bounded<T>(work: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([work, new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('Settings unavailable')), 3000);
        })]);
    } finally { clearTimeout(timer); }
}

export async function answerPermission(id: AnswerPermission, legacyAI = false) {
    try {
        const saved = await bounded(getValue<Saved>(key(id), {enabled: null}));
        if (saved?.enabled === null) return id === 'backendAnswers' && legacyAI === true;
        return saved?.enabled === true;
    } catch { return false; }
}

export async function saveAnswerPermission(id: AnswerPermission, enabled: boolean) {
    await bounded(setValue(key(id), {enabled}));
    // Extension writes go through the content script. Check the persisted value before reporting success.
    for (let attempt = 0; attempt < 4; attempt++) {
        const saved = await bounded(getValue<Saved>(key(id), {enabled: null}));
        if (saved?.enabled === enabled) return;
        await new Promise<void>(resolve => setTimeout(resolve, 60 * (attempt + 1)));
    }
    throw new Error('Setting was not saved');
}
