import { useLayoutEffect, useRef, type RefObject } from 'react';
import { cancelInside, fullMotion, play, quotaStar, watchMotion } from './Motion';
import { clearLayer } from './Flight';

const inkEase = 'cubic-bezier(.18,.7,.25,1)';

function animateWord(label:Element, intro=false) {
    if (!fullMotion(label)) return;
    const letters = [...label.querySelectorAll('.letter')];
    if (letters.some(c => c.getAnimations().length)) return;
    letters.forEach((c,i) => {
        const first=i===0;
        const f=first?'perspective(70px) rotateY(-70deg) rotate(-14deg) scale(.32)':'translateY(14px) rotate(8deg) scaleY(.64)';
        const y=first?-6:i%3===1?-5:-3.5;
        play(c,[
            {opacity:intro?0:1,transform:intro?f:'none'},
            {opacity:1,transform:'translateY('+y+'px) rotate('+(first?'-7':'-3')+'deg) scale(1.05,1.12)',offset:.46},
            {opacity:1,transform:'translateY(1px) scale(1.025,.945)',offset:.76},
            {opacity:1,transform:'none'}
        ],first?615:intro?525:422,(intro?37:24)*i,undefined,'cubic-bezier(.3,.15,.26,1)');
    });
    play(label.querySelector('.inkTail'),[{strokeDashoffset:1,opacity:0},{strokeDashoffset:0,opacity:1,offset:.44},
        {strokeDashoffset:0,opacity:1,offset:.71},{strokeDashoffset:-1,opacity:0}],710,intro?330:160,undefined,'ease-in-out');
}

export function sheetIn(el: HTMLElement, anchor: HTMLElement) {
    if (!fullMotion(el)) return;
    const r=el.getBoundingClientRect(), b=anchor.getBoundingClientRect();
    const right=b.left + b.width/2 > r.left + r.width/2, bottom=b.top+b.height/2 > r.top + r.height/2;
    const start='inset('+[bottom?'70%':'0',right?'0':'78%',bottom?'0':'70%',right?'78%':'0'].join(' ')+' round 13px)';
    play(el,[{clipPath:start,opacity:.24},{clipPath:'inset(0 round 8px)',opacity:1,offset:.83},
        {clipPath:'inset(-32px round 8px)',opacity:1}],390,0,undefined,inkEase);
    play(el.querySelector('.folio-head,.winhead'),[{transform:'translate('+(right?22:-22)+'px,'+(bottom?15:-15)+'px) rotate('+
        (right?2:-2)+'deg)'},{transform:'translateX('+(right?-2:2)+'px)',offset:.69},{transform:'none'}],450,0,undefined,inkEase);
    play(el.querySelector('.folio-paper,.auxbody'),[{opacity:.35,transform:'translateY(-17px)'},{opacity:1,transform:'none'}],280,52,undefined,inkEase);
}

function fold(dock: HTMLElement, before: DOMRect, mini:boolean) {
    const surface = dock.querySelector<HTMLElement>('#right')!, button = dock.querySelector<HTMLElement>('#mini')!;
    if (!fullMotion(dock)) return;
    const now = dock.getBoundingClientRect();
    const large = mini ? before : now, small = mini ? now : before;
    if (!large.height || large.width < 100) return;
    const x = small.right-large.right, y=small.top-large.top;
    const sx = 48/large.width, sy = 48/large.height;
    const pose = (fraction:number,turn:number,skew:number,lift:number,w:number,h:number) =>
        'translate('+x*fraction+'px,'+(y*fraction+lift)+'px) perspective(1000px) rotate('+turn+'deg) rotateX('+skew+'deg) scale('+w+','+h+')';
    const closed = pose(1,0,0,0,sx,sy), open=pose(0,0,0,0,1,1);
    if (mini) {
        dock.style.setProperty('--oldW',large.width+'px');
        dock.style.setProperty('--oldH',large.height+'px');
        dock.style.setProperty('--oldX',large.left-small.left+'px');
        dock.style.setProperty('--oldY',large.top-small.top+'px');
        surface.inert = true;
    }
    dock.classList.add(mini?'folding':'unfolding');
    const frames=mini ? [
        {opacity:1,transform:open},{opacity:1,transform:pose(.18,1.6,12,1,.94,.69),offset:.3},
        {opacity:.78,transform:pose(.65,-4,31,4,.54,Math.max(sy,.145)),offset:.69},{opacity:0,transform:closed}
    ] : [
        {opacity:.36,transform:closed},{opacity:.96,transform:pose(.23,-1.5,14,1,.91,.61),offset:.53},
        {opacity:1,transform:pose(0,0,0,0,1,1.016),offset:.82},{opacity:1,transform:open}
    ];
    const a=play(surface,frames.map(k=>({...k,transformOrigin:'right top'})),mini?315:410,0,undefined,
        mini?'cubic-bezier(.48,.05,.66,.9)':'cubic-bezier(.14,.58,.27,1)');
    if (mini) play(button,[{opacity:.1,scale:'.44',rotate:'-18deg'},{opacity:1,scale:'1.13',rotate:'4deg',offset:.65},
        {opacity:1,scale:'1',rotate:'0deg'}],300,126,undefined,inkEase);
    let complete = false;
    function finish() {
        if (complete) return;
        complete = true;
        dock.classList.remove('folding','unfolding');
        surface.inert = false;
        dock.removeEventListener('pointerdown',finish,true);
        window.removeEventListener('resize',finish);
        a?.cancel();
    }
    dock.addEventListener('pointerdown',finish,true);
    window.addEventListener('resize',finish);
    if (a) a.finished.then(finish,finish); else finish();
    return finish;
}

