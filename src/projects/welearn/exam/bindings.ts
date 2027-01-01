import type { IQuestionWithAnswer } from '@api/welearn';
import { enabled, position, record, cause } from '@api/telemetry';
import type { Result } from '@api/telemetry-events';
import { writeControl, angularController, digest, ANSWER_OVERLAYS } from '../exercise/controls';

export const overlays = ANSWER_OVERLAYS;
const compact = (text: string | null | undefined) => (text || '').replace(/\s+/g, ' ').trim();
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
type Plan = { controls: Control[]; values: string[]; radio?: boolean };

function nativeText(node: Element) {
    const copy = node.cloneNode(true) as Element;
    copy.querySelectorAll(overlays).forEach(child => child.remove());
    return compact(copy.textContent);
}

function inputState(control: Control) {
    return JSON.stringify([control.value, 'checked' in control ? control.checked : null]);
}

/** Only split explicit answer lists; commas and semicolons may belong to an answer. */
function blankValues(answer: string, count: number): string[] {
    let values: unknown;
    if (/^\s*\[\s*"/.test(answer)) {
        try { values = JSON.parse(answer); } catch { throw new Error('填空答案列表格式不完整'); }
    } else if (count > 1 && /^\s*1[.)、]\s*/.test(answer) && /[\r\n]/.test(answer)) {
        const lines = answer.trim().split(/\r?\n/).filter(line => line.trim());
        values = lines.map((line, i) => {
            const match = /^\s*(\d+)[.)、]\s*(.+)$/.exec(line);
            if (!match || Number(match[1]) !== i + 1) throw new Error('填空答案编号不连续');
            return match[2];
        });
    } else values = count === 1 ? [answer] : answer.split('、');
    if (!Array.isArray(values) || values.length !== count || values.some(value => typeof value !== 'string' || !value.trim()))
        throw new Error('答案数量与填空数量不一致');
    return values.map(value => value.trim());
}

/** Semantic content and native input contracts, independent of presentational wrapper elements. */
function fingerprint(item: HTMLElement) {
    const copy = item.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(overlays + ',script,style').forEach(node => node.remove());
    copy.querySelectorAll('textarea,[id^="spWordCount_"]').forEach(node => node.textContent = '');
    const attributes = (node: Element) => Array.from(node.attributes)
        .filter(a => ['id','name','type','for','form','required','readonly','disabled','maxlength','multiple','onclick','oninput','onchange','data-qnum'].includes(a.name)
            || /^(?:data-)?ng-/.test(a.name))
        .sort((a,b) => a.name.localeCompare(b.name)).map(a => [a.name,a.value]);
    const controls = Array.from(copy.querySelectorAll<Control>('input,textarea,select'));
    const contract = (node: Control) => ({ tag: node.tagName, attributes: attributes(node),
        radioValue: node.matches('input[type="radio"],input[type="checkbox"]') ? node.getAttribute('value') : null,
        options: node.tagName === 'SELECT' ? Array.from((node as HTMLSelectElement).options).map(option =>
            [option.value,compact(option.textContent),option.disabled,option.parentElement?.matches('optgroup[disabled]')]) : null });
    const groups = Array.from(copy.querySelectorAll('.test_hov,.col-md-8,.test_sty_5')).map(group => ({
        role: ['test_hov','col-md-8','test_sty_5'].filter(name => group.classList.contains(name)),
        text: compact(group.textContent), controls: Array.from(group.querySelectorAll('input,textarea,select')).map(node => controls.indexOf(node as Control)) }));
    return JSON.stringify({ text: compact(copy.textContent), controls: controls.map(contract), groups,
        labels: Array.from(copy.querySelectorAll('label')).map(label => ({text:compact(label.textContent),for:label.htmlFor,
            controls:Array.from(label.querySelectorAll('input,textarea,select')).map(node => controls.indexOf(node as Control))})),
        media: Array.from(copy.querySelectorAll('audio,video,source,img,[data-soundsrc],a[href*="PlaySound"]')).map(node =>
            ['src','href','data-soundsrc','poster','alt'].map(name => node.getAttribute(name))),
        scopes: Array.from(copy.querySelectorAll('[ng-controller],[data-ng-controller],[ng-repeat],[data-ng-repeat]')).map(attributes) });
}

function nativeControls<T extends Element>(item: Element, selector: string): T[] {
    return Array.from(item.querySelectorAll<T>(selector)).filter(node => !node.closest(overlays));
}

/** Preserve edits made while an asynchronous bank or model request is pending. */
export function captureExamQuery(item: HTMLElement) {
    const original = fingerprint(item);
    const controls = nativeControls<Control>(item, 'input,textarea,select');
    const inputs = controls.map(inputState);
    return (checkInput = true) => {
        const now = nativeControls<Control>(item, 'input,textarea,select');
        if (fingerprint(item) !== original || now.length !== controls.length ||
            now.some((node, i) => node !== controls[i] || (checkInput && inputState(node) !== inputs[i])))
            throw new Error('题目或输入已变化，本次查询已取消');
    };
}

