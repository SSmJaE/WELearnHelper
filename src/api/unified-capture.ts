import { angularController, ANSWER_OVERLAYS } from '@src/projects/welearn/exercise/controls';
import type { NativeComponent, UnifiedComponent } from './unified-practice';

export interface StructureNode {
    path: string;
    tag: string;
    interaction: string;
    role: string;
    control: string;
    option_count: number;
}

export interface StructureSnapshot {
    version: 1;
    nodes: StructureNode[];
}

export interface StructureChange {
    kind: 'snapshot' | 'added' | 'removed' | 'replaced' | 'changed';
    path: string;
    before?: StructureNode;
    after?: StructureNode;
}

export interface StructureTrace {
    version: 1;
    step: number;
    changes: StructureChange[];
}

// The reader cannot run server-supplied code or follow URLs. It only serializes
// existing course controls, publisher keys and the structure around them.
const et = 'et-blank,et-select,et-choice,et-tof,et-textarea,et-sort,et-checking,et-matching';
const choices = '[data-controltype="choice"],[data-itemtype="options"]';
const excluded = ANSWER_OVERLAYS + ',[hidden],[aria-hidden="true"],script,style,noscript,svg,math,template,object,iframe,embed,canvas,video,audio,link,meta,base,button,nav,header,footer,aside,[contenteditable],[visible-on-key],.visible-box,.answer,.response,.answers,.user-answer,.user_answer,.student-answer,.learner-response,.feedback,.result,.my_writing_content,.self_assessment,[data-itemtype="result"],[data-itemtype="answer"],[data-user-answer],.user-info,.student-name,.username,.profile,.comment,.annotation,[class*="answers_"]';
const validId = /^[-a-zA-Z0-9_.:]{1,128}$/;
const privateText = /[\w.+-]@[\w.-]|(?:https?|file|javascript):|(?:cookie|authorization|sessionid|access[_-]?token|userid|studentid|password|my answer|your answer|姓名|学号|密码|我的答案|你的答案|用户姓名|用户名|个人作答)\s*[:=：]|\b\d{11,}\b/i;
const input = 'input,textarea,select';
const candidates = [input, et, choices, '[contenteditable="true"]', '[role="textbox"]', '[role="listbox"]'].join(',');
const hidden = (el: Element) => el.closest(excluded) || el.matches('input[type="hidden"],input[type="password"],input[type="email"],input[type="tel"],input[type="file"],input[type="button"],input[type="submit"],input[type="reset"],input[type="image"]');
const compact = (s: string) => s.replace(/\s+/g, ' ').trim();
const escapeMarkup = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const blank = (value: string) => privateText.test(value) ? '' : value;
const attr = (name: string, value: string) => ' ' + name + '="' + escapeMarkup(value) + '"';

function eligible(node: HTMLElement) {
    if (hidden(node) || node.closest('[inert]')) return false;
    if (node.parentElement?.closest(et + ',[data-controltype="choice"]')) return false;
    if (node.matches('[data-itemtype="options"]') && node.parentElement?.closest('[data-controltype]')) return false;
    if (node.ownerDocument.defaultView) {
        for (let el: HTMLElement | null = node; el; el = el.parentElement) {
            const style = node.ownerDocument.defaultView.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') return false;
        }
    }
    return true;
}

function labels(el: HTMLElement, group: HTMLElement[]) {
    const fields = el.matches('input[type="radio"],input[type="checkbox"]') ? group.map(control =>
        Array.from((control as HTMLInputElement).labels || []).map(label => label.textContent || '').join(' ')) :
        Array.from(el.querySelectorAll('option,li,et-option')).map(o => o.getAttribute('label') || o.textContent || '');
    return fields.map(value => compact(blank(value)));
}

export function collectNativeComponents(root: ParentNode = document): NativeComponent[] {
    const groups: HTMLElement[][] = [];
    const names = new Map<string, HTMLElement[]>();
    for (const field of Array.from(root.querySelectorAll<HTMLElement>(candidates))) {
        if (!eligible(field)) continue;
        const name = field.getAttribute('name');
        if (name && field.matches('input[type="radio"],input[type="checkbox"]')) {
            const key = (field as HTMLInputElement).type + '/' + name;
            if (!names.has(key)) {
                const group: HTMLElement[] = [];
                names.set(key, group);
                groups.push(group);
            }
            names.get(key)!.push(field);
        } else groups.push([field]);
    }
    if (groups.length > 250) throw new Error('Too many course controls');
    return groups.map((elements,i) => {
        const element = elements[0];
        const kind = element.localName.startsWith('et-') ? element.localName :
            element.matches(choices) ? 'choice' : element.getAttribute('type') || element.localName;
        return {control: 'u' + i.toString(36), key: '', element, elements, kind, options: labels(element, elements)};
    });
}

const publicTypes = new Set(('text textbox searchbox textarea group listbox combobox radiogroup radio checkbox ' +
    'button slider switch tab dialog option menu region select choice options blank matching sort truefalse ' +
    'et-blank et-select et-choice et-tof et-textarea et-sort et-checking et-matching').split(' '));
