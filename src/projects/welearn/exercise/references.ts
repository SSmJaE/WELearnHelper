import type { Answer } from './main';
import type { CourseReference } from './automation';
import { angularController, ANSWER_OVERLAYS } from './controls';
import { ordinaryQuestion, ordinaryReference, referenceRoute } from './reference-contract';

const material = 'et-material,et-passage,.material,.passage,.reading-text,[data-itemtype="material"],[data-itemtype="passage"]';
const materialScope = 'et-item,et-tab,.question,.normal_choice,article,section,[data-controltype="group"],itemBody,.pattern';
const fields = 'et-blank,et-choice,et-select,et-tof,et-checking,et-sort,et-matching,[data-itemtype="options"],[responseIdentifier],input[data-solution]';
const excluded = ANSWER_OVERLAYS + ',script,style,template,button,output,input,textarea,select,[contenteditable],[ng-model],'
    + 'et-my-words,et-reference,et-options,et-direction,.controls,.key,[visible-on-key],.cmdbox,[data-itemtype="result"],'
    + '[data-controltype="submitinfo"],.feedback,.result,.user-answer,.learner-answer,.my_writing_content,[data-user-answer],'
    + '.student-name,.username,[data-user-id],[data-student-id],.self_assessment,.video-js,.audio_play_box,'
    + '[ng-bind],[ng-bind-html],.answer,.response,.my-answer,.user_answer,.student-answer,.learner-response,[data-itemtype="answer"]';
const normalize = (s: string | null) => (s || '').replace(/\s+/g, ' ').trim();

// Never flatten a response control into the prompt. In particular, ET renders
// selected values and correction keys as ordinary text nodes inside the widget.
function staticText(root: Element, omit = '') {
    const copy = root.cloneNode(true) as Element;
    if (omit) copy.querySelectorAll(omit).forEach(node => node.remove());
    copy.querySelectorAll('et-blank,et-select,input[data-solution],textEntryInteraction').forEach(node =>
        node.replaceWith(copy.ownerDocument.createTextNode(' ___ ')));
    copy.querySelectorAll(excluded + ',' + fields).forEach(node => node.remove());
    copy.querySelectorAll('p,div,br,li,tr,td,th').forEach(node => node.append(copy.ownerDocument.createTextNode(' ')));
    return normalize(copy.textContent);
}

function prompt(control: Element) {
    const group = control.closest('et-item,.question,.normal_choice,article,section,[data-controltype="group"]');
    const scope = group || control.parentElement;
    if (!scope || scope.matches('body,html') || control.closest(material)) return;
    let row = control.parentElement;
    while (row && scope.contains(row)) {
        const siblings = Array.from(row.querySelectorAll(fields)).filter(e => !control.contains(e) && !e.closest(ANSWER_OVERLAYS));
        if (siblings.length) return;
        const context = staticText(row, material);
        if (/\p{L}/u.test(context)) return context;
        if (row === scope) break;
        row = row.parentElement;
    }
}

function sharedText(control: Element) {
    // Only explicit material within this question/group or directly shared by
    // its enclosing article. Never collect the page, neighboring rows or tabs.
    for (let scope = control.parentElement; scope; scope = scope.parentElement) {
        if (!scope.matches(materialScope)) continue;
        const nodes = Array.from(scope.querySelectorAll(material)).filter(node =>
            !node.closest(ANSWER_OVERLAYS) && !node.parentElement?.closest(material)
            && node.parentElement?.closest(materialScope) === scope);
        if (nodes.length) {
            const texts = nodes.map(node => node.matches(excluded) || node.querySelector(fields) ? '' : staticText(node));
            return texts.every(Boolean) ? texts.join('\n') : '';
        }
        if (scope.matches('article,section,et-tab,itemBody,.pattern')) break;
    }
}

function etChoice(element: Element, source: Element, query: boolean) {
    const rows = (selector: string) => Array.from(element.querySelectorAll(selector))
        .filter(node => node.closest('et-choice') === element && !node.closest(ANSWER_OVERLAYS));
    let nodes = rows('li');
    if (!nodes.length) nodes = rows('.wrapper > span');
    if (nodes.some(node => node.parentElement !== nodes[0].parentElement || node.querySelector(fields) || node.matches(excluded))) return;
    const options = nodes.map(node => staticText(node));
    if (query) return { options, answer: '' };
    const controller = angularController(element, 'etChoice');
    let positions: number[];
    if (controller) {
        if (!Array.isArray(controller.key) || controller.key.some((n: unknown) => !Number.isInteger(n))
            || controller.multiple !== true && controller.key.length !== 1) return;
        positions = controller.key.map((n: number) => n + 1);
    } else {
        const key = source.getAttribute('key');
        if (!key) return;
        positions = key.split(',').map(s => s.trim()).map(s => /^[a-z]$/i.test(s)
            ? s.toUpperCase().charCodeAt(0) - 64 : /^[1-9]\d*$/.test(s) ? Number(s) : NaN);
        if (source !== element) {
            const original = Array.from(source.querySelectorAll('li,.wrapper > span')).map(node => staticText(node));
            if (JSON.stringify(original) !== JSON.stringify(options)) return;
        }
    }
    return { options, answer: positions.sort((a, b) => a - b).join(',') };
}

