import { store } from '@src/store';
import { sleep } from '@src/utils';
import type { Answer } from '../main';
import { angularController, digest, writeControl, visible, pageWindow, ANSWER_OVERLAYS } from '../controls';
import { isRepeat, optionBlankControls, unusedChoiceBlank } from './parser';

const inOverlay = (element: HTMLElement) => !!element.closest?.(ANSWER_OVERLAYS);

export function questionFor(answer: Answer): HTMLElement {
    if (inOverlay(answer.element)) throw new Error('Answer control belongs to a helper overlay');
    if (answer.element.isConnected && answer.element.ownerDocument === document) return answer.element;
    const tag = answer.sourceTag || (answer.type === 'et-textarea' ? 'et-blank' : answer.type);
    const all = Array.from(document.querySelectorAll<HTMLElement>(tag))
        .filter(e => !inOverlay(e))
        .filter(e => !e.hasAttribute('noinput') || (tag === 'et-blank' && optionBlankControls(e)));
    // Prefer a publisher-supplied identity. Position is only a checked fallback.
    if (answer.element.id) {
        const identified = all.filter(e => e.id === answer.element.id);
        if (identified.length === 1) return identified[0];
    }
    const sourceIndex = answer.element.getAttribute('et-index');
    if (sourceIndex) {
        const identified = all.filter(e => e.getAttribute('et-index') === sourceIndex);
        if (identified.length === 1) return identified[0];
    }
    const canonical = all.filter(e => !isRepeat(e));
    const candidates = canonical.length === answer.sourceCount ? canonical : all;
    if (candidates.length !== answer.sourceCount)
        throw new Error(`Question mapping mismatch for ${tag}: expected ${answer.sourceCount}, got ${candidates.length}`);
    const element = candidates[answer.sourceOrder];
    if (!element) throw new Error(`Missing ${tag} question ${answer.sourceOrder}`);
    return element;
}

async function matchLines(element: HTMLElement, key: string, signal?: AbortSignal) {
    const pairs = key.split(',').map(pair => pair.trim().split('-').map(n => Number(n) - 1));
    const deadline = Date.now() + 5000;
    while (!element.querySelector('circle[data-circle="A"]') && Date.now() < deadline) await sleep(100);
    // Use the component's drag handlers. Drawing SVG lines alone never updates learner_response.
    for (const [a, b] of pairs) {
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (!Number.isInteger(a) || !Number.isInteger(b)) throw new Error('Invalid matching key');
        const from = element.querySelector(`circle[data-circle="A"][data-index="${a}"]`);
        const to = element.querySelector(`circle[data-circle="B"][data-index="${b}"]`);
        if (!from || !to) throw new Error('Matching endpoints not ready');
        const p = from.getBoundingClientRect(), q = to.getBoundingClientRect();
        from.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: p.x + p.width / 2 || 1, clientY: p.y + p.height / 2 || 1 }));
        to.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: q.x + q.width / 2 || 1, clientY: q.y + q.height / 2 || 1 }));
    }
    digest();
    const controller = angularController(element, 'etMatching');
    if (!controller || pairs.some(([a, b]) => !controller.answers[a]?.includes(b)))
        throw new Error('Matching model did not accept the connections');
}

