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
