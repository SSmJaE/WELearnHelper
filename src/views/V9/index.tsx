import { useEffect, useLayoutEffect, useRef, useState, useMemo, useCallback } from 'react';
import { store, useStore } from '@store';
import type { WeTestPage } from '@src/projects/welearn/pages';
import type { IQuestionRecord, IRecord } from '@utils/logger';
import { ConfigPanel, openSettings } from '../Config';
import { useQuotaReminders } from '../Config/Quota';
import { currentQuota } from '@src/api/ai-quota';
import { CourseStatus, useCourseState } from '../Log/CourseStatus';
import { play, shake, usePlayback } from './Motion';
import { pulseMini } from './Flight';
import { timeStatus } from '../../projects/welearn/time/status';
import { useSnapshot } from 'valtio';
import { TimeStatus } from '../Log/TimeStatus';
import { Icon, Instrument, Wordmark } from './Art';
import { SideSheet, versionMessage, type Sheet } from './Book';
import { Opening, useBulletins, usePauseReason } from './Content';
import { Answers, status } from './Answers';
import { Toast, Tooltip, useDock, type Notice } from './Viewport';
import { useShellMotion } from './ShellMotion';
import { targetOf } from './Feedback';
import { useMailbox } from './Mailbox';
import Action from './Action';
import fonts from './fonts.css?raw';
import panel from './panel.css?raw';
import ui from './layout.css?raw';

import bulletins from './content.css?raw';
const css = fonts + panel + ui + bulletins;
const quotaPattern = /AI 补答次数已用完|AI 补答额度|AI 补答暂|AI 补答繁忙|AI 补答.*上限/;
const exam = /\/test\//i.test(location.pathname);
function message(r: IRecord) {
    const line = r.type === 'error' ? r.content?.message : r.type === 'info' ? r.content : '';
    if (typeof line !== 'string' || versionMessage(line) || line === '即将切换题型') return '';
    if (/^练习处理失败/.test(line)) return '本页练习处理失败，请重新打开练习。';
    return line.replace(/<[^>]*>/g, '').replace(/https?:\/\/\S+/g, '').slice(0, 240).trim();
}
function Logs({ banners }: { banners: IRecord[] }) {
    return <>{banners.map(r => <div key={r.id} className="launchRow">
        <div role={r.type === 'error' ? 'alert' : 'status'}>{message(r)}</div>
        {r.action?.map((item, i) => <Action key={i} {...item}/>)}
    </div>)}</>;
}

const testViews: Record<WeTestPage, [string, string]> = {
    classList: ['班级测试列表', '选择已完成的测试，查看是否开放回顾。'],
    onlineList: ['WeTest 测试列表', '选择已完成的测试，查看是否开放回顾。'],
    info: ['测试详情', '回顾开放后，可从测试详情查看成绩。'],
    review: ['试卷回顾', '请在原页面查看已公布的试题和解析。'],
};

