import { store } from '@src/store';
import { sleep } from '@src/utils';
import type { Answer } from '../main';
import { writeControl, visible, ANSWER_OVERLAYS } from '../controls';

async function selectChoice(element: HTMLElement, signal?: AbortSignal): Promise<boolean> {
    const option = element.closest<HTMLElement>('[data-itemtype="options"] > *');
    const input = element.matches('input[type=checkbox],input[type=radio]') ? element as HTMLInputElement
        : element.querySelector<HTMLInputElement>('input[type=checkbox],input[type=radio]');
    const target = option || input || element;
    const selected = () => option ? option.hasAttribute('data-choiced')
        : input ? input.checked
        : target.hasAttribute('aria-checked') ? target.getAttribute('aria-checked') === 'true' : undefined;
    const assertCurrent = () => {
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (!element.isConnected || !target.isConnected) throw new Error('Choice control left the page');
        if (element.closest?.(ANSWER_OVERLAYS)) throw new Error('Choice control belongs to a helper overlay');
    };
    // ADL may consume clicks while initializing audio, then replay the first one.
    // Wait for the real selected state before advancing or retrying a toggle.
    for (let attempt = 0; attempt < 3; attempt++) {
        assertCurrent();
        if (selected() === true) return true;
        if (selected() === undefined || target.matches(':disabled,[aria-disabled="true"]')) return false;
        target.click();
        for (let poll = 0; poll <= 10; poll++) {
            assertCurrent();
            if (selected() === true) return true;
            if (poll < 10) await sleep(50);
        }
    }
    return false;
}

export async function solveDataSolution(answers: Answer[], signal?: AbortSignal) {
    const unresolved: Answer[] = [];
    for (const answer of answers) {
        await sleep(store.userSettings.solveInterval);
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (answer.element.closest?.(ANSWER_OVERLAYS)) { unresolved.push(answer); continue; }
        if (answer.unified && !answer.readyToWrite()) { answer.changed = true; unresolved.push(answer); continue; }
        if (answer.type === 'blank' || answer.type === 'open') {
            if (!answer.text.trim()) { unresolved.push(answer); continue; }
            await writeControl(answer.element, answer.text, signal);
        } else if (answer.type === 'adl-self-assessment') {
            const rows = Array.from(answer.element.querySelectorAll<HTMLElement>('[data-controltype="choice"]'));
            const values = answer.text.split(',').map(value => value.trim());
            const options = rows.map(row => Array.from(row.querySelectorAll<HTMLElement>('[data-itemtype="options"] > li')));
            // Explicit one-based choices, one per row. Never infer a mastery rating.
            if (!visible(answer.element) || !rows.length || rows.length !== values.length
                || rows.some((row, i) => !visible(row) || !options[i].length || !options[i].every(visible)
                    || !/^[1-9]\d*$/.test(values[i]) || Number(values[i]) > options[i].length)) {
                unresolved.push(answer); continue;
            }
            let accepted = true;
            for (let i = 0; i < rows.length; i++) {
                const target = options[i][Number(values[i]) - 1];
                if (!await selectChoice(target, signal)
                    || options[i].filter(option => option.hasAttribute('data-choiced')).length !== 1) {
                    accepted = false; break;
                }
            }
            if (!accepted) unresolved.push(answer);
        } else if (answer.type === 'choice') {
            if (!await selectChoice(answer.element, signal)) unresolved.push(answer);
        } else {
            unresolved.push(answer);
        }
    }
    return { filled: answers.length - unresolved.length, unresolved };
}
