import { useSyncExternalStore } from 'react';
import type { ICommonSettings } from '@utils/setting/common';
import { starPath } from './Art';

// Animations are presentation only. No data mutation or request waits on a finish event.
type Preference = ICommonSettings['effects'];
type Playback = Exclude<Preference, 'system'>;
const active = new Map<Animation, Element>();
const ease = 'cubic-bezier(.2,.75,.28,1)';
let reduced: MediaQueryList | undefined;
const reducedMotion = () => reduced ??= matchMedia('(prefers-reduced-motion: reduce)');

// Resolve once for the root. CSS, settings and scripted effects must agree.
const readSystem = (): Playback => reducedMotion().matches ? 'off' : 'full';
function listenSystem(onChange: () => void) {
    const query = reducedMotion();
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
}
export function playback(choice: Preference = 'system'): Playback {
    return choice === 'system' ? readSystem() : choice;
}
export function usePlayback(choice: Preference = 'system'): Playback {
    const current = useSyncExternalStore(listenSystem, readSystem);
    return choice === 'system' ? current : choice;
}

export function mode(el: Element): Playback {
    if (document.hidden || !el.isConnected || !el.animate) return 'off';
    const fx = el.closest<HTMLElement>('.wl9')?.dataset.fx;
    return fx === 'full' || fx === 'simple' ? fx : 'off';
}
export function fullMotion(el: Element) { return mode(el) === 'full'; }

export function cancelInside(scope: Element) {
    active.forEach((node, animation) => {
        if (scope.contains(node) || !node.isConnected) animation.cancel();
    });
}
export function watchMotion(root: HTMLElement) {
    const stop = () => cancelInside(root);
    document.addEventListener('visibilitychange', stop);
    return () => {
        document.removeEventListener('visibilitychange', stop);
        stop();
    };
}

export function play(el: Element | null | undefined, frames: Keyframe[], duration: number, delay = 0,
    remove?: Element, easing = ease, simple = false) {
    const level = el && mode(el);
    if (!el || (level !== 'full' && !(simple && level === 'simple'))) {
        remove?.remove();
        return;
    }
    const a = el.animate(frames, { duration, delay, easing, fill: 'backwards' });
    active.set(a, el);
    const release = () => { active.delete(a); remove?.remove(); };
    a.finished.then(release, release);
    return a;
}

export function piece(host: Element, name: string) {
    const part = document.createElement('i');
    part.setAttribute('aria-hidden', 'true');
    part.className = name;
    host.append(part);
    return part;
}

export function pop(el: Element | null, delay = 0) {
    return play(el, [{opacity: .25, scale: '.57'}, {opacity: 1, scale: '1.22', offset: .52},
        {scale: '.95', offset: .78}, {scale: '1'}], 348, delay);
}
export function shake(el: Element | null) {
    play(el, [0,-5,4,-2.6,2,-.8,0].map(x => ({ translate: x + 'px 0' })), 370, 0, undefined, 'ease-out');
}

export function stain(row: HTMLElement, color: string, x = 30, y = 18, duration = 570) {
    if (!fullMotion(row)) return;
    row.querySelector(':scope > .blot8')?.remove();
    const cover = piece(row, 'blot8');
    const ink = piece(cover, '');
    cover.style.cssText = '--px:' + x + 'px;--py:' + y + 'px;--ink:' + color;
    return play(ink, [{scale:'0',opacity:.94},{scale:'1.25',opacity:.65,offset:.5},
        {scale:'1.75',opacity:0}],duration,0,cover);
}

export function drawTick(el: Element | null, delay = 0) {
    const svg = el?.querySelector('svg');
    if (!svg || !fullMotion(svg)) return;
    const path = svg.querySelector('path,polyline');
    path?.setAttribute('pathLength','1');
    play(path,[{strokeDasharray:'1',strokeDashoffset:1},{strokeDasharray:'1',strokeDashoffset:0}],240,delay);
    pop(svg, delay + 65);
}

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : undefined;
const rhythm = [0, 10, -7, 7, -4, 14, -8];
const writingRuns = new WeakMap<HTMLElement, { ink: Animation; caret?: Animation }>();

