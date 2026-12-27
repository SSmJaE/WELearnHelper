import type { Answer } from '../main';
import { visible, ANSWER_OVERLAYS } from '../controls';

/** A true statement needs no correction in the paired ADL listening layout. */
function optionalTrueCorrection(element: HTMLElement): boolean {
    if ((element.getAttribute('data-solution') || '').trim()) return false;
    const correction = element.closest<HTMLElement>('[data-controltype="filling"]');
    if (!correction || correction.hasAttribute('data-required') || !correction.hasAttribute('data-saveonly')
        || !correction.hasAttribute('data-nostatistics')) return false;
    const wrapper = correction.closest('.viewing_judge_answer');
    const judgment = wrapper?.previousElementSibling;
    if (!judgment?.matches('.viewing_judge')) return false;
    const fields = Array.from(judgment.querySelectorAll<HTMLInputElement>('[data-controltype="filling"][data-required] input[data-solution]'));
    return fields.length === 1 && (fields[0].getAttribute('data-solution') || '').trim().toUpperCase() === 'T';
}

/** The newer listening layout pairs a T/F choice with an optional long correction. */
function optionalChoiceCorrection(element: HTMLElement): boolean {
    if (!element.matches('textarea[data-solution]') || (element.getAttribute('data-solution') || '').trim()) return false;
    const correction = element.closest('[data-controltype="fillinglong"]');
    if (!correction || correction.hasAttribute('data-required') || !correction.hasAttribute('data-saveonly')
        || !correction.hasAttribute('data-nostatistics')) return false;
    const wrapper = correction.parentElement;
    if (!wrapper?.matches('.subjective') || !wrapper.parentElement?.matches('.white_frame.filling_textarea')) return false;
    const fields = wrapper.querySelectorAll('textarea[data-solution]');
    if (fields.length !== 1 || fields[0] !== element) return false;
    const prior = wrapper.previousElementSibling;
    if (!prior?.matches('.normal_choice')) return false;
    const judgments = prior.querySelectorAll('[data-controltype="choice"]');
    if (judgments.length !== 1 || !judgments[0].hasAttribute('data-required')) return false;
    const options = Array.from(judgments[0].querySelectorAll('[data-itemtype="options"] > li'));
    const labels = options.map(option => option.textContent?.trim().toUpperCase());
    const keys = options.filter(option => option.hasAttribute('data-solution'));
    return options.length === 2 && labels.includes('T') && labels.includes('F')
        && keys.length === 1 && keys[0].textContent?.trim().toUpperCase() === 'T';
}

/** Some long-answer components publish an example separately from their empty solution attribute. */
function longAnswerExample(element: HTMLElement): string {
    if (!element.matches('textarea[data-solution]')) return '';
    const control = element.closest('[data-controltype="fillinglong"]');
    if (!control?.hasAttribute('data-noclean') || control.getAttribute('data-showresult') !== 'always') return '';
    const fields = control.querySelectorAll('textarea[data-solution]');
    const results = control.querySelectorAll('[data-itemtype="result"]');
    if (fields.length !== 1 || fields[0] !== element || results.length !== 1
        || results[0].closest('[data-controltype="fillinglong"]') !== control) return '';
    const plainText = results[0].textContent?.replace(/\s+/g, ' ').trim() || '';
    if (/^\(?Answers may vary\.?\)?$/i.test(plainText)) return '';
    const label = results[0].firstElementChild;
    if (!/^\(?Answers may vary\.?\)?$/i.test(label?.textContent?.trim() || '')) {
        // The same publisher component stores translation references as text with
        // inline emphasis. Reject feedback blocks, widgets and embedded content.
        const inline = new Set(['B', 'I', 'U', 'EM', 'STRONG', 'SPAN', 'BR', 'SUB', 'SUP']);
        if (Array.from(results[0].querySelectorAll('*')).some(child => !inline.has(child.tagName))) return '';
        return plainText;
    }
    return Array.from(results[0].children).filter(child => child !== label)
        .map(child => child.textContent?.replace(/\s+/g, ' ').trim() || '').filter(Boolean).join('\n');
}

export function parseDataSolution(root: ParentNode = document): Answer[] {
    const answers: Answer[] = Array.from(root.querySelectorAll<HTMLElement>('[data-solution]')).filter(element => !element.closest?.(ANSWER_OVERLAYS) && !optionalTrueCorrection(element) && !optionalChoiceCorrection(element)).map((element, index) => {
        const value = element.getAttribute('data-solution') || '';
        const editable = element.matches('input:not([type=radio]):not([type=checkbox]),textarea,select,[contenteditable]');
        const example = editable && !value.trim() ? longAnswerExample(element) : '';
        return {
            index: index + 1,
            element,
            type: editable ? (value.trim() ? 'blank' : 'open') : 'choice',
            text: editable ? value.trim() || example : element.firstElementChild?.textContent?.trim() || element.textContent?.trim() || '',
            answerSource: example ? 'publisher-example' : undefined,
            needsAnswer: editable && !value.trim() && !example,
        };
    });
    for (const element of Array.from(root.querySelectorAll<HTMLElement>('.self_assessment')).filter(element=>!element.closest?.(ANSWER_OVERLAYS)&&visible(element))) {
        const rows = Array.from(element.querySelectorAll<HTMLElement>('[data-controltype="choice"]'));
        if (!rows.length || rows.some(row => !visible(row))) continue;
        const choices = rows.map(row => {
            const options = Array.from(row.querySelectorAll<HTMLElement>('[data-itemtype="options"] > li'));
            const selected = options.filter(option => option.hasAttribute('data-choiced'));
            return options.length && options.every(visible) && selected.length === 1
                ? String(options.indexOf(selected[0]) + 1) : '';
        });
        const text = choices.every(Boolean) ? choices.join(',') : '';
        answers.push({ index: answers.length + 1, element, type: 'adl-self-assessment', text, needsAnswer: !text });
    }
    return answers;
}
