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

// The settings sample and real answers share measured glyph boundaries and timing.
export function writing(node: HTMLElement, duration?: number) {
    const text = node.firstChild, width = node.clientWidth || node.getBoundingClientRect().width;
    if (!text || text.nodeType !== Node.TEXT_NODE || !width) return;
    const range = document.createRange();
    range.setStart(text, 0);
    const marks = [{ px: 0, at: 0 }];
    let units = 0, index = 0;
    const edge = node.scrollWidth > width + 1 ? Math.max(12, width - 13) : width;
    for (const char of text.textContent || '') {
        index += char.length;
        range.setEnd(text, index);
        const px = range.getBoundingClientRect().width;
        units += /\s/u.test(char) ? 1.75 : /[,.?!;:，。！？]/u.test(char) ? 2 :
            1 + [.01,.13,-.08,.05,-.06,.14,-.10][(marks.length - 1) % 7];
        marks.push({px: Math.min(px,width), at: units});
        if (px >= edge - .3 || marks.length > 46) break;
    }
    if (!units) return;
    marks[marks.length - 1].px = width;
    const ms = duration ?? Math.min(850, Math.max(350, Math.round(290 + units * 41)));
    return { ms, ink: marks.map(m => ({offset: m.at / units,
            clipPath: 'inset(0 ' + Math.max(0,width - m.px) + 'px 0 0)', easing:'steps(1,end)'})),
        cursor: marks.map(m => ({offset: m.at / units,
            transform: 'translateX(' + Math.max(0, m.px - 1) + 'px)', easing:'steps(1,end)'})) };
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
        ? { parent, x:node.offsetLeft, y:parent.clientHeight / 2 - 9 } : undefined;
    return (delay: number) => {
        const prior=pen?.parent.querySelector(':scope > .penCaret8');
        if (prior) { cancelInside(node);cancelInside(prior);prior.remove(); }
        const run = play(node, plan.ink, plan.ms, delay, undefined, 'linear', true);
        if (pen) {
            const caret = piece(pen.parent, 'penCaret8');
            caret.style.left = pen.x + 'px';
            caret.style.top = pen.y + 'px';
            play(caret, plan.cursor, plan.ms, delay, caret, 'linear');
        }
        return run;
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
