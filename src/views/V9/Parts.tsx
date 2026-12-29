import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Icon } from './Art';
import { clamp, place, usePosition } from './Viewport';

export function Parts({ groups, total, selected, current, choose }: {
    groups: Map<string, number>; total: number; selected: string; current?: string; choose: (name: string) => void;
}) {
    const labels = [...groups.keys()];
    const n = Math.max(0, labels.indexOf(selected || current || ''));
    const [open, show] = useState(false);
    const filter = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
    const [width, setWidth] = useState(0);
    useLayoutEffect(() => {
        const host = filter.current!;
        const observer = new ResizeObserver(() => setWidth(host.clientWidth));
        observer.observe(host);
        return () => observer.disconnect();
    }, []);
    const long = labels.length > 4 || labels.length * 74 + 65 > width || labels.some(name => name.length > 12);
    function select(name: string) { show(false); choose(name); }
    useEffect(() => {
        if (!open) return;
        const dismiss = (e: Event) => { if (!filter.current?.contains(e.target as Node)) show(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { show(false); trigger.current?.focus(); } };
        document.addEventListener('pointerdown', dismiss);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', esc); };
    }, [open]);
    return <div ref={filter} className="filters">
        {long ? <div className="chapters">
            <button className="allChapters" aria-pressed={!selected} onClick={() => select('')}>全部 <small>{total}</small></button>
            <button className="arrowCh" disabled={n === 0} data-tip="上一部分" aria-label="上一部分"
                onClick={() => select(labels[n-1])}><Icon name="back" size={16}/></button>
            <button id="chapterPicker" ref={trigger} aria-expanded={open} aria-controls="partMenu"
                onClick={() => show(!open)} data-tip={'查看全部 ' + labels.length + ' 个部分'}>
                <b>{labels[n]}</b><small> / {labels.length}</small><Icon name="next" size={14}/>
            </button>
            <button className="arrowCh" disabled={n === labels.length - 1} data-tip="下一部分" aria-label="下一部分"
                onClick={() => select(labels[n+1])}><Icon name="next" size={16}/></button>
        </div> : <div className="segment">
            <button onClick={() => select('')} aria-pressed={!selected}>全部<small>{total} 题</small></button>
            {labels.map(name => <button key={name} aria-pressed={selected === name} onClick={() => select(name)}>
                {name}<small>{groups.get(name)} 题</small></button>)}
        </div>}
        {long && open && <Directory trigger={trigger} groups={groups} selected={selected || labels[n]} choose={select}/>}
    </div>;
}

function Directory({ trigger, groups, selected, choose }: {
    trigger: RefObject<HTMLElement>; groups: Map<string,number>; selected: string; choose: (name: string) => void;
}) {
    const menu = useRef<HTMLElement>(null);
    usePosition(menu, el => {
        if (!trigger.current) return;
        const box = trigger.current.getBoundingClientRect();
        const top = box.top > innerHeight - box.bottom;
        el.style.maxHeight = Math.min(338, Math.max(92, (top ? box.top : innerHeight - box.bottom) - 18)) + 'px';
        place(el, box.left + (box.width - el.offsetWidth) / 2, top ? box.top - el.offsetHeight - 4 : box.bottom + 4);
    }, trigger);
    useLayoutEffect(() => {
        const active = menu.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]');
        if (active) { active.focus({ preventScroll: true }); menu.current!.scrollTop = active.offsetTop - 50; }
    }, []);
    return <section id="partMenu" ref={menu} aria-label="选择部分">
        {[...groups].map(([name, count]) => <button key={name} aria-pressed={selected === name}
            onClick={() => { choose(name); trigger.current?.focus(); }}><b>{name}</b><small>{count} 题</small>
            {selected === name && <Icon name="tick" size={16}/>}</button>)}
    </section>;
}

// The native scrollbar is hidden by overlay-scrollbar settings on some Windows machines.
export function ScrollBar({ list }: { list: RefObject<HTMLDivElement> }) {
    const rail = useRef<HTMLDivElement>(null);
    const grab = useRef(0);
    useLayoutEffect(() => {
        const el = list.current!, track = rail.current!, thumb = track.firstElementChild as HTMLElement;
        function update() {
            const h = el.clientHeight, delta = el.scrollHeight - h;
            if (!h || delta < 2) { if (!track.hidden) track.hidden=true; return; }
            // Read geometry before changing visibility or the thumb position.
            const size = Math.max(27,h*h/(delta+h)), top = el.offsetTop, fraction=el.scrollTop/delta;
            if (track.hidden) track.hidden=false;
            track.style.height = h + 'px';
            track.style.top = top + 'px';
            thumb.style.height = size + 'px';
            thumb.style.translate = '0 '+(h-size)*fraction+'px';
            track.setAttribute('aria-valuenow',String(Math.round(fraction*100)));
        }
        const observer = new ResizeObserver(update);
        observer.observe(el);
        observer.observe(el.firstElementChild!);
        el.addEventListener('scroll', update, { passive: true });
        update();
        return () => { observer.disconnect(); el.removeEventListener('scroll', update); };
    }, [list]);
    function move(clientY: number) {
        const el = list.current!, track = rail.current!;
        const max = track.clientHeight - track.firstElementChild!.clientHeight;
        el.scrollTop = (el.scrollHeight - el.clientHeight) * clamp((clientY - track.getBoundingClientRect().top - grab.current) / Math.max(1,max), 0, 1);
    }
    return <div id="listbar" ref={rail} role="scrollbar" aria-label="滚动答案" aria-controls="answerRows"
        aria-valuemin={0} aria-valuemax={100} tabIndex={0} onPointerDown={e => {
            const node = e.currentTarget;
            const rect = node.firstElementChild!.getBoundingClientRect();
            grab.current = e.clientY >= rect.top && e.clientY < rect.bottom ? e.clientY - rect.top : rect.height/2;
            node.classList.add('scrubbing'); node.setPointerCapture(e.pointerId); move(e.clientY);
        }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientY); }}
        onLostPointerCapture={e => e.currentTarget.classList.remove('scrubbing')}
        onKeyDown={e => {
            const el = list.current!, shift: Record<string,number> = { ArrowUp: -36, ArrowDown: 36,
                Home: -el.scrollHeight, End: el.scrollHeight, PageUp: -el.clientHeight, PageDown: el.clientHeight };
            if (e.key in shift) { e.preventDefault(); el.scrollTop += shift[e.key]; }
        }}><i/></div>;
}
