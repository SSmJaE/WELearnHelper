import { useLayoutEffect, useRef, useState } from 'react';
import { useStore } from '@store';
import { Icon } from '../V9/Art';
import { motion } from './motion';

import { cancelInside, piece, play as animate, prepareWord, usePlayback } from '../V9/Motion';

function play(area: HTMLDivElement, follow: boolean, typing: boolean, delay: number) {
    const fx = motion();
    if (fx === 'off' || !area.animate) return;
    const full = fx === 'full';
    const find = (selector: string) => area.querySelector<HTMLElement>(selector)!;
    const field = find('.inkField b'), answer = find('.specWord'), badge = find('.specAI');
    function tween(node: HTMLElement, frames: Keyframe[], duration: number, after: number,
        easing = 'cubic-bezier(.22,.7,.18,1)', remove=false) {
        animate(node,frames,duration,delay+after,remove ? node : undefined,easing,true);
    }
    const startTyping = typing ? prepareWord(answer) : undefined;
    const begin = full && follow ? 255 : 130;
    const fade = [{ opacity: 0 }, { opacity: 1 }];
    const box = area.getBoundingClientRect();
    function center(el: HTMLElement) {
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2 - box.left - area.clientLeft,
            y: rect.top + rect.height / 2 - box.top - area.clientTop };
    }
    const source = center(answer), target = center(field), light = center(badge);
    if (follow) tween(find('.specRows'), [
        { transform: 'translateY(0)' }, { transform: 'translateY(-30px)' },
    ], full ? 452 : 160, 10);
    tween(find('.specCurrent'), fade, 185, 65);
    const typed = startTyping?.(delay + begin);
    if (!typed) tween(answer, fade, 95, begin);
    const written = begin + Number(typed?.effect?.getTiming().duration ?? 95);
    const flash = written + 125, arrive = flash + (full ? 590 : 130);
    tween(badge,full ? [{opacity:0,scale:'.35'},{opacity:1,scale:'1.2',offset:.7},{opacity:1,scale:'1'}] : fade,
        full?330:120,begin+45);
    tween(field, full ? [
        { opacity: 0, translate: '0 -3px' }, { opacity: 1, translate: '0 1px', offset: .58 },
        { opacity: 1, translate: '0 0' },
    ] : fade, full ? 251 : 165, arrive - 52);
    if (full) {
        area.querySelectorAll<HTMLElement>('.specRail i:nth-child(-n+6)').forEach((mark, i) =>
            tween(mark, [{ scale: '.12 .75', opacity: .15 }, { scale: '1 1.5', opacity: 1, offset: .62 },
                { scale: '1' }], 292, 42 * i));
        for (let i=0;i<10;i++) {
            const angle=i*2.4, size=2+i%3, radius=15+i*13%22;
            const star=piece(area,'spark');
            star.style.cssText='left:'+light.x+'px;top:'+light.y+'px;width:'+size+'px;height:'+size+'px';
            tween(star,[{opacity:0,transform:'scale(.2)'},{opacity:1,offset:.2},{opacity:0,
                transform:'translate('+Math.cos(angle)*radius+'px,'+Math.sin(angle)*radius+'px) rotate(130deg) scale(.45)'}],
                534,begin+66+i*8,'ease-out',true);
        }
        const marker = piece(area,'flyingWord');
        marker.textContent = answer.textContent;
        marker.style.left = (source.x-marker.offsetWidth/2)+'px';
        marker.style.top = (source.y-marker.offsetHeight/2)+'px';
        const dx=target.x-source.x,dy=target.y-source.y;
        const points = Array.from({length:21},(_,i)=>{
            const t=i/20,u=Math.sin(Math.PI*t);
            return {opacity:Math.min(t*9,(1-t)*8,1),
                transform:'translate('+(dx*t+(Math.abs(dx)<90 ? u*27 : 0))+'px,'+(dy*t-Math.min(53,source.y-15)*u)+
                'px) rotate('+(-9*u)+'deg) scale('+(1+.22*u)+')'};
        });
        tween(marker,points,590,flash,'cubic-bezier(.25,.25,.35,1)',true);
        tween(find('.inkField'), [{ backgroundColor: '#bce7f8' }, { backgroundColor: 'transparent' }], 520, arrive);
    }
    return () => cancelInside(area);
}

export function Preview({ opening }: { opening: boolean }) {
    const { effects: preference, autoScrollDown, enableTyping } = useStore().userSettings;
    const effects = usePlayback(preference);
    const ref = useRef<HTMLDivElement>(null);
    const first = useRef(true);
    const [replay, setReplay] = useState(0);
    useLayoutEffect(() => {
        const delay = first.current ? (opening ? 480 : 223) : 100;
        first.current = false;
        return play(ref.current!, autoScrollDown, enableTyping, delay);
    }, [effects, autoScrollDown, enableTyping, replay]);
    return <section className="tryArea" aria-label="效果预览">
        <div className="tryCaption"><strong>效果预览</strong>
            <button type="button" onClick={e => {
                animate(e.currentTarget.querySelector('svg'),[{rotate:'-320deg'},{rotate:'0deg'}],480);
                setReplay(n => n + 1);
            }}><Icon name="loop" size={15} />重播</button>
        </div>
        <div className="demoPage" ref={ref} aria-hidden="true">
            <div className="tryPage"><div className="tryNo">09</div>
                <p>WELearn <span className="inkField"><b>Helper</b></span></p>
            </div>
            <div className="specList">
                <div className="specRail">{Array.from({ length: 9 }, (_, i) => <i key={i} />)}</div>
                <div className="specCut"><div className="specRows" style={{ transform: autoScrollDown ? 'translateY(-30px)' : 'translateY(-60px)' }}>
                    <div><em>06</em>Read</div><div><em>07</em>Listen</div><div><em>08</em>Write</div>
                    <div className="specCurrent"><em>09</em><span className="specWord">Helper</span>
                        <span className="specAI"><Icon name="stars" size={13} />AI</span></div>
                    <div><em>10</em>Review</div>
                </div></div>
            </div>
        </div>
    </section>;
}