function usable(control: Control) {
    if (!control.isConnected || control.disabled || control.matches(':disabled') ||
        ('readOnly' in control && control.readOnly) || control.closest('[hidden],[inert]'))
        throw new Error('答题控件已失效、只读或不可用');
    for (let node: Element | null = control; node; node = node.parentElement) {
        const style = node.ownerDocument.defaultView!.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') throw new Error('答题控件当前不可见');
    }
}

class BindingFailure extends Error {
    constructor(message: string, readonly reason: Result<'bind'>) { super(message); }
}

// The parser may have seen Youdao's appended gloss, whereas native menus contain only the word.
// Only discard a direct, linked gloss on a clone. Ordinary inline course text stays significant.
function bankLabel(node: HTMLElement, dropdown: boolean) {
    const raw = nativeText(node);
    const key = node.getAttribute('yd-root-id');
    if (!dropdown || !key || node.getAttribute('dy-tran-visited') !== 'youdao' || node.children.length !== 1)
        return { raw, plain: raw };
    const gloss = node.firstElementChild!;
    if (!gloss.matches('font.yd-translate-container[dy-tran-visited="youdao"]') ||
        gloss.getAttribute('yd-parent-id') !== key || gloss.querySelector('select,input,textarea,button'))
        return { raw, plain: raw };
    const copy = node.cloneNode(true) as HTMLElement;
    copy.firstElementChild!.remove();
    return { raw, plain: nativeText(copy) };
}

/** Each blank on a select-based page has its own option values. Validate the whole menu first. */
function bankSelectValue(control: HTMLSelectElement, texts: string[], letter: string) {
    const menu = Array.from(control.options).filter(option => option.value || compact(option.textContent));
    if (menu.length !== texts.length || new Set(menu.map(o => o.value)).size !== menu.length ||
        menu.some((option, i) => {
            const pair = /^\s*([A-Z])\)\s*(.+?)\s*$/.exec(nativeText(option));
            return !option.value.trim() || !pair || pair[1] !== String.fromCharCode(65 + i) || compact(pair[2]) !== texts[i];
        })) throw new BindingFailure('当前词库与查询结果不一致', 'ambiguous');
    const target = menu[letter.charCodeAt(0) - 65];
    if (!target || target.disabled || target.parentElement?.matches('optgroup[disabled]'))
        throw new BindingFailure('答题控件已失效、只读或不可用', 'missing');
    return target.value;
}

