import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { store } from '@store';
import type { IQuestionContent, IQuestionRecord } from '@utils/logger';
import { answerNotice } from '@utils/logger/presentation';
import { Icon } from './Art';
import Action from './Action';
import { targetOf, type Target } from './Feedback';
import { cancelInside, drawTick, fullMotion, play, stain } from './Motion';
import { center, confirmFill, highlight } from './Flight';
import { turnPart, useAnswerMotion, useNumber, visibleRows } from './AnswerMotion';
import { Rail } from './Rail';
import { Parts, ScrollBar } from './Parts';
import { chapterIn, followRow, useRowPreview, retryMotion } from './RowMotion';
import { clamp, place, usePosition, type Notify } from './Viewport';
import { DraftTools, lengthLabel, optionText, type DraftPair } from './Reading';

export function status(q: IQuestionContent) {
    return q.phase || (q.info.content === '无答案' || !q.answerText?.trim() ? 'missing' : 'ready');
}
const phaseText = {
    querying: '查询中', queued: 'AI 排队中', generating: 'AI 补答中',
    missing: '尚未收录答案', error: '查询失败', ready: '',
};
const number = (q: IQuestionContent) => String(q.order).padStart(2, '0');
const isAI = (q: IQuestionContent) => q.info.content === 'AI 参考' || q.feedback?.source === 'ai_candidate';
const Flag = () => <span className="aiflag" aria-label="AI 补答" data-tip="由 AI 提供的参考答案">
    <Icon name="stars" size={15}/>AI</span>;
const label = (q: IQuestionContent) => q.part || '其他题目';

const Word = memo(function Word({ value, kind }: { value: string; kind?: number }) {
    const parts = optionText(value, kind);
    return <>{parts && <b className={parts[1].length > 1 ? 'multi8' : undefined}>{parts[1]}</b>}
        <span className={'word typing' + (parts ? '' : ' wide')}>{parts?.[2] || value}</span></>;
});

