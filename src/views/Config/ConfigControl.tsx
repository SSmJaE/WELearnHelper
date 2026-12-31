import { useLayoutEffect, useRef, useState } from 'react';
import { store, useStore } from '@store';
import { saveAnswerPermission } from '@utils/setting/answer-permissions';
import { Icon } from '../V9/Art';
import { linkKeys, move, signal } from './motion';

type Settings = typeof store.userSettings;
type Field<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];

function useField<K extends keyof Settings>(id: K) {
    const { sectionSettings, userSettings } = useStore();
    const definition = sectionSettings.flatMap(section => section.settings).find(item => item.id === id)!;
    return { ...definition, value: userSettings[id] };
}

export function KeySwitch({ id, disabled = false }: { id: Field<boolean>; disabled?: boolean }) {
    const { name, description, value } = useField(id);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const ref = useRef<HTMLButtonElement>(null);
    const previous = useRef(value);
    const clicked = useRef(false);

    useLayoutEffect(() => {
        const key = ref.current;
        if (!key || previous.current === value) return;
        previous.current = value;
        const other = id === 'autoCourseRun' ? 'autoSolve' : id === 'autoSolve' ? 'autoCourseRun' : '';
        const linked = !clicked.current && other;
        signal(key, linked ? 164 : 0);
        if (linked) {
            const source = key.closest('.setting')!.querySelector<HTMLElement>(`[data-setting="${other}"]`);
            if (source) linkKeys(source, key);
        }
        if (id === 'breath' && value)
            move(key.previousElementSibling, [{ scale: '.8' }, { scale: '1.14', offset: .6 }, { scale: '1' }], 336);
        clicked.current = false;
    }, [id, value]);

    async function toggle() {
        if (busy) return;
        clicked.current = true;
        if (id === 'backendAnswers' || id === 'unifiedPractice') {
            setBusy(true);
            setError(false);
            try { await saveAnswerPermission(id, !value); }
            catch { clicked.current = false; setError(true); return; }
            finally { setBusy(false); }
        }
        store.setUserSettings({ [id]: !value });
    }

    const button = <button ref={ref} type="button" className="keySwitch" role="switch" data-setting={id}
        aria-label={name} aria-checked={value} aria-describedby={'wl9-' + id + 'Note'} disabled={disabled}
        aria-busy={busy} aria-disabled={disabled || busy}
        onClick={toggle}><span className="keycap"><Icon name="tick" size={16} /></span></button>;
    return <div className="line">
        <div><strong>{name}</strong><span id={'wl9-' + id + 'Note'}>{description}</span>
            {error && <span className="saveError" role="alert">未保存，仍用原设置。</span>}</div>
        {id === 'breath' ? <span className="breathing9">
            <span className={'miniSample tinySample9' + (value ? ' lit' : '')} aria-hidden="true"><Icon name="book" size={18} /></span>
            {button}
        </span> : button}
        <i aria-hidden="true" className="inkSignal" style={{ opacity: 0 }} />
    </div>;
}

export function NumberField({ id, disabled }: { id: Field<number>; disabled?: boolean }) {
    const { name, description, value } = useField(id);
    const [draft, setDraft] = useState(String(value));
    const ref = useRef<HTMLInputElement>(null);
    const previous = useRef(value);
    const minutes = id.startsWith('refreshInterval');
    const min = id === 'solveInterval' ? 0 : 1;
    const max = minutes ? 1440 : id === 'courseRunMaxPages' ? 200 : 60000;
    const inputId = 'wl9-' + id;
    useLayoutEffect(() => {
        setDraft(String(value));
        if (previous.current !== value) move(ref.current, [
            { boxShadow: '0 0 0 3px #56bfed5c', color: '#148bcc' },
            { boxShadow: '0 0 0 0 #56bfed00', color: '#184568' },
        ], 446);
        previous.current = value;
    }, [value]);

    function commit(input: HTMLInputElement) {
        if (input.value === String(value)) return;
        const next = Math.max(min, Math.min(max, Math.round(input.valueAsNumber || 0)));
        setDraft(String(next));
        const patch: Partial<Settings> = { [id]: next };
        if (id === 'refreshIntervalMin' && next > store.userSettings.refreshIntervalMax) patch.refreshIntervalMax = next;
        if (id === 'refreshIntervalMax' && next < store.userSettings.refreshIntervalMin) patch.refreshIntervalMin = next;
        store.setUserSettings(patch);
    }

    const field = <input ref={ref} id={inputId} type="number" inputMode="numeric" min={min} max={max}
        aria-describedby={description || minutes ? inputId + 'Note' : undefined} value={draft} disabled={disabled}
        onChange={event => setDraft(event.target.value)} onBlur={event => commit(event.currentTarget)}
        onKeyDown={event => {
            if (event.key === 'Enter') { event.preventDefault(); commit(event.currentTarget); }
        }} />;
    return <div className="line number-setting">
        <div><label htmlFor={inputId}>{name}</label>
            {description && <span id={inputId + 'Note'}>{id === 'courseRunMaxPages'
                ? <>达到指定页数后停止，可设置为 <span className="keepNumber">1 到 200 页。</span></> : description}</span>}
        </div>
        {minutes ? <span className="minutes">{field}<span id={inputId + 'Note'}>分钟</span></span> : field}
    </div>;
}

export function Choice<T extends string>({ title, value, choices, select }: {
    title: string; value: T; choices: Record<T, string>; select: (choice: T) => void;
}) {
    const ref = useRef<HTMLDivElement>(null);
    const from = useRef<number>();
    useLayoutEffect(() => {
        if (from.current === undefined) return;
        const plate = ref.current!.querySelector('.motionPlate')!;
        const distance = from.current - plate.getBoundingClientRect().left;
        move(plate, [{ translate: distance + 'px 0' }, { translate: '0 0' }], title === '动效' ? 200 : 285);
        from.current = undefined;
    }, [title, value]);
    return <div className={'line motionChoice' + (title === '翻页间隔' ? ' timingChoice' : '')}>
        <div><strong>{title}</strong></div>
        <div ref={ref} className="segment" role="group" aria-label={title}>
            {(Object.keys(choices) as T[]).map(key => <button key={key} type="button" aria-pressed={value === key}
                onClick={() => {
                    if (value === key) return;
                    from.current = ref.current!.querySelector('.motionPlate')!.getBoundingClientRect().left;
                    select(key);
                }}>
                {choices[key]}{key === value && <i className="motionPlate" aria-hidden="true" />}
            </button>)}
        </div>
    </div>;
}
