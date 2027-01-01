import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getValue, setValue } from '@utils/polyfill';
import { installChannel, snapshot, version, watchContent } from '../../api/client-content';
import { defaults, matchingNotices, matchingRelease, validContentLink, type Announcement, type Channel,
    type ClientConfig } from '../../api/content-contract';
import { currentProvenance } from '../../projects/welearn/provenance';
import { Autograph, GitHub, Icon } from './Art';

const external = { target:'_blank', rel:'noopener noreferrer' };
const readKey = 'welearn.bulletins.read.v1', onceKey = 'welearn.bulletins.once.v1', sessionKey = 'wl:session:bulletins';
const safeList = (data:unknown):string[] => Array.isArray(data) ? data.filter(k=>typeof k==='string').slice(-64) : [];
const merge = (a:string[],b:string[]) => [...new Set([...a,...b])].slice(-64);
function sessionMarks() {
    try { return safeList(JSON.parse(sessionStorage.getItem(sessionKey)||'[]')); } catch { return []; }
}
// Store only small opaque display keys. Changing an unrelated link does not reannounce every notice.
function keyOf(value:unknown) {
    let h = 2166136261;
    for (const ch of JSON.stringify(value)) h = Math.imul(h ^ ch.charCodeAt(0),16777619);
    return (h>>>0).toString(36);
}
function noticeKey(n:Announcement) {return n.id+'-'+keyOf([n.title,n.body,n.level,n.start,n.end,n.frequency,n.courses,n.min_version,n.max_version])}
function activeCourse() {
    const evidence = currentProvenance().evidence.filter(x=>x.field==='course_id' && /^\d{1,12}$/.test(x.value));
    for (const group of [evidence.filter(x=>x.method==='url' || x.method==='hash'),
        evidence.filter(x=>x.method==='host:url'||x.method==='host:hash'), evidence]) {
        const ids=new Set(group.map(x=>x.value));
        if(ids.size) return ids.size===1 ? group[0].value : '';
    }
    return '';
}

type Props = {config:ClientConfig;latest:string|null;version:string;course:string;channel:Channel;now:number};
function resolve(p:Props) {
    const notices=matchingNotices(p.config,p.version,p.course,p.now);
    const release=matchingRelease(p.config,p.latest,p.version,p.channel);
    return {version:p.version,config:p.config,notices,release};
}
export type Display = ReturnType<typeof resolve>;

export function usePauseReason() {
    return useSyncExternalStore(watchContent,snapshot)?.config.ai_pause;
}

export function useBulletins(opening:boolean, about:boolean, visible:boolean) {
    const state=useSyncExternalStore(watchContent,snapshot);
    const config=state?.config || defaults;
    const [change,refresh]=useState(0);
    const [history,saveHistory]=useState<{read:string[];once:string[];session:string[]}>();
    const [here,remember]=useState<string[]>([]);
    const now=Date.now();
    const restricted=config.notices.some(n=>n.enabled && n.courses.length>0);
    // Never mark a notice for the previous course as seen during navigation.
    const course=useMemo(()=>restricted?activeCourse():'',
        [restricted,location.href,change,opening,about,visible]);
    useEffect(()=>{
        let mounted=true;
        Promise.all([getValue(readKey,[]),getValue(onceKey,[])]).then(([read,once])=>{
            if(mounted) saveHistory({read:safeList(read),once:safeList(once),session:sessionMarks()});
        }).catch(()=>{if(mounted) saveHistory({read:[],once:[],session:sessionMarks()})});
        return ()=>{mounted=false};
    },[]);
    useEffect(()=>{
        const tick=()=>{
            if (document.hidden) return;
            refresh(n=>n+1);
        };
        const clock=restricted ? window.setInterval(tick,60000) : undefined;
        window.addEventListener('popstate',tick);
        window.addEventListener('hashchange',tick);
        document.addEventListener('visibilitychange',tick);
        return ()=>{window.clearInterval(clock);window.removeEventListener('popstate',tick);
            window.removeEventListener('hashchange',tick);document.removeEventListener('visibilitychange',tick)};
    },[restricted]);
    const next = Math.min(...config.notices.flatMap(n=>[n.start,n.end]).filter((n):n is number=>n!==null && n>now));
    useEffect(()=>{
        if (!Number.isFinite(next)) return;
        const alarm=setTimeout(()=>refresh(n=>n+1),Math.min(86400000,Math.max(0,next-Date.now()+10)));
        return ()=>clearTimeout(alarm);
    },[next,change]);
    const all=resolve({config,latest:state?.latest??null,version,course,now,channel:installChannel()});
    const releaseKey=all.release?'v'+all.release.version+'-'+keyOf([all.release.level,all.release.summary]):'';
    const keys=[...all.notices.map(noticeKey),releaseKey].filter(Boolean);
    const unread=!!history && keys.some(key=>!history.read.includes(key));
    const show=(id:string,repeat:Announcement['frequency'])=>repeat==='always' ||
        (!!history && (here.includes(id)||!history[repeat].includes(id)));
    const notices=all.notices.filter(n=>show(noticeKey(n),n.frequency));
    const release=all.release && (all.release.level==='normal'||show(releaseKey,'once')) ? all.release : undefined;
    const announce=opening && visible && !document.hidden;
    const read=about && visible && !document.hidden;
    useEffect(()=>{
        if (!history) return;
        const marks=read && unread?merge(history.read,keys):history.read;
        const first=announce?notices.filter(n=>n.frequency==='once').map(noticeKey):[];
        if (announce && release && release.level!=='normal') first.push(releaseKey);
        const perTab=announce?notices.filter(n=>n.frequency==='session').map(noticeKey):[];
        const fresh=[...first,...perTab].filter(k=>!here.includes(k));
        if (marks===history.read && !fresh.length) return;
        const once=merge(history.once,first),session=merge(history.session,perTab);
        if(marks!==history.read) void setValue(readKey,marks).catch(()=>{});
        if(first.length) void setValue(onceKey,once).catch(()=>{});
        if(perTab.length) try {sessionStorage.setItem(sessionKey,JSON.stringify(session));} catch { /* this page */ }
        if(fresh.length) remember(merge(here,fresh));
        saveHistory({read:marks,once,session});
    },[history,read,announce,keys.join('|')]);
    return {all,front:{...all,notices,release},unread};
}

