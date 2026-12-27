import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const source=fs.readFileSync(new URL('./src/api/session-cache.ts',import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function setup(storage=new Map()) {
  const context={exports:{},sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}};
  vm.runInNewContext(js,context);
  return {cache:context.exports.sessionCached,storage};
}
test('deduplicates in-flight calls and returns data after page reload',async()=>{
  const {cache,storage}=setup();let calls=0;
  const fn=cache('catalog',async()=>{calls++;return {et:['new-course']}});
  const a=fn(),b=fn();assert.equal(a,b);await a;assert.equal(calls,1);
  const reloaded=setup(storage).cache('catalog',async()=>{throw Error('should use cache')});
  assert.equal(JSON.stringify(await reloaded()),JSON.stringify({et:['new-course']}));
});
test('failed first call retries and never persists failure',async()=>{
  const {cache,storage}=setup();let calls=0;
  const fn=cache('catalog',async()=>{if(++calls===1)throw Error('offline');return ['ok']});
  await assert.rejects(fn(),/offline/);assert.equal(storage.size,0);
  assert.equal((await fn())[0],'ok');assert.equal(calls,2);
});
test('legacy marker and corrupt JSON do not suppress requests',async()=>{
  const storage=new Map([['catalog','date'],['welearn:session:v2:catalog','{bad']]);
  assert.equal(await setup(storage).cache('catalog',async()=>42)(),42);
});
test('unavailable storage retains successful in-memory result',async()=>{
  const storage={get(){throw Error('denied')},set(){throw Error('quota')}};
  let calls=0;const fn=setup(storage).cache('catalog',async()=>++calls);
  assert.equal(await fn(),1);assert.equal(await fn(),1);
});
test('successful void requests are cached across reloads',async()=>{
  const {cache,storage}=setup();await cache('version',async()=>undefined)();
  assert.equal(await setup(storage).cache('version',async()=>{throw Error('repeat')})(),undefined);
});
