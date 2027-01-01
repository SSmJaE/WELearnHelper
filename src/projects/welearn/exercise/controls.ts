/** Userscript sandboxes must access the course's framework in the page world. */
export const ANSWER_OVERLAYS = '.xm_question_info,.xm_answer,.xm_ai_answer,.answer_errors,[data-welearn-helper],#welearn-helper,#eocs-helper';
export const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

/** ET option values are publisher IDs, not positions in the displayed list. */
export function selectValue(element: Element, label: string) {
    const controls = element.querySelectorAll('select');
    if (controls.length !== 1 || controls[0].multiple || controls[0].disabled) return;
    const options = Array.from(controls[0].options).filter(o => o.value !== '' && o.value !== '?');
    const matches = options.filter(o => o.label.replace(/\s+/g, ' ').trim() === label);
    if (matches.length !== 1 || matches[0].matches(':disabled') || matches[0].closest('optgroup[disabled]')) return;
    const value = matches[0].value;
    if (/^choice\d+$/.test(value) && options.filter(o => o.value === value).length === 1) return value;
}

/** Write through the control's input pipeline, including AngularJS debounce. */
export function angularController(element: Element, name: string): any {
    return (pageWindow as any).angular?.element(element).controller(name);
}

export function digest() {
    const framework = (pageWindow as any).angular;
    const root = framework?.element(document.documentElement).injector()?.get('$rootScope');
    if (root && !root.$$phase) root.$digest();
}

export function visible(element: Element): boolean {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
}

function checkControl(element: HTMLElement, signal?: AbortSignal) {
    if (signal?.aborted) throw new Error('Exercise run cancelled');
    if (!element?.isConnected) throw new Error('Answer control is missing or detached');
    if (element.closest?.(ANSWER_OVERLAYS)) throw new Error('Answer control belongs to a helper overlay');
    if ((element as HTMLInputElement).disabled) throw new Error('Answer control is disabled');
}

function validationTick(signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const cancel = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); reject(new Error('Exercise run cancelled')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', cancel); resolve(); }, 50);
        signal?.addEventListener('abort', cancel, { once: true });
        if (signal?.aborted) cancel();
    });
}

export async function writeControl(element: HTMLElement, value: string, signal?: AbortSignal, verified?: (ok: boolean) => void) {
    checkControl(element, signal);
    const control = angularController(element, 'ngModel');
    element.focus();
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
        const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
            : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value);
    } else if (element.hasAttribute('contenteditable')) {
        element.textContent = value;
    } else {
        throw new Error(`Unsupported answer control: ${element.tagName}`);
    }
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    if (control) {
        control.$setViewValue(value);
        control.$commitViewValue();
        control.$render();
    }
    element.blur();
    digest();
    // $setViewValue updates the view immediately, but async validators may still
    // withhold $modelValue. Do not let submission race ahead of that decision.
    const deadline = Date.now() + 5000;
    while (control?.$pending && Object.keys(control.$pending).length) {
        checkControl(element, signal);
        if (Date.now() >= deadline) throw new Error('Angular answer validation timed out');
        await validationTick(signal);
    }
    checkControl(element, signal);
    let modelValue: unknown;
    if (control && (control.$viewValue !== value || control.$valid !== true || (modelValue = control.$modelValue) === undefined))
        throw new Error('Angular did not accept the answer');
    const rendered = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement
        ? element.value : element.textContent;
    if (rendered !== value) throw new Error('Answer control did not retain the entered value');
    verified?.(modelValue === value);
}