export function useShellMotion(root:RefObject<HTMLDivElement>, dock:RefObject<HTMLElement>, mini:boolean,
    effects:string, first:string|undefined, quota:string|undefined, step?:number) {
    const last = useRef<{ first?:string; url:string; step?:number }>();
    const position = useRef<DOMRect>();
    const started = useRef(false);
    const incoming = useRef<() => void>();
    const prepare = () => { position.current = dock.current?.getBoundingClientRect(); };
    useLayoutEffect(() => {
        const host=root.current!, panel=dock.current!;
        const stop=watchMotion(host);
        const label=panel.querySelector<HTMLElement>('.wordType')!;
        let timer:number|undefined;
        function enter(e:PointerEvent) {
            if (e.pointerType !== 'mouse' || e.buttons) return;
            timer=window.setTimeout(()=>{if(label.matches(':hover')) animateWord(label);},115);
        }
        const leave=()=>clearTimeout(timer);
        const clear=()=>{ incoming.current?.(); clearLayer(host.querySelector('#fxLayer8')!); };
        const interrupt=()=>{ incoming.current?.(); };
        panel.addEventListener('pointerdown',interrupt,true);
        label.addEventListener('pointerenter',enter);
        label.addEventListener('pointerleave',leave);
        label.addEventListener('pointerdown',leave);
        window.addEventListener('scroll',clear,{passive:true});
        window.addEventListener('resize',clear);
        if (!panel.classList.contains('mini')) animateWord(label,true);
        return () => {
            leave(); stop();
            panel.removeEventListener('pointerdown',interrupt,true);
            label.removeEventListener('pointerenter',enter);
            label.removeEventListener('pointerleave',leave);
            label.removeEventListener('pointerdown',leave);
            window.removeEventListener('scroll',clear);
            window.removeEventListener('resize',clear);
        };
    }, []);
    useLayoutEffect(() => {
        const box=position.current;
        position.current=undefined;
        if (box && dock.current) {
            clearLayer(root.current!.querySelector('#fxLayer8')!);
            return fold(dock.current,box,mini);
        }
    },[mini]);
    useLayoutEffect(() => {
        const panel=dock.current!,host=root.current!;
        if (mini || !fullMotion(panel)) { last.current=undefined; return; }
        const prev=last.current;
        if (prev && (prev.url!==location.href || first!==prev.first ||
            (step !== undefined && prev.step !== undefined && step > prev.step))) {
            incoming.current?.();
            clearLayer(host.querySelector('#fxLayer8')!);
            const fade = first ? play(panel.querySelector('#answerRows'),[
                { opacity:0, transform:prev.first?'none':'translateY(5px)' },
                { opacity:1, transform:'none' }
            ],180,0,undefined,inkEase) : undefined;
            incoming.current = () => fade?.cancel();
        }
        if (!first && !prev && !started.current) {
            play(panel.querySelector('.inkTitle'),[{opacity:0,clipPath:'inset(-2% 100% -2% 0)'},{opacity:1,offset:.24},
                {opacity:1,clipPath:'inset(-2% 0 -2% 0)'}],875,90,undefined,inkEase);
            play(panel.querySelector('.roman'),[{opacity:.2,transform:'translateY(-4px)'},{opacity:1,transform:'none'}],510,340,undefined,inkEase);
        }
        started.current = true;
        last.current = {first, url:location.href, step};
    }, [first,mini,step,effects,location.href]);
    useLayoutEffect(()=>{
        if (effects !== 'full') cancelInside(root.current!);
    },[effects]);
    useLayoutEffect(()=>{
        const counter = dock.current?.querySelector<HTMLElement>('.counter') ?? dock.current?.querySelector<HTMLElement>('.head');
        if (quota && counter) quotaStar(counter);
    },[quota]);
    return prepare;
}