function structureNode(element: Element, path: string, controls: Map<Element, string>): StructureNode {
    const tag = element.localName.toLowerCase();
    const type = element.getAttribute('type') || '';
    const role = element.getAttribute('role') || '';
    const interaction = tag.startsWith('et-') ? tag : type || role ||
        (element.matches('[data-controltype]') ? element.getAttribute('data-controltype') || '' :
            element.matches('[data-itemtype]') ? element.getAttribute('data-itemtype') || '' : '');
    const option_count = Math.min(250, element.querySelectorAll('option,li,et-option,[role="option"]').length);
    return {
        path,
        tag: /^[a-z][a-z0-9-]{0,47}$/.test(tag) && !privateText.test(tag) ? tag : 'unknown',
        interaction: publicTypes.has(interaction) ? interaction : '',
        role: publicTypes.has(role) ? role : '',
        control: controls.get(element) || '',
        option_count,
    };
}

/** Export only bounded structure metadata. No text, values, ids or selections leave the page. */
export function exportStructure(root: ParentNode = document, fields: NativeComponent[] = collectNativeComponents(root)): StructureSnapshot {
    const controls = new Map<Element, string>(fields.map(field => [field.element, field.control]));
    const nodes: StructureNode[] = [];
    const body = root instanceof Document ? root.body : root;
    const visit = (element: Element, path: string, depth: number) => {
        if (nodes.length >= 400 || depth > 48 || path.length > 128 || hidden(element) || element.hasAttribute('inert')) return;
        const relevant = element.matches('input,textarea,select,[data-controltype],[data-itemtype],[role]') ||
            element.localName.includes('-') || controls.has(element);
        if (relevant) nodes.push(structureNode(element, path, controls));
        let index = 0;
        for (const child of Array.from(element.children)) visit(child, path + '.' + index++, depth + 1);
    };
    let index = 0;
    for (const child of Array.from(body?.children || [])) visit(child, String(index++), 0);
    return {version: 1, nodes};
}

export function hasUnknownComponent(root: ParentNode = document): boolean {
    return Array.from(root.querySelectorAll<HTMLElement>('*')).some(element =>
        element.localName.includes('-') && !hidden(element) && !element.closest('et-blank,et-select,et-choice,et-tof,et-textarea,et-sort,et-checking,et-matching')
    );
}

export function diffStructure(before: StructureSnapshot | undefined, after: StructureSnapshot, step: number): StructureTrace {
    const previous = new Map((before?.nodes || []).map(node => [node.path, node]));
    const current = new Map(after.nodes.map(node => [node.path, node]));
    const changes: StructureChange[] = [];
    const same = (a: StructureNode | undefined, b: StructureNode | undefined) =>
        !!a && !!b && a.tag === b.tag && a.interaction === b.interaction && a.role === b.role &&
        a.control === b.control && a.option_count === b.option_count;
    for (const [path, node] of current) {
        const old = previous.get(path);
        if (!old) changes.push({kind: before ? 'added' : 'snapshot', path, after: node});
        else if (!same(old, node)) changes.push({kind: old.tag === node.tag ? 'changed' : 'replaced', path, before: old, after: node});
    }
    if (before) for (const [path, node] of previous) if (!current.has(path)) changes.push({kind: 'removed', path, before: node});
    return {version: 1, step: Math.max(1, Math.min(100000, step)), changes: changes.slice(0, 256)};
}

export function runtimeReferences(fields: NativeComponent[]): UnifiedComponent[] {
    const output: UnifiedComponent[] = [];
    for (const field of fields) {
        if (!field.kind.startsWith('et-')) continue;
        const controller = angularController(field.element, field.kind.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()));
        if (!controller || !['et-blank','et-choice','et-tof','et-select','et-sort','et-textarea'].includes(field.kind)) continue;
        // Never read the component model, chosen values or learner response.
        const raw = controller.key;
        const numeric = field.kind === 'et-choice' || field.kind === 'et-sort';
        let key: string | string[];
        if (numeric) {
            if (!Array.isArray(raw) || !raw.length || raw.length > 250 || raw.some(k => !Number.isInteger(k) || k < 0 || k >= 250)) continue;
            key = raw.map(k => String(k + 1));
        } else {
            const value = Array.isArray(raw) ? (raw.length === 1 ? raw[0] : null) : raw;
            if (typeof value !== 'string' && typeof value !== 'number') continue;
            key = blank(String(value).trim());
            if (!key || key.length > 24000) continue;
            if (field.kind === 'et-select') {
                const selects = field.element.querySelectorAll('select');
                if (selects.length !== 1 || selects[0].multiple || !/^(?:choice)?\d+$/.test(key)) continue;
                // A numeric ET key denotes choiceN, even when the visible order is shuffled.
                if (!key.startsWith('choice')) key = 'choice' + key;
                const entries = Array.from(selects[0].options).filter(o => o.value === key);
                if (entries.length !== 1 || entries[0].matches(':disabled')) continue;
            }
        }
        output.push({control: field.control, kind: field.kind, key});
    }
    return output;
}