function buildPlan(item: HTMLElement, question: IQuestionWithAnswer, index: number, total: number, answer: string): Plan {
    if (!answer.trim() || question.answer_source === 'conflict') throw new Error('没有可填写的确定答案');
    const type = question.question_type;
    if ([0, 1, 4].includes(type)) {
        const groups = nativeControls<HTMLElement>(item, type === 1 ? '.col-md-4 .test_hov' : '.test_hov');
        if (groups.length !== total || !groups[index]) throw new BindingFailure('选择题数量与查询结果不一致', groups.length < total ? 'missing' : 'ambiguous');
        const labels = nativeControls<HTMLLabelElement>(groups[index], 'label');
        const texts = labels.map(label => nativeText(label).replace(/^\s*[A-Za-z]\)\s*/, ''));
        if (!question.options || texts.length !== question.options.length || texts.length < 2 ||
            texts.some((text, i) => !text || text !== compact(question.options![i])) || new Set(texts).size !== texts.length)
            throw new BindingFailure('当前选项与查询结果不一致或存在歧义', new Set(texts).size !== texts.length ? 'ambiguous' : 'error');
        const target = texts.indexOf(compact(answer));
        if (target < 0) throw new Error('答案不对应当前选项文本');
        const controls = labels.map(label => {
            const inputs = nativeControls<HTMLInputElement>(label, 'input[type="radio"]');
            if (inputs.length !== 1) throw new BindingFailure('选项缺少唯一原生单选控件', inputs.length ? 'ambiguous' : 'missing');
            return inputs[0];
        });
        if (!controls[0].name || controls.some(control => control.name !== controls[0].name))
            throw new Error('选项不属于同一单选题组');
        const peers = Array.from(item.ownerDocument.querySelectorAll<HTMLInputElement>('input[type="radio"]'))
            .filter(control => control.name === controls[0].name && control.form === controls[0].form);
        if (peers.length !== controls.length || peers.some(control => !controls.includes(control)))
            throw new BindingFailure('页面存在重名的其他单选题组', 'ambiguous');
        return { controls, values: [String(target)], radio: true };
    }
    if ([3, 7, 8, 11].includes(type)) {
        const controls = nativeControls<Control>(item, 'input,textarea,select').filter(node => node.id === question.question_id);
        if (controls.length !== 1) throw new BindingFailure('题目缺少唯一对应控件', controls.length ? 'ambiguous' : 'missing');
        const control = controls[0];
        if (type === 3) {
            if (control.tagName !== 'SELECT') throw new Error('排序题控件类型不匹配');
            const options = Array.from((control as HTMLSelectElement).options).filter(option => compact(option.textContent) === compact(answer));
            if (options.length !== 1 || options[0].disabled || !options[0].value || options[0].parentElement?.matches('optgroup[disabled]'))
                throw new BindingFailure('排序答案不对应唯一可用选项', options.length > 1 ? 'ambiguous' : 'missing');
            return { controls, values: [options[0].value] };
        }
        if (control.tagName !== 'TEXTAREA' && !(control.tagName === 'INPUT' && (control as HTMLInputElement).type === 'text'))
            throw new Error('文本题控件类型不匹配');
        return { controls, values: [answer] };
    }
    if ([2, 5, 6].includes(type)) {
        const inputs = nativeControls<HTMLInputElement>(item, 'input[id^="txt_"]');
        const selects = type === 2 ? nativeControls<HTMLSelectElement>(item, 'select') : [];
        const controls: Control[] = selects.length ? selects : inputs;
        const numbered = inputs.length > 0 && inputs.every((control, i) => control.id === `${question.question_id}_${i + 1}`);
        // New banked-cloze pages identify native inputs by visible question number; the parser hashes the entire prompt.
        const bank = type === 2 && total === 1 && /^txt_[A-F0-9]{64}$/.test(question.question_id);
        const hashedBank = bank && inputs.every(control => /^txt_\d+$/.test(control.id)) &&
            new Set(inputs.map(control => control.id)).size === inputs.length;
        // Some versions omit both identifiers throughout a single hashed word-bank question.
        // For those the order is the DOM order. Mixed or partial numbering cannot be trusted.
        const unnumbered = selects.every(control => !control.id && !control.hasAttribute('data-qnum'));
        const selectBank = bank && !inputs.length && selects.every((control, i) => !control.multiple &&
            (unnumbered || (control.id === 'sl_' + (i + 1) && control.dataset.qnum === String(i + 1))));
        const inputBank = (numbered || hashedBank) && inputs.every(control => control.type === 'text');
        if (!controls.length || !(selects.length ? selectBank : inputBank))
            throw new BindingFailure('填空控件编号不完整或不连续', controls.length ? 'error' : 'missing');
        let values = blankValues(answer, controls.length);
        if (type === 2) {
            const labels = nativeControls<HTMLElement>(item, '.test_sty_5 span').map(node => bankLabel(node, !!selects.length));
            const options = labels.map(label => /^\s*([A-Z])\)\s*(.+?)\s*$/.exec(label.plain));
            if (!question.options?.length || options.length !== question.options.length || options.some((match, i) =>
                !match || match[1] !== String.fromCharCode(65 + i) ||
                ![labels[i].raw, labels[i].plain].some(label =>
                    compact(label.slice(2)) === compact(question.options![i].replace(/^\s*[A-Z]\)\s*/, '')))))
                throw new Error('当前词库与查询结果不一致');
            const texts = options.map(match => compact(match![2]));
            if (new Set(texts).size !== texts.length) throw new Error('词库存在重复选项');
            values = values.map(value => {
                const text = compact(value);
                const index = texts.indexOf(text);
                const letterIndex = /^[A-Z]$/i.test(text) ? text.toUpperCase().charCodeAt(0) - 65 : -1;
                if (letterIndex >= 0 && letterIndex < options.length) {
                    if (index >= 0 && index !== letterIndex) throw new Error('答案在词项文本和选项字母之间存在歧义');
                    return text.toUpperCase();
                }
                if (index < 0) throw new Error('填空答案不对应当前词库');
                return String.fromCharCode(65 + index);
            });
            if (selects.length) return { controls, values: selects.map((c, i) => bankSelectValue(c, texts, values[i])) };
        }
        return { controls, values };
    }
    throw new Error('此题型尚未验证控件绑定');
}

