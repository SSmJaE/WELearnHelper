import logger from "@/src/utils/logger";
import { store } from "@src/store";
import { Answer } from "../main";
import { angularController, pageWindow, visible, ANSWER_OVERLAYS } from '../controls';

type AnswerType =
    | "et-tof"
    | "et-blank"
    | "et-select"
    | "et-choice"
    | "et-matching"
    | "et-reference"
    | "et-textarea"
    | "et-sort";

const ANSWER_TYPES: AnswerType[] = [
    "et-tof", //判断题
    "et-blank", //问答题+填空题
    "et-select", //下拉选择题
    "et-choice", //选择题(二选一，多选)
    "et-matching", //连线题
    "et-reference", //口语参考
    "et-sort",
];

/** New Target puts some unscored predictions in a separate, adjacent answer box. */
function adjacentPublisherExample(element: HTMLElement): string {
    if (!element.hasAttribute('notscored') || !element.hasAttribute('multiline')) return '';
    const group = element.parentElement;
    let reference = group?.nextElementSibling;
    const fields = group?.querySelectorAll('et-blank');
    if (!group || fields?.length !== 1 || fields[0] !== element) return '';
    if (reference?.tagName === 'ET-TOGGLE') {
        // This prediction layout places one video between its answer box and
        // reference. Never search past other questions or borrow another tab.
        const media = reference;
        const tab = group.parentElement;
        reference = media.nextElementSibling;
        if (!group.matches('.answer-box') || !tab || !['TAB', 'ET-TAB'].includes(tab.tagName)
            || media.parentElement !== tab || reference?.parentElement !== tab
            || media.querySelector('et-blank,et-choice,et-select,et-tof,et-matching,et-sort,et-checking')) return '';
        const tabFields = tab.querySelectorAll('et-blank');
        const references = tab.querySelectorAll('.visible-box[visible-on-key]');
        if (tabFields.length !== 1 || tabFields[0] !== element
            || references.length !== 1 || references[0] !== reference) return '';
    } else if (!group.hasAttribute('notscored')) return '';
    if (!reference?.matches('.visible-box[visible-on-key]')) return '';
    const item = element.closest('et-item');
    if (!item || reference.closest('et-item') !== item
        || reference.closest('et-tab') !== element.closest('et-tab')) return '';
    const allowed = new Set(['DIV', 'ET-STEM-INDEX', 'P', 'SPAN', 'B', 'I', 'EM', 'STRONG', 'U', 'BR']);
    if (Array.from(reference.querySelectorAll('*')).some(child => !allowed.has(child.tagName))) return '';
    const entries = Array.from(reference.querySelectorAll('et-stem-index > .stem-index'));
    if (entries.length) return entries.map(entry => entry.textContent?.replace(/\s+/g, ' ').trim() || '').filter(Boolean).join('\n');
    // Sentence-building references may be plain text instead of a numbered list.
    const inline = new Set(['SPAN', 'B', 'I', 'EM', 'STRONG', 'U', 'BR']);
    if (Array.from(reference.querySelectorAll('*')).some(child => !inline.has(child.tagName))) return '';
    return reference.textContent?.replace(/\s+/g, ' ').trim() || '';
}

export function parseEt(dom: Document) {
    const rendered = parseRenderedEt();
    if (rendered !== null) {
        if (store.userSettings.showReference) {
            for (const element of dom.querySelectorAll<HTMLElement>('et-reference')) {
                if (inAnswerOverlay(element)) continue;
                rendered.push({ element, type: 'et-reference', text: element.innerHTML, index: rendered.length + 1 });
            }
        }
        return rendered;
    }
    let realAnswers = [];
    for (const answerType of ANSWER_TYPES) {
        let answers = dom.querySelectorAll(answerType);
        logger.debug(answers);
        let index = 1;
        for (const element of answers) {
            const answer = parseAnswer(element as HTMLElement) as Answer | null;
            if (answer) {
                answer.index = index;
                logger.debug(answer);
                realAnswers.push(answer);

                index++;
            }
        }
    }
    // Keep the position of the question, not a separate offset per rendered control type.
    for (const answer of realAnswers) {
        const siblings = realAnswers.filter(a => a.element.tagName === answer.element.tagName);
        answer.sourceTag = answer.element.tagName.toLowerCase();
        answer.sourceOrder = siblings.indexOf(answer);
        answer.sourceCount = siblings.length;
    }
    return realAnswers;
}

