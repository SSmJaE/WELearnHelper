const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const source=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/api/feedback.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
function load(result){const calls=[],api={};vm.runInNewContext(source,{exports:api,require:()=>({default:{post:async(...args)=>{calls.push(args);return {json:async()=>result};}}})});return {...api,calls};}
test('feedback carries answer provenance and stable id but drops unrelated page and credential fields',async()=>{
 const f=load({status:true,data:{id:'saved',state:'open',replayed:false}}),input={request_id:'stable-request',question_key:'a'.repeat(64),kind:'wrong-answer',note:'Check the passage.',answer_version:'ai:job',displayed_source:'ai_candidate',displayed_answer:'Monday',cookie:'secret',account:'private',dom:'private'};
 assert.equal((await f.submitQuestionFeedback(input)).id,'saved');await f.submitQuestionFeedback(input);
 assert.equal(f.calls[0][1].body.request_id,f.calls[1][1].body.request_id);assert.equal(f.calls[0][1].body.answer_version,'ai:job');
 for(const field of ['cookie','account','dom'])assert.equal(f.calls[0][1].body[field],undefined);
});
test('invalid feedback is rejected locally; a failed receipt never appears saved',async()=>{
 const f=load({status:false,error:{message:'Request conflict'}}),input={request_id:'id',question_key:'a'.repeat(64),kind:'wrong-answer',note:'Explanation'};
 await assert.rejects(f.submitQuestionFeedback({...input,question_key:'invalid'}),/有效/);await assert.rejects(f.submitQuestionFeedback({...input,note:' '}),/有效/);assert.equal(f.calls.length,0);
 await assert.rejects(f.submitQuestionFeedback(input),/Request conflict/);await assert.rejects(load({status:true,data:{}}).submitQuestionFeedback(input),/尚未确认/);
});
