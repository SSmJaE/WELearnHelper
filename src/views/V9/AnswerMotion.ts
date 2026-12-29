import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { IQuestionRecord } from '@utils/logger';
import { aiArrival, cancelInside, drawTick, finale, fullMotion, mode, piece, play, pop, shake, stain, prepareWord, stopWriting } from './Motion';
import { confirmFill, pulseMini } from './Flight';

// offsetTop is local to the positioned list, and remains stable during a transform.
export function visibleRows(list: HTMLElement, inset = 0) {
    const rows = list.getElementsByClassName('row') as HTMLCollectionOf<HTMLElement>;
    let low = 0, high = rows.length;
    const top = list.scrollTop + inset, bottom = list.scrollTop + list.clientHeight;
    if (bottom <= top) return [];
    while (low < high) {
        const index = (low + high) >> 1;
        const row = rows[index];
        if (row.offsetTop + row.offsetHeight <= top) low = index + 1;
        else high = index;
    }
    const visible: HTMLElement[] = [];
    for (let i = low; i < rows.length && rows[i].offsetTop < bottom; i++) visible.push(rows[i]);
    return visible;
}

export function turnPart(list: HTMLElement, direction: number, anchor: number) {
    if (!fullMotion(list)) return;
    cancelInside(list);
    if (direction) {
        play(list,[{opacity:.23,translate:direction*84+'px 0'},{translate:direction*-3+'px 0',opacity:1,offset:.72},
            {translate:'0 0'}],349);
    } else {
        for (const row of visibleRows(list)) {
            const delta = Number(row.dataset.i) - anchor;
            if (!delta) stain(row,'#52b4ed',24,17);
            else play(row,[{translate:'0 '+(delta > 0 ? -16 : 16)+'px',opacity:.1},
                {translate:'0 0',opacity:1}],321);
        }
    }
}

export function useNumber(value: number) {
    const ref = useRef<HTMLSpanElement>(null), last = useRef(value);
    useLayoutEffect(() => {
        const node = ref.current, prior = last.current;
        last.current = value;
        if (!node || prior === value || !node.parentElement || !fullMotion(node) || !node.offsetWidth) return;
        cancelInside(node.parentElement);
        const old = piece(node.parentElement, 'ghostDigit8');
        old.textContent = String(prior);
        play(old,[{opacity:1,transform:'translateY(0) rotateX(0)'},{opacity:0,transform:'translateY(-50%) rotateX(78deg)'}],184,0,old);
        play(node,[{opacity:0,transform:'translateY(38%) rotateX(-78deg)'},{opacity:1,transform:'translateY(-6%) rotateX(7deg)',offset:.68},
            {transform:'none'}],309,15);
    }, [value]);
    return ref;
}

type State = { answer?: string; filled: boolean; failed: boolean; pending: boolean; supplement: boolean };
type Options = {
    records: IQuestionRecord[]; rows: IQuestionRecord[]; list: RefObject<HTMLElement>; typed: boolean;
    busy: boolean; expected?: number; completed: number; ready: number; failed?: string; filtered: string; blocked: boolean;
    state: (record: IQuestionRecord) => State;
    manual: RefObject<{ id:string; delay:number } | undefined>;
    onComplete: () => void;
};

