import { useRef, type RefObject } from 'react';
import { cancelInside, fullMotion, play } from './Motion';

// Transient pointer focus is separate from a deliberate selection. Moving across
// a page of answers should touch only the previous and the next pair of controls.
export function useRowPreview(list: RefObject<HTMLElement>) {
    const hover = useRef<Element[]>([]);
    return (index:number) => {
        const el = list.current;
        const next = el && index >= 0 ? [el.getElementsByClassName('row')[index],
            el.closest('#right')?.querySelector('.rails')?.children[index]].filter((n):n is Element => !!n) : [];
        hover.current.forEach(n => { if (!next.includes(n)) n.classList.remove('preview'); });
        next.forEach(n=>n.classList.toggle('preview',!n.classList.contains('is-picked')));
        hover.current = next;
    };
}

export function chapterIn(list: HTMLElement, row: HTMLElement) {
    if (!fullMotion(list)) return;
    let group=row.previousElementSibling;
    while (group && !group.matches('.group')) group=group.previousElementSibling;
    play(group?.querySelector('strong'),[{translate:'0 4px',opacity:.36},{translate:'0 0',opacity:1}],172);
}

export function followRow(el: HTMLElement, index:number) {
    if (el.matches(':hover') || el.scrollHeight<=el.clientHeight) return;
    const row = el.getElementsByClassName('row')[index] as HTMLElement | undefined;
    if (!row) return;
    const bottom = row.offsetTop+row.offsetHeight;
    if (bottom>el.scrollTop+el.clientHeight) el.scrollTop=bottom-el.clientHeight+3;
}

// Deliberately independent of the request clock. An immediate response wins.
export function retryMotion(el:HTMLElement | null, index:number, origin:HTMLElement) {
    const row = el?.getElementsByClassName('row')[index];
    if (!row || !fullMotion(row)) return;
    cancelInside(row);
    play(origin.querySelector('svg'),[{rotate:'0deg'},{rotate:'360deg'}],478);
    const dim=play(row,[{opacity:1},{opacity:.24}],285);
    return () => dim?.cancel();
}