function CopyAnswer({ answer, notify }: { answer: string; notify: Notify }) {
    const node = useRef<HTMLButtonElement>(null);
    const [copied, set] = useState(false);
    const locked = useRef(false);
    useLayoutEffect(() => {
        if (!copied) return;
        drawTick(node.current);
        play(node.current,[{scale:'.92'},{scale:'1.065',offset:.67},{scale:'1'}],246);
        const restore = window.setTimeout(() => { locked.current = false; set(false); }, 1100);
        return () => clearTimeout(restore);
    }, [copied]);
    async function copy() {
        if (locked.current) return;
        locked.current = true;
        const el = node.current!;
        const start = performance.now();
        el.querySelectorAll('rect').forEach((r,i) =>
            play(r,[{translate:'0 0'},{translate:i ? '-3px -3px' : '3px 3px'}],154));
        try {
            await navigator.clipboard.writeText(answer);
            const delay = 165 - (performance.now() - start);
            if (fullMotion(el) && delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
            if (el.isConnected) set(true);
        } catch {
            locked.current = false;
            if (el.isConnected) notify({text:'无法访问剪贴板，请选中答案后复制。',tone:'warn'});
        }
    }
    return <button className={'btn move copy9' + (copied ? ' copied8' : '')} onClick={copy} ref={node}
        aria-live="polite" aria-disabled={copied}>
        {copied ? <><Icon name="tick" size={15}/>已复制</> : <>
            <svg className="copyInk8" width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="2" y="2" rx="2" width="10" height="11"/><rect fill="white" x="6" y="6" rx="2" width="10" height="11"/>
            </svg>复制答案</>}
    </button>;
}

function Blank({ phase, notice }: { phase: ReturnType<typeof status>; notice?: string }) {
    const pending = phase === 'queued' || phase === 'generating' || phase === 'querying';
    return <span className={'empty ' + (pending ? 'asynchronous' : 'changed')}>
        {phase === 'querying' ? <i className="placeholder" aria-label="查询中"/> : <>
            {phase === 'queued' && <Icon name="clock" size={14}/>}
            {phase === 'generating' && <Icon name="stars" size={16}/>}
            {phase === 'error' && <Icon name="alert" size={15}/>}
            {phase === 'error' && notice?.includes('AI 补答') ?
                /次数已用完|暂不可用/.test(notice) ? '尚未收录答案' : 'AI 补答失败' :
                phaseText[phase]}{phase === 'generating' && <i className="dots"/>}
        </>}
    </span>;
}

interface View {
    dock: RefObject<HTMLElement>; records: IQuestionRecord[]; blocked: boolean;
    notify: Notify; feedback: (target: Target) => void; follow: boolean; typing: boolean;
    quota?: string;
    control?: { stop: () => void; expected: number };
}

export function Answers({ dock, records, blocked, notify, feedback, follow, typing, quota, control }: View) {
    const list = useRef<HTMLDivElement>(null), manual = useRef<{id:string; delay:number}>();
    const [part, setPart] = useState('');
    const [active, select] = useState<string>();
    const [picked,pick] = useState<string>();
    const highlightRow = useRowPreview(list);
    const [chapter, setChapter] = useState('');
    const [busy, setBusy] = useState<string>();
    const [revising, setRevising] = useState<{ id: string; label: string }>();
    const [drafts, setDrafts] = useState<Record<string, DraftPair>>({});
    const scrollOffsets = useRef(new Map<string,number>());
    const [filled, setFilled] = useState<Record<string,boolean>>({});
    const [failed, setFailed] = useState<string>();
    const job = useRef(false), stop = useRef<number>(), entering = useRef<number>();
    const groups = useMemo(()=>{
        const result = new Map<string,number>();
        for (const {content} of records) {
            const part=label(content);
            result.set(part,(result.get(part)||0)+1);
        }
        return result;
    },[records]);
    const current = groups.has(part) ? part : '';
    const rows = useMemo(()=>current ? records.filter(r => label(r.content) === current) : records,[records,current]);
    // One lookup in either hover direction, even for long material-based sections.
    // Shared source elements are ambiguous and must not select a random question.
    const sources = useMemo(() => {
        const map = new Map<HTMLElement,number>();
        rows.forEach((r,i) => {
            const el = r.content.raw.element;
            if (el) map.set(el, map.has(el) ? -1 : i);
        });
        return map;
    },[rows]);
    // Keep the mounted controls when switching sections on a long page.
    // Only active controls take part in indexing, layout or keyboard navigation.
    const cached = current && records.length >= 48;
    const rendered = cached ? records : rows;
    const indices = cached ? new Map(rows.map((r,i)=>[r.id,i])) : undefined;
    const selected = rows.find(r => r.id === active);
    const candidate = selected && drafts[selected.id];
    const pair = selected && candidate && selected.content.answerText === candidate.latest &&
        selected.content.feedback?.version === candidate.version ? candidate : undefined;
    const shown = selected && (pair?.older ? { ...selected.content, ...pair.prior } : selected.content);
    const done = (r: IQuestionRecord) => filled[r.id] ?? r.content.solve.hasSolved;
    const ready = records.filter(r => status(r.content) === 'ready').length;
    const completed = records.filter(done).length;
    const running = records.some(r => status(r.content) === 'generating');
    const waiting = records.some(r => status(r.content) === 'queued');
    const pending = records.some(r => status(r.content) === 'querying');
    const last = rows[rows.length-1];
    const total = useNumber(ready);
    const reading = pending ? records.findIndex(r=>status(r.content)==='querying')+1 : Math.min(records.length+1,control?.expected ?? records.length);
    const stepNumber = useNumber(reading);
    const filledCount = useNumber(completed);
    const seek = pending ? rows.findIndex(r => status(r.content) === 'querying') : -1;
    const anchor = useRef<{id: string; offset: number; detached: boolean}>();
    const switching = useRef<{direction:number; id?:string}>();
    const track = useRef<number>();
    const detached = useRef(false);
    const visible = useRef(true);
    const lastId = last?.id;
    const pause = () => { clearTimeout(stop.current); clearTimeout(entering.current); };
    const leave = () => {
        pause();
        if (!active) highlightRow(-1);
        stop.current = window.setTimeout(() => {highlightRow(-1); select(undefined);},285);
    };
    function over(id: string, delay = active ? 225 : 245) {
        pause();
        entering.current = window.setTimeout(() => select(id), delay);
    }
    useEffect(() => {
        visible.current = true;
        return () => { pause(); visible.current = false; };
    }, []);
    useLayoutEffect(() => {
        if (blocked || !selected) { pause(); highlightRow(-1); select(undefined); }
        else highlightRow(rows.indexOf(selected));
    }, [blocked, selected?.id]);
    useLayoutEffect(() => {
        const el = list.current!;
        if (follow && !detached.current && !active && !current && !blocked) followRow(el,seek<0 ? rows.length-1 : seek);
    }, [lastId,seek,follow,blocked]);
    function choose(name: string) {
        if (name === current) return;
        const el = list.current!;
        const labels = [...groups.keys()];
        if (!current) {
            const row = visibleRows(el, 36)[0];
            if (row) anchor.current = { id: rows[Number(row.dataset.i)].id,
                offset: row.offsetTop - el.scrollTop, detached: detached.current };
        }
        pause(); select(undefined); pick(undefined);
        switching.current = {direction: name ? (labels.indexOf(name) >= labels.indexOf(current || chapter) ? 1 : -1) : 0,
            id: name ? undefined : anchor.current?.id };
        setPart(name);
    }
    useLayoutEffect(() => {
        const plan = switching.current;
        if (!plan) return;
        switching.current = undefined;
        const el = list.current!;
        const index = rows.findIndex(r => r.id === plan.id);
        const row = el.getElementsByClassName('row')[index] as HTMLElement | undefined;
        el.scrollTop = row ? row.offsetTop - (anchor.current?.offset || 0) : 0;
        detached.current = current ? true : !!anchor.current?.detached;
        turnPart(el,plan.direction,index);
    }, [current]);
    useAnswerMotion({records,rows,list,typed:typing,blocked,manual,filtered:current,
        expected:control?.expected,busy:!!control || running || waiting || pending,completed,ready,failed,
        onComplete: () => {
            if (!quota && !store.logs.some(r=>r.type !== 'question' && typeof r.content === 'string' && /已停止本次查询/.test(r.content)))
                notify({text:'本页查询完成',detail:'已查到 '+ready+' 道题的答案。',tone:ready===records.length?'ok':undefined,duration:2600});
        },
        state: r => {
            const phase = status(r.content);
            return { answer:phase === 'ready' ? r.content.answerText : undefined, filled:done(r),
                supplement:phase === 'queued' || phase === 'generating',
                failed:failed === r.id || phase === 'error', pending:['querying','queued','generating'].includes(phase) };
        }});
    useEffect(() => () => cancelAnimationFrame(track.current || 0), []);
    useEffect(() => {
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { pause(); select(undefined); } };
        const outside = (e: Event) => {
            if (!(e.target as Element)?.closest?.('#eocs-helper .row,#eocs-helper #popup') &&
                !rows.some(r => r.content.raw.element?.contains(e.target as Node))) { pause(); select(undefined); }
        };
        document.addEventListener('keydown', escape);
        document.addEventListener('pointerdown', outside);
        return () => { document.removeEventListener('keydown', escape); document.removeEventListener('pointerdown', outside); };
    }, [rows]);
    useEffect(() => {
        // Listener delegation does not add attributes to the host course or replace its own handlers.
        if (blocked) return;
        function source(e: PointerEvent) {
            let el: HTMLElement | null = e.target as HTMLElement;
            while (el && !sources.has(el)) el = el.parentElement;
            if (!el || sources.get(el) === -1 || (e.relatedTarget instanceof Node && el.contains(e.relatedTarget))) return;
            if (e.type === 'pointerout') leave();
            else if (e.type === 'pointerdown' || e.pointerType === 'mouse') {
                const index = sources.get(el)!;
                if (!active) highlightRow(index);
                if (e.type === 'pointerdown') pick(rows[index].id);
                over(rows[index].id,e.type === 'pointerdown' ? 15 : 245);
                const row = list.current?.getElementsByClassName('row')[index] as HTMLElement;
                if (row && e.type === 'pointerover' && fullMotion(row)) {
                    if (visibleRows(list.current!).includes(row)) stain(row,'#f7bac9',16,row.offsetHeight/2,455);
                    highlight(dock.current!.closest('.wl9')!.querySelector('#fxLayer8')!, el,{x:e.clientX,y:e.clientY});
                }
            }
        }
        const events = ['pointerover','pointerout','pointerdown'] as const;
        events.forEach(name => document.addEventListener(name, source, true));
        return () => events.forEach(name => document.removeEventListener(name, source, true));
    }, [rows,sources,blocked,active]);

    function jump(i: number, keepFocus = false) {
        pause();
        const index = clamp(i,0,rows.length-1);
        const row = rows[index];
        if (!row) return;
        const button = list.current!.getElementsByClassName('row')[index] as HTMLButtonElement;
        list.current!.scrollTop += button.getBoundingClientRect().top - list.current!.getBoundingClientRect().top - 45;
        if (!keepFocus) button.focus({ preventScroll: true });
        pick(row.id);
        select(row.id);
    }

    async function retry(record: IQuestionRecord,origin:HTMLElement) {
        if (job.current || !record.content.retryLookup || control) return;
        job.current = true;
        const finish = retryMotion(list.current,rows.indexOf(record),origin);
        setBusy(record.id);
        try {
            const result = await record.content.retryLookup();
            if (!visible.current || !store.getRecordById(record.id)) return;
            if (result === 'ready') { pause();select(undefined); }
            else notify({text:result === 'missing' ? '尚未收录答案' : '题目已变化，请重新查询本页。',tone:'warn'});
        } catch (error) {
            if (!visible.current || !store.getRecordById(record.id)) return;
            notify({text:error instanceof Error && error.message.includes('已变化') ?
                '题目或输入已变化，请重新查询。' : '查询失败，请稍后再试。',tone:'warn'});
        } finally { finish?.();setBusy(undefined);job.current=false; }
    }
    async function revise(record: IQuestionRecord,origin:HTMLElement) {
        const { id, content: { revision } } = record;
        if (!revision || job.current) return;
        const prior = { answerText:record.content.answerText, feedback:record.content.feedback };
        job.current = true;
        const finish = retryMotion(list.current,rows.indexOf(record),origin);
        setRevising({ id, label: '生成中…' });
        try {
            const updated = await revision.run(phase => setRevising({ id, label: phase === 'queued' ? '排队中…' : '生成中…' }));
            const latest = store.getRecordById(id)?.content;
            if (updated && visible.current && latest) {
                const next = { prior, latest:latest.answerText, version:latest.feedback?.version,
                    number:(pair?.number || 1)+1, older:false };
                scrollOffsets.current.delete(id+'/'+(next.number-2));
                setDrafts(old => ({ ...old, [id]:next }));
                setFilled(old => ({ ...old, [id]: false }));
                setFailed(old => old === id ? undefined : old);
            }
        } catch (error) {
            if (!store.getRecordById(id) || !visible.current) return;
            const message = error instanceof Error ? error.message : '';
            notify({ text: '已保留原答案', tone: 'warn', detail: message.includes('题目或输入已变化')
                ? '题目或输入已变化，请重新查询。' : answerNotice(message, (error as {status?:number})?.status) });
        } finally { finish?.(); setRevising(undefined); job.current = false; }
    }
    async function fill(record: IQuestionRecord, origin: HTMLElement, text: string) {
        if (job.current) return;
        const same = () => {
            const now = store.getRecordById(record.id)?.content;
            return visible.current && now?.answerText === record.content.answerText &&
                now?.solve?.solveThis === record.content.solve.solveThis;
        };
        if (!same()) { notify({ text: '页面已变化，请重新查询答案。', tone: 'warn' }); return; }
        const originBox = (origin.closest('#popup')?.querySelector('.popword') || origin).getBoundingClientRect();
        const from = center(originBox);
        job.current = true;
        setBusy(record.id);
        try {
            const ok = await record.content.solve.solveThis(text);
            if (!same()) return;
            if (ok === false) throw Error();
            setFailed(undefined);
            setFilled(old => ({ ...old, [record.id]: true }));
            const layer = dock.current?.closest('.wl9')?.querySelector<HTMLElement>('#fxLayer8');
            const delay = layer && !dock.current?.classList.contains('mini')
                ? confirmFill(layer,from,record.content.raw.element,text) : 0;
            manual.current = {id:record.id,delay};
            notify({ text: '已填入答案', tone: 'ok' });
        } catch {
            if (!same()) return;
            setFailed(record.id);
            setFilled(old => ({ ...old, [record.id]: false }));
            notify({ text: '未能填入答案', detail: '请检查题目和填入位置，页面有变化时请重新查询。', tone: 'error' });
        } finally { job.current = false; setBusy(undefined); }
    }
    // Updating a sticky part caption, a toast or a retry label must not rebuild 120 controls.
    const buttons = useMemo(() => rendered.map((r,index) => {
        const i = indices ? (indices.get(r.id) ?? -1) : index;
        const q = r.content, phase = status(q);
        const group = label(q);
        const head = groups.size > 1 && (index === 0 || label(rendered[index-1].content) !== group);
        const style = { querying: i === seek ? ' seek8' : ' waiting8', queued:' aiQueue8', generating:' aiRun8', ready:'', missing:'', error:'' }[phase];
        return <Fragment key={r.id}>
            {head && <div className={i < 0 ? 'offPart9' : 'group'} hidden={i < 0}><strong>{group}</strong><span>{groups.get(group)} 题</span></div>}
            <button hidden={i < 0} className={i < 0 ? 'offPart9' : 'row' + style + (picked === r.id ? ' is-picked' : active === r.id ? ' preview' : '')}
                data-part={group} data-i={i} aria-expanded={active === r.id && !blocked}
                onMouseEnter={e => {
                    if (!active) highlightRow(i);
                    over(r.id);
                    const row = e.currentTarget;
                    if (!fullMotion(row)) return;
                    const rect = row.getBoundingClientRect();
                    stain(row,'#ff94af',e.clientX - rect.left,e.clientY - rect.top,470);
                    const layer = dock.current?.closest('.wl9')?.querySelector<HTMLElement>('#fxLayer8');
                    if (layer && q.raw.element && sources.get(q.raw.element) === i)
                        highlight(layer,q.raw.element);
                }} onMouseLeave={leave}
                onClick={() => { pause(); pick(r.id); select(r.id); }}
                onFocus={e => { if (e.currentTarget.matches(':focus-visible')) over(r.id,0); }}
                onBlur={e => { if (!(e.relatedTarget as Element)?.closest?.('#popup')) leave(); }}
                onKeyDown={e => {
                    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); jump(i + (e.key === 'ArrowDown' ? 1 : -1)); }
                    if (e.key === 'Enter' && active === r.id) {
                        e.preventDefault(); dock.current?.querySelector<HTMLButtonElement>('#popup button')?.focus();
                    }
                }}>
                <span className="qid n">{number(q)}</span>
                {phase === 'ready' ? <Word value={q.answerText} kind={q.raw.questionType}/> : <Blank phase={phase} notice={q.notice}/>}
                <span className="end">{failed === r.id ? <small className="change">未填入</small> :
                    phase === 'ready' && isAI(q) ? <Flag/> : null}</span>
                <span className={'yes' + (done(r) ? ' landed' : '')} data-tip={done(r) ? '已填入答案' : undefined}>
                    {done(r) && <Icon name="tick" size={16}/>}
                </span>
            </button>
        </Fragment>;
    }),[records,current,active,picked,filled,failed,blocked,seek]);
    return <>
        <div className="sectionInfo">
            <div className="counter">
                <div className="read-main" ><b><span className="wheel8" ref={total}>{ready}</span></b><i>/</i><em>{Math.max(records.length, control?.expected || 0)}</em> 已查到</div>
                <div className="countAside" role="status">
                    {quota ? <button className="limited" data-tip="查看 AI 补答提示" onClick={() => notify({text:'AI 补答暂停',detail:quota,tone:'warn'})}>
                        {/次数|额度/.test(quota) ? 'AI 次数已用完' : 'AI 补答暂不可用'}<Icon name="next" size={13}/></button> :
                    pending || control && !running && !waiting ?
                        <span>查询中 <b><span className="wheel8" ref={stepNumber}>{reading}</span></b></span> :
                    running || waiting ? <span className="inProgress">{running ? 'AI 补答中' : 'AI 排队中'}</span> : completed === records.length ?
                    <span className="finished8"><Icon name="tick"/>已全部填入</span> :
                    completed ? <span>已填入 <b><span className="wheel8" ref={filledCount}>{completed}</span></b> 题</span> :
                    ready === records.length ? <span className="finished8"><Icon name="tick"/>全部查到</span> : null}
                    {control && <button className="stop8" aria-label="停止查询" data-tip="停止本次查询"
                        onClick={control.stop}><Icon name="stop" size={14}/></button>}
                </div>
            </div>
            <Rail rows={rows} active={picked} failed={failed} seek={seek} done={done} jump={jump} status={status}/>
            {groups.size > 1 && <Parts groups={groups} total={records.length} selected={current} current={chapter}
                choose={choose}/>}
        </div>
        <div className="list" id="answerRows" ref={list} aria-label="本页答案列表"
            onScroll={e => {
                const el = e.currentTarget;
                clearTimeout(entering.current);
                detached.current = el.scrollHeight - el.scrollTop - el.clientHeight > 18;
                if (track.current) return;
                track.current = requestAnimationFrame(() => {
                    track.current = undefined;
                    const row = visibleRows(el,36)[0];
                    if (row) {
                        const name = row.dataset.part || '';
                        if (!current && name !== chapter) chapterIn(el,row);
                        setChapter(name);
                    }
                });
            }}>
            <div id="log-panel-log-container">
                {buttons}
            </div>
            <i className="seekNib8" hidden aria-hidden="true"/>
        </div>
        <ScrollBar list={list}/>
        {selected && shown && !blocked && <Detail question={shown} index={rows.indexOf(selected)} dock={dock} list={list}
            positions={scrollOffsets.current} positionKey={selected.id+'/'+(pair ? pair.number-Number(pair.older) : 1)}
            revise={selected.content.revision && status(selected.content) === 'ready' && isAI(selected.content) &&
                <DraftTools question={selected.content} pair={pair} locked={!!busy || !!revising}
                    pending={revising?.id === selected.id ? revising.label : undefined}
                    change={() => { if (pair && !job.current) setDrafts(old =>
                        ({...old, [selected.id]:{ ...pair, older:!pair.older }})); }}
                    generate={node => revise(selected,node)}/>}
            onEnter={pause} onLeave={leave} key={selected.id}>
            <button className="btn" onClick={() => feedback(targetOf(shown, failed === selected.id))}>反馈这道题</button>
            {selected.action?.map((props, i) => <Action {...props} key={i}/>)}
            {['querying','queued','generating'].includes(status(selected.content)) && <span className="small move">等待结果</span>}
            {selected.content.retryLookup && !control && !quota && <button className="btn move retry9"
                aria-disabled={!!busy || !!revising} onClick={e=>retry(selected,e.currentTarget)}>
                <Icon name="loop" size={15}/>{busy===selected.id?'查询中…':'重新查询'}</button>}
            {status(selected.content) === 'ready' && <>
                <CopyAnswer key={shown.answerText} answer={shown.answerText} notify={notify}/>
                {selected.content.solve.couldSolve && <button className="primary" disabled={!!busy || !!revising}
                    onClick={e => fill(selected, e.currentTarget, shown.answerText)}>{busy === selected.id ? '填入中…' : '填入答案'}</button>}
            </>}
        </Detail>}
    </>;
}

