// Only the order and category of interactions preceding a structural transition.
// No event text, keys, coordinates, selected option, field values or stable IDs.
type Family = 'field' | 'group' | 'button' | 'menu' | 'media' | 'component' | 'area';
type Action = 'open' | 'focus' | 'press' | 'expand' | 'change' | 'drop' | 'navigation' | 'replace' | 'mount' | 'remove';
type Step = { action: Action; family: Family };

const omit = [
    '#eocs-helper', '#welearn-helper', '[data-welearn-helper]', '.xm_answer', '.xm_ai_answer',
    'aside', 'nav', 'header', 'footer', '[hidden]', '[aria-hidden=true]', '[inert]',
    '[contenteditable]', '.comment', '.profile', '.feedback', '.user-info', '.student-name',
    'input[type=password]', 'input[type=hidden]', 'input[type=file]', 'input[type=email]',
    '[data-controltype=writing]', '[data-controltype=upload]', '[data-controltype=gdctestmyself]',
].join(',');
function family(node: Element): Family {
    if (node.closest('button,[role=button],summary')) return 'button';
    if (node.closest('select,option,[role=option],[role=combobox],[role=listbox]')) return 'menu';
    if (node.closest('[role=radiogroup],input[type=radio],input[type=checkbox],[data-itemtype=options]')) return 'group';
    if (node.closest('input,textarea,[role=textbox]')) return 'field';
    if (node.closest('audio,video')) return 'media';
    return node.localName.includes('-') ? 'component' : 'area';
}

export function practiceEvents() {
    const queue: Step[] = [];
    let limited = false;
    let href = '';
    let tracking = false;
    function reset() {
        queue.length = 0;
        limited = false;
        tracking = false;
        href = '';
    }
    function append(action: Action, target: Family) {
        const last = queue[queue.length - 1];
        if (last?.action === action && last.family === target) return;
        if (queue.length === 24) { limited = true; queue.shift(); }
        queue.push({ action, family: target });
    }
    function handle(e: Event) {
        if (!tracking || !e.isTrusted || document.hidden) return;
        if (href !== location.href) { reset(); return; }
        const el = e.target;
        if (!(el instanceof Element) || el.closest(omit)) return;
        const action = ({click:'press',focusin:'focus',change:'change',toggle:'expand',drop:'drop'} as const)[e.type as 'click'|'focusin'|'change'|'toggle'|'drop'];
        if (action) append(action, family(el));
    }
    return {
        attach(doc: Document, signal: AbortSignal) {
            const types = ['focusin','click','change','toggle','drop'];
            for (const type of types) doc.addEventListener(type, handle, { capture:true, passive:true });
            signal.addEventListener('abort', () => {
                reset();
                for (const type of types) doc.removeEventListener(type, handle, true);
            }, {once:true});
        },
        reset,
        next(changes: {kind: string}[]) {
            if (href !== location.href) reset();
            if (!tracking) append('open', 'area');
            tracking = true;
            href = location.href;
            const kinds = new Set(changes.map(x => x.kind));
            if (kinds.has('replaced') || (kinds.has('added') && kinds.has('removed'))) append('replace', 'area');
            else if (kinds.has('added') || kinds.has('snapshot')) append('mount', 'area');
            else if (kinds.has('removed')) append('remove', 'area');
            else if (kinds.has('changed')) append('change', 'component');
            const result = {events: queue.slice(), limited};
            queue.length = 0;
            limited = false;
            return result;
        },
    };
}
