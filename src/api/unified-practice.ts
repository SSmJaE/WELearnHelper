import request from '@utils/polyfill/request';
import metadata from '@/metadata.json';
import type { Answer } from '@src/projects/welearn/exercise/main';
import { hostCoordinates } from '@src/projects/welearn/provenance';
import { angularController, selectValue } from '@src/projects/welearn/exercise/controls';
import { isManifestCourse, readManifestResource } from '@src/projects/welearn/exercise/manifest/resource';
import { collectNativeComponents, diffStructure, exportStructure, hasUnknownComponent, runtimeReferences, sanitizeEtXml, serializeCourse } from './unified-capture';
import { practiceEvents } from './unified-events';
import { freezeCourse } from './unified-page';

export { collectNativeComponents, diffStructure, exportStructure, hasUnknownComponent, sanitizeEtXml };
export const UNIFIED_BUILD_ENABLED = process.env.WELEARN_UNIFIED === '1';

type Resource = 'dom' | 'xml' | 'components';
type Resources = { dom?: string; xml?: string; components?: UnifiedComponent[] };
type Structure = ReturnType<typeof exportStructure>;
type StructureTrace = ReturnType<typeof diffStructure>;
export interface UnifiedComponent { control: string; kind: string; key: string | string[]; options?: string[] }
export interface NativeComponent extends UnifiedComponent { element: HTMLElement; elements: HTMLElement[] }
type Status = 'readback_ok' | 'readback_failed' | 'unbound' | 'changed' | 'displayed';
type Issue = 'new_layout' | 'unknown_layout' | 'unbound' | 'readback_failed' | 'missing_items' | 'missing_material' | 'unknown_type';
type Mode = 'off' | 'shadow' | 'active';
interface Reply { protocol: 1; mode: Mode; render: string; revision: string; sample: boolean }
interface Plan extends Reply { want: Resource[]; ttl: number; diagnostics?: boolean; page_archive?: number }
interface Slot { key: string; control: string; answer: string[]; options: string[]; status: string; source?: string }
interface Question { kind: string; slots: Slot[]; prompt: string; options: string[] }
interface Result extends Reply { questions: Question[]; issues: Issue[]; receipt: string }
const lessons = new Set(['https://centercourseware.sflep.com', 'https://appcourse.sflep.com']);
const reasons: Issue[] = ['new_layout','unknown_layout','unbound','readback_failed','missing_items','missing_material','unknown_type'];
const id = (s: string | null) => s && /^[-a-zA-Z0-9_.:]{1,128}$/.test(s) ? s : '';
const compact = (s: string) => s.replace(/\s+/g,' ').trim();
const clean = (s: unknown): s is string => typeof s === 'string' && s.length <= 24000 && !/[<>\x00]/.test(s);
const texts = (s: unknown): s is string[] => Array.isArray(s) && s.length <= 250 && s.every(clean);
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const digest = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,'0')).join('');
let navigation = 0;
let lastObserved = '';
let structureStep = 0;
let lastStructure: Structure | undefined;
let lastStructureHref = '';
const interactionEvents = practiceEvents();
function resetTrace() {
    interactionEvents.reset();
    lastStructure = undefined;
    lastStructureHref = '';
    structureStep = 0;
}

function requireState(ok: unknown): asserts ok {
    if (!ok) throw new Error('Practice snapshot unavailable');
}