export function Assistant({ testPage }: { testPage?: WeTestPage }) {
    const { visibility, userSettings, logs, queryControl } = useStore();
    const mini = visibility.floating || !visibility.log;
    const root = useRef<HTMLDivElement>(null);
    const { dock, drag } = useDock(mini);
    const course = useCourseState();
    const timer = useSnapshot(timeStatus);
    const timed = timer.available && ['waiting','busy'].includes(timer.state.status);
    const lastTurn = useRef(timer.state.pages);
    const lastCourse = useRef(course?.status);
    const [sheet, open] = useState<Sheet>();
    const [notice, notify] = useState<Notice>();
    useQuotaReminders(userSettings.aiReminders !== false && !!userSettings.backendAnswers, notify);
    const pauseReason = usePauseReason();
    const peek = useRef<number>(), leaving = useRef<number>();
    const config = visibility.config;
    const clear = useCallback(() => notify(undefined), []);
    const rows = useMemo(()=>logs.filter(r => r.type === 'question') as IQuestionRecord[],[logs]);
    const opening = !rows.length;
    const items = logs.filter(r => r.type !== 'question') as IRecord[];
    const content = useBulletins(opening, sheet === 'about', !config && !mini);
    const inbox = useMailbox(!config && !mini);
    const action = items.find(r => r.action?.length);
    const upload = action?.action?.[0]?.children === '上传答案';
    const banners = items.filter(r => r !== action && message(r));
    const quota = [...banners.map(message), ...rows.map(r => r.content.notice || '')].find(t => quotaPattern.test(t));
    const queued = rows.some(({content}) => ['generating', 'queued'].includes(status(content)));
    const busy = !!queryControl || queued || rows.some(({content}) => status(content) === 'querying') ||
        course?.status === 'running' || course?.status === 'navigating';
    const trouble = banners.some(r => r.type === 'error') || course?.status === 'error';
    const effects = usePlayback(userSettings.effects);
    const tone = trouble ? 'error' : quota ? 'warn' : busy ? 'working' : 'idle';

    function stopPeek() { clearTimeout(peek.current); clearTimeout(leaving.current); }
    function leave() {
        stopPeek();
        leaving.current = window.setTimeout(() => open(old => old === 'peek' ? undefined : old), 250);
    }
    function hold() { stopPeek(); }
    function panelState(next?: Sheet) {
        stopPeek();
        if (next !== undefined) store.setVisibility('config', false);
        open(next && typeof next === 'object' && !Object.keys(next).length ? targetOf() : next);
    }
    // A replacement draft can keep the same id and phase. Keep these reads outside
    // the memoized rows so Valtio observes replacements even while details are open.
    const count = rows.reduce((n, {content}) => {
        void content.answerText;
        void content.feedback?.version;
        return n + Number(status(content) !== 'querying');
    }, 0);
    const prepareFold = useShellMotion(root,dock,mini,effects,rows[0]?.id,quota,course?.processed);
    function collapse(value: boolean) {
        prepareFold();
        panelState(); clear();
        store.setVisibility('config', false);
        store.setVisibility('log', !value);
        store.setVisibility('floating', value);
    }
    useEffect(() => () => stopPeek(), []);
    useLayoutEffect(() => {
        if (mini && queryControl) play(dock.current?.querySelector('#mini .n'),
            [{translate:'0 5px',opacity:.28},{translate:'0 -1px',offset:.72},{translate:'0 0',opacity:1}],245);
    },[mini,count]);
    useEffect(() => {
        const before = lastCourse.current;
        lastCourse.current = course?.status;
        if (!before || course?.status === before || !course) return;
        if (course.status === 'finished' && course.processed>0 && !course.pending) {
            if (mini) pulseMini(dock.current!.querySelector('#mini')!,true);
            else if (!quota && !config && !sheet) notify({text:'本轮练习已结束',detail:'本轮已全部完成。',tone:'ok'});
        }
    },[course?.status]);
    useEffect(() => {
        const prior=lastTurn.current;
        lastTurn.current=timer.state.pages;
        if (timer.available && timer.state.pages>prior && !trouble && !busy && !quota && !config && !sheet)
            notify({text:'已翻到下一页',tone:'ok',duration:2200});
    },[timer.available,timer.state.pages]);
    useEffect(() => {
        const close = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || e.defaultPrevented) return;
            if (config) store.setVisibility('config', false);
            else if (sheet) panelState(); else clear();
        };
        document.addEventListener('keydown', close);
        return () => document.removeEventListener('keydown', close);
    }, [sheet, config]);
    useEffect(() => {
        // A new job consuming the final slot already emitted its own reminder.
        if (quota?.startsWith('你今天的 AI 补答次数已用完') && currentQuota()?.remaining === 0) return;
        if (quota && (!quota.includes('次数已用完') || userSettings.aiReminders !== false))
            notify({text: 'AI 补答暂停', detail: /暂时关闭|已暂停/.test(quota) && pauseReason ? pauseReason : quota, tone:'warn'});
    }, [quota, userSettings.aiReminders]);
    const lastBanner = banners[banners.length - 1];
    useEffect(() => {
        if (lastBanner && !quotaPattern.test(message(lastBanner)) && (!opening || mini)) {
            if (lastBanner.type === 'error') shake(dock.current?.querySelector('.inkTitle,.read-main,.head') ?? null);
            notify({text: message(lastBanner), tone: lastBanner.type === 'error' ? 'error' : undefined});
        }
    }, [lastBanner?.id]);
    const first = rows[0]?.id;
    useLayoutEffect(() => { clear(); }, [first,location.href]);
    const instruments = [
        ['about', '关于与通知', 'aux'],
        ['settings', '设置', 'prefs'],
        ['collapse', '收起助手', 'mini'],
    ] as const;
    return <div ref={root} className="wl9" data-key="press" data-font="book" data-fx={effects}
        data-motion={effects === 'off' ? 'still' : 'soft'} data-breath={userSettings.breath === false ? 'off' : 'on'}>
        <style>{css}</style>
        <div id="fxLayer8" aria-hidden="true"/>
        <aside id="dock" ref={dock} className={'ready' + (mini ? ' mini' : '')} aria-label="WELearnHelper">
            <div id="right" className={opening ? '' : 'listMode'}>
                <div className="head" onPointerDown={e => drag.start(e)}>
                    <h2><Wordmark/></h2>
                    {instruments.map(([name, title, controls]) => <button key={name}
                        className={'icon instrument' + (name === 'about' && (content.unread || inbox.unread) ? ' unread' : '')}
                        data-do={name} data-tip={title} aria-label={title} aria-controls={controls}
                        aria-expanded={name === 'about' ? sheet === 'about' || sheet === 'peek' : name === 'settings' ? config : undefined}
                        onMouseEnter={() => {
                            if (name !== 'about' || config || (sheet && sheet !== 'peek')) return;
                            stopPeek(); peek.current = window.setTimeout(() => open('peek'), 500);
                        }} onMouseLeave={leave}
                        onClick={() => {
                            if (name === 'collapse') collapse(true);
                            else if (name === 'about') panelState(sheet === 'about' ? undefined : 'about');
                            else { panelState(); if (config) store.setVisibility('config', false); else openSettings(); }
                        }}><Instrument name={name}/></button>)}
                </div>
                <div className={'sessionArea' + (opening ? ' welcome' : '')}>
                    {testPage ? <div className="launchRow" role="status">
                        <div><strong>{testViews[testPage][0]}</strong><p>{testViews[testPage][1]}</p></div>
                    </div> : opening && <Opening data={content.front}/>}
                    {!testPage && opening && <Logs banners={banners}/>}
                    {!testPage && opening && action && <div className="launchRow">
                        <div><strong>{upload ? '已进入答案解析页' : exam ? '检测到当前位于测试页面' : '已进入课程练习'}</strong>
                            <p>{upload ? '可以把本页的参考答案收录到题库。' : '查询本页答案，悬停查看单题详情。'}</p></div>
                        {action.action?.map((item,i) => <Action key={i} className="primary" {...item}/>)}
                    </div>}
                    <CourseStatus state={course}/>
                    <TimeStatus visible={!mini}/>
                </div>
                {!opening && <Answers key={rows[0].id} records={rows} blocked={mini || config || !!sheet}
                    follow={userSettings.autoScrollDown} typing={userSettings.enableTyping}
                    dock={dock} notify={notify} feedback={panelState} quota={quota} control={queryControl}/>}
                {!opening && action && !queryControl && <div className="actions again">
                    {action.action?.map((item,i) => <Action key={i} className="btn move" {...item}/>)}
                </div>}
            </div>
            <button id="mini" hidden={!mini} aria-label="展开助手" data-tone={tone}
                data-tip={quota || (queryControl ? '正在查询 ' + count + ' / ' + Math.max(rows.length, queryControl.expected) : busy ? (queued ? 'AI 补答中' : '正在处理') : rows.length ? '本页 ' + rows.length + ' 题' : timed ? '定时翻页中' : '展开助手')}
                onPointerDown={e => drag.start(e)} onClick={e => {
                    if (!e.detail || !drag.moved.current) collapse(false);
                    drag.moved.current = false;
                }}>{queryControl && !trouble && !quota ? <span className="n" key={count}>{count}</span> :
                <Icon name={trouble || quota ? 'alert' : queued ? 'stars' : timed ? 'clock' : 'book'} size={24}/>}</button>
            {['left','right','bottom','corner'].map(edge => <div key={edge} className="sizer" data-size={edge}
                onPointerDown={e => drag.start(e,edge)}/>)}
        </aside>
        {sheet && <SideSheet anchor={dock} open={panelState} sheet={sheet} data={content.all} opening={opening} course={course}
            leave={leave} hold={hold} hidden={config || mini} inbox={inbox}/>}
        <ConfigPanel/>
        {notice && <Toast notice={notice} close={clear} anchor={dock}/>}
        <Tooltip root={root}/>
    </div>;
}
