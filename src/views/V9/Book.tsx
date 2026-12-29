import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import metadata from '@/metadata.json';
import { getValue } from '@utils/polyfill';
import { downloadDiagnostic } from '../../projects/welearn/exercise/diagnostics';
import type { CoursePanelState } from '../../projects/welearn/exercise/course-runner';
import { Autograph, GitHub, Icon } from './Art';
import { beside, place, useDrag, usePosition } from './Viewport';
import { sheetIn } from './ShellMotion';
import { cancelInside, fullMotion, play } from './Motion';
import { FeedbackForm, type Target } from './Feedback';

const version = metadata.projects.welearn.version;
const repo = 'https://github.com/SSmJaE/WELearnHelper';
const links = { star: repo, docs: repo + '#readme', group: 'https://jq.qq.com/?_wv=1027&k=Yx2NYt6a', author: 'https://github.com/SSmJaE' };
const external = { target: '_blank', rel: 'noopener noreferrer' };
const release = /^新版本 (\d{1,9}\.\d{1,9}\.\d{1,9}) 已发布/;
export const versionMessage = (message: string) => release.test(message) || /^(?:扩展已是最新版本|题库服务；AI 输出为候选答案|脚本版本查询异常)/.test(message);
function newer(messages: string[]) {
    let best: string | undefined;
    for (const line of messages) {
        const next = release.exec(line)?.[1];
        if (!next) continue;
        const current = (best || version).split('.').map(Number);
        const parts = next.split('.').map(Number);
        const i = parts.findIndex((value, n) => value !== current[n]);
        if (i !== -1 && parts[i] > current[i]) best = next;
    }
    return best;
}

export function useEdition(incoming: string[]) {
    const [saved, save] = useState<string[]>([]);
    useEffect(() => {
        let mounted = true;
        getValue<string[]>('VERSION_INFO', []).then(list => {
            if (mounted && Array.isArray(list)) save(list.filter(item => typeof item === 'string'));
        }).catch(() => {});
        return () => { mounted = false; };
    }, []);
    return newer([...saved, ...incoming]);
}

function Edition({ latest }: { latest?: string }) {
    return latest ? <div className="edition">新版本 {latest} 已发布。
        <a {...external} href={repo + '/releases/tag/v' + latest}>查看更新</a></div> : null;
}

function Mast({ latest, about }: { latest?: string; about?: boolean }) {
    return <div className="mast">
        <div className="inkTitle">随行课堂网课助手</div>
        <div className="roman"><i/><b>WELearnHelper</b><span>{version}</span><i/></div>
        {about && <><Edition latest={latest}/><div className="signature">
            <div className="made">Made with <span className="heart" aria-label="爱心">❤️</span> by</div>
            <a href={links.author} {...external} data-tip="前往作者的 GitHub 主页">
                <span className="visText">SSmJaE</span><Autograph/>
            </a>
        </div></>}
    </div>;
}

export function Opening({ latest }: { latest?: string }) {
    return <div className="startBook">
        <Mast/><Edition latest={latest}/>
        <div className="preface">
            <p><span aria-hidden>🚀</span><span>如果助手帮到了你，欢迎点个 <span className="starWord"><a {...external} href={repo}>Star</a>。</span></span></p>
            <p><span aria-hidden>📖</span><span>初次使用？可以先看看<span className="starWord"><a {...external} href={links.docs}>使用文档</a>。</span></span></p>
            <p><span aria-hidden>👀</span><span>遇到问题，欢迎加入<span className="starWord"><a {...external} href={links.group}>交流群</a>。</span></span></p>
        </div>
    </div>;
}

export type Sheet = 'about' | 'peek' | Target;
interface SheetProps {
    anchor: RefObject<HTMLElement>;
    sheet: Sheet;
    open: (what: Sheet | undefined) => void;
    course?: CoursePanelState;
    latest?: string;
    opening: boolean;
    leave: () => void;
    hold: () => void;
    hidden: boolean;
}

export function SideSheet({ anchor, sheet, open, course, latest, opening, leave, hold, hidden }: SheetProps) {
    const ref = useRef<HTMLElement>(null);
    const drag = useDrag(ref);
    const about = sheet === 'about' || sheet === 'peek';
    const title = about ? '关于与通知' : sheet.order !== undefined ? '反馈这道题' : '反馈助手问题';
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
    if (about) body = <>
        <div className={'folio-head' + (opening ? ' frontLeaf' : '')} onPointerDown={e => drag.start(e)}>
            {quit}<Mast latest={latest} about/>
        </div>
        <div className="folio-paper">
            <div className="folio-links">
                <a {...external} href={repo}><GitHub/> GitHub</a><i/>
                <a {...external} href={links.docs}>使用文档</a><i/>
                <a {...external} href={links.group}>交流群</a>
            </div>
            <div className="colophon">
                <button onClick={() => open({})}><Icon name="feedback" size={15}/>反馈助手问题</button>
                <button onClick={exportInfo} data-tip="保存助手状态和页面结构，不含题目、作答或账号"><Icon name="arrow" size={15}/>导出排查信息</button>
            </div>
        </div>
    </>;
    else body = <>
        <div className="winhead" onPointerDown={e => drag.start(e)}><h2>{title}</h2>{quit}</div>
        <div className="auxbody">
            <FeedbackForm target={sheet} close={close}/>
        </div>
    </>;
    return <section className={'surface' + (about ? ' folio' : '') + (sheet === 'peek' ? ' quick' : '')}
        id="aux" aria-label={title} role="dialog" hidden={hidden} ref={ref}
        onMouseEnter={hold} onMouseLeave={leave} onFocus={hold} onPointerDownCapture={hold}>
        {body}
    </section>;
}
