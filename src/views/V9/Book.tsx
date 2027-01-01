import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { About, type Display } from './Content';
import { releaseLine } from '../../api/client-content';
import { downloadDiagnostic } from '../../projects/welearn/exercise/diagnostics';
import type { CoursePanelState } from '../../projects/welearn/exercise/course-runner';
import { Icon } from './Art';
import { beside, place, useDrag, usePosition } from './Viewport';
import { sheetIn } from './ShellMotion';
import { cancelInside, fullMotion, play } from './Motion';
import { FeedbackForm, type Target } from './Feedback';
import { MailboxView, type Inbox } from './Mailbox';

export const versionMessage = (message: string) => releaseLine.test(message) || /^(?:扩展已是最新版本|题库服务；AI 输出为候选答案|脚本版本查询异常)/.test(message);

export type Sheet = 'about' | 'peek' | 'mail' | Target;
interface SheetProps {
    inbox: Inbox;
    anchor: RefObject<HTMLElement>;
    sheet: Sheet;
    open: (what: Sheet | undefined) => void;
    course?: CoursePanelState;
    data: Display;
    opening: boolean;
    leave: () => void;
    hold: () => void;
    hidden: boolean;
}

export function SideSheet({ anchor, sheet, open, course, data, opening, leave, hold, hidden, inbox }: SheetProps) {
    const ref = useRef<HTMLElement>(null);
    const drag = useDrag(ref);
    const about = sheet === 'about' || sheet === 'peek';
    const title = about ? '关于与通知' : sheet === 'mail' ? '我的反馈' : sheet.order !== undefined ? '反馈这道题' : '反馈助手问题';
    const close = () => open(undefined);
    usePosition(ref, el => {
        const custom = drag.positions.current.expanded;
        if (custom) place(el, custom.x, custom.y);
        else if (anchor.current) beside(el, anchor.current);
    }, anchor);
    useLayoutEffect(() => {
        const el = ref.current!;
        if (anchor.current) sheetIn(el,anchor.current.querySelector('[data-do=about]') || anchor.current);
        return () => cancelInside(el);
    }, [about, title]);
    useLayoutEffect(() => {
        if (!about) return;
        const el = ref.current!;
        if (!fullMotion(el)) return;
        const strokes = [...el.querySelectorAll<SVGPathElement>('.pen path')];
        const start = [0,276,485,645,838,989,1262], duration = [322,265,224,278,195,317,338];
        strokes.forEach((path,i) => play(path,[
            {strokeDashoffset:1,opacity:0},{opacity:1,offset:.08},{strokeDashoffset:0,opacity:1},
        ],duration[i],start[i]+130,undefined,i===6 ? 'cubic-bezier(.14,.48,.36,1)' :
            i===0 ? 'cubic-bezier(.45,.09,.37,.92)' : 'cubic-bezier(.24,.16,.34,.95)'));
        const glow = [...el.querySelectorAll<SVGPathElement>('.reflected path')];
        const replay = () => {
            if ([...strokes,...glow].some(path => path.getAnimations().some(a => a.playState === 'running'))) return;
            glow.forEach((path,i) => play(path,[
                {opacity:0,strokeDashoffset:.28},{opacity:1,offset:.24},{opacity:1,offset:.64},{opacity:0,strokeDashoffset:-1},
            ],456,i*124,undefined,'ease-in-out'));
        };
        const author = el.querySelector('.signature a')!;
        author.addEventListener('mouseenter', replay); author.addEventListener('focus', replay);
        return () => { author.removeEventListener('mouseenter', replay); author.removeEventListener('focus', replay); };
    }, [about]);

    const quit = <button className="icon" data-tip="关闭" aria-label="关闭" onClick={close}><Icon name="close"/></button>;
    const exportInfo = () => downloadDiagnostic(course || { status: 'idle', processed: 0, submitted: 0, pending: 0 });
    let body: ReactNode;
    if (about) body = <About data={data} quit={quit} opening={opening} drag={e => drag.start(e)}>
        <div className="colophon">
            <button onClick={() => open({})}><Icon name="feedback" size={15}/>反馈助手问题</button>
            <button onClick={() => open('mail')}><Icon name="book" size={15}/>我的反馈
                {inbox.unread && <i className="mailDot" aria-label="有新回复"/>}</button>
            <button onClick={exportInfo} data-tip="保存助手状态和页面结构，不含题目、作答或账号"><Icon name="arrow" size={15}/>导出排查信息</button>
        </div>
    </About>;
    else body = <>
        <div className="winhead" onPointerDown={e => drag.start(e)}><h2>{title}</h2>{quit}</div>
        <div className="auxbody">
            {sheet === 'mail' ? <MailboxView inbox={inbox} back={() => open('about')} visible={!hidden}/> :
                <FeedbackForm target={sheet} close={close}/>}
        </div>
    </>;
    return <section className={'surface' + (about ? ' folio' : '') + (sheet === 'peek' ? ' quick' : '')}
        id="aux" aria-label={title} role="dialog" hidden={hidden} ref={ref}
        onMouseEnter={hold} onMouseLeave={leave} onFocus={hold} onPointerDownCapture={hold}>
        {body}
    </section>;
}
