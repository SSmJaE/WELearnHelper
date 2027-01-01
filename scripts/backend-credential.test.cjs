const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
const compile=file=>ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
const policy={};vm.runInNewContext(compile('src/api/backend-policy.ts'),{exports:policy,URL,Error,crypto:require('node:crypto').webcrypto});
test('request helpers work without string compilation, including explicit methods', async () => {
 const exports={};
 vm.runInNewContext(compile('src/utils/polyfill/request/index.ts'), {
  exports, require: id => {
   assert.equal(id,'./implement');
   return {default: async (url, options) => [url, options.method, options.body]};
  },
 }, {contextCodeGeneration:{strings:false,wasm:false}});
 const request=exports.default;
 assert.deepEqual(await request('/a'),['/a','GET',undefined]);
 assert.deepEqual(await request('/b',{method:'PATCH'}),['/b','PATCH',undefined]);
 for(const method of ['get','post','delete','put','patch','head','options']) {
  assert.deepEqual(await request[method]('/c',{method:'HEAD',body:'sample'}),['/c',method.toUpperCase(),'sample']);
 }
});
const token='wh_'+'A'.repeat(43),api='https://bank.example.test/api';
test('local build targets the managed staging API without reading or embedding a development credential',()=>{
 const script=fs.readFileSync(path.join(__dirname,'Build-Local.ps1'),'utf8');
 assert.match(script,/WELEARN_API_SERVER = 'http:\/\/127\.0\.0\.1:18766\/api'/);
 assert.match(script,/WELEARN_DEV_TOKEN = ''/);
 assert.doesNotMatch(script,/Get-Content|\.local-data|18765/);
});
test('build metadata replaces legacy backend addresses without modifying source metadata',()=>{
 const metadata=JSON.parse(fs.readFileSync(path.join(__dirname,'../metadata.json'),'utf8'));
 const before=JSON.stringify(metadata),exports={};
 vm.runInNewContext(compile('build/backend.ts'),{exports,__dirname:path.join(__dirname,'../build'),URL,process:{env:{WELEARN_API_SERVER:'http://127.0.0.1:18766/api'}},require:id=>{
  if(id==='dotenv')return {default:{config(){}}};
  if(id==='node:path')return path;
  if(id==='node:fs')return fs;
  if(id==='node:crypto')return require(id);
  if(id==='../metadata.json')return {default:metadata};
  throw Error('Unexpected build import '+id);
 }});
 const plugin=exports.backendMetadataPlugin();
 assert.equal(plugin.transform(before,path.join(__dirname,'../other/metadata.json')),null);
 const configured=JSON.parse(plugin.transform(before,path.resolve(__dirname,'../metadata.json')));
 assert.equal(configured.apiServer,'http://127.0.0.1:18766/api');
 for(const project of Object.values(configured.projects))assert.deepEqual(project.connect,['127.0.0.1']);
 assert.equal(JSON.stringify(metadata),before);
 assert.match(JSON.parse(exports.backendDefines['process.env.WELEARN_BUILD_ID']),/^[a-f0-9]{64}$/);
 assert.match(fs.readFileSync(path.join(__dirname,'../build/vite.userscript.ts'),'utf8'),/connect: \[apiHostname\]/);
});
test('extension manifest permissions follow only the configured backend plus course matches',()=>{
 const os=require('node:os'),{spawnSync}=require('node:child_process');
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'review-manifest-'));
 try{
  const run=spawnSync(process.execPath,['--max-old-space-size=512',path.join(__dirname,'manifest.cjs')],{cwd:path.join(__dirname,'..'),env:{...process.env,WELEARN_API_SERVER:'http://127.0.0.1:18766/api',WELEARN_DEV_TOKEN:'',COMPILE_PLATFORM:'welearn',WELEARN_OUT_DIR:directory},encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
  const metadata=JSON.parse(fs.readFileSync(path.join(__dirname,'../metadata.json'),'utf8'));
  assert.deepEqual(manifest.host_permissions,['http://127.0.0.1:18766/*',...metadata.projects.welearn.matches]);
  assert.equal(manifest.content_security_policy.extension_pages,"default-src 'self'; script-src 'self'; connect-src http://127.0.0.1:18766;");
  for(const file of ['icon.png','backend-options.html','backend-options.js','backend-options.css'])assert.ok(fs.existsSync(path.join(directory,file)));
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
test('credentials are scoped to secure relative project requests and exact backend path',()=>{
 assert.equal(policy.credentialHeaders('/query/',token,api).Authorization,'Bearer '+token);
 for(const route of ['https://elsewhere.test/','//elsewhere.test/','/\\evil'])assert.equal(policy.credentialHeaders(route,token,api).Authorization,undefined);
 assert.throws(()=>policy.credentialHeaders('/query/',token,'http://remote.test/api'),/HTTPS/);
 assert.throws(()=>policy.credentialHeaders('/query/','arbitrary',api),/格式/);
 assert.ok(policy.isBackendRequest(api+'/welearn/query/',api,'welearn'));
 for(const url of [api+'.evil/welearn/query/','https://bank.example.test.evil/api/welearn/query/',api+'/welearn/../../admin/',api+'/other/query/'])assert.equal(policy.isBackendRequest(url,api,'welearn'),false);
});
test('userscript saves secrets separately from logged settings, never returns them from status check',async()=>{
 const values={},exports={};
 vm.runInNewContext(compile('src/api/backend-credential.ts'),{exports,process:{env:{CRX:false,WELEARN_API_SERVER:api}},require:id=>id==='./backend-policy'?policy:id==='@/metadata.json'?{default:{apiServer:api}}:{getValue:async(k,d)=>values[k]??d,setValue:async(k,v)=>{values[k]=v;}}});
 await exports.saveBackendCredential(token);assert.equal(values['backendToken:'+api],token);assert.equal(values.userSettings,undefined);
 assert.equal(await exports.hasBackendCredential(),true);assert.equal((await exports.backendCredentialHeaders('https://elsewhere.test/')).Authorization,undefined);
 assert.equal((await exports.backendCredentialHeaders('/query/')).Authorization,'Bearer '+token);
 for(const stage of ['plan','parse','sample','result']){
  const headers=await exports.backendCredentialHeaders('/v2/unified/'+stage+'/','POST');
  assert.equal(headers.Authorization,undefined);
  assert.match(headers['X-WELearn-Install'],/^[a-f0-9-]{36}$/);
 }
 await exports.saveBackendCredential('');assert.equal(await exports.hasBackendCredential(),false);
 const one=await exports.backendCredentialHeaders('/catalog/','POST');
 const two=await exports.backendCredentialHeaders('/query/','POST');
 assert.ok(one['X-WELearn-Install'] && one['X-WELearn-Install']===two['X-WELearn-Install']);
 const ai=await exports.backendCredentialHeaders('/v2/answer/','POST');
 assert.ok(ai['X-WELearn-Install'] && ai['X-WELearn-Install']!==one['X-WELearn-Install']);
 assert.equal((await exports.backendCredentialHeaders('/v2/bank/answer/','POST'))['X-WELearn-Install'],ai['X-WELearn-Install']);
 assert.equal((await exports.backendCredentialHeaders('/query/','GET'))['X-WELearn-Install'],undefined);
});
test('extension background keeps secrets out of page messages and rejects management, redirects, foreign senders',async()=>{
 let listener;const calls=[];
 const chrome={runtime:{id:'extension-id',getURL:p=>'chrome-extension://extension-id/'+p,onMessage:{addListener:f=>{listener=f;}},openOptionsPage:async()=>{}},storage:{local:{get:async key=>({[key]:token})}}};
 vm.runInNewContext(compile('src/utils/polyfill/extension/background.ts'),{exports:{},chrome,URL,Headers,AbortSignal,process:{env:{WELEARN_API_SERVER:api,COMPILE_PLATFORM:'welearn'}},require:id=>id==='@/metadata.json'?{default:{apiServer:api}}:policy,fetch:async(url,init)=>{calls.push({url,init});return{ok:true,text:async()=>'{"status":true}'};}});
 const send=(url,sender={id:'extension-id',url:'https://welearn.sflep.com/course/'})=>new Promise(resolve=>listener({type:'request',sessionSource:'content',sessionTarget:'background',payload:{url,init:{method:'POST',headers:{Authorization:'Bearer injected'},body:'{}'}}},sender,resolve));
 const r=await send(api+'/welearn/query/');assert.equal(calls[0].init.headers.get('Authorization'),'Bearer '+token);assert.equal(calls[0].init.redirect,'error');assert.ok(!JSON.stringify(r).includes(token));
 await send('https://elsewhere.test/');assert.equal(calls[1].init.headers.get('Authorization'),null);
 assert.equal((await send(api+'/welearn/v2/admin/overview')).payload.ok,false);assert.equal(calls.length,2);
 assert.equal((await send(api+'/welearn/query/',{id:'foreign'})).payload.ok,false);assert.equal(calls.length,2);
 await send(api+'/welearn/v2/unified/parse/');assert.equal(calls[2].init.headers.get('Authorization'),null);
});
test('installation quota is shared only on anonymous operations and rotates without sending a seed',async()=>{
 const storage=new Map(),read=async k=>storage.get(k),write=async(k,v)=>storage.set(k,v);
 const headers=async (route='/query/',method='POST',base=api)=>policy.quotaHeaders(route,method,base,read,write);
 const header='X-WELearn-Install';
 const ids=await Promise.all(['/query/','/version/','/catalog/','/collect/'].map(async route=>(await headers(route))[header]));
 assert.equal(new Set(ids).size,1);
 assert.match(ids[0],/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
 assert.equal((await headers())[header],ids[0]);
 assert.notEqual((await headers('/query/','POST',api+'2'))[header],ids[0]);
 const ai=(await headers('/v2/answer/'))[header];
 assert.match(ai,/^[a-f0-9-]{36}$/); assert.notEqual(ai,ids[0]);
 assert.equal((await headers('/v2/bank/answer/'))[header],ai);
 assert.equal((await headers('/v2/feedback/'))[header],ai);
 assert.equal((await headers('/v2/feedback/','GET'))[header],undefined);
 assert.equal((await headers('/v2/feedback/other'))[header],undefined);
 assert.equal((await headers('/v2/ai/jobs/12345678-1234-4123-8123-123456789abc','GET'))[header],ai);
 assert.equal((await headers('/v2/ai/quota','GET'))[header],ai);
 assert.equal((await headers('/v2/ai/quota','POST'))[header],undefined);
 assert.equal((await headers('/v2/ai/jobs/invalid','GET'))[header],undefined);
 for(const route of ['https://other.test/query/','/query/../query/','/v2/telemetry','/v2/answer/other','/v2/admin/','//query/'])
     assert.equal((await headers(route))[header],undefined);
 assert.equal((await headers('/query/','GET'))[header],undefined);
 assert.equal((await headers('/query/','POST','http://elsewhere.test/api'))[header],undefined);
 storage.get('quotaV1:'+api).expires=Date.now()-1;
 assert.notEqual((await headers())[header],ids[0]);
 assert.equal((await headers('/v2/answer/'))[header],ai);
 assert.equal((await headers('/v2/feedback/'))[header],ai);
 await assert.rejects(policy.quotaHeaders('/v2/feedback/','POST',api,async()=>{throw Error('unavailable')},write));
 await assert.rejects(headers('/v2/feedback/','POST','http://elsewhere.test/api'));
 const none=await policy.quotaHeaders('/query/','POST',api,async()=>{throw Error('unavailable')},write);
 assert.equal(none[header],undefined);
});
test('extension feedback omits even stale and development credentials for both report types',async()=>{
 const calls=[], reads=[], storage={};
 let listener;
 const chrome={
    runtime:{id:'assist',onMessage:{addListener:f=>listener=f}},
    storage:{local:{get:async key=>{reads.push(key);return {[key]:storage[key]}},set:async data=>Object.assign(storage,data)}},
 };
 vm.runInNewContext(compile('src/utils/polyfill/extension/background.ts'),{
    exports:{},chrome,URL,Headers,AbortSignal,
    process:{env:{WELEARN_API_SERVER:api,COMPILE_PLATFORM:'welearn',WELEARN_DEV_TOKEN:'fixture'}},
    require:id=>id==='@/metadata.json'?{default:{apiServer:api}}:policy,
    fetch:async(url,init)=>{calls.push(init);return {ok:true,text:async()=>'{}'}},
 });
 for (const [scope,saved] of [['question','expired'],['app',token],['question','']]) {
    storage['backendToken:'+api]=saved;
    const payload={url:api+'/welearn/v2/feedback/',init:{method:'POST',body:JSON.stringify({scope}),
        headers:{authorization:'injected',cookie:'injected','X-WELearn-Install':'forged'}}};
    const response=await new Promise(done=>listener({type:'request',sessionSource:'content',sessionTarget:'background',payload},{id:'assist'},done));
    assert.equal(response.payload.ok,true);
    const id=storage['aiQuotaV1:'+api].id, request=calls.at(-1);
    assert.equal(request.headers.get('x-welearn-install'),id);
    assert.equal(request.credentials,'omit');
    assert.equal(request.redirect,'error');
    assert.ok(!request.headers.has('authorization') && !request.headers.has('cookie'));
    assert.ok(!request.body.includes(id) && !JSON.stringify(response).includes(id));
 }
 assert.deepEqual([...new Set(reads)],['aiQuotaV1:'+api]);
 assert.equal(new Set(calls.map(c=>c.headers.get('x-welearn-install'))).size,1);
});
test('extension injects its own ID, ignores page headers and never includes it in signed or foreign requests',async()=>{
 let listener;const seen=[],storage={};
 const chrome={runtime:{id:'assist',onMessage:{addListener:f=>listener=f}},storage:{local:{get:async k=>({[k]:storage[k]}),set:async data=>Object.assign(storage,data)}}};
 vm.runInNewContext(compile('src/utils/polyfill/extension/background.ts'),{exports:{},chrome,URL,Headers,AbortSignal,process:{env:{WELEARN_API_SERVER:api,COMPILE_PLATFORM:'welearn'}},require:id=>id==='@/metadata.json'?{default:{apiServer:api}}:policy,fetch:async(url,init)=>{seen.push(init.headers);return{ok:true,text:async()=>'{}'}}});
 const send=url=>new Promise(done=>listener({type:'request',sessionSource:'content',sessionTarget:'background',payload:{url,init:{method:'POST',headers:{'x-welearn-install':'forged'}}}},{id:'assist'},done));
 const response=await send(api+'/welearn/query/');
 const id=seen[0].get('x-welearn-install');
 assert.ok(id && id!=='forged' && !JSON.stringify(response).includes(id));
 await send(api+'/welearn/collect/');assert.equal(seen[1].get('x-welearn-install'),id);
 await send('https://other.test/welearn/query/');assert.ok(!seen[2].has('x-welearn-install'));
 await send(api+'/welearn/v2/answer/');
 const install=seen[3].get('x-welearn-install'); assert.ok(install && install!==id && install!=='forged');
 await send(api+'/welearn/v2/bank/answer/'); assert.equal(seen[4].get('x-welearn-install'),install);
 storage['backendToken:'+api]=token;
 await send(api+'/welearn/query/');assert.ok(!seen[5].has('x-welearn-install'));assert.ok(seen[5].has('authorization'));
 await send(api+'/welearn/v2/answer/');assert.ok(!seen[6].has('x-welearn-install'));assert.ok(seen[6].has('authorization'));
});
