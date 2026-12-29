import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import type { IQuestionRecord } from '@utils/logger';
import { fullMotion } from './Motion';
import { clamp, place } from './Viewport';

interface Props {
    rows: IQuestionRecord[]; active?: string; failed?: string; seek: number;
    done: (r: IQuestionRecord) => boolean; jump: (index:number, keepFocus?:boolean) => void;
    status: (q:IQuestionRecord['content']) => NonNullable<IQuestionRecord['content']['phase']>;
}

export function Rail({rows,active,failed,seek,done,jump,status}:Props) {
    const node = useRef<HTMLDivElement>(null), hint = useRef<HTMLDivElement>(null);
    const previous = useRef(-1);
    const selected = Math.max(0,rows.findIndex(r => r.id === active));
    function hit(e: PointerEvent | React.MouseEvent) {
        const cell = (e.target as Element).closest<HTMLElement>('i[data-i]');
        if (cell) return Number(cell.dataset.i);
        const box = e.currentTarget.getBoundingClientRect();
        return clamp(Math.floor((e.clientX - box.left)*rows.length/box.width),0,rows.length-1);
    }
    function inspect(index:number,refresh=false) {
        const rail = node.current!, tip = hint.current!, before = previous.current;
        if (before === index && !refresh) return;
        previous.current = index;
        rail.classList.toggle('inspect8',index >= 0);
        const full = fullMotion(rail);
        // Only touch the two neighbourhoods surrounding the last and current pointer.
        const positions = new Set<number>();
        for (const p of [before,index]) if (p >= 0)
            for (let k=Math.max(0,p-3); k<=Math.min(rows.length-1,p+3); k++) positions.add(k);
        for (const k of positions) {
            const tile = rail.children[k] as HTMLElement;
            if (!tile) continue;
            const distance = Math.abs(index-k);
            const near = index >= 0 && distance <= 3;
            tile.classList.toggle('near8', near);
            tile.style.setProperty('--sx8',near && full ? distance ? '.98' : '1.32' : '');
            tile.style.setProperty('--sy8',near && full ? String([1.78,1.44,1.22,1.07][distance]) : '');
        }
        const r = rows[index];
        if (!r) {tip.hidden=true;return;}
        const phase = status(r.content);
        const caption = {ready:'',queued:'AI 排队中',generating:'AI 补答中',querying:'查询中',
            missing:'尚未收录答案',error:'查询失败'}[phase];
        tip.firstElementChild!.textContent=String(r.content.order).padStart(2,'0');
        tip.lastElementChild!.textContent = [phase==='ready' ? r.content.answerText : caption,
            r.id===failed ? '未填入' : done(r) ? '已填入' : ''].filter(Boolean).join(' · ');
        tip.hidden = false;
        const rect = rail.children[index].getBoundingClientRect(), x = rect.left + rect.width/2;
        place(tip,x-tip.offsetWidth/2,rect.top-tip.offsetHeight-7);
        tip.style.setProperty('--x',clamp(x-tip.getBoundingClientRect().left,9,tip.offsetWidth-8)+'px');
    }
    useLayoutEffect(() => {
        if (previous.current >= 0) inspect(Math.min(previous.current,rows.length-1),true);
    },[rows,failed]);
    return <>
        <div ref={node} className="rails" role="slider" aria-label="逐题进度" aria-valuemin={1} aria-valuemax={rows.length}
             aria-valuenow={selected+1} tabIndex={0} onPointerMove={e => { if(e.pointerType !== 'touch') inspect(hit(e)); }}
             onPointerLeave={()=>inspect(-1)} onPointerCancel={()=>inspect(-1)} onBlur={()=>inspect(-1)}
             onClick={e=>{inspect(-1);jump(hit(e));}} onKeyDown={e=>{
                 const keys:Record<string,number> = {Home:0,End:rows.length-1,ArrowRight:selected+1,ArrowLeft:selected-1,
                    ArrowUp:selected+1,ArrowDown:selected-1};
                 if (e.key==='Enter' || e.key===' ') {
                     e.preventDefault(); const index=previous.current;inspect(-1);jump(index<0?selected:index);return;
                 }
                 if (e.key==='Escape' && previous.current>=0) {e.preventDefault();inspect(-1);return;}
                 if (Object.hasOwn(keys,e.key)) {e.preventDefault();inspect(-1);jump(keys[e.key],true);}
             }}>
            {rows.map((r,i)=>{
                const phase = status(r.content);
                const color = failed === r.id || phase === 'error' ? 'bad' : done(r) ? 'filled' :
                    phase === 'missing' ? 'miss' : phase === 'querying' ? i === seek ? 'reading' : 'grey' : phase === 'ready' ? '' : 'running';
                return <i key={r.id} data-i={i} className={color + (r.id === active ? ' is-picked' : '') +
                    (i && r.content.part !== rows[i-1].content.part ? ' divide' : '')}><span className="note8"/></i>;
            })}
        </div>
        <div ref={hint} className="railTip8" role="tooltip" hidden><span className="tinyN"/><b/></div>
    </>;
}
