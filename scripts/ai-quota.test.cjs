const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = ts.transpileModule(fs.readFileSync(__dirname+'/../src/api/ai-quota.ts','utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}
}).outputText;
const now = Date.parse('2026-12-30T00:45:00Z');
const example = { limit:5, remaining:3, revision:5, window_start:now-1000, sampled_at:now, reset_at:now+83700000, state:'available' };
function init(get) {
    const exports={};
    class Clock extends Date { static now() {return now;} }
    vm.runInNewContext(source,{exports,Date:Clock,require:()=>({default:{get}})});
    return exports;
}
test('percentage and Beijing reset derive from policy, including small nonzero shares',()=>{
    const m=init();
    assert.equal(m.quotaPercent(example),60);
    assert.equal(m.quotaPercent({...example,limit:10}),30);
    assert.equal(m.quotaPercent({...example,limit:10000}),1);
    assert.equal(m.quotaPercent({...example,remaining:0}),0);
    assert.equal(m.quotaPercent({...example,remaining:null,limit:null}),null);
    assert.match(m.resetTime(example),/明天 08:00/);
    assert.match(m.resetTime({...example,reset_at:now+900000}),/今天 09:00/);
    assert.match(m.quotaNote({...example,state:'global'}),/全站/);
    assert.match(m.quotaNote({...example,state:'disabled'}),/暂停/);
});
test('ordered responses and settings edits: late jobs cannot inflate quota',()=>{
    const m=init(), seen=[];
    m.watchQuota((q,charged)=>seen.push([q?.remaining,charged]));
    assert.ok(m.acceptQuota(example));
    assert.ok(m.acceptQuota({...example,remaining:2},true));
    assert.equal(m.acceptQuota(example),false);
    assert.ok(m.acceptQuota({...example,limit:10,remaining:7,revision:6}));
    assert.equal(m.acceptQuota({...example,remaining:1}),false);
    assert.equal(m.acceptQuota({...example,remaining:-1,revision:7}),false);
    assert.deepEqual(seen,[[3,false],[2,true],[7,false]]);
});
test('refresh coalesces, accepts no data from previous identity and ignores missing legacy API',async()=>{
    let finish, calls = 0;
    const m=init(async path=>{assert.equal(path,'/v2/ai/quota');calls++;return new Promise(r=>finish=r)});
    const a=m.refreshQuota(), b=m.refreshQuota();
    assert.equal(calls,1);
    m.clearQuota();
    finish({json:()=>({status:true,data:example})});await Promise.all([a,b]);
    assert.equal(m.currentQuota(),undefined);
    const legacy=init(async()=>{throw Error('not found')});
    await legacy.refreshQuota();
    assert.equal(legacy.currentQuota(),undefined);
});

test('a later, authoritative balance can restore a refunded attempt, a stale read cannot', async()=>{
    const m = init(async () => ({json:()=>({status:true,data:{...example,sampled_at:now+1}})}));
    assert.ok(m.acceptQuota({...example,remaining:2},true));
    assert.equal(m.acceptQuota({...example,sampled_at:now+1},true),false);
    await m.refreshQuota(false,true);
    assert.equal(m.currentQuota().remaining,3);
    assert.equal(m.acceptQuota({...example,remaining:2},true),false);
    assert.equal(m.currentQuota().remaining,3);
});
test('completions during an old quota request share one fresh read', async()=>{
    let calls=0, done;
    const m=init(async () => {
        if (++calls===1) await new Promise(r=>{done=r});
        return {json:()=>({status:true,data:{...example,sampled_at:now+calls,remaining:calls+1}})};
    });
    const current=m.refreshQuota(), a=m.refreshQuota(false,true), b=m.refreshQuota(false,true);
    done();
    await Promise.all([current,a,b]);
    assert.equal(calls,2);
    assert.equal(m.currentQuota().remaining,3);
});
