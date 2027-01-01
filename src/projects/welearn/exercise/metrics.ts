import { enabled, position, record } from '@api/telemetry';
import type { Kind, Result } from '@api/telemetry-events';
import type { Answer } from './main';

export function courseKind(value?: string): Kind {
    return value === 'ET' || value === 'MANIFEST' || value === 'DATA_SOLUTION' || value === 'APP_ONLY' ? value : 'unknown';
}

// Only use positions in the current document, including for detached ET source nodes.
let current = {};
export function exercisePage() { return current; }
export function resetExercisePage() { current = {}; }

// Only a fixed category leaves the parser. Missing markers cannot prove that a publisher has no answer.
export function referenceKind(answer: Answer): Result<'practice_src'> {
    if (answer.unsupported) return 'unsupported';
    if (answer.text?.trim()) return answer.answerSource === 'publisher-example' ? 'sample' : 'reference';
    const node = answer.etSource ?? answer.element;
    const key = (node?.getAttribute?.('key') || node?.getAttribute?.('data-solution') || '').trim();
    if (key && !/^(?:answers? (?:may|will) vary[.!]?|n\/a|none|null|undefined|-+)$/i.test(key)) return 'parse_gap';
    return ['open', 'et-textarea', 'writing'].includes(answer.type) ? 'open' : 'no_key';
}

export function observeAnswers(page: object, kind: Kind, answers: Answer[], screen = 0) {
    if (!enabled) return;
    const scope = position(page, screen);
    record(page, 'view', 'open', kind);
    record(page, 'page', 'ready', kind);
    if (!answers.some(a => a.type !== 'et-reference')) record(scope, 'parse', 'empty', kind);
    for (const [index, answer] of answers.entries()) {
        if (answer.type === 'et-reference') continue;
        const subject = position(scope, index);
        record(subject, 'practice_src', referenceKind(answer), kind);
        if (typeof answer.text === 'string' && answer.text.trim()) record(subject, 'match', 'reference', kind);
    }
}

export function observeSolved(page: object, kind: Kind, answers: Answer[], unresolved: Answer[], screen = 0, attempted = answers) {
    if (!enabled) return;
    const solved = new Set(attempted);
    for (const answer of unresolved) solved.delete(answer);
    for (const [index, answer] of answers.entries()) {
        if (answer.type === 'et-reference' || !solved.has(answer)) continue;
        const subject = position(position(page, screen), index);
        record(subject, 'bind', 'ok', kind);
        record(subject, 'readback', readback(answer), kind);
    }
}

export function readback(answer: Answer) {
    // These solver branches already check controller.value against the intended selection.
    return ['et-choice', 'et-tof', 'et-sort'].includes(answer.type) ? 'ok' : 'unknown';
}

interface PageResult {
    kind: string;
    filled: number;
    skipped?: boolean;
    submission: { status: string; persistence?: { status: string };
        recovery?: { sameDocument?: boolean; nativeRestored?: boolean; saveStatus?: string; reason?: string } };
}

export function observePractice(page: object, result: PageResult) {
    if (!enabled) return;
    const { status, persistence, recovery } = result.submission;
    const kind = courseKind(result.kind);
    const saved = persistence?.status || recovery?.saveStatus;
    let practice: Result<'practice'> | undefined;
    if (status === 'app-required') practice = 'mobile';
    else if (status === 'needs-recording') practice = 'recording';
    else if (result.skipped) practice = 'skipped';
    else if (status === 'submitted' || status === 'already-submitted' && recovery?.sameDocument) practice = 'submitted';
    else if (status === 'already-submitted') practice = 'restored';
    else if (status === 'needs-answer') practice = 'missing';
    else if (status === 'no-questions') practice = 'empty';
    else if (['save-uncertain', 'unverified', 'no-submit'].includes(status)) practice = 'uncertain';
    else if (['save-failed', 'incomplete', 'navigation-limit'].includes(status)) practice = 'error';
    if (practice) record(page, 'practice', practice, kind, result.filled);

    // A successful button action alone cannot establish persistence.
    let save: Result<'save'> | undefined;
    if (saved === 'trial-no-save') save = 'trial';
    else if (status === 'save-failed' || saved === 'commit-failed' || saved === 'save-rejected')
        save = 'failed';
    else if (status === 'already-submitted' && recovery?.reason === 'accepted-unverified'
        && recovery.sameDocument === false && recovery.nativeRestored === true)
        save = 'verified';
    else if (saved === 'save-accepted-unverified' || saved === 'commit-accepted-unverified')
        save = 'accepted';
    else if (['submitted', 'already-submitted', 'save-uncertain', 'unverified'].includes(status) || saved)
        save = 'unknown';
    if (save) record(page, 'save', save, kind);
}
