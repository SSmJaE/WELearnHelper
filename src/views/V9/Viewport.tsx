import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer, type RefObject } from 'react';
import { cancelInside, fullMotion, play } from './Motion';
import { Icon } from './Art';

export const clamp = (n: number, min: number, max: number) => Math.min(Math.max(min, n), Math.max(min, max));
export function place(node: HTMLElement, x: number, y: number) {
    node.style.left = clamp(Math.round(x), 7, innerWidth - node.offsetWidth - 7) + 'px';
    node.style.top = clamp(Math.round(y), 7, innerHeight - node.offsetHeight - 7) + 'px';
}

// Fixed-position surfaces share the host viewport. Keep the whole grab area reachable after zoom or rotation.
export function usePosition(ref: RefObject<HTMLElement>, layout: (el: HTMLElement) => void, anchor?: RefObject<HTMLElement>) {
    const current = useRef(layout);
    useLayoutEffect(() => {
        current.current = layout;
        if (ref.current) layout(ref.current);
    });
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const update = () => current.current(el);
        const observer = new ResizeObserver(update);
        observer.observe(el);
        if (anchor?.current) observer.observe(anchor.current);
        window.addEventListener('resize', update);
        return () => { observer.disconnect(); window.removeEventListener('resize', update); };
    }, [ref, anchor]);
}

type Point = { x: number; y: number };
export function useDrag(node: RefObject<HTMLElement>, minimized = false) {
    const positions = useRef<{ expanded?: Point; small?: Point } & { width?: number; height?: number }>({});
    const stop = useRef<() => void>();
    const moved = useRef(false);
    useEffect(() => () => stop.current?.(), []);
    const key = minimized ? 'small' : 'expanded';
    function start(e: ReactPointer<HTMLElement>, resize?: string) {
        if (e.button !== 0 || !e.isPrimary || !node.current ||
            (!minimized && !resize && (e.target as Element).closest('button,a,input,select,textarea'))) return;
        const el = node.current, p = positions.current;
        el.getAnimations().forEach(anim => { if (!(anim instanceof CSSAnimation)) anim.cancel(); });
        const r = el.getBoundingClientRect(), target = e.currentTarget;
        const sx = e.clientX, sy = e.clientY;
        moved.current = false;
        target.setPointerCapture(e.pointerId);
        function move(ev: PointerEvent) {
            if (ev.pointerId !== e.pointerId) return;
            const dx = ev.clientX - sx, dy = ev.clientY - sy;
            if (!moved.current && Math.hypot(dx,dy) < 4) return;
            moved.current = true;
            let x = r.left, y = r.top;
            if (!resize) { x += dx; y += dy; }
            else {
                if (resize !== 'bottom') {
                    const left = resize === 'left';
                    const max = Math.min(520, left ? r.right - 7 : innerWidth - r.left - 7);
                    const width = p.width = clamp(r.width + (left ? -dx : dx), Math.min(314, max), max);
                    el.style.setProperty('--pane', width + 'px');
                    if (left) x = r.right - width;
                }
                if (resize === 'bottom' || resize === 'corner') {
                    p.height = clamp(r.height + dy, 238, innerHeight - 14);
                    el.style.setProperty('--limit', Math.min(innerHeight - 14, p.height) + 'px');
                }
            }
            place(el, x, y);
            p[key] = { x: el.offsetLeft, y: el.offsetTop };
            if (minimized) p.expanded = { x: el.offsetLeft - (el.offsetLeft > innerWidth/2 ? (p.width || 378) - 48 : 0), y: el.offsetTop };
            else p.small = undefined;
        }
        function finish() {
            target.removeEventListener('pointermove', move);
            target.removeEventListener('lostpointercapture', finish);
            if (moved.current && !resize && el.isConnected) play(el,[{translate:'0 -3px'},{translate:'0 1.5px',offset:.55},{translate:'0 0'}],224);
            stop.current = undefined;
        }
        target.addEventListener('pointermove', move);
        target.addEventListener('lostpointercapture', finish);
        stop.current = finish;
    }
    return { start, moved, positions, key } as const;
}

export function useDock(mini: boolean) {
    const dock = useRef<HTMLElement>(null);
    const drag = useDrag(dock, mini);
    usePosition(dock, el => {
        const p = drag.positions.current;
        if (p.width) el.style.setProperty('--pane', p.width + 'px');
        el.style.setProperty('--limit', Math.min(innerHeight - 14, p.height || 558) + 'px');
        const base = p[drag.key] ?? (mini && p.expanded ? {
            x: p.expanded.x + (p.width || 378) - 48, y: p.expanded.y,
        } : undefined);
        place(el, base?.x ?? innerWidth - el.offsetWidth - 24, base?.y ?? Math.min(82, innerHeight * .1));
    });
    return { dock, drag };
}

export function beside(el: HTMLElement, anchor: HTMLElement, y?: number) {
    const edge = anchor.getBoundingClientRect(), w = el.offsetWidth;
    const x = edge.left > w + 18 ? edge.left - w - 9 :
        innerWidth - edge.right > w + 18 ? edge.right + 9 : (innerWidth - w) / 2;
    place(el, x, y ?? edge.top);
}

