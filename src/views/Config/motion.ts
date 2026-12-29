import { store } from '@store';
import { playback } from '../V9/Motion';

export function motion() {
    return document.hidden ? 'off' : playback(store.userSettings.effects);
}

export function move(el: Element | null, frames: Keyframe[], duration: number, delay = 0,
    easing = 'cubic-bezier(.18,.7,.25,1)') {
    if (motion() === 'full') return el?.animate?.(frames, { duration, delay, easing, fill: 'backwards' });
}

export function unfold(panel: HTMLElement, trigger: Element | null) {
    const box = panel.getBoundingClientRect();
    const anchor = trigger?.getBoundingClientRect();
    const right = !anchor || anchor.left + anchor.width / 2 > box.left + box.width / 2;
    const below = !!anchor && anchor.top + anchor.height / 2 > box.top + box.height / 2;
    const edge = [below ? '70%' : '0', right ? '0' : '43%', below ? '0' : '70%', right ? '43%' : '0'];
    move(panel, [
        { clipPath: 'inset(' + edge.join(' ') + ' round 13px)', opacity: .24 },
        { clipPath: 'inset(0 0 0 0 round 8px)', opacity: 1, offset: .83 },
        { clipPath: 'inset(-32px round 8px)', opacity: 1 },
    ], 480);
    move(panel.querySelector('.winhead'), [
        { transform: 'translateY(' + (below ? 12 : -12) + 'px)' },
        { transform: 'translateY(' + (below ? -2 : 2) + 'px)', offset: .69 }, { transform: 'none' },
    ], 518);
    panel.querySelectorAll('.tabs button').forEach((el, i) => move(el, [
        { opacity: .4, transform: 'scale(.77) translateY(-7px)' }, { opacity: 1, transform: 'none' },
    ], 220, 38 + 24 * i));
    panel.querySelectorAll('.keycap').forEach((el, i) => move(el, [
        { scale: '.65' }, { scale: '1.12', offset: .6 }, { scale: '1' },
    ], 285, i * 24 + 74));
}

export function signal(button: HTMLElement, delay: number) {
    move(button.querySelector('.keycap'), [
        { scale: '1' }, { scale: '.9', offset: .18 }, { scale: '1.07', offset: .62 }, { scale: '1' },
    ], 298, delay);
    if (button.getAttribute('aria-checked') === 'true')
        move(button.querySelector('path'), [
            { strokeDasharray: '24 24', strokeDashoffset: '24' }, { strokeDasharray: '24 24', strokeDashoffset: '0' },
        ], 285, delay + 15);
    move(button.closest('.line')!.querySelector('.inkSignal'), [
        { scale: '.03 1', opacity: .75 }, { opacity: .55, offset: .52 }, { scale: '1 1', opacity: 0 },
    ], 449, delay);
}

export function linkKeys(start: HTMLElement, end: HTMLElement) {
    if (motion() !== 'full' || !start.animate) return;
    const host = start.closest('.setting')!, panel = start.closest('#prefs')!;
    const box = panel.getBoundingClientRect(), viewport = host.getBoundingClientRect();
    const a = start.getBoundingClientRect(), b = end.getBoundingClientRect();
    if ([a, b].some(r => r.top < viewport.top || r.bottom > viewport.bottom)) return;
    const x = a.right - box.left - 1, y = a.top - box.top + a.height / 2 - 1;
    const target = b.top - box.top + b.height / 2 - 1, d = target > y ? 10 : -10;
    const edge = Math.min(x + 15, panel.clientWidth - 3);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
    svg.setAttribute('class', 'wire');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', String(panel.clientWidth));
    svg.setAttribute('height', String(panel.clientHeight));
    path.setAttribute('d', `M${x} ${y} Q${edge} ${y} ${edge} ${y+d} L${edge} ${target-d} Q${edge} ${target} ${x} ${target}`);
    path.setAttribute('pathLength', '1');
    svg.append(path);
    panel.append(svg);
    const remove = () => { svg.remove(); host.removeEventListener('scroll', remove); };
    host.addEventListener('scroll', remove, { once: true });
    const animation = move(path, [
        { strokeDashoffset: '.28', opacity: 0 }, { opacity: 1, offset: .22 },
        { opacity: .88, offset: .79 }, { strokeDashoffset: '-1', opacity: 0 },
    ], 438, 0, 'cubic-bezier(.36,.02,.36,1)');
    if (animation) animation.onfinish = animation.oncancel = remove;
    else remove();
}