/** The compiled component owns the identity and answer schema; responsive templates may be malformed. */
export function meaningfulEtAnswer(text: string): string {
    return /^\s*\(?\s*(?:answers?\s+(?:will|may)\s+vary|open|students?'?\s+own\s+answers?)\.?\s*\)?\s*$/i.test(text) ? '' : text;
}

function parseRenderedEt(): Answer[] | null {
    if (!(pageWindow as any).angular) return null;
    const elements = Array.from(document.querySelectorAll<HTMLElement>('et-blank,et-select,et-choice,et-tof,et-matching,et-sort,et-checking'));
    if (!elements.length) return null;
    const answers: Answer[] = [];
    for (const element of elements) {
        if (inAnswerOverlay(element)) continue;
        // Guided-speaking samples keep optional blanks in inactive tabs.
        // The native course excludes noprogress tabs from completion; do not
        // request answers for hidden samples or write their hidden controls.
        if (element.closest?.('et-tab[noprogress]') && !visible(element)) continue;
        const tag = element.tagName.toLowerCase();
        const name = tag.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
        const controller = angularController(element, name);
        if (!controller) throw new Error(`Course component is not ready: ${tag}`);
        // noInput also describes word-bank blanks: their native control is a
        // focusable span, not a text input. Static examples still stay excluded.
        if ((controller.noInput || element.hasAttribute('noinput'))
            && !(tag === 'et-blank' && optionBlankControls(element))) continue;
        let text = '';
        // Self-assessment has no reference answer. Require explicit selections
        // from the answer provider, rather than inventing mastery claims.
        if (tag === 'et-checking') {
            if (!visible(element)) continue;
            if (Array.isArray(controller.info) && controller.info.length
                && typeof controller.isChosenX === 'function' && typeof controller.isChosenY === 'function') {
                const selections = controller.info.map((_: unknown, i: number) =>
                    controller.isChosenX(i) !== controller.isChosenY(i) ? (controller.isChosenX(i) ? 'yes' : 'no') : '');
                if (selections.every(Boolean)) text = selections.join(',');
            }
        }
        if (tag === 'et-blank') text = String(controller.key?.[0] || '');
        else if (tag === 'et-select') text = String(controller.key ?? '');
        else if (tag === 'et-tof') text = String(controller.key?.[0] || '');
        else if (tag === 'et-choice' || tag === 'et-sort') text = (controller.key || []).map((n: number) => n + 1).join(',');
        else if (tag === 'et-matching') text = (controller.keys || []).flatMap((values: number[], a: number) => values.map(b => `${a + 1}-${b + 1}`)).join(',');
        let example = '';
        text = meaningfulEtAnswer(text);
        if (tag === 'et-blank') {
            const judgment = correctionJudgment(element);
            if (judgment === 't' && !text.trim()) continue;
            if (judgment === 'f' && controller.key?.length === 1) {
                const reference = element.querySelector('.key');
                if (reference?.querySelector('del')) {
                    const corrected = reference.cloneNode(true) as Element;
                    corrected.querySelectorAll('del,script,style').forEach(node => node.remove());
                    text = corrected.textContent?.replace(/\s+/g, ' ').trim() || text;
                }
            }
            if (!text.trim()) { example = meaningfulEtAnswer(adjacentPublisherExample(element)); text = example; }
        }
        answers.push({ element, text, index: answers.length + 1, type: tag === 'et-blank' && element.querySelector('textarea') ? 'et-textarea' : tag, answerSource: example ? 'publisher-example' : undefined, matchingKey: tag === 'et-matching' ? text : undefined, needsAnswer: !text.trim() });
    }
    return answers;
}

/** A noprogress "Your idea" blank is optional when its enclosing option is not selected. */
export function unusedChoiceBlank(answer: Answer, answers: Answer[]): boolean {
    if (!['et-blank', 'et-textarea'].includes(answer.type) || answer.text?.trim()
        || !answer.element.hasAttribute('noprogress')) return false;
    const element = answer.element;
    const choice = element.closest('et-choice');
    const row = element.closest('li');
    if (!choice || !row || row.closest('et-choice') !== choice) return false;
    const blanks = row.querySelectorAll('et-blank');
    if (blanks.length !== 1 || blanks[0] !== element) return false;
    const rows = Array.from(choice.querySelectorAll('li')).filter(item => item.closest('et-choice') === choice);
    const index = rows.indexOf(row);
    const parents = answers.filter(item => item.type === 'et-choice' && item.element === choice);
    if (index < 0 || parents.length !== 1 || !parents[0].text?.trim()) return false;
    const values = parents[0].text.trim().split(',').map(value => {
        const token = value.trim();
        return /^\d+$/.test(token) ? Number(token) - 1 : /^[a-z]$/i.test(token) ? token.toUpperCase().charCodeAt(0) - 65 : NaN;
    });
    return values.every(value => Number.isInteger(value) && value >= 0 && value < rows.length)
        && new Set(values).size === values.length && !values.includes(index);
}

/** Optional correction box paired with exactly one True/False statement. */
function correctionJudgment(element: HTMLElement): string | undefined {
    if (!['block', 'notscored'].every(name => element.hasAttribute(name))) return;
    if (!element.hasAttribute('noprogress')) {
        const item = element.closest('et-item');
        const directions = item ? Array.from(item.querySelectorAll('et-direction'))
            .filter(direction => direction.closest('et-item') === item) : [];
        if (directions.length !== 1 || !/\bcorrect\s+(?:the\s+)?false\s+(?:sentences|statements)\b/i
            .test(directions[0].textContent || '')) return;
    }
    const row = element.closest('li');
    const judgments = row?.querySelectorAll<HTMLElement>('et-tof');
    const blanks = row?.querySelectorAll('et-blank');
    if (judgments?.length !== 1 || blanks?.length !== 1 || blanks[0] !== element) return;
    const key = angularController(judgments[0], 'etTof')?.key;
    return Array.isArray(key) && key.length === 1 ? String(key[0]).trim().toLowerCase() : undefined;
}

/** Only bind the option bank inside this question group, never another exercise. */
export function optionBlankControls(element: HTMLElement) {
    const target = element.querySelector<HTMLElement>('span.blank[ng-bind="blank.value"][tabindex]');
    const item = element.closest('et-item');
    if (!target || !visible(target) || !item) return null;
    const banks = Array.from(item.querySelectorAll<HTMLElement>('et-options')).filter(bank => {
        if (inAnswerOverlay(bank)) return false;
        if (visible(bank)) return true;
        const controller = angularController(bank, 'etOptions');
        return (bank.classList?.contains('hidden') || bank.hasAttribute?.('hidden'))
            && typeof controller?.pickerVisible === 'boolean'
            && typeof controller.closePicker === 'function' && typeof controller.toggle === 'function';
    });
    if (banks.length !== 1) return null;
    const allOptions = Array.from(banks[0].querySelectorAll<HTMLElement>('[option][ng-click]')).filter(option => !inAnswerOverlay(option));
    const visibleOptions = allOptions.filter(visible);
    const popup = !visible(banks[0]) || allOptions.length > 0 && visibleOptions.length === 0;
    if (popup) {
        const controller = angularController(banks[0], 'etOptions');
        if (typeof controller?.pickerVisible !== 'boolean' || typeof controller.closePicker !== 'function'
            || typeof controller.toggle !== 'function') return null;
    }
    const options = popup ? allOptions : visibleOptions;
    return options.length ? { target, bank: banks[0], options, popup } : null;
}

function parseAnswer(element: HTMLElement) {
    if (inAnswerOverlay(element)) return;
    let tag = element.tagName.toLowerCase() as AnswerType;
    let answerText = "";
    switch (tag) {
        case "et-tof":
            answerText = element.getAttribute("key") as string;

            break;

        case "et-blank":
            if (element.hasAttribute('noinput')) return;
            if (isRepeat(element)) return;
            answerText = element.textContent!.split("|")[0];
            if (element.hasAttribute("block")) tag = "et-textarea";

            break;

        case "et-select":
            answerText = element.getAttribute("key") as string;
            try {
                //todo 这是哪个类型的题的故障处理？
                if (!answerText.length)
                    answerText = element.firstElementChild!.textContent as string;
            } catch (error) {
                answerText = "Answers will vary.";
            }

            break;

        case "et-choice":
            if (isRepeat(element)) return;
            answerText = element.getAttribute("key") as string;

            break;

        case "et-matching":
            if (isRepeat(element)) return;
            answerText = element
                .getAttribute("key")!
                .split(",")
                .join("\n\t<br/>");

            break;

        case "et-reference":
            if (!store.userSettings.showReference) return;
            answerText = element.innerHTML;
            // content.style.whiteSpace = "normal";

            break;

        case "et-sort":
            answerText = element.getAttribute("key") as string;

            break;
    }
    return {
        text: tag === 'et-reference' ? answerText : meaningfulEtAnswer(answerText || ''),
        type: tag,
        element: element,
    };
}

/** The desktop course renderer removes mobile-only branches before compiling controls. */
export function isRepeat(answerNode: HTMLElement) {
    return answerNode.closest('et-mobile-only') !== null;
}

/** Known helper overlays can contain copies of native tags without native controllers. */
function inAnswerOverlay(element: HTMLElement) {
    return !!element.closest?.(ANSWER_OVERLAYS);
}