export function Tooltip({ root }: { root: RefObject<HTMLElement> }) {
    const tip = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const host = root.current!, el = tip.current!;
        let timer: number | undefined, trigger: HTMLElement | null = null;
        function clear() {
            clearTimeout(timer);
            if (trigger?.getAttribute('aria-describedby') === 'tooltip') trigger.removeAttribute('aria-describedby');
            el.hidden = true; trigger = null;
        }
        function show(e: Event) {
            const node = (e.target as Element).closest<HTMLElement>('[data-tip]');
            const keyboard = e.type === 'focusin';
            if (!node || node === trigger || (keyboard ? !node.matches(':focus-visible') :
                (e as PointerEvent).pointerType === 'touch' || node.dataset.do === 'about')) return;
            clear();
            trigger = node;
            timer = window.setTimeout(() => {
                if (!node.isConnected || !node.offsetWidth || !node.dataset.tip || !keyboard && !node.matches(':hover')) return clear();
                const box = node.getBoundingClientRect();
                el.textContent = node.dataset.tip;
                el.hidden = false;
                if (!node.hasAttribute('aria-describedby')) node.setAttribute('aria-describedby','tooltip');
                const below = box.top < el.offsetHeight + 18, mid = box.left + box.width / 2;
                place(el, mid - el.offsetWidth / 2, below ? box.bottom + 9 : box.top - el.offsetHeight - 9);
                el.classList.toggle('below',below);
                el.style.setProperty('--nub',clamp(mid - el.offsetLeft,10,el.offsetWidth - 10)+'px');
            }, keyboard ? 110 : 390);
        }
        function leave(e: PointerEvent) {
            if (!(e.relatedTarget instanceof Node) || !trigger?.contains(e.relatedTarget)) clear();
        }
        host.addEventListener('pointerover', show);
        host.addEventListener('pointerout', leave);
        host.addEventListener('focusin', show);
        host.addEventListener('focusout', clear);
        host.addEventListener('pointerdown', clear);
        host.addEventListener('scroll', clear, true);
        window.addEventListener('resize', clear);
        window.addEventListener('blur', clear);
        return () => {
            clear();
            host.removeEventListener('pointerover', show);
            host.removeEventListener('pointerout', leave);
            host.removeEventListener('focusin', show);
            host.removeEventListener('focusout', clear);
            host.removeEventListener('pointerdown', clear);
            host.removeEventListener('scroll', clear, true);
            window.removeEventListener('resize', clear);
            window.removeEventListener('blur', clear);
        };
    }, [root]);
    return <div id="tooltip" role="tooltip" ref={tip} hidden />;
}

export type Notice = { text: string; detail?: string; duration?: number; tone?: 'ok' | 'warn' | 'error' };
export type Notify = (notice: Notice) => void;
export function Toast({ notice, close, anchor }: { notice: Notice; close: () => void; anchor: RefObject<HTMLElement> }) {
    const ref = useRef<HTMLElement>(null);
    const [held, hold] = useState(false);
    const remaining = useRef(0);
    const resume = () => {
        if (ref.current && !ref.current.matches(':hover,:focus-within')) hold(false);
    };
    const [leaving, exit] = useState(false);
    function dismiss() { if (ref.current && fullMotion(ref.current)) exit(true); else close(); }
    useLayoutEffect(() => {
        remaining.current = notice.duration ?? 5000;
        exit(false);
        const node = ref.current!;
        return () => cancelInside(node);
    }, [notice]);
    useEffect(() => {
        if (!leaving) return;
        const timer = window.setTimeout(close,185);
        return () => clearTimeout(timer);
    }, [leaving,close,notice]);
    useLayoutEffect(() => {
        if (held || leaving) return;
        const start = performance.now();
        const id = setTimeout(dismiss,remaining.current);
        return () => {
            clearTimeout(id);
            remaining.current = Math.max(450,remaining.current - (performance.now()-start));
        };
    }, [notice, held, close, leaving]);
    usePosition(ref, el => {
        const dock = anchor.current!;
        const r = dock.getBoundingClientRect();
        const w=el.offsetWidth, h=el.offsetHeight;
        const occupied = [r,...[...dock.closest('.wl9')!.querySelectorAll<HTMLElement>('#popup,#prefs,#aux')]
            .filter(node => node.offsetWidth).map(node => node.getBoundingClientRect())];
        const positions = [[r.right-w,r.bottom+10],[r.left-w-10,r.top+69],[r.left-w-10,r.top],
            [r.left-w-10,r.bottom-h],[r.right+10,r.top],[r.right-w,r.top-h-10],
            [innerWidth-w-14,innerHeight-h-14],[14,innerHeight-h-14],[14,14],[innerWidth-w-14,14]];
        const fits = positions.filter(([x,y]) => x>=6 && x+w<=innerWidth-6 && y>=6 && y+h<=innerHeight-6);
        const [x,y] = fits.find(([x,y]) => occupied.every(b =>
            x+w+4<b.left || x>b.right+4 || y+h+4<b.top || y>b.bottom+4)) || fits[0] || positions[0];
        place(el,x,y);
    }, anchor);
    return <aside ref={ref} id="toast" className={leaving ? "leaving" : ""} role="status" data-tone={notice.tone} onMouseEnter={() => hold(true)} onMouseLeave={resume}
        onFocus={() => hold(true)} onBlur={()=>queueMicrotask(resume)}>
        <span className="symbol"><Icon name={notice.tone === 'ok' ? 'tick' : notice.tone ? 'alert' : 'about'}/></span>
        <div><strong>{notice.text}</strong>{notice.detail && <p>{notice.detail}</p>}</div>
        <button className="icon" aria-label="关闭提示" onClick={dismiss}><Icon name="close"/></button>
    </aside>;
}
