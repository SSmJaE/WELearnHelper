import { ANSWER_OVERLAYS } from '@src/projects/welearn/exercise/controls';

// Only the currently visited course, public static files and pre-fill page state.
// No interception of platform requests and no access to cookies, storage or account pages.
const maxFile=4*1024*1024, maxBytes=18*1024*1024, maxFiles=120;
const text=new TextEncoder();
const staticPath=/^\/[\w .()~\-\u3400-\u9fff]+(?:\/[\w .()~\-\u3400-\u9fff]+)+$/;
const excluded=/(?:^|[/_.-])(?:api|login|logout|profile|users?|students?|avatars?|personal|account|assessment|exam|schooltest|test|auth|token|submit|save|mywriting|uploads?|recordings?)(?:[/_.-]|$)|[0-9]{11,}/i;
const secrets=/\x00|[\w.+-]{1,96}@[\w.-]{1,128}\.[a-z]{2,}\b|bearer\s+[a-z0-9._/+~-]{8,}|(?:authorization|cookie|access[_-]?token|refresh[_-]?token|id[_-]?token|wltoken|sessionid|csrf|xsrf|authid|ticket|token|student[_-]?(?:id|name)|user[_-]?(?:id|name)|password|studentanswer|useranswer|learnerresponse|学号|姓名|我的答案|个人作答)\s*["']?\s*[:=：]\s*["']?[^\s"'{};,]{2,}/i;
const forbidden=ANSWER_OVERLAYS+',object,embed,base,meta[http-equiv],meta[name],frame,noscript,template,[contenteditable],input:is([type=hidden],[type=email],[type=tel],[type=file],[type=password]),.my_writing_content,.self_assessment,.feedback,.profile,.comment,.user-info,.username,.student-name,.annotation,.user-answer,.user_answer,.student-answer,.learner-response,.result,.response,.answer,.answers,[data-user-answer],[data-itemtype=result],[data-itemtype=answer],[class*="answers_"],.ng-binding.user-input';
const sensitiveAttr=/^(?:value|checked|selected|autofocus|autocomplete|nonce|integrity|action|formaction|srcdoc|srcset|ping|target|download|referrerpolicy|autoplay|crossorigin|aria-(?:checked|selected|valuenow|valuetext)|data-(?:user.*|choiced|iscorrect|submitted|answer|response|value|input|student.*|profile|token|session.*))$/i;
const types: Record<string,string>={html:'frame',htm:'frame',css:'css',js:'script',mjs:'script',xml:'data',json:'data',png:'image',jpg:'image',jpeg:'image',gif:'image',webp:'image',woff:'font',woff2:'font',mp3:'media',ogg:'media',vtt:'media'};
const kind=(path:string)=>types[path.split('.').pop()?.toLowerCase()||'']||'other';
// Some servers return an HTML fallback with status 200 for a missing asset.
function binaryMatches(path:string,bytes:Uint8Array) {
    const prefix=String.fromCharCode(...bytes.subarray(0,12));
    const signatures:Record<string,RegExp>={
        jpg:/^\xff\xd8\xff/,jpeg:/^\xff\xd8\xff/,gif:/^GIF8[79]a/,png:/^\x89PNG\r\n\x1a\n/,
        webp:/^RIFF[\s\S]{4}WEBP/,woff:/^wOFF/,woff2:/^wOF2/,ogg:/^OggS/,mp3:/^(ID3|\xff[\xfb\xf3\xf2])/
    };
    return signatures[path.split('.').pop()?.toLowerCase()||'']?.test(prefix)===true;
}
function valid(path:string){
    if(path.length>360 || /%(?:2f|5c|25|2e)/i.test(path))return false;
    try { const decoded=decodeURIComponent(path);return staticPath.test(decoded) && !excluded.test(decoded.replace(/\/exam\.js$/i,'/engine.js')) && !/\/\.{1,2}(?:\/|$)/.test(decoded) }
    catch {return false}
}
type Piece={path:string; encoding:'base64'|'gzip'|'utf8'|'local'; body:string};
type Put=(packet:unknown)=>Promise<{ok:boolean;batch:number;final:boolean}>;
type Options={signal?:AbortSignal; render:string; receipt:string; put:Put};
function encode(bytes:Uint8Array) {
    let result='';
    for(let i=0;i<bytes.length;i+=16384)result+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(result);
}
async function packet(path:string,data:Uint8Array,binary:boolean):Promise<Piece>{
    if(binary)return {path,encoding:'base64',body:encode(data)};
    const compressor=(globalThis as typeof globalThis & { CompressionStream?:new(format:'gzip')=>TransformStream<Uint8Array,Uint8Array> }).CompressionStream;
    if(data.length>32768 && compressor) {
        const readable=new Blob([new Uint8Array(data)]).stream().pipeThrough(new compressor('gzip'));
        return {path,encoding:'gzip',body:encode(new Uint8Array(await new Response(readable).arrayBuffer()))};
    }
    return {path,encoding:'utf8',body:new TextDecoder('utf-8',{fatal:true}).decode(data)};
}
async function download(url:string,signal:AbortSignal) {
    const res=await fetch(url,{signal,mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer',credentials:'omit',cache:'force-cache'});
    if(res.status!==200 || !res.body || Number(res.headers.get('content-length'))>maxFile)throw Error('unavailable');
    const reader=res.body.getReader(), parts:Uint8Array[]=[];
    let size=0;
    for(;;) {
        const item=await reader.read();
        if(item.done)break;
        size+=item.value.length;
        if(size>maxFile){await reader.cancel();throw Error('limit')}
        parts.push(item.value);
    }
    const data=new Uint8Array(size);
    let pos=0;
    for(const piece of parts){data.set(piece,pos);pos+=piece.length}
    return data;
}

export function freezeCourse(doc:Document=document) {
    const {origin,hostname,pathname}=location;
    if(!['https://centercourseware.sflep.com','https://appcourse.sflep.com'].includes(origin) || !valid(pathname) ||
       doc.querySelector('#spSubmit,#spTimer,.itemDiv .test_hov,input[type=password],input[type=file],[data-controltype=writing],[data-controltype=gdctestmyself],[data-controltype=upload]'))return;
    const missing=new Set<string>();
    const links=new Map<string,string>();
    function remember(raw:string,base:string,category?:string){
        let u:URL;
        try{u=new URL(raw,base)}catch{return ''}
        const p=u.pathname, type=kind(p);
        if(u.origin!==origin || u.username || u.password || !valid(p) || p.split('/')[1]!==pathname.split('/')[1] ||
            !Object.prototype.hasOwnProperty.call(types,p.split('.').pop()?.toLowerCase()||'') ||
            (u.search && !/^\?(?:(?:v|ver|version|t|_)=)?[0-9a-z.-]{1,32}$/i.test(u.search))) {
            if(category)missing.add(category);
            return '';
        }
        if(links.has(p) && links.get(p)!==u.href.split('#')[0])missing.add('dynamic');
        else if(links.size<maxFiles-1)links.set(p,u.href.split('#')[0]);
        else missing.add('budget');
        return p;
    }
    function css(raw:string,base:string){
        if(secrets.test(raw)){missing.add('private');return ''}
        return raw.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,(_,q,ref:string)=>{
            if(ref.startsWith('#'))return 'url('+ref+')';
            const path=remember(ref.trim(),base,kind(ref));
            return path?'url("'+path+'")':'none';
        });
    }
    function clean(root:Element,base:string) {
        if(root.querySelector('input[type=password],input[type=file],#spSubmit,.itemDiv .test_hov,[data-controltype=writing],[data-controltype=gdctestmyself],[data-controltype=upload]')) throw Error('excluded');
        for(const n of Array.from(root.querySelectorAll(forbidden)))n.remove();
        const walk=root.ownerDocument.createTreeWalker(root,NodeFilter.SHOW_COMMENT|NodeFilter.SHOW_TEXT);
        const remove:Node[]=[];
        while(walk.nextNode()){
            const n=walk.currentNode;
            if(n.nodeType===8 || secrets.test(n.nodeValue||''))remove.push(n);
        }
        for(const n of remove){if(n.nodeType!==8)missing.add('private');n.parentNode?.removeChild(n)}
        for(const el of [root,...Array.from(root.querySelectorAll('*'))]) {
            const tag=el.localName;
            if(tag==='textarea'||el.matches('[role=textbox],[role=searchbox],[role=combobox],.user-input,.chosen,.selected-value'))el.textContent='';
            if(tag.includes('-') && !tag.startsWith('et-')){
                // Unknown editable widgets may echo private input in a regular text node.
                for(const n of Array.from(el.childNodes))if(n.nodeType===Node.TEXT_NODE)n.remove();
            }
            if(tag==='link' && !el.matches('[rel=stylesheet]')){el.remove();continue}
            if(tag==='style')el.textContent=css(el.textContent||'',base);
            if(tag==='script' && !el.hasAttribute('src') && (!el.textContent?.trim() || secrets.test(el.textContent))) {el.remove();missing.add('script');continue}
            for(const a of Array.from(el.attributes)) {
                const name=a.name, v=a.value;
                if(name==='class'){
                    const allowed=v.split(/\s+/).filter(x=>!/(^|[-_])(selected|active|error|correct|chosen|checked|answered|choiced|user|student)([-_]|$)/i.test(x) && !secrets.test(x));
                    el.setAttribute('class',allowed.join(' '));continue;
                }
                if((sensitiveAttr.test(name) && !(name==='value' && tag==='option')) || /(?:auth|session|ticket|token|studentid|userid|password|csrf)/i.test(name) || secrets.test(v)) {
                    el.removeAttribute(name);continue;
                }
                if(name==='style'){el.setAttribute(name,css(v,base));continue}
                if(['src','href','poster','xlink:href','data-src'].includes(name)){
                    if(v.startsWith('#') && /^#[\w./-]*$/.test(v))continue;
                    if(name==='href' && tag!=='link'){el.removeAttribute(name);continue}
                    const path=remember(v,base,tag==='iframe'?'frame':tag==='script'?'script':kind(v.split('?')[0]));
                    if(path)el.setAttribute(name,path);else el.removeAttribute(name);
                }
            }
        }
        return '<!doctype html>\n'+root.outerHTML;
    }
    // Import into a disconnected template. Do not clone live custom elements into the host document.
    const inert=doc.createElement('template').content.ownerDocument;
    const rendered=clean(inert.importNode(doc.documentElement,true),doc.baseURI);
    if(!rendered || secrets.test(rendered) || text.encode(rendered).length>maxFile)return;
    if(/\.html?$/i.test(pathname))remember(pathname,origin,'source');else missing.add('source');
    for(const item of (performance.getEntriesByType?.('resource')||[]).slice(-360)){
        if(['fetch','xmlhttprequest'].includes((item as PerformanceResourceTiming).initiatorType) &&
            !/\.(?:xml|json|html?|css|js|mjs)(?:[?#]|$)/i.test(item.name)){missing.add('dynamic');continue}
        remember(item.name,origin);
    }
    return async({render,receipt,signal,put}:Options)=>{
        const controller=new AbortController();
        const cancel=()=>controller.abort();
        if(signal?.aborted)return;
        signal?.addEventListener('abort',cancel,{once:true});
        const timer=setTimeout(cancel,22000);
        let batch=0, size=text.encode(rendered).length, count=1;
        const send=async(files:Piece[],final:boolean)=>{
            if(batch>23 || signal?.aborted)throw Error('stopped');
            const r=await put({render,receipt,protocol:1,batch,host:hostname,path:pathname,files,missing:[...missing],final});
            if(!r?.ok || r.batch!==batch || r.final!==final)throw Error('page unavailable');
            batch++;
        };
        try{
            const first=await packet('@rendered',text.encode(rendered),false);
            if(first.body.length>1650000)return;
            await send([first],false);
            const done=new Set<string>();
            const priority=(p:string)=>p===pathname?0:['script','css','data','frame'].includes(kind(p))?1:2;
            let buffer:Piece[]=[], bytes=0;
            while(done.size<links.size && !controller.signal.aborted && batch<23){
                const paths=[...links.keys()].filter(x=>!done.has(x)).sort((a,b)=>priority(a)-priority(b)).slice(0,3);
                const results=await Promise.all(paths.map(async path=>{
                    done.add(path);
                    const url=links.get(path)!;
                    const category=path===pathname?'source':kind(path);
                    try{
                        let data=await download(url,controller.signal);
                        const binary=['image','font','media'].includes(category) && !/\.vtt$/i.test(path);
                        if(binary && !binaryMatches(path,data))throw Error('missing asset');
                        if(!binary){
                            let body=new TextDecoder('utf-8',{fatal:true}).decode(data);
                            if((category==='script'||category==='css') && (!body || secrets.test(body))) {
                                // Only an exact pre-existing private archive match may supply these bytes.
                                const hash=await crypto.subtle.digest('SHA-256',data);
                                const part:Piece={path,encoding:'local',body:Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')};
                                return {part,amount:text.encode(JSON.stringify(part)).length+1,size:64};
                            }
                            if(['source','frame'].includes(category)){
                                const html=inert.createElement('html');
                                // Parse in the template's owner document without loading subresources.
                                html.innerHTML=body;
                                body=clean(html,url);
                            }
                            if(category==='css')body=css(body,url);
                            if(secrets.test(body) || (/\.json$/i.test(path) && secrets.test(JSON.stringify(JSON.parse(body)))))throw Error('private');
                            data=text.encode(body);
                        }
                        if(!data.length || data.length>maxFile)throw Error('size');
                        const part=await packet(path,data,binary);
                        const amount=text.encode(JSON.stringify(part)).length+1;
                        if(amount>1650000)throw Error('size');
                        return {part,amount,size:data.length};
                    } catch {missing.add(category);return}
                }));
                for(const r of results){
                    if(!r)continue;
                    if(size+r.size>maxBytes || count>=maxFiles || batch>=23){missing.add('budget');continue}
                    if(bytes+r.amount>1650000){await send(buffer,false); buffer=[];bytes=0}
                    buffer.push(r.part);
                    size+=r.size;count++;bytes+=r.amount;
                }
            }
            if(done.size<links.size)missing.add('budget');
            await send(buffer,true);
        } finally {clearTimeout(timer);controller.abort();signal?.removeEventListener('abort',cancel)}
    };
}