function etSelect(element: Element, source: Element, query: boolean) {
    const selects = element.querySelectorAll('select');
    if (selects.length !== 1 || selects[0].multiple) return;
    const nodes = Array.from(selects[0].options).filter(o => o.value !== '' && o.value !== '?');
    const values = nodes.map(o => o.value);
    if (nodes.some(o => o.disabled || !/^choice\d+$/.test(o.value)) || new Set(values).size !== values.length) return;
    const options = nodes.map(o => normalize(o.label));
    if (query) return { options, answer: '' };
    const controller = angularController(element, 'etSelect');
    const raw = controller ? controller.key : source.getAttribute('key');
    if (typeof raw !== 'string' && typeof raw !== 'number') return;
    const key = String(raw);
    if (!/^(?:choice)?\d+$/.test(key)) return;
    const index = values.indexOf(key.startsWith('choice') ? key : 'choice' + key);
    if (index < 0) return;
    if (!controller && source !== element) {
        const original = Array.from(source.querySelectorAll('option')).filter(o => o.value !== '' && o.value !== '?');
        if (original.length !== nodes.length || new Set(original.map(o => o.value)).size !== nodes.length
            || original.some(o => options[values.indexOf(o.value)] !== normalize(o.label))) return;
    }
    return { options, answer: String(index + 1) };
}

function nativeParts(a: Answer, kind: string, query = false) {
    const element = a.element;
    if (kind === 'MANIFEST') {
        const interaction: Element = a.manifestInteraction;
        if (!interaction || (!query && !a.text?.trim())) return;
        const root = (interaction.closest('.question') || interaction).cloneNode(true) as Element;
        if (a.type !== 'blank') {
            const targets = root.querySelectorAll('[responseIdentifier]');
            if (targets.length > 1) return;
            targets[0]?.removeAttribute('responseIdentifier');
        }
        const context = staticText(root, material + ',simpleChoice,judgeChoice,inlineChoice');
        const parts = { context, context_text: sharedText(interaction), answer: a.text };
        if (a.type === 'blank') return parts;
        const entries: { element: HTMLInputElement; text: string; id: string }[] = a.manifestOptions;
        if (!entries || entries.some(o => !o.id) || new Set(entries.map(o => o.id)).size !== entries.length) return;
        // The manifest lists identifiers in declaration order. The rendered
        // radio/checkbox order can differ, even with a fully valid binding.
        const options = [...entries].sort((a, b) => a.element.compareDocumentPosition(b.element) & 4 ? -1 : 1).map(o => o.text);
        if (query) return { ...parts, options };
        const selected = a.type === 'manifest-multiple' ? a.text.split('、') : [a.text];
        return { ...parts, options, answer: options.filter(o => selected.includes(o)).join('、') };
    }
    let control: Element = element;
    let parts: { options?: string[]; answer: string } | undefined;
    if (kind === 'ET') {
        const source: Element = a.etSource || element;
        if (a.type === 'et-choice') parts = etChoice(element, source, query);
        else if (a.type === 'et-select') parts = etSelect(element, source, query);
        else if (a.type === 'et-blank' || a.type === 'et-tof') {
            if ((!query && (!a.text?.trim() || a.needsAnswer)) || element.closest('et-choice,[notscored],[noprogress]')) return;
            parts = { answer: query ? '' : a.text.trim() };
        }
    } else if (kind === 'DATA_SOLUTION') {
        if (a.type === 'choice') {
            const list = element.closest('[data-itemtype="options"]');
            if (!list || element.parentElement !== list || list.querySelectorAll('[data-solution]').length !== 1) return;
            const nodes = Array.from(list.children);
            if (nodes.some(node => !node.matches('li') || node.matches(excluded) || node.querySelector(fields))) return;
            const options = nodes.map(node => staticText(node));
            parts = { options, answer: options[nodes.indexOf(element)] };
            control = list;
        } else if (a.type === 'blank' && element.matches('input[data-solution]:not([type=hidden])')) {
            parts = { answer: element.getAttribute('data-solution')!.trim() };
        }
    }
    if (!parts) return;
    const context = prompt(control);
    if (context) return { ...parts, context, context_text: sharedText(control) };
}

function eligible(a: Answer) {
    return !a.unsupported && !a.answerSource && !a.unified && a.element?.closest && !a.element.closest(ANSWER_OVERLAYS
        + ',.self_assessment,et-checking,[contenteditable],[data-controltype="writing"],[data-controltype="test"],.exam,.quiz,'
        + '.assessment,.test,.paper,[data-testid],[data-test-id],[data-exam-id],[data-sheet-id],[data-user-id],[data-student-id]');
}

export function lookupQuestion(a: Answer, page: string) {
    const kind = a.type.startsWith('et-') ? 'ET' : a.manifestInteraction ? 'MANIFEST' : 'DATA_SOLUTION';
    if (!eligible(a)) return;
    let courseUrl: string;
    try { courseUrl = referenceRoute(page); } catch { return; }
    const parts = nativeParts(a, kind, true);
    if (!parts) return;
    const { answer: _unused, ...content } = parts;
    const id = a.element.id || a.type + ':' + a.index;
    const q = ordinaryQuestion(kind, { id, type: a.type, courseUrl, ...content });
    // The frame bridge verifies the exact live page before the server normalizes it.
    if (q) return { ...q, courseUrl: page };
}

export function courseReferences(answers: Answer[], kind: string, page: string): CourseReference[] {
    let courseUrl: string;
    try { courseUrl = referenceRoute(page); } catch { return []; }
    const records: CourseReference[] = [];
    for (const a of answers) {
        if (!eligible(a)) continue;
        const parts = nativeParts(a, kind);
        if (!parts) continue;
        const { answer, ...content } = parts;
        const id = a.element.id || a.type + ':' + a.index;
        const record = ordinaryReference({ kind, answer, question: { id, type: a.type, courseUrl, ...content } });
        if (record) records.push(record);
    }
    return records;
}
