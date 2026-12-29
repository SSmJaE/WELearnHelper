import { cancelInside, fullMotion, piece, play, pop, stain } from './Motion';

type Point = { x:number; y:number };
export function center(box: DOMRect) { return { x: box.left + box.width / 2, y: box.top + box.height / 2 }; }

export function flight(layer: HTMLElement, from: Point, to: Point, text: string, round: boolean, start = 0) {
    if (!fullMotion(layer)) return 0;
    const distance = Math.hypot(to.x-from.x, to.y-from.y);
    if (distance < 38) return 0;
    const mid = { x:(from.x + to.x) / 2, y:Math.max(12, Math.min(from.y,to.y) - Math.min(155,distance*.34)) };
    const ns='http://www.w3.org/2000/svg', trail=document.createElementNS(ns,'svg'), curve=document.createElementNS(ns,'path');
    trail.setAttribute('class','trail8');
    trail.setAttribute('width','100%');
    trail.setAttribute('height','100%');
    curve.setAttribute('d','M'+from.x+' '+from.y+' Q'+mid.x+' '+mid.y+' '+to.x+' '+to.y);
    for (const [name,v] of Object.entries({ stroke:'#1f9fc9','stroke-width':'2.1',fill:'none',pathLength:'1',
        'stroke-dasharray':'.27 1','stroke-linecap':'round' })) curve.setAttribute(name,v);
    trail.append(curve);
    layer.append(trail);
    const token = piece(layer, 'flight8' + (round ? ' round' : ''));
    token.textContent = text;
    const frames = Array.from({length:23}, (_,i) => {
        const t = i / 22, u = 1 - t;
        const xy = (k: keyof Point) => u*u*from[k] + 2*u*t*mid[k] + t*t*to[k];
        return {transform:'translate('+xy('x')+'px,'+xy('y')+'px) rotate('+(Math.sin(t*Math.PI)*-9)+'deg) scale('+
            (1+Math.sin(t*Math.PI)*.28-t**7*.48)+')', opacity:Math.min(1,(1-t)*10)};
    });
    const duration = Math.max(480,Math.min(620,432 + distance * .21)), ease = 'cubic-bezier(.24,.16,.44,1)';
    play(curve,[{strokeDashoffset:.27,opacity:.3},{opacity:1,offset:.4},{strokeDashoffset:-1,opacity:0}],duration+55,start,trail,ease);
    play(token,frames,duration,start,token,ease);
    return duration + start - 26;
}

function visible(box: DOMRect) {
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.left < innerWidth && box.right > 0;
}

// Keep hover and success decoration off the course DOM. Never read learner text or change focus.
export function highlight(host: HTMLElement, target?: HTMLElement, point?:Point) {
    if (!target?.isConnected || target.ownerDocument !== document || !fullMotion(host)) return;
    const box = target.getBoundingClientRect();
    if (!visible(box)) return;
    host.querySelectorAll('.twin9').forEach(old=>{ cancelInside(old); old.remove(); });
    const twin = piece(host, 'twin9');
    Object.assign(twin.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
    const ink = point ? stain(twin,'#f9a3b0',point.x-box.left,point.y-box.top,470)
        : stain(twin,'#f7bac9',16,box.height/2,455);
    const remove = () => twin.remove();
    if (ink) ink.finished.then(remove,remove); else remove();
}

export function confirmFill(layer: HTMLElement, from: Point | undefined, target: HTMLElement | undefined, answer: string) {
    if (!target?.isConnected || target.ownerDocument !== document || !fullMotion(layer)) return 0;
    const check = 'input:is([type=radio],[type=checkbox]):checked,[role=radio][aria-checked=true],[role=checkbox][aria-checked=true]';
    const choices = target.matches(check) ? [target] : [...target.querySelectorAll<HTMLElement>(check)];
    const fields = 'input:not([type]),input[type=text],textarea,[contenteditable=true]';
    const boxes = choices.length ? choices : target.matches(fields) ? [target] : [...target.querySelectorAll<HTMLElement>(fields)];
    const view = boxes.slice(0,8).map(n => {
        const box = n.getBoundingClientRect();
        return !box.width && n instanceof HTMLInputElement && n.labels?.length ? n.labels[0].getBoundingClientRect() : box;
    }).filter(visible);
    // Ambiguous groups only get a single indication on the question.
    const letters = /^([A-H]{1,8})(?:[.、:：)）\s]|$)/i.exec(answer)?.[1];
    const multi = choices.length > 1 && letters?.length === view.length && view.length === choices.length;
    const marks = multi || boxes.length === 1 && view.length ? view : [target.getBoundingClientRect()].filter(visible);
    let delay = 0;
    const arrivals = marks.map((box,index) => {
        const to = center(box);
        if (to.y < 0 || to.y > innerHeight) return undefined;
        const content = multi ? letters![index] : choices.length && letters ? letters : answer.length < 18 ? answer : '✎';
        if (from) delay = Math.max(delay,flight(layer, from, to, content, !!choices.length, index * 77));
        return {box,to};
    });
    for (const arrival of arrivals) {
        if (!arrival) continue;
        const {box,to} = arrival;
        const ring = piece(layer,'rip8');
        ring.style.cssText = 'left:'+(to.x-19)+'px;top:'+(to.y-19)+'px;--ink:#10a895';
        play(ring,[{scale:'.31',opacity:0},{scale:'.7',opacity:.9,offset:.21},{scale:'2.24',opacity:0}],515,delay,ring);
        const stroke = piece(layer,'landing9');
        Object.assign(stroke.style,{left:box.left+'px',top:box.top+'px',width:box.width+'px',height:box.height+'px'});
        if (choices.length) {
            play(stroke,[{scale:'.15',opacity:0},{scale:'1.27',opacity:1,offset:.54},{scale:'.94',offset:.8},
                {scale:'1',opacity:0}],333,delay,stroke);
        } else {
            play(stroke,[{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 -2px 0 0)'}],255,delay);
            const line = piece(stroke,'penSweep8');
            play(line,[{scale:'0 1'},{opacity:1,scale:'1 1',offset:.6},{scale:'1 1',opacity:0}],435,delay,stroke);
        }
    }
    const bounds = target.getBoundingClientRect();
    if (visible(bounds)) {
        const wash = piece(layer,'landWash9');
        Object.assign(wash.style,{left:bounds.left+'px',top:bounds.top+'px',width:bounds.width+'px',height:bounds.height+'px'});
        play(wash,[{opacity:0},{opacity:.82,offset:.27},{opacity:0}],625,delay,wash);
    }
    return delay;
}

export function pulseMini(el: HTMLElement, done: boolean) {
    if (!fullMotion(el)) return;
    if (done) {
        el.classList.add('done');
        const clear = () => el.classList.remove('done');
        const ring = el.getAnimations().find(a => 'animationName' in a && a.animationName === 'wl9-finishRing');
        if (ring) ring.finished.then(clear,clear);
        else clear();
        return;
    }
    pop(el.firstElementChild);
    const flash = piece(el,'miniPulse9');
    play(flash,[{opacity:0},{opacity:.96,offset:.31},{opacity:0}],820,0,flash);
}

export function clearLayer(layer: HTMLElement) {
    cancelInside(layer);
    layer.replaceChildren();
}