// The settings sample and real answers share measured glyph boundaries and timing.
export function writing(node: HTMLElement, duration?: number) {
    const text = node.firstChild;
    const value = text?.textContent ?? '';
    if (text?.nodeType !== Node.TEXT_NODE || !value.trim() || value.length > 160 || /[\r\n]/u.test(value)) return;
    const width = node.getBoundingClientRect().width;
    if (width < 3) return;

    const letters = graphemes ? Array.from(graphemes.segment(value), part => part.segment) : Array.from(value);
    const grouped = letters.length > 18 || value.trim().split(/\s+/u).length > 3;
    const groupLimit = /\s/u.test(value.trim()) ? 10 : 5;
    const edge = node.scrollWidth > Math.ceil(width) ? Math.max(1, width - 13) : width;
    const range = document.createRange();
    range.setStart(text, 0);
    const marks = [{ px: 0, at: 0 }];
    let end = 0, groupSize = 0, at = 18;
    for (const [i, letter] of letters.entries()) {
        end += letter.length;
        if (/\s/u.test(letter)) continue;
        groupSize++;
        const next = letters[i + 1];
        const gap = !!next && /\s/u.test(next);
        const punctuation = /[,.?!;:–—、，。！？；：]/u.test(letter);
        if (grouped && marks.length > 1 && next && !punctuation && !(gap && groupSize >= 3) && groupSize < groupLimit) continue;

        range.setEnd(text, end);
        const bounds = range.getBoundingClientRect();
        const px = bounds.width;
        marks.push({ px: Math.min(px, edge), at });
        if (px >= edge - .3 || at >= 870) break;
        const beat = grouped ? 69 + Math.min(groupSize, 8) * 4 : 91 + Math.max(0, 8 - letters.length) * 4;
        at += beat + rhythm[(marks.length - 2) % rhythm.length] + (punctuation ? 57 : gap ? 33 : 0);
        groupSize = 0;
    }
    const last = marks[marks.length - 1];
    const total = last.at + 112;
    const clip = (right: number) => 'inset(-2px ' + right + 'px -2px -2px)';
    const ink: Keyframe[] = marks.map(({ px, at }, i) => ({
        offset: at / total, clipPath: clip(i === marks.length - 1 ? 0 : width - px),
        easing: 'steps(1,end)',
    }));
    ink.push({ offset: 1, clipPath: clip(0) });

    const position = (px: number) => 'translateX(' + Math.min(px, width - 1) + 'px)';
    const cursor: Keyframe[] = [{ offset: 0, transform: position(0), opacity: 0 }];
    for (let i = 1; i < marks.length; i++) {
        const mark = marks[i];
        if (i > 1) cursor.push({ offset: (mark.at - 20) / total,
            transform: position(marks[i - 1].px), opacity: .64, easing: 'ease-out' });
        cursor.push({ offset: (mark.at + 13) / total, transform: position(mark.px), opacity: .64 });
    }
    cursor.push({ offset: (last.at + 29) / total, transform: position(last.px), opacity: .64, easing: 'ease-out' },
        { offset: 1, transform: position(last.px), opacity: 0 });
    return { ms: duration ?? total, ink, cursor };
}

export function stopWriting(node: HTMLElement) {
    const run = writingRuns.get(node);
    run?.ink.cancel();
    run?.caret?.cancel();
    writingRuns.delete(node);
}

// Separate geometry reads from writes. Starting a caret before measuring the next
// row forces a new layout pass for each visible answer.
export function prepareWord(node: HTMLElement, duration?: number) {
    const level = mode(node);
    if (level === 'off') return;
    const plan = writing(node, duration);
    if (!plan) return;
    const parent = level === 'full' ? node.offsetParent : null;
    const pen = parent?.matches('.row,.specCurrent')
        ? { parent, x: node.offsetLeft, y: node.offsetTop + node.offsetHeight / 2 } : undefined;
    return (delay: number) => {
        stopWriting(node);
        const ink = play(node, plan.ink, plan.ms, delay, undefined, 'linear', true);
        if (!ink) return;
        let cursor: Animation | undefined;
        if (pen && fullMotion(node)) {
            const caret = piece(pen.parent, 'penCaret8');
            caret.style.left = pen.x + 'px';
            caret.style.top = pen.y + 'px';
            cursor = play(caret, plan.cursor, plan.ms, delay, caret, 'linear');
        }
        writingRuns.set(node, { ink, caret: cursor });
        const release = () => {
            if (writingRuns.get(node)?.ink === ink) writingRuns.delete(node);
        };
        ink.finished.then(release, () => { cursor?.cancel(); release(); });
        return ink;
    };
}

export function typeWord(node: HTMLElement, delay = 0, duration?: number) {
    return prepareWord(node, duration)?.(delay);
}

export function scatter(host: HTMLElement, x: number, y: number, kind: 'star'|'gather'|'paper', delay = 0) {
    if (!fullMotion(host)) return;
    // One geometry read before the burst. Nothing in the particle loop forces layout.
    const width = host.offsetWidth, height = host.offsetHeight;
    if (!width) return;
    const paper=kind==='paper',gather=kind==='gather',n=paper?48:gather?8:12;
    const colors=paper?['#138b92','#4faad8','#ecae40','#db6871','#82cbb6','#177ab4']:['#d17a0a','#f6af27','#ffda73','#e69d19'];
    for(let j=0;j<n;j++){
        const e=piece(host,'particle8 '+(paper?(j%5===0?'star8':''):j%3?'star8':'dust8'));
        const a=(j*2.39996+.2),size=paper?5+j%7:3+(j*5%9);
        e.style.cssText='--size:'+size+'px;--ink:'+colors[j%colors.length]+';left:'+x+'px;top:'+y+'px;'+(paper&&j%5?'height:'+(size*.67)+'px':'');
        const tx=Math.cos(a)*(24+((j*17)%48)),ty=Math.sin(a)*(11+j%9);
        if(paper){
            const dx=(j%2?1:-1)*(22+(j*37%100)/100*width*.56),h=Math.min(height*.81,108+j*49%253);
            play(e,[{opacity:0,transform:'translate(0,0) rotate(0)'},{opacity:1,offset:.1},{transform:'translate('+dx*.84+'px,-'+h+'px) rotate('+(340+j*12)+'deg) rotateX(155deg)',offset:.43,opacity:.98},{transform:'translate('+dx+'px,'+(27+j%3*32)+'px) rotate('+(550+j*32)+'deg) rotateX(490deg)',opacity:0}],1480+j%6*94,delay+j%7*17,e,'cubic-bezier(.21,.56,.39,1)');
        }else{
            const start='translate('+tx+'px,'+ty+'px) scale(.35) rotate(125deg)';
            const frames: Keyframe[]=gather?[{transform:start,opacity:0},{opacity:.95,offset:.33},{transform:'translate(0,0) scale(.9) rotate(-35deg)',opacity:1}]:
            [{transform:'translate(0,0) scale(.23)',opacity:0},{opacity:1,offset:.12},{transform:'translate('+tx*.77+'px,'+ty*.95+'px) scale(1) rotate(72deg)',offset:.48},{transform:start,opacity:0}];
            play(e,frames,gather?248:610+j%4*63,delay+j%4*12,e,gather?'ease-in':'ease-out')
        }
    }
}

