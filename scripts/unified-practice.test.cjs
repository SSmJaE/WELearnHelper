const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('jsdom');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const script = execFileSync(process.execPath,[path.join(__dirname,'unified-fixture.cjs')],{encoding:'utf8'});

function create({mode='active', diagnostics=false, change, off=false}={}) {
    const d=new JSDOM('<p class="question">The <input data-solution="hill">.</p><span class="xm_answer">PRIVATE</span>',{
        url:'https://centercourseware.sflep.com/unit/lesson.html?cid=123&token=PRIVATE',runScripts:'outside-only',pretendToBeVisual:true
    });
    const w=d.window;
    Object.defineProperty(w,'crypto',{value:webcrypto});
    w.TextEncoder=TextEncoder;
    const calls=[];
    w.unifiedPost=async(path,body)=>{
        const op=path.split('/')[3];
        calls.push({op,body});
        assert.doesNotMatch(JSON.stringify(body),/PRIVATE|https?:\/\//);
        const head={protocol:1,render:body.render,mode,revision:'unified-1',sample:false};
        if(op==='plan')return {...head,want:['dom'],ttl:300,diagnostics};
        if(op==='parse') {
            change?.(w);
            return {...head,issues:[],receipt:diagnostics?'123.'+'a'.repeat(64):'',sample:diagnostics,
                questions:[{kind:'blank',prompt:'The ___.',options:[],slots:[
                    {control:'u0',key:'1',answer:['hill'],status:'reference',options:[]}
                ]}]};
        }
        return {ok:true};
    };
    w.eval(off?script.replace("WELEARN_UNIFIED:'1'","WELEARN_UNIFIED:'0'"):script);
    return {w,calls};
}

test('rollback build does no work, shadow observes without filling and active can fill without sampling',async ()=>{
    for (const setup of [{off:true},{mode:'shadow'},{}]) {
        const {w,calls}=create(setup);
        try {
            const answer=await w.checkPage();
            assert.deepEqual(calls.map(c=>c.op),setup.off?[]:['plan','parse']);
            assert.equal(w.document.querySelector('input').value,setup.mode||setup.off?'':'hill');
            assert.equal(answer?.filled||0,setup.mode||setup.off?0:1);
            if(!setup.off)assert.match(calls[1].body.resources.dom,/data-solution="hill"/);
        }finally{w.close()}
    }
});

test('the diagnostic snapshot is bound to the same controls, render and pre-fill resources',async ()=>{
    const {w,calls}=create({diagnostics:true});
    try{
        assert.equal((await w.checkPage()).filled,1);
        assert.deepEqual(calls.map(c=>c.op),['plan','parse','sample','result']);
        assert.deepEqual(calls[1].body.resources,calls[2].body.resources);
        assert.equal(new Set(calls.map(c=>c.body.render)).size,1);
        assert.equal(calls[3].body.results[0].status,'readback_ok');
    }finally{w.close()}
});

test('a server without a receipt suppresses sample and report',async ()=>{
    const {w,calls}=create({diagnostics:false});
    try {
        assert.equal((await w.checkPage()).filled,1);
        assert.deepEqual(calls.map(c=>c.op),['plan','parse']);
    }finally{w.close()}
});

test('a passive inspection records the bounded structure trace by default',async ()=>{
    const {w,calls}=create({diagnostics:true});
    try {
        await w.bridge.discoverUnifiedPage(w.document,undefined,true);
        assert.deepEqual(calls.map(c=>c.op),['plan','parse','sample']);
        assert.equal(w.document.querySelector('input').value,'');
        assert.equal(calls[0].body.diagnostics,true);
        assert.equal(calls[0].body.structure,undefined);
        assert.equal(calls[1].body.structure.version,1);
        assert.equal(calls[2].body.environment.events[0].action,'open');
    }finally{w.close()}
});

test('a stopped collector sees only a plan until the user requests parsing', async ()=>{
    const {w,calls}=create();
    try {
        await w.bridge.discoverUnifiedPage(w.document,undefined,true);
        assert.deepEqual(calls.map(c=>c.op),['plan']);
        assert.equal((await w.checkPage()).filled,1);
        assert.deepEqual(calls.map(c=>c.op),['plan','plan','parse']);
        assert.ok(calls.every(c=>c.body.structure===undefined && c.body.environment===undefined));
    } finally {w.close()}
});

test('replacement or user change during request invalidates the whole action',async ()=>{
    for(const change of [
        w=>{w.document.querySelector('input').value='PRIVATE'},
        w=>{const el=w.document.querySelector('input');el.replaceWith(el.cloneNode(true))},
        w=>{w.location.hash='Task2'},
    ]) {
        const {w,calls}=create({change});
        try{
            await assert.rejects(w.checkPage(),/changed/);
            assert.notEqual(w.document.querySelector('input').value,'hill');
            assert.deepEqual(calls.map(c=>c.op),['plan','parse']);
        }finally{w.close()}
    }
});

test('a late edit cannot be overwritten by a pending fill', async ()=>{
    const {w}=create();
    try{
        const result=await w.checkPage(true);
        assert.equal(result.filled,0);
        assert.equal(w.document.querySelector('input').value,'SYNTHETIC_EDIT');
    }finally{w.close()}
});

test('structure export is bounded and records unknown component replacement without content', async ()=>{
  const {w}=create();
  try {
    const before= w.bridge.exportStructure(w.document);
    w.document.body.innerHTML='<article><unknown-widget role="textbox">PRIVATE_VALUE</unknown-widget></article>';
    const after=w.bridge.exportStructure(w.document);
    const trace=w.bridge.diffStructure(before,after,2);
    assert.ok(trace.changes.some(change=>change.kind==='added' || change.kind==='replaced'));
    assert.doesNotMatch(JSON.stringify(trace),/PRIVATE_VALUE|hill|PRIVATE/);
  } finally { w.close(); }
});
test('page coordinates ignore cache busters, separate courseurl resources, and reject ambiguous IDs', async () => {
    const {w}=create();
    try {
        const page='https://centercourseware.sflep.com/book/web.html?cid=45&scoid=6&courseurl=aa_01';
        const first=await w.bridge.currentContext(page);
        assert.equal(first.course,'45');
        assert.equal(first.node,'6');
        assert.equal((await w.bridge.currentContext(page+'&nocache=77')).page,first.page);
        assert.notEqual((await w.bridge.currentContext(page.replace('aa_01','aa_02'))).page,first.page);
        await assert.rejects(w.bridge.currentContext(page+'&courseid=46'));
        await assert.rejects(w.bridge.currentContext(page+'#/lesson?sco=7'));
        await assert.rejects(w.bridge.currentContext(page+'&page=a&page=b'));
        const fallback=await w.bridge.currentContext(page.replace('cid=45&',''));
        assert.match(fallback.course,/^folder\.[0-9a-f]{64}$/);
        w.receiveHost(w.location.href,{version:1,evidence:[{field:'sco_id',value:'8',method:'url'}]});
        assert.equal((await w.bridge.currentContext()).node,'8');
        w.receiveHost(w.location.href,{version:1,evidence:[{field:'course_id',value:'321',method:'url'}]});
        await assert.rejects(w.bridge.currentContext());
    }finally{w.close()}
});

test('ET select resolves a label in the current order and leaves an existing selection alone',async()=>{
    const {w}=create();
    try {
        w.document.body.innerHTML='<et-item>Go <et-select><select><option value="">Choose</option>'
            +'<option value="choice8">lake</option><option value="choice0">hill</option></select></et-select></et-item>';
        const select=w.document.querySelector('select');
        w.etKey={key:0};
        const original=w.unifiedPost;
        w.unifiedPost=async(path,body)=>{
            const reply=await original(path,body);
            if(path.includes('/plan/'))reply.want.push('components');
            if(path.includes('/parse/'))assert.equal(body.resources.components[0].key,'choice0');
            return reply;
        };
        const answer=(await w.bridge.readUnifiedExercise()).answers[0];
        assert.equal(answer.text,'choice0');
        assert.equal(answer.readyToWrite(),true);
        select.value='choice8';
        assert.equal(answer.readyToWrite(),false);
        assert.equal((await w.bridge.readUnifiedExercise()).answers[0].readyToWrite(),false);
        select.options[1].textContent='hill';
        assert.equal(await w.bridge.readUnifiedExercise(),undefined);
    } finally { w.close() }
});

test('ET entry echoes never enter a page capture, and an Angular-only selection prevents a write',async()=>{
    const {w,calls}=create();
    try {
        w.document.body.innerHTML='<et-item>Go <et-blank>PRIVATE</et-blank></et-item>'
            +'<et-item>Here? <et-tof><span>PRIVATE</span></et-tof></et-item>';
        await w.bridge.discoverUnifiedPage();
        assert.doesNotMatch(calls[1].body.resources.dom,/PRIVATE/);
        w.document.body.innerHTML='<et-item>Go <et-choice><ol><li>hill</li><li>lake</li></ol></et-choice></et-item>';
        w.etKey={key:[0],value:[]};
        const row=(await w.bridge.readUnifiedExercise()).answers[0];
        assert.equal(row.readyToWrite(),true);
        w.etKey.value.push(1);
        assert.equal(row.readyToWrite(),false);
    } finally { w.close() }
});

test('an incomplete result supplies only verified matches to the original controls, not gaps or conflicts', async ()=>{
    const {w,calls}=create();
    try{
        w.document.body.innerHTML='<et-item>Left <et-blank id="first"></et-blank></et-item>'
            +'<et-item>Right <et-blank id="second"></et-blank></et-item>'
            +'<et-item>Third <et-blank id="third"></et-blank></et-item>';
        const original=w.unifiedPost;
        w.unifiedPost=async(path,body)=>{
            const response=await original(path,body);
            if(path.includes('/parse/')) response.questions=['reference','missing','conflict'].map((status,i)=>({
                kind:'blank',prompt:'Item '+i,options:[],slots:[{control:'u'+i,key:'1',status,answer:i?[]:['north'],options:[]}]
            }));
            return response;
        };
        let reuse;
        assert.equal(await w.bridge.readUnifiedExercise(undefined,fn=>{reuse=fn}),undefined);
        const rows=Array.from(w.document.querySelectorAll('et-blank'),(element,i)=>({element,index:i+1,type:'et-blank',text:''}));
        reuse('ET',rows);
        assert.deepEqual(rows.map(r=>r.text),['north','','']);
        assert.ok(rows[0].unified && rows[0].readyToWrite());
        assert.equal(rows[1].unsupported,undefined);
        assert.ok(rows[2].unsupported);
        assert.deepEqual(calls.map(c=>c.op),['plan','parse']);
        w.document.getElementById('first').replaceWith(w.document.createElement('et-blank'));
        assert.throws(()=>reuse('ET',rows));
    } finally { w.close() }
});