export async function currentContext(href = location.href) {
    const url = new URL(href);
    requireState(lessons.has(url.origin) && !url.username && !url.password);
    const [fragment, query] = url.hash.slice(1).split('?');
    const params = new URLSearchParams(query);
    const parent = hostCoordinates(href);
    const pick = (names:string[], field?:string) => {
        const values = new Set([...url.searchParams, ...params].filter(([k])=>names.includes(k.toLowerCase())).map(([,v])=>id(v)));
        for (const item of parent) if (item.field===field) values.add(id(item.value));
        requireState(values.size <= 1 && !values.has(''));
        return values.values().next().value || '';
    };
    requireState(!/\/(?:test|exam|schooltest|assessment)(?:\/|\.|$)/i.test(url.pathname + '/' + fragment));
    requireState(![...url.searchParams.keys(), ...params.keys()].some(k=>/^(?:testid|sttid|schooltestid|sheetid)$/i.test(k)));
    const folder = url.pathname.split('/')[1];
    const course = pick(['cid','courseid'],'course_id') || (folder ? 'folder.' + await digest(JSON.stringify([url.hostname,folder])) : '');
    const node = pick(['scoid','sco'],'sco_id');
    const address = [url.hostname,url.pathname,fragment,pick(['page']),pick(['itemid']),pick(['unit']),pick(['lesson'])];
    // Some readers render an entire book at web.html and select the resource by courseurl.
    const resource = pick(['courseurl']);
    if (resource) address.push(resource);
    const page = await digest(JSON.stringify(address));
    return {scene:'practice',phase:'page',course,node,page,paper:'',part:''};
}

function structuralLayout(root: ParentNode, fields: NativeComponent[]) {
    const tags = Array.from(root.querySelectorAll('article,section,et-item,.question,.cloze,[data-controltype],[data-itemtype],iframe,[role],*'))
        .filter(el=>el.matches('article,section,et-item,.question,.cloze,[data-controltype],[data-itemtype],iframe,[role]') || el.localName.includes('-'))
        .slice(0,200).map(el=>[el.localName, el.getAttribute('data-controltype'), el.getAttribute('data-itemtype'), el.getAttribute('role')]);
    return digest(JSON.stringify([tags,fields.map(f=>[f.kind,f.elements.length,f.options?.length])]));
}

async function environment(root: ParentNode, sequence: number, available: Resource[], events: ReturnType<typeof interactionEvents.next>) {
    const children = Math.min(root.querySelectorAll('iframe').length,1000);
    const missing = ['source'];
    if (children) missing.push('frames');
    if (root.querySelector('audio,video')) missing.push('media');
    if (!available.includes('components') && root.querySelector('et-item')) missing.push('components');
    const assets: {kind:string; path_hash:string; outcome:string}[] = [];
    const entries = (performance.getEntriesByType?.('resource') || []) as PerformanceResourceTiming[];
    for (const entry of entries) {
        let url: URL;
        try {url = new URL(entry.name)} catch {continue}
        if (url.origin !== location.origin || url.pathname.split('/')[1] !== location.pathname.split('/')[1]) continue;
        const ext = url.pathname.split('.').pop()?.toLowerCase() || '';
        const kind = ({html:'document',js:'script',css:'style',xml:'xml',json:'json',jpg:'image',png:'image',mp3:'media',mp4:'media'} as Record<string,string>)[ext];
        if (!kind || typeof kind !== 'string') continue;
        if (assets.length >= 128) {missing.push('truncated');break}
        if ((kind === 'xml' && !available.includes('xml') || kind === 'json') && !missing.includes(kind)) missing.push(kind);
        const status = (entry as any).responseStatus;
        assets.push({kind,path_hash:await digest(url.pathname),outcome: !status ? 'unknown' : status < 400 ? 'ok':'failed'});
    }
    return {version:metadata.projects.welearn.version,frame:window.top === window?'top':'embedded',children,navigation:Math.min(100000,sequence),assets,missing,events:events.events,limited:events.limited};
}

async function post<T>(route: 'plan'|'parse'|'sample'|'result'|'page', body: unknown): Promise<T> {
    requireState(bytes(body) <= 2_000_000);
    const response = await request.post<T>('/v2/unified/'+route+'/', {body});
    const value = await response.json();
    requireState(value && bytes(value) <= 2_000_000);
    return value;
}

function matches(reply: Reply, render: string) {
    return reply.protocol === 1 && reply.render === render && !!id(reply.revision) &&
        ['active','shadow','off'].includes(reply.mode) && typeof reply.sample === 'boolean';
}