export function useAnswerMotion(opts: Options) {
    const { records, rows, list, typed, failed, filtered, blocked, busy, expected, ready, completed, manual } = opts;
    const previous = useRef<{ map: Map<string, State>; busy: boolean; expected?: number; completed: number; part: string }>();
    const nib = useRef<number>();
    const typingRuns = useRef(new Map<HTMLElement, Animation>()).current;
    const typingTop = useRef(0);
    function interruptTyping() {
        typingRuns.forEach((_, word) => stopWriting(word));
        typingRuns.clear();
    }
    useLayoutEffect(() => {
        const el = list.current!;
        const right = el.closest<HTMLElement>('#right')!;
        const scroll = () => { if (el.scrollTop !== typingTop.current) interruptTyping(); };
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') interruptTyping(); };
        el.addEventListener('scroll', scroll, { passive: true });
        el.addEventListener('wheel', interruptTyping, { passive: true });
        right.addEventListener('pointerdown', interruptTyping, true);
        document.addEventListener('keydown', escape);
        return () => {
            el.removeEventListener('scroll', scroll);
            el.removeEventListener('wheel', interruptTyping);
            right.removeEventListener('pointerdown', interruptTyping, true);
            document.removeEventListener('keydown', escape);
            interruptTyping();
        };
    }, [list]);
    useLayoutEffect(() => {
        const el = list.current!;
        const scope = el.closest<HTMLElement>('.wl9')!, right = el.closest<HTMLElement>('#right')!;
        const rail = right.querySelector<HTMLElement>('.rails')!;
        const prior = previous.current;
        const map = new Map<string, State>();
        for (const r of records) map.set(r.id,opts.state(r));
        previous.current = {map,busy,expected,completed,part:filtered};
        const mini = scope.querySelector<HTMLElement>('#mini:not([hidden])');
        const finished = !!prior?.busy && !busy && (prior.expected ?? 0) <= records.length && prior.map.size <= map.size;
        const allFilled = !!prior && !busy && prior.completed < completed && completed === records.length;
        if (mini && prior) {
            if (finished || allFilled) pulseMini(mini,true);
            else if (prior.completed < completed || records.some(r => map.get(r.id)?.answer &&
                !prior.map.get(r.id)?.answer)) pulseMini(mini,false);
        }
        if (finished && !blocked) opts.onComplete();
        const inactive = blocked || mode(el) === 'off' || prior && prior.part !== filtered;
        if (!typed || inactive || el.scrollTop !== typingTop.current) interruptTyping();
        if (inactive) return;
        typingTop.current = el.scrollTop;
        const full = fullMotion(el);
        // Look up just the rows on screen. Remember all IDs, including filtered and offscreen
        // results, so returning to a section never retypes answers already received.
        const onScreen = visibleRows(el);
        const byIndex = new Map(onScreen.map(n => [Number(n.dataset.i), n]));
        const writing = new Map<number, { word: HTMLElement; start: NonNullable<ReturnType<typeof prepareWord>>; delay: number }>();
        const maxTypingRows = 12;
        typingRuns.forEach((run, word) => {
            if (run.playState === 'running' && el.contains(word)) return;
            stopWriting(word);
            typingRuns.delete(word);
        });
        if (typed) for (const [i,row] of byIndex) {
            const record = rows[i];
            const id = record.id, answer = map.get(id)?.answer;
            if (!answer || answer === prior?.map.get(id)?.answer) continue;
            const word = row.querySelector<HTMLElement>('.word');
            if (!word) continue;
            if (typingRuns.delete(word)) stopWriting(word);
            if (record.content.raw.questionType === 7 || typingRuns.size + writing.size >= maxTypingRows) continue;
            const start = prepareWord(word);
            if (start) {
                const rank = writing.size;
                writing.set(i, { word, start, delay: Math.floor(rank / 4) * 60 + rank % 4 * 16 });
            }
        }
        if (!prior && full) {
            play(right.querySelector('.sectionInfo'),[{opacity:.1,translate:'0 13px'},{opacity:1,translate:'0 0'}],324);
            onScreen.slice(0,14).forEach((row,i) =>
                play(row,[{opacity:.14,translate:'0 27px'},{opacity:1,translate:'0 -1px',offset:.72},{translate:'0 0'}],284,23*i+25));
        }
        let pulses = 0, flights = 0, aiEffects = 0;
        const changedSeek = prior && onScreen.find(row=>row.classList.contains('seek8'));
        if (full && changedSeek) {
            const index=Number(changedSeek.dataset.i);
            const note=rail.children[index]?.firstElementChild;
            const y=changedSeek.offsetTop+Math.round((changedSeek.offsetHeight-24)/2);
            if (nib.current!==y) play(note,[{scale:'1 .42'},{scale:'1 1.45',offset:.52},{scale:'1 1'}],377);
        }
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i], now = map.get(r.id)!, was = prior?.map.get(r.id);
            const row = byIndex.get(i);
            const added = !!now.answer && now.answer !== was?.answer;
            const filled = now.filled && !was?.filled && !!prior;
            const error = now.failed && !was?.failed;
            if (!added && !filled && !error && !(was?.pending && !now.pending)) continue;
            const note = full && prior && pulses < 10 ? rail.children[i]?.firstElementChild : null;
            if (full && error && row) { shake(row); stain(row,'#ff9283',45); }
            if (note) {
                pulses++;
                if (error) shake(note);
                else if (filled) play(note,[{clipPath:'inset(100% 0 0)',backgroundColor:'#71d1c0'},
                    {clipPath:'inset(0)',backgroundColor:'#159985'}],360);
                else if (!row && added) play(note,[{backgroundColor:r.content.feedback?.source === 'ai_candidate' ? '#ffb82f' : '#28adbf',
                    scale:'1 2.3'},{scale:'1 1'}],658);
                else if (!now.pending) play(note,[{scale:'1 .42'},{scale:'1 1.45',offset:.52},{scale:'1 1'}],377);
            }
            if (!row) continue;
            if (added) {
                const badge = row.querySelector<HTMLElement>('.aiflag');
                const gold = full && badge && was && (was.supplement || !!was.answer) && aiEffects++ < 2;
                if (gold) aiArrival(row, badge!);
                else if (full && prior) stain(row, was && !was.pending ? '#80e8e0' : '#84d4ff',30,row.offsetHeight/2);
                const delay = gold ? 225 : prior ? 0 : Math.min(215, onScreen.indexOf(row)*23);
                if (full) pop(row.querySelector('b'), delay);
                const reveal = writing.get(i);
                if (reveal) {
                    const run = reveal.start(reveal.delay);
                    if (run) {
                        const word = reveal.word;
                        typingRuns.set(word, run);
                        const clear = () => { if (typingRuns.get(word) === run) typingRuns.delete(word); };
                        run.finished.then(clear, clear);
                    }
                }
            }
            if (filled && full) {
                const click = manual.current?.id === r.id ? manual.current : undefined;
                const delay = click?.delay || 0;
                drawTick(row.querySelector('.yes'),delay+90);
                const streak = piece(row,'streak8');
                streak.style.setProperty('--ink','#119987');
                play(streak,[{scale:'0 1',opacity:0},{scale:'1 1',opacity:1,offset:.55},{opacity:0}],514,delay,streak);
                if (!click && flights++ < 12) confirmFill(scope.querySelector('#fxLayer8')!,undefined,r.content.raw.element,r.content.answerText);
            }
        }
        const pen = el.querySelector<HTMLElement>('.seekNib8');
        const line = changedSeek || onScreen.find(row => row.classList.contains('seek8'));
        if (pen && line && full) {
            const y = line.offsetTop + Math.round((line.offsetHeight - 24) / 2);
            pen.style.transform = 'translateY(' + y + 'px)';
            pen.hidden = false;
            if (nib.current !== undefined && nib.current !== y)
                play(pen,[{transform:'translateY('+nib.current+'px)'},{transform:'translateY('+(y+4)+'px) scaleY(1.16)',offset:.64},
                    {transform:'translateY('+y+'px)'}],376);
            nib.current = y;
        } else {
            if (pen) pen.hidden = true;
            nib.current = undefined;
        }
        if (full && allFilled) finale(right,'filled',(manual.current?.delay ?? 0)+110);
        else if (full && finished && completed !== records.length) finale(right,ready === records.length && !failed ? 'all' : 'some',125);
    }, [records, typed, failed, filtered, blocked, busy, expected, completed, ready]);
}