function Mast({data,about=false}:{data:Display;about?:boolean}) {
    return <div className="mast">
        <div className="inkTitle">随行课堂网课助手</div>
        <div className="roman"><i/><b>WELearnHelper</b><span>{data.version}</span><i/></div>
        {about && <div className="signature">
            <div className="made">Made with <span className="heart" aria-label="爱心">❤️</span> by</div>
            <a href="https://github.com/SSmJaE" {...external} data-tip="前往作者的 GitHub 主页">
                <span className="visText">SSmJaE</span><Autograph/>
            </a>
        </div>}
    </div>;
}

function Notices({data}:{data:Display}) {
    const {release,notices}=data;
    if (!release&&!notices.length) return null;
    return <div className="bulletins">
        {release&&<div className="bulletin" data-level={release.level}>
            <div><strong>{release.level==='important'?'重要更新':release.level==='recommended'?'建议更新至':'新版本'} {release.version}</strong>
                <a {...external} href={release.href}>查看更新</a></div>
            {release.summary&&<p>{release.summary}</p>}
        </div>}
        {notices.map(n=><div className="bulletin" key={n.id} data-level={n.level}>
            <strong>{n.title}</strong><p>{n.body}</p></div>)}
    </div>;
}
function href(config:ClientConfig,key:keyof ClientConfig['links']) {
    return validContentLink(key,config.links[key])?config.links[key]:undefined;
}
export function Opening({data}:{data:Display}) {
    const rows=data.config.welcome.filter(v=>v.enabled);
    return <div className="startBook">
        <Mast data={data}/><Notices data={data}/>
        {!!rows.length&&<div className="preface">
            {rows.map((line,i)=><p key={i}><span aria-hidden>{line.icon}</span><span>{line.text}
                {line.link==='none'?line.suffix:<span className="starWord">
                    <a {...external} href={href(data.config,line.link)}>{line.label}</a>{line.suffix}</span>}</span></p>)}
        </div>}
    </div>;
}
export function About({data,quit,opening,drag,children}:{data:Display;quit?:ReactNode;opening?:boolean;
    drag?:React.PointerEventHandler<HTMLDivElement>;children?:ReactNode}) {
    return <>
        <div className={'folio-head'+(opening?' frontLeaf':'')} onPointerDown={drag}>{quit}<Mast data={data} about/></div>
        <div className="folio-paper">
            <div className="folio-links">
                <a {...external} href={href(data.config,'github')}><GitHub/> GitHub</a><i/>
                <a {...external} href={href(data.config,'docs')}>使用文档</a><i/>
                <a {...external} href={href(data.config,'group')}>交流群</a>
            </div>
            <Notices data={data}/>{children}
        </div>
    </>;
}
export function ContentPreview(props:Props&{view:'welcome'|'about'}) {
    const data=resolve(props);
    return props.view==='welcome'?<Opening data={data}/>:<About data={data} opening
        quit={<button className="icon" tabIndex={-1}><Icon name="close"/></button>}>
        <div className="colophon">
            <button tabIndex={-1}><Icon name="feedback" size={15}/>反馈助手问题</button>
            <button tabIndex={-1}><Icon name="book" size={15}/>我的反馈</button>
            <button tabIndex={-1}><Icon name="arrow" size={15}/>导出排查信息</button>
        </div>
    </About>;
}