function validate(result: Result, fields: NativeComponent[]) {
    requireState(typeof result.receipt === 'string' && /^(?:\d{1,14}\.[0-9a-f]{64})?$/.test(result.receipt));
    requireState(Array.isArray(result.issues) && result.issues.every(issue => reasons.includes(issue)));
    requireState(Array.isArray(result.questions) && result.questions.length <= 500);
    const claimed = new Set<string>();
    for (const q of result.questions) {
        requireState(Array.isArray(q.slots) && q.slots.length <= 250 && texts(q.options) && typeof q.prompt === 'string');
        for (const slot of q.slots) {
            requireState(fields.some(f => f.control === slot.control) && !claimed.has(slot.control));
            requireState(texts(slot.answer) && texts(slot.options) && ['reference','missing','conflict','blocked','ai'].includes(slot.status));
            claimed.add(slot.control);
        }
    }
}

function unchangedValue(field: NativeComponent) {
    const all = field.elements.flatMap(el=> [el,...Array.from(el.querySelectorAll<HTMLElement>('input,textarea,select,[contenteditable],[data-choiced]'))]);
    return JSON.stringify(all.map(el=>[(el as HTMLInputElement).value, (el as HTMLInputElement).checked,el.hasAttribute('data-choiced'),el.isContentEditable?el.textContent:null]));
}

export async function discoverUnifiedPage(root: ParentNode = document, signal?: AbortSignal, observeOnly=false) {
    if (!UNIFIED_BUILD_ENABLED || signal?.aborted || !lessons.has(location.origin) ||
        root.querySelector('.itemDiv .test_hov,#spSubmit,input[type="password"],input[type="file"],[data-controltype="gdctestmyself"],[data-click*="pretest"],[data-controltype="writing"],[data-controltype="upload"]')) {
        resetTrace();
        lastObserved = '';
        return;
    }
    const href=location.href;
    if (href !== lastStructureHref) resetTrace();
    const fields=collectNativeComponents(root);
    if (!fields.length && !root.querySelector('[data-controltype],et-item,.question,.cloze,[role="radiogroup"],[data-question],.exercise,[data-exercise],[data-task],main canvas,main [role=button]') && !hasUnknownComponent(root)) return;
    const values=fields.map(unchangedValue);
    const html=serializeCourse(root,fields);
    const structure=exportStructure(root,fields);
    const signature=await digest(href+'\n'+html+'\n'+JSON.stringify(structure));
    if (signal?.aborted || href !== location.href) throw new ChangedPage();
    if (observeOnly && signature===lastObserved) return;
    lastObserved=signature;
    const sequence=++navigation;
    const context=await currentContext(href);
    const layout=await structuralLayout(root,fields);
    const render=crypto.randomUUID();
    const available: Resource[]=['dom'];
    if (fields.some(f=>f.kind.startsWith('et-'))) available.push('components');
    const manifestLoaded=performance.getEntriesByType?.('resource').some(entry=>{
        try {
            const path=new URL(entry.name);
            return path.origin===location.origin && path.pathname==='/' + location.pathname.split('/')[1]+'/resource/manifest.xml';
        } catch {return false}
    });
    if (isManifestCourse() || (manifestLoaded && location.hash.length>1)) available.push('xml');
    function guard(checkInputs=true) {
        if (signal?.aborted || href!==location.href || sequence!==navigation) throw new ChangedPage();
        const live=collectNativeComponents(root);
        if (!(live.length===fields.length && fields.every((f,i)=>f.element.isConnected &&
            f.elements.length===live[i].elements.length && f.elements.every((e,j)=>live[i].elements[j]===e) &&
            (!checkInputs || unchangedValue(f)===values[i])))) throw new ChangedPage();
        if(checkInputs && serializeCourse(root,fields)!==html) throw new ChangedPage();
    }
    guard();
    const base={protocol:1,render,layout,context,available,expected:fields.length||null,diagnostics:true};
    const plan=await post<Plan>('plan',base).finally(guard);
    guard();
    requireState(matches(plan,render) && Array.isArray(plan.want) && plan.want.includes('dom') && plan.want.every(w=>available.includes(w)));
    const collecting=plan.mode!=='off' && plan.diagnostics===true;
    if (!collecting) {
        resetTrace();
        if (observeOnly || plan.mode==='off') return;
    }
    let structureTrace: StructureTrace | undefined;
    if (collecting) {
        structureTrace=diffStructure(lastStructure,structure,++structureStep);
        lastStructure=structure;
        lastStructureHref=href;
    }
    const interactionTrace=structureTrace ? interactionEvents.next(structureTrace.changes) : undefined;
    const resources: Resources={dom:html};
    if(plan.want.includes('components')) resources.components=runtimeReferences(fields);
    if(plan.want.includes('xml')) {
        try { resources.xml=sanitizeEtXml(await readManifestResource(signal)); }
        catch { /* The server can still diagnose a missing resource from the DOM. */ }
    }
    guard();
    const recordPage=collecting && plan.page_archive===1 && root===document;
    const input={...base,revision:plan.revision,resources,...(structureTrace ? {structure:structureTrace} : {}),...(recordPage?{capture:1}:{})};
    const parsed=await post<Result>('parse',input).finally(guard);
    guard();
    requireState(matches(parsed,render) && parsed.revision===plan.revision && parsed.mode===plan.mode);
    validate(parsed,fields);
    let sampled=false;
    async function sample(reason: Issue) {
        if(sampled || !parsed.receipt || !interactionTrace) return;
        let upload: ReturnType<typeof freezeCourse>;
        // Keep a detached pre-fill copy. Static files are read only after the server accepts this exact sample.
        if(recordPage)try {upload=freezeCourse()} catch { /* Parsing and minimal diagnostics remain available. */ }
        const env=await environment(root,sequence,available,interactionTrace);
        if(sampled || signal?.aborted || sequence!==navigation || href!==location.href) return;
        sampled=true;
        const stored=await post<{stored?:boolean;page_archive?:number}>('sample',{...input,receipt:parsed.receipt,reason,environment:env});
        if(upload && stored.stored && stored.page_archive===1 && !signal?.aborted && href===location.href) {
            void upload({render,receipt:parsed.receipt,signal,put:packet=>post('page',packet)}).catch(()=>undefined);
        }
    }
    if(parsed.sample) await sample(parsed.issues[0] || 'new_layout').catch(()=>undefined);
    guard();
    return {parsed,fields,values,guard,manifest:!!resources.xml,sample,async report(results: {control:string;status:Status}[]) {
        if(!collecting || !parsed.receipt || !results.length || signal?.aborted || sequence!==navigation || location.href!==href) return;
        const failure=results.find(r=>r.status==='readback_failed'||r.status==='unbound');
        if(failure) await sample(failure.status==='unbound'?'unbound':'readback_failed').catch(()=>undefined);
        if(signal?.aborted || sequence!==navigation || href!==location.href) return;
        await post('result',{protocol:1,render,receipt:parsed.receipt,results,diagnostics:true});
    }};
}