export function serializeCourse(root: ParentNode, fields: NativeComponent[]) {
    const tags = new Map(fields.map(f => [f.element, f.control]));
    const included = new Set(fields.flatMap(f => f.elements));
    let size = 0;
    const emit = (node: Node, depth: number): string => {
        if (++size > 20000 || depth > 62) throw new Error('Oversize course');
        if (node.nodeType === Node.TEXT_NODE) return escapeMarkup(blank(node.nodeValue || ''));
        if (node.nodeType !== Node.ELEMENT_NODE) return '';
        const el = node as HTMLElement;
        if (hidden(el) || el.style?.display === 'none' || el.style?.visibility === 'hidden') return '';
        const tag = el.localName;
        if (!/^[a-z][a-z0-9-]{0,48}$/.test(tag)) return '';
        const children = () => Array.from(el.childNodes).map(child => emit(child, depth+1)).join('');
        if (tag === 'form') return children();
        if (el.matches(input) && !included.has(el) && (!el.closest(et) || tag !== 'select')) return '';
        // Rendered ET fields sometimes echo the user's current selection as text.
        if (el.closest(et) && el.matches('.chosen,.selected,.user-input,.ng-binding:not(li):not(option)')) return '';
        let attributes = tags.has(el) ? attr('data-wl-control', tags.get(el)!) : '';
        for (const {name, value} of Array.from(el.attributes)) {
            if (privateText.test(value)) continue;
            if (name === 'class') {
                const parts = value.split(/\s+/).filter(v => validId.test(v) && !/^(?:ng-|active|chosen|selected|checked|user-|student-)/i.test(v));
                if (parts.length) attributes += attr(name, parts.slice(0,16).join(' '));
            } else if (['id','name','type','for','data-kind','data-itemtype','data-controltype','data-question'].includes(name) && validId.test(value)) {
                attributes += attr(name, value);
            } else if (['multiple','disabled','noprogress','noinput','data-unique-words','data-multiple','data-cloze'].includes(name)) {
                attributes += attr(name, /^(?:true|false|0|1)$/.test(value) ? value : '');
            } else if (name === 'data-solution' && value.length <= 24000 && el.matches('input,textarea,li,select,[data-controltype="choice"]')) {
                attributes += attr(name, value);
            } else if (['label','value'].includes(name) && tag === 'option' && value.length < 1024) attributes += attr(name, value);
        }
        const begin = '<' + tag + attributes + '>';
        if (['input','br','hr','img','source','area','col','wbr','track','param'].includes(tag)) return begin;
        // A custom text box can keep the learner's input directly in a text
        // node, without an input.value or contenteditable attribute.
        const privateBody = el.matches('textarea,et-blank,et-textarea,et-tof,[role="textbox"],[role="searchbox"],[role="combobox"]') ||
            (tag.includes('-') && !tag.startsWith('et-'));
        return begin + (privateBody ? '' : children()) + '</' + tag + '>';
    };
    const body = root instanceof Document ? root.body : root;
    const html = Array.from(body.childNodes).map(node => emit(node, 1)).join('');
    if (html.length > 400000) throw new Error('Oversize course');
    return html;
}

export function sanitizeEtXml(input: string | Document): string {
    if (typeof input === 'string' && (input.length > 400000 || /<!|<\?(?!xml )/i.test(input))) throw new Error('Invalid XML resource');
    const doc = typeof input === 'string' ? new DOMParser().parseFromString(input,'application/xml') : input;
    if (doc.querySelector('parsererror') || doc.doctype) throw new Error('Invalid XML resource');
    let count = 0;
    function visit(node: Node, depth: number): string {
        if (++count > 20000 || depth > 62) throw new Error('Oversize XML');
        if (node.nodeType === 3 || node.nodeType === 4) return escapeMarkup(blank(node.nodeValue || ''));
        if (node.nodeType !== 1) return '';
        const el = node as Element, tag = el.localName.toLowerCase();
        if (!/^(?:assessmentitem|item|response(?:declaration)|correctresponse|value|itembody|p|div|span|br|em|strong|u|li|ul|ol|table|tr|td|prompt|blockquote|(?:choice|judge|inlinechoice|blankchoice|match|textentry|extendedtext)interaction|simplechoice|inlinechoice|judgechoice|textentry|blankchoice|simplematchset|simpleassociablechoice)$/.test(tag)) return '';
        if (tag === 'value' && el.parentElement?.localName.toLowerCase() !== 'correctresponse') return '';
        let attrs = '';
        for (const {name, value} of Array.from(el.attributes)) {
            if (/^(?:identifier|responseidentifier|cardinality|basetype|maxchoices|class)$/i.test(name) && validId.test(value)) attrs += attr(name.toLowerCase(), value);
        }
        return '<' + tag + attrs + '>' + Array.from(el.childNodes).map(n => visit(n,depth+1)).join('') + '</' + tag + '>';
    }
    const root = doc.documentElement;
    const xml = root.localName === 'html' ? '<item>' + Array.from(doc.body.childNodes).map(n => visit(n,1)).join('') + '</item>' : visit(root,1);
    if (!xml || xml.length > 400000) throw new Error('Missing or oversize XML');
    return xml;
}