function Detail({ question:q, index, dock, list, onEnter, onLeave, children, revise, positions, positionKey }: {
    revise?: React.ReactNode;
    question: IQuestionContent; index: number; dock: RefObject<HTMLElement>; list: RefObject<HTMLDivElement>;
    onEnter: () => void; onLeave: () => void; children: React.ReactNode;
    positions: Map<string,number>; positionKey: string;
}) {
    const ref = useRef<HTMLElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const phase = status(q);
    const parts = phase === 'ready' && !q.revision && optionText(q.answerText, q.raw.questionType);
    const reading = phase === 'ready' && !parts && (q.answerText.length >= 120 || /\n/.test(q.answerText) || q.raw.questionType === 7);
    const prompt = reading && q.raw.readingPrompt || q.prompt;
    const goal = reading && prompt?.match(/\b\d{2,4}\s*(?:[-–—~]|to)\s*\d{2,4}\s+words?\b/i);
    useLayoutEffect(() => {
        if (body.current) body.current.scrollTop = positions.get(positionKey) || 0;
    }, [positionKey,reading]);
    const position = (el: HTMLElement) => {
        if (!dock.current || !list.current) return;
        const row = list.current.getElementsByClassName('row')[index]?.getBoundingClientRect();
        const box = list.current.getBoundingClientRect();
        const bounds = dock.current.getBoundingClientRect();
        if (reading) {
            const space = Math.max(bounds.left, innerWidth - bounds.right) - 20;
            el.style.width = Math.min(528, space >= 375 ? space : innerWidth - 16) + 'px';
        } else el.style.removeProperty('width');
        if (row && Math.max(bounds.left, innerWidth - bounds.right) < el.offsetWidth + 18) {
            const above = row.top > innerHeight - row.bottom;
            el.style.maxHeight = Math.min(innerHeight - 14, Math.max(155, (above ? row.top : innerHeight - row.bottom) - 15)) + 'px';
            place(el, bounds.left + (bounds.width - el.offsetWidth) / 2, above ? row.top - el.offsetHeight - 5 : row.bottom + 5);
            return;
        }
        el.style.removeProperty('max-height');
        const x=bounds.left-el.offsetWidth-8;
        place(el,x<6 ? bounds.right+8 : x,row ? row.top+(row.height-el.offsetHeight)/2 : box.top);
    };
    usePosition(ref, position, dock);
    useLayoutEffect(() => {
        const card = ref.current!;
        const side = dock.current!.getBoundingClientRect().left > card.getBoundingClientRect().left ? 1 : -1;
        play(card,[{opacity:.15,transform:'perspective(800px) translateX('+side*21+'px) rotateY('+side*-11+'deg) scale(.93)'},
            {opacity:1,transform:'perspective(800px) translateX('+side*-2+'px) rotateY(1deg) scale(1.008)',offset:.71},
            {transform:'none'}],268);
        return () => cancelInside(card);
    }, []);
    useEffect(() => {
        const scroll = () => {
            const row = list.current?.getElementsByClassName('row')[index]?.getBoundingClientRect();
            const area = list.current?.getBoundingClientRect();
            if (row && area && (row.bottom<=area.top || row.top>=area.bottom)) return onLeave();
            if (ref.current) position(ref.current);
        };
        const node = list.current!;
        node.addEventListener('scroll', scroll, { passive:true });
        return () => node.removeEventListener('scroll',scroll);
    }, [index,list,reading]);
    return <section id="popup" className={(revise || reading ? 'withDraft' : '') + (reading ? ' reading9' : '')}
        aria-label="单题详情" ref={ref} onMouseEnter={onEnter} onMouseLeave={onLeave} onFocus={onEnter}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node) && !e.currentTarget.matches(':hover')) onLeave(); }}>
        <div className="pophead"><b>{number(q)}</b><span className="small">{q.part}</span>
            {reading && <span className="wordCount">{lengthLabel(q.answerText)}</span>}
            {isAI(q) && phase === 'ready' && <Flag/>}</div>
        {prompt && (reading ? <details className="prompt9">
            <summary>题目要求{goal && ' · ' + goal[0]}</summary><div className="context">{prompt}</div>
        </details> : <div className="context">{prompt}</div>)}
        {phase === 'ready' ? <div className={'popword' + (q.answerText.length > 28 || reading ? ' long' : '')}
            ref={body} tabIndex={reading ? 0 : undefined} onScroll={reading ? e => positions.set(positionKey,e.currentTarget.scrollTop) : undefined}>
            {parts && <b>{parts[1]}</b>}<span>{parts ? parts[2] : q.answerText}</span></div>
            : <div className="cardState">{q.notice || phaseText[phase]}</div>}
        {revise}
        <div className="actions">{children}</div>
    </section>;
}