type BridgeKind = 'ET' | 'DATA_SOLUTION' | 'MANIFEST';
interface BoundAnswer extends Answer {
    unified: true;
    control: string;
    readyToWrite(): boolean;
    verify(): Status;
    onOutcome(results: {control:string; status:Status}[]):Promise<void>;
}

class ChangedPage extends Error {
    constructor() { super('Course questions changed during resource loading') }
}

type Session = NonNullable<Awaited<ReturnType<typeof discoverUnifiedPage>>>;
export type PracticeOverlay = (kind: string, answers: Answer[]) => void;

function mapFields(session: Session, partial = false) {
    const { fields, values, guard, parsed, manifest, report }=session;
    const answers: BoundAnswer[]=[];
    const modes=new Set<BridgeKind>();
    for(const question of parsed.questions) for(const slot of question.slots) {
        // A multi-slot task is indivisible. Do not silently turn one gap into a new question.
        if (partial && question.slots.some(s=>s.status!=='reference' || !s.answer.length)) continue;
        const i=fields.findIndex(field=>field.control===slot.control);
        const field=fields[i], el=field.element, expected=slot.answer;
        if(slot.status!=='reference'||!expected.length||expected.some(v=>!v.trim())) return;
        let text=expected.join('、'), element=el, type='blank', mode:BridgeKind='DATA_SOLUTION';
        const extras:Record<string,unknown>={};
        const options=field.options||[];
        const positions=expected.map(value=>options.indexOf(value));
        const valid=positions.every(n=>n>=0 && options.lastIndexOf(options[n])===n);
        if(field.kind.startsWith('et-')){
            type=field.kind;
            mode='ET';
            if(type==='et-select'){
                const value=expected.length===1 && selectValue(el,expected[0]);
                if(!value)return;
                text=value;
            }else if(type==='et-choice'||type==='et-sort'){
                if(!valid) return;
                text=positions.map(n=>String(n+1)).join(',');
            }else if(type==='et-tof'){
                if(!/^(?:t|f|true|false)$/i.test(text))return;
                text=text.slice(0,1).toLowerCase();
            }else if(type!=='et-blank'&&type!=='et-textarea')return;
        }else if(el.matches('input[type="checkbox"],input[type="radio"]')){
            if(!manifest||!valid||expected.some(v=>v.includes('、'))) return;
            mode='MANIFEST';
            type=el.matches('input[type="checkbox"]')?'manifest-multiple':'manifest-choice';
            const mapped=field.elements.map((node,index)=>({element:node,label:(node as HTMLInputElement).labels?.[0], text:options[index]}));
            if(mapped.some(o=>!o.label||!o.text)) return;
            extras.manifestOptions=mapped;
        }else if(el.matches('[data-controltype="choice"],[data-itemtype="options"]')){
            if(!valid||expected.length!==1)return;
            const option=el.querySelectorAll<HTMLElement>('li')[positions[0]];
            if(!option || compact(option.textContent||'')!==text)return;
            element=option; type='choice';
        }else if(el.matches('select')){
            const list=Array.from((el as HTMLSelectElement).options);
            if(!valid||expected.length!==1||list[positions[0]]?.disabled)return;
            text=list[positions[0]].value;
            if(!text||list.filter(x=>x.value===text).length!==1)return;
        }else if(el.matches('input,textarea')){
            if(expected.length!==1) return;
            if(manifest)mode='MANIFEST';
        }else return;
        const assertCurrent=()=>{ guard(false); requireState(element.isConnected && el.contains(element)) };
        const readyToWrite=()=>{
            assertCurrent();
            if(unchangedValue(field)!==values[i])return false;
            if(type==='et-choice'||type==='et-tof'){
                const selected=angularController(el,type==='et-choice'?'etChoice':'etTof')?.value;
                if(Array.isArray(selected) ? selected.length>0 : selected!=null && selected!=='')return false;
            }
            if(type==='et-select' && selectValue(el,expected[0])!==text)return false;
            const controls=el.matches('input,textarea,select')?field.elements:Array.from(el.querySelectorAll<HTMLElement>('input,textarea,select,[contenteditable]'));
            if(el.querySelector('[data-choiced]'))return false;
            return controls.every(control=>{
                if(control.matches('input[type="radio"],input[type="checkbox"]'))return !(control as HTMLInputElement).checked;
                if(control.matches('input[type="hidden"]'))return true;
                if(type==='et-select' && control.matches('select') && (control as HTMLSelectElement).value==='?')return true;
                return !(control as HTMLInputElement).value && !(control.isContentEditable && control.textContent?.trim());
            });
        };
        const verify=():Status=>{
            if(!el.isConnected)return 'changed';
            if(type==='choice')return element.hasAttribute('data-choiced')?'readback_ok':'readback_failed';
            if(type==='manifest-choice'||type==='manifest-multiple')return field.elements.every((o,index)=>
                (o as HTMLInputElement).checked===positions.includes(index))?'readback_ok':'readback_failed';
            const input=el.matches('input,select,textarea')?el:el.querySelector<HTMLElement>('input:not([type="hidden"]),textarea,select,[contenteditable]');
            if(type==='et-choice'||type==='et-sort'||type==='et-tof')return 'readback_ok'; // solveEt checks controller.value
            if(!input)return 'displayed';
            return String((input as HTMLInputElement).value ?? input.textContent)===text?'readback_ok':'readback_failed';
        };
        modes.add(mode);
        answers.push({...extras,unified:true,text,type,element,index:answers.length+1,assertCurrent,readyToWrite,verify,
            control:slot.control,manifestContext:question.prompt, onOutcome:report});
    }
    if(!answers.length||(!partial && answers.length!==fields.length)||modes.size!==1)return;
    return {kind:[...modes][0],answers};
}