/** Bind the exact query response to its still-loaded native controls; never navigate or submit. */
export function createExamBindings(item: HTMLElement, questions: IQuestionWithAnswer[], group: object = item) {
    const page = item.ownerDocument.location.href;
    const part = item.ownerDocument.querySelector('#ulParts > li.active');
    const original = fingerprint(item);
    let busy = false;
    const current = () => {
        if (!item.isConnected || item.ownerDocument.location.href !== page ||
            item.ownerDocument.querySelector('#ulParts > li.active') !== part || fingerprint(item) !== original)
            throw new BindingFailure('题目页面已变化，请重新查询答案', 'changed');
    };
    return questions.map((question, index) => {
        const subject = position(group, index);
        const kind = [0, 1, 4].includes(question.question_type) ? 'choice'
            : [2, 5, 6, 7, 8, 11].includes(question.question_type) ? 'text' : 'other';
        let captured: Plan | undefined;
        let acceptedInputs: string[] = [];
        const answer = question.answer_text || question.answer_text_gpt || '';
        try {
            current();
            const candidate = buildPlan(item, question, index, questions.length, answer);
            candidate.controls.forEach(usable);
            captured = candidate;
            acceptedInputs = candidate.controls.map(inputState);
        } catch (error) {
            if (answer && question.answer_source !== 'conflict')
                record(subject, 'bind', error instanceof BindingFailure ? error.reason : 'error', kind);
        }
        const match = question.answer_source === 'conflict' ? 'conflict' : question.answer_text ? 'reference'
            : question.answer_text_gpt ? 'ai' : question.ai_error ? 'error' : 'missing';
        record(subject, 'match', match, kind);
        // One final outcome per position after supplementation. Polls never emit this event.
        const final = question.answer_source === 'quarantined' || match === 'conflict' ? 'conflict'
            : question.answer_text?.trim() ? 'reference'
            : question.answer_text_gpt?.trim() ? question.ai_delivery === 'new' ? 'ai_new'
                : question.ai_delivery === 'reuse' ? 'ai_reuse' : 'ai_other'
            : question.ai_error ? 'error' : 'missing';
        record(subject, 'coverage', final, kind);
        if (enabled && question.ai_error) cause(subject, new Error(question.ai_error));
        record(subject, 'query', captured ? 'bound' : answer ? 'unbound' : 'missing', kind);
        if (captured) record(subject, 'bind', 'ok', kind);
        return {
            couldSolve: !!captured, hasSolved: false,
            async solveThis(text: string) {
                if (!captured) throw new Error('本题尚无可靠的控件绑定');
                if (busy) throw new Error('当前题组正在填写，请稍候');
                current();
                const plan = buildPlan(item, question, index, questions.length, text);
                if (plan.controls.some((control, i) => control !== captured!.controls[i])) throw new Error('答题控件已替换，请重新查询');
                plan.controls.forEach(usable);
                const expectedInputs = [...acceptedInputs];
                const unchanged = (ownWrite = -1) => {
                    if (plan.controls.some((control, i) => i !== ownWrite && inputState(control) !== expectedInputs[i]))
                        throw new Error('输入已被用户或其他程序更改，检测到变化，请重新查询后再填写');
                };
                unchanged();
                for (const [i, control] of plan.controls.entries()) {
                    if (!plan.radio && control.hasAttribute('maxlength') && 'maxLength' in control && control.maxLength >= 0 && plan.values[i].length > control.maxLength)
                        throw new Error('答案超过输入框长度限制');
                }
                busy = true;
                let verified = true;
                try {
                    if (plan.radio) {
                        const target = Number(plan.values[0]);
                        plan.controls[target].click();
                        digest();
                        current(); plan.controls.forEach(usable);
                        if (plan.controls.some((control, i) => (control as HTMLInputElement).checked !== (i === target)))
                            throw new Error('页面没有接受选项点击');
                        const model = angularController(plan.controls[target], 'ngModel');
                        verified = !!model;
                        if (model && (model.$valid !== true || model.$pending && Object.keys(model.$pending).length || model.$modelValue === undefined || model.$modelValue !== model.$viewValue))
                            throw new Error('页面模型尚未接受选项');
                    } else {
                        for (const [i, control] of plan.controls.entries()) {
                            current(); usable(control); unchanged();
                            await writeControl(control, plan.values[i], undefined, enabled ? ok => { verified &&= ok; } : undefined);
                            current(); usable(control);
                            unchanged(i);
                            expectedInputs[i] = inputState(control);
                        }
                        unchanged();
                    }
                    acceptedInputs = plan.controls.map(inputState);
                    record(subject, 'fill', 'filled', kind);
                    record(subject, 'readback', verified ? 'ok' : 'unknown', kind);
                    return { filled: plan.radio ? 1 : plan.controls.length };
                } catch (error) {
                    record(subject, 'fill', 'error', kind);
                    const message = error instanceof Error ? error.message : '';
                    record(subject, 'readback', ['Angular did not accept the answer', '页面模型尚未接受选项'].includes(message)
                        ? 'model' : ['Answer control did not retain the entered value', '页面没有接受选项点击'].includes(message)
                        ? 'lost' : 'error', kind);
                    throw error;
                } finally { busy = false; }
            },
        };
    });
}