function comet(host: HTMLElement, size: number) {
    const star = piece(host,'inkComet8');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns,'svg'), path = document.createElementNS(ns,'path');
    for (const [key,val] of Object.entries({width:String(size),height:String(size),viewBox:'0 0 24 24',
        fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round'}))
        svg.setAttribute(key,val);
    path.setAttribute('d',starPath);
    svg.append(path);
    star.append(svg);
    return star;
}

export function aiArrival(row: HTMLElement, badge: HTMLElement, delay = 0) {
    if (!fullMotion(row)) return;
    const x = 54;
    const y = row.offsetHeight / 2;
    const gap = Math.max(0, badge.getBoundingClientRect().left - row.getBoundingClientRect().left - x + 7);
    const glow = piece(row, 'glow8');
    play(glow, [{opacity:0,scale:'.1 1'},{opacity:1,scale:'.7 1',offset:.22},{opacity:0,scale:'1.2 1'}],800,delay,glow);
    scatter(row, x, y, 'gather',delay);
    scatter(row, x, y, 'star',delay + 218);
    const star = comet(row,19);
    star.style.left = x - 9 + 'px';
    star.style.top = y - 9 + 'px';
    play(star, [{opacity:0,transform:'scale(.3)'},{opacity:1,transform:'scale(1.44) rotate(14deg)',offset:.25},
        {opacity:1,transform:'translate('+gap*.67+'px,-9px) rotate(212deg)',offset:.71},
        {opacity:0,transform:'translate('+gap+'px,0) rotate(360deg)'}],775,delay+158,star);
    play(badge, [{scale:'.23',opacity:0},{scale:'1.32',opacity:1,offset:.7},{scale:'1',opacity:1}],366,delay+718);
}

export function quotaStar(host: HTMLElement) {
    if (!fullMotion(host)) return;
    const star = comet(host,20);
    star.style.cssText = 'right:16px;top:9px';
    play(star,[{opacity:.3,scale:'.5'},{opacity:1,scale:'1.55',offset:.26},{opacity:0,scale:'.1',rotate:'145deg'}],670,0,star);
}

export function finale(host: HTMLElement, kind: 'some'|'all'|'filled'|'round', delay = 0) {
    if (!fullMotion(host)) return;
    const partial = kind === 'some', ink = kind === 'all' ? '#228cd0' : '#159884';
    if (!partial) {
        host = host.closest<HTMLElement>('#right') ?? host;
        const beam = piece(host,'success8');
        beam.style.setProperty('--ink',ink);
        play(beam, [{opacity:0},{opacity:.96,offset:.31},{opacity:0}],820,delay,beam);
        const rail = host.querySelector('.rails');
        if (rail) {
            const wash = piece(rail,'wash8');
            play(wash,[{opacity:0,translate:'-60% 0'},{opacity:1,offset:.17},{opacity:1,offset:.72},{opacity:0,translate:'770% 0'}],829,delay,wash,'ease-in-out');
        }
        pop(host.querySelector('.finished8') || host.querySelector('.read-main,.courseCounts9 b'),delay+170);
        drawTick(host.querySelector('.finished8'),delay+250);
    }
    const notes = host.querySelectorAll('.rails .note8');
    // Cap the cost of a wave even on a page of several hundred questions.
    const stride=Math.max(1,Math.ceil(notes.length/36));
    let shown=0;
    for (let i = 0; i < notes.length; i += partial ? 1 : stride) {
        if (partial && !notes[i].parentElement?.matches('.miss,.bad')) continue;
        if (shown++ >= 36) break;
        play(notes[i], [{scale:'1'},{scale:'1 1.92',backgroundColor:partial?'#eb9d38':ink,offset:.48},{scale:'1'}],
            partial ? 532 : 364, delay+Math.round(i / notes.length * 536));
    }
    if (kind === 'round') scatter(host, host.offsetWidth * .5, host.offsetHeight * .89, 'paper',delay);
}
