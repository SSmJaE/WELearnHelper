import { store } from '@src/store';
import { sleep } from '@src/utils';
import type { Answer } from '../main';
import { writeControl, visible } from '../controls';
import { openMarker } from './parser';

function writable(element: HTMLInputElement | HTMLTextAreaElement, text: string) {
    return visible(element) && !element.disabled && !element.readOnly && !element.hidden
        && !(element.hasAttribute('maxlength') && element.maxLength >= 0 && text.length > element.maxLength);
}

export async function solveManifest(answers: Answer[], signal?: AbortSignal) {
    const unresolved: Answer[] = [];
    for (const answer of answers) {
        await sleep(store.userSettings.solveInterval);
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (answer.unified && !answer.readyToWrite()) { answer.changed = true; unresolved.push(answer); continue; }
        if (answer.unsupported || !answer.assertCurrent || !answer.text?.trim() || openMarker(answer.text)) {
            unresolved.push(answer); continue;
        }
        answer.assertCurrent();
        if (answer.type === 'blank' || answer.type === 'open') {
            const element = answer.element as HTMLInputElement | HTMLTextAreaElement;
            if (!writable(element, answer.text)) {
                unresolved.push(answer); continue;
            }
            await writeControl(element, answer.text, signal);
        } else if (answer.type === 'manifest-blanks') {
            const controls = answer.manifestControls as HTMLInputElement[];
            const parts = answer.text.split('、').map(value => value.trim());
            if (answer.manifestLetters) for (let i = 0; i < parts.length; i++) parts[i] = parts[i].toUpperCase();
            if (parts.length !== controls.length || parts.some(value => !value || openMarker(value)
                || answer.manifestLetters && !answer.manifestLetters.includes(value))) {
                answer.needsAnswer = true;
                unresolved.push(answer); continue;
            }
            if (controls.some((element, i) => !writable(element, parts[i]))) {
                unresolved.push(answer); continue;
            }
            for (let i = 0; i < controls.length; i++) {
                answer.assertCurrent();
                if (!writable(controls[i], parts[i])) throw new Error('分组答案控件已不可写，请重新读取页面');
                await writeControl(controls[i], parts[i], signal);
                answer.assertCurrent();
            }
        } else if (answer.type === 'manifest-choice' || answer.type === 'manifest-multiple') {
            const multiple = answer.type === 'manifest-multiple';
            const options = answer.manifestOptions as { element: HTMLInputElement; label: HTMLLabelElement; text: string }[];
            const texts = (multiple ? answer.text.split('、') : [answer.text]).map(text => text.replace(/\s+/g, ' ').trim());
            const targets = options.filter(option => texts.includes(option.text));
            if (!targets.length || targets.length !== texts.length || new Set(texts).size !== texts.length
                || options.some(option => option.element.disabled || !visible(option.label))) {
                unresolved.push(answer); continue;
            }
            for (const option of multiple ? options : targets) {
                if (signal?.aborted) throw new Error('Exercise run cancelled');
                answer.assertCurrent();
                if (option.element.disabled || !visible(option.label)) throw new Error('选择控件已不可用，请重新读取页面');
                const wanted = targets.includes(option);
                if (option.element.checked !== wanted) option.label.click();
            }
            if (options.some(option => option.element.checked !== targets.includes(option))) {
                unresolved.push(answer); continue;
            }
        } else { unresolved.push(answer); continue; }
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        answer.assertCurrent();
    }
    return { filled: answers.length - unresolved.length, unresolved };
}