export async function solveEt(answers: Answer[], signal?: AbortSignal) {
    answers = answers.filter(answer => !unusedChoiceBlank(answer, answers));
    const unresolved: Answer[] = [];
    for (const answer of answers) {
        await sleep(store.userSettings.solveInterval);
        if (signal?.aborted) throw new Error('Exercise run cancelled');
        if (answer.type === 'et-reference') continue;
        if (answer.unified && !answer.readyToWrite()) { answer.changed = true; unresolved.push(answer); continue; }
        const element = questionFor(answer);
        const text = answer.text?.trim();
        if (!text) { unresolved.push(answer); continue; }
        if (answer.type === 'et-blank' || answer.type === 'et-textarea') {
            const input = element.querySelector<HTMLElement>('textarea[ng-model],input[ng-model],[contenteditable][ng-model]');
            if (input) {
                await writeControl(input, text, signal);
                if (input.hasAttribute('contenteditable')) {
                    // ET measures inline blank overflow on keyup, separately from ngModel.
                    // Let its own handler enable wrapping; no Enter/submission event is sent.
                    input.dispatchEvent(new Event('keyup', { bubbles: true }));
                    digest();
                }
            }
            else {
                const binding = optionBlankControls(element);
                const controller = angularController(element, 'etBlank');
                const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
                const matches = binding?.options.filter(option => normalize(option.textContent || '') === normalize(text)) || [];
                if (!binding || !controller || matches.length !== 1)
                    throw new Error('Word-bank answer control is missing or ambiguous');
                if (normalize(String(controller.value || '')) === normalize(text)
                    && normalize(binding.target.textContent || '') === normalize(text)) continue;
                binding.target.focus();
                binding.target.click();
                digest();
                const bank = angularController(binding.bank, 'etOptions');
                if (!element.id || !bank || bank.currentFocus !== element.id)
                    throw new Error('Word bank did not focus the intended blank');
                if (signal?.aborted) throw new Error('Exercise run cancelled');
                let option = matches[0];
                if (binding.popup) {
                    const pickers = Array.from(document.querySelectorAll<HTMLElement>('.optionsPicker')).filter(element => !inOverlay(element) && visible(element));
                    if (!bank.pickerVisible || pickers.length !== 1)
                        throw new Error('Word-bank picker is missing or ambiguous');
                    const options = Array.from(pickers[0].querySelectorAll<HTMLElement>('[option][ng-click]')).filter(element => !inOverlay(element) && visible(element));
                    const signature = (items: HTMLElement[]) => JSON.stringify(items.map(item => normalize(item.textContent || '')));
                    if (signature(options) !== signature(binding.options))
                        throw new Error('Word-bank picker does not match the intended question');
                    const candidates = options.filter(item => normalize(item.textContent || '') === normalize(text));
                    if (candidates.length !== 1) throw new Error('Word-bank picker answer is ambiguous');
                    option = candidates[0];
                }
                option.click();
                digest();
                if (normalize(String(controller.value || '')) !== normalize(text)
                    || normalize(binding.target.textContent || '') !== normalize(text))
                    throw new Error('Word-bank model did not accept the answer');
            }
        } else if (answer.type === 'et-checking') {
            const controller = angularController(element, 'etChecking');
            const choices = text.toLowerCase().split(',').map(value => value.trim());
            if (!controller || !Array.isArray(controller.info) || !controller.info.length
                || choices.length !== controller.info.length || choices.some(value => !['yes', 'no'].includes(value))
                || typeof controller.isChosenX !== 'function' || typeof controller.isChosenY !== 'function')
                throw new Error('Self-assessment requires one explicit yes/no choice per row');
            const yes = Array.from(element.querySelectorAll<HTMLElement>('[ng-click="checking.select(\'x\'+$index,\'x\',$index,true)"]')).filter(visible);
            const no = Array.from(element.querySelectorAll<HTMLElement>('[ng-click="checking.select(\'y\'+$index,\'y\',$index,true)"]')).filter(visible);
            if (yes.length !== choices.length || no.length !== choices.length)
                throw new Error('Self-assessment row mapping is missing or ambiguous');
            for (let index = 0; index < choices.length; index++) {
                if (signal?.aborted) throw new Error('Exercise run cancelled');
                const positive = choices[index] === 'yes';
                const chosen = () => positive ? controller.isChosenX(index) : controller.isChosenY(index);
                const opposite = () => positive ? controller.isChosenY(index) : controller.isChosenX(index);
                const control = positive ? yes[index] : no[index];
                if (!chosen()) { control.click(); digest(); }
                if (!chosen() || opposite() || !control.classList.contains('chosen'))
                    throw new Error('Self-assessment model did not accept the choice');
            }
        } else if (answer.type === 'et-select') {
            const input = element.querySelector<HTMLSelectElement>('select');
            if (!input) throw new Error('Select control missing');
            const value = text.startsWith('choice') ? text : `choice${text}`;
            if (!Array.from(input.options).some(o => o.value === value)) throw new Error('Select answer not found');
            await writeControl(input, value, signal);
        } else if (answer.type === 'et-tof') {
            const controller = angularController(element, 'etTof');
            if (!controller || !/^[tf]$/i.test(text)) throw new Error('Unsupported true/false answer');
            const choose = controller.chose || controller.choose;
            if (typeof choose !== 'function') throw new Error('True/false selection method missing');
            choose.call(controller, text.toLowerCase());
            digest();
            if (controller.value?.[0] !== text.toLowerCase()) throw new Error('True/false model did not accept answer');
        } else if (answer.type === 'et-choice') {
            const wanted = text.split(',').map(s => {
                const token = s.trim();
                return /^[1-9]\d*$/.test(token) ? Number(token) - 1 : /^[a-z]$/i.test(token) ? token.toUpperCase().charCodeAt(0) - 65 : NaN;
            });
            const controller = angularController(element, 'etChoice');
            const count = Array.from(element.querySelectorAll<HTMLElement>('li')).filter(option => !inOverlay(option)).length
                || Array.from(element.querySelectorAll<HTMLElement>('.wrapper > span')).filter(option => !inOverlay(option)).length;
            if (!controller || !Array.isArray(controller.value) || typeof controller.select !== 'function' || typeof controller.isChosen !== 'function'
                || wanted.some(n => !Number.isInteger(n) || n < 0 || n >= count) || new Set(wanted).size !== wanted.length
                || controller.multiple !== true && wanted.length !== 1) throw new Error('Choice answer is invalid or out of range');
            for (const n of [...controller.value]) if (!wanted.includes(n)) controller.select(n);
            for (const n of wanted) if (!controller.isChosen(n)) controller.select(n);
            digest();
            if (controller.value.length !== wanted.length || wanted.some(n => !controller.value.includes(n) || !controller.isChosen(n)))
                throw new Error('Choice model did not accept the answer');
        } else if (answer.type === 'et-matching') {
            await matchLines(element, answer.matchingKey || answer.element.getAttribute('key') || '', signal);
        } else if (answer.type === 'et-sort') {
            const controller = angularController(element, 'etSort');
            const wanted = text.split(',').map(n => /^\d+$/.test(n.trim()) ? Number(n.trim()) - 1 : NaN);
            const items = Array.from(element.querySelectorAll<HTMLElement>('et-sort-item'));
            if (!controller || !items.length || wanted.length !== items.length
                || new Set(wanted).size !== items.length
                || wanted.some(n => !Number.isInteger(n) || n < 0 || n >= items.length))
                throw new Error('Invalid sorting answer');
            // Publisher versions use either .wrapper or an inner .sort-wrapper.
            // Retain the actual common parent so the native widget keeps its items.
            const wrapper = items[0].parentElement;
            const identities = items.map(item => item.getAttribute('index'));
            if (!wrapper || !element.contains(wrapper) || !wrapper.matches('.wrapper, .sort-wrapper')
                || items.some(item => item.parentElement !== wrapper)
                || identities.some(id => id === null || !/^\d+$/.test(id) || Number(id) >= items.length)
                || new Set(identities.map(Number)).size !== items.length)
                throw new Error('Sorting item identity mismatch');
            const jquery = (pageWindow as any).jQuery;
            if (typeof jquery?.fn?.sortable !== 'function') throw new Error('Native sortable unavailable');
            const sortable = jquery(wrapper);
            const instance = sortable.sortable('instance');
            const update = instance && sortable.sortable('option', 'update');
            if (typeof update !== 'function') throw new Error('Native sorting update callback unavailable');
            const byIndex = new Map(items.map(item => [Number(item.getAttribute('index')), item]));
            for (const n of wanted) wrapper.appendChild(byIndex.get(n)!);
            // Use the publisher's update handler to synchronize model and response.
            update.call(wrapper, jquery.Event('sortupdate'), { item: jquery(byIndex.get(wanted[0])) });
            sortable.sortable('refresh');
            if (!Array.isArray(controller.value) || controller.value.join(',') !== wanted.join(',')
                || Array.from(wrapper.querySelectorAll('et-sort-item')).map(e => e.getAttribute('index')).join(',') !== wanted.join(','))
                throw new Error('Sorting model did not accept the answer');
        } else {
            unresolved.push(answer);
        }
    }
    return { filled: answers.filter(a => a.type !== 'et-reference').length - unresolved.length, unresolved };
}