function partialOverlay(session: Session): PracticeOverlay | undefined {
    const {parsed, fields, guard, report}=session;
    const slots=parsed.questions.flatMap(q=>q.slots);
    if (parsed.issues.length || slots.length!==fields.length) return;
    const rejected=new Set(parsed.questions.filter(q=>q.slots.some(s=>s.status==='conflict'||s.status==='blocked'))
        .flatMap(q=>q.slots.map(s=>s.control)));
    const mapped=mapFields(session,true);
    if (!mapped && !rejected.size) return;
    return (kind, rows) => {
        guard();
        for (const row of rows) {
            if (row.type==='et-reference' || row.unsupported) continue;
            const field=fields.find(f=>f.elements.includes(row.element) ||
                (row.type==='choice' && f.element.contains(row.element)));
            if (!field) continue;
            if (rejected.has(field.control)) {
                // A disagreement must not fall through to local fill or a fresh AI request.
                Object.assign(row,{text:'',unsupported:true,unified:true,control:field.control,
                    readyToWrite:()=>false,verify:()=>'unbound',onOutcome:report});
                continue;
            }
            if (row.text?.trim() || mapped?.kind!==kind) continue;
            const match=mapped.answers.find(a=>a.control===field.control && a.type===row.type);
            if (match) Object.assign(row,match,{index:row.index,needsAnswer:false});
        }
    };
}

