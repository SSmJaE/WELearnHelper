import { pageWindow, visible } from '../controls';

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();

/** Match the course's own explanation/word list, without changing its answer model. */
export function matchVocabularyAnswer(reference: string, choices: string[], words: { wh: string; t: string }[]): number | undefined {
    const key = normalize(reference);
    if (!key) return;
    const direct = choices.map((value, index) => normalize(value) === key ? index : -1).filter(index => index >= 0);
    if (direct.length === 1) return direct[0];
    if (direct.length > 1) return;
    const meanings = new Set(words.filter(word => word && typeof word.wh === 'string' && typeof word.t === 'string' && normalize(word.wh) === key).map(word => normalize(word.t)));
    const translated = choices.map((value, index) => meanings.has(normalize(value)) ? index : -1).filter(index => index >= 0);
    return translated.length === 1 ? translated[0] : undefined;
}

function currentPage(): HTMLElement | undefined {
    return (pageWindow as any)._adlControls?.pagecontrol?.getCurrentPage?.()?.get?.(0);
}

export function vocabularyPracticeAvailable() {
    const current = currentPage();
    if (!current) return false;
    if (current.getAttribute('data-id') === 'exercisepage') return true;
    const entry = document.querySelector('[data-id="exercisecmd"]');
    return current.hasAttribute('data-examreq') && !!entry && visible(entry);
}

export async function runVocabularyPractice(signal?: AbortSignal, beforeDispatch: () => void | Promise<void> = () => {}) {
    const page = location.href;
    let filled = 0;
    const result = (status: string, evidence: string, unresolved: { index: number; type: string }[] = []) => ({
        kind: 'VOCABULARY', page, filled, testAnswersUsed: 0, unresolved, submission: { status, evidence },
    });
    const check = () => {
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (location.href !== page) throw new Error('Course changed during vocabulary practice');
    };
    const until = async (test: () => boolean, message: string) => {
        for (let n = 0; n < 100; n++) { check(); if (test()) return; await wait(50); }
        throw new Error(message);
    };
    check();
    if (!vocabularyPracticeAvailable()) throw new Error('Vocabulary practice unavailable');
    const root = document.querySelector<HTMLElement>('[data-id="exercisepage"]');
    if (!root) throw new Error('Vocabulary practice panel unavailable');
    if (currentPage() !== root) {
        document.querySelector<HTMLElement>('[data-id="exercisecmd"]')!.click();
        await until(() => currentPage() === root && !!root.querySelector('[data-exec]'), 'Vocabulary practice did not open');
    }
    const questions = Array.from(root.querySelectorAll<HTMLElement>('[data-exec]'));
    if (!questions.length || questions.length > 100) return result('unsupported-questions', 'Unsupported vocabulary question count');
    const index = () => Number((pageWindow as any).jQuery?.(root).data('epcIndex'));
    const bases = (pageWindow as any).____examBases;
    const words = Array.isArray(bases) ? bases.flatMap(base => Array.isArray(base.words) ? base.words : []) : [];
    let previous = -1;
    for (let step = 0; step < questions.length; step++) {
        check();
        if (currentPage() !== root) throw new Error('Vocabulary practice was closed');
        const i = index();
        if (i === questions.length) break;
        if (!Number.isInteger(i) || i < 0 || i >= questions.length || i <= previous) throw new Error('Vocabulary question index is invalid');
        const question = questions[i];
        if (question.getAttribute('data-exec') !== String(i)) throw new Error('Vocabulary question order changed');
        const choices = Array.from(question.querySelectorAll<HTMLElement>('p[data-item]'));
        const accepted = (choice: HTMLElement) => choice.classList.contains('pItemCorrect') || choice.classList.contains('pItemIncorrect');
        // A stopped run may leave the course inside its feedback animation.
        // Preserve that answer and let the native timer advance, including wrong answers.
        if (choices.some(accepted)) {
            await until(() => index() === i + 1, 'Vocabulary practice did not advance');
            previous = i;
            continue;
        }
        const reference = question.querySelector('.spanEx label')?.textContent || '';
        const selected = matchVocabularyAnswer(reference, choices.map(choice => choice.textContent || ''), words);
        if (selected === undefined) return result('needs-answer', 'No unique vocabulary answer', [{ index: i + 1, type: 'vocabulary-choice' }]);
        const answer = choices[selected];
        if (answer.getAttribute('data-item') !== String(selected)) throw new Error('Vocabulary option order changed');
        await beforeDispatch();
        check();
        answer.click();
        await until(() => accepted(answer), 'Vocabulary answer was not accepted');
        filled++;
        // The course advances after its own feedback animation. Never alter its index.
        await until(() => index() === i + 1, 'Vocabulary practice did not advance');
        previous = i;
    }
    check();
    if (index() !== questions.length) return result('unverified', 'Vocabulary practice is incomplete');
    const total = Number(document.querySelector('#___examQuestionCount')?.textContent);
    const correct = Number(document.querySelector('#___examCorrectCount')?.textContent);
    const score = Number(document.querySelector('#___examScore')?.textContent);
    if (total !== questions.length || !Number.isInteger(correct) || correct < 0 || correct > total || !Number.isFinite(score))
        return result('unverified', 'Vocabulary result counters are inconsistent');
    const evidence = `${correct}/${total} correct; score ${score}`;
    const quit = document.querySelector<HTMLElement>('#___cmdExamQuit');
    if (!quit || !visible(quit)) return result('unverified', `${evidence}; practice exit unavailable`);
    await beforeDispatch();
    check();
    quit.click();
    await until(() => currentPage() !== root, 'Vocabulary practice did not close');
    return result(filled ? 'submitted' : 'already-submitted', evidence);
}