// The caller keeps the existing display switch, fill pipeline, readback, and
// continuous-page loop. No bridge failure can trigger a second write.
export async function readUnifiedExercise(signal?:AbortSignal, onPartial?:(apply:PracticeOverlay)=>void) {
    if(!UNIFIED_BUILD_ENABLED)return;
    const href=location.href;
    try {
        const session=await discoverUnifiedPage(document,signal);
        if(!session || session.parsed.mode!=='active')return;
        const mapped=mapFields(session);
        if (!mapped && onPartial) {
            const overlay=partialOverlay(session);
            if (overlay) onPartial(overlay);
        }
        if(!mapped && !session.parsed.issues.length && session.parsed.questions.length &&
           session.parsed.questions.every(q=>q.slots.every(s=>s.answer.length)))
            await session.sample('unbound').catch(()=>undefined);
        return mapped;
    } catch(error) {
        if(signal?.aborted||href!==location.href||error instanceof ChangedPage) throw error;
        return undefined;
    }
}

export async function reportUnified(answers:Answer[], unresolved?:Answer[]) {
    const rows=answers.filter((a):a is BoundAnswer=>a.unified===true);
    if(!rows.length)return;
    try {
        await rows[0].onOutcome(rows.map(a=>({control:a.control,status:
            !unresolved?'displayed':unresolved.includes(a)?(a.changed?'changed':'readback_failed'):a.verify()})));
    } catch { /* Diagnostic failure does not affect the exercise or repeat the action. */ }
}

/** Observe late task mounts even when the URL does not change. Never run a solver here. */
export function watchPracticeStructure(busy:()=>boolean) {
    if (!UNIFIED_BUILD_ENABLED || !lessons.has(location.origin)) return;
    const abort=new AbortController();
    interactionEvents.attach(document,abort.signal);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scan=async()=>{
        if (document.hidden || abort.signal.aborted || busy()) return;
        await discoverUnifiedPage(document,abort.signal,true);
    };
    const queue=()=>{
        clearTimeout(timer);
        timer=setTimeout(()=>{void scan().catch(()=>undefined)},900);
    };
    const observer=new MutationObserver(records=>{
        if(records.some(record=>
            record.type === 'childList' && (record.addedNodes.length || record.removedNodes.length) ||
            record.type === 'attributes' && ['class','data-controltype','data-itemtype','role','type','name','disabled'].includes(record.attributeName || '')
        )) queue();
    });
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','data-controltype','data-itemtype','role','type','name','disabled']});
    window.addEventListener('pagehide',()=>{clearTimeout(timer);abort.abort();observer.disconnect()},{once:true});
    queue();
}
