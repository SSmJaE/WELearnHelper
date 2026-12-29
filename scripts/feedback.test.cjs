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
const ticket = {
    request_id: '82ab2213-7f3b-4ae1-99ca-c8de72973461', note: '第二个空的提示不匹配。',
    client_version: '1.2.0', client_type: 'userscript', course_id: '321',
    question_number: '07', prompt: 'do not send', dom: '<div>', cookie: 'omit', learner_answer: 'omit',
};
test('practice question without bank key has a safe preview and a repeatable submission',async()=>{
    const f = load({status:true,data:{id:'new',state:'open',replayed:false}});
    const input = {...ticket,scope:'question',kind:'missing-answer',page_key:'b'.repeat(64)};
    const preview = f.feedbackBody(input);
    assert.equal(f.calls.length,0);
    assert.equal(preview.question_number,'07');
    assert.equal(preview.course_id,'321');
    assert.equal(preview.page_key,input.page_key);
    for (const field of ['prompt','dom','cookie','learner_answer','question_key']) assert.equal(preview[field],undefined);
    await f.submitFeedback(input);
    assert.equal(f.calls[0][0],'/v2/feedback/');
    assert.deepEqual(f.calls[0][1].body,preview);
});
test('general feedback never inherits a page key, question, course or answer',()=>{
    const f = load({});
    const clean = f.feedbackBody({...ticket,scope:'app',kind:'suggestion',
        question_key:'b'.repeat(64),page_key:'a'.repeat(64),displayed_answer:'not part of app feedback'});
    for (const field of ['page_key','question_key','course_id','question_number','displayed_answer']) assert.equal(clean[field],undefined);
    assert.equal(clean.scope,'app');
    assert.equal(f.feedbackBody({...ticket,scope:'app',kind:'course-unrecognized'}).course_id,'321');
});
test('cross-scope fields, pasted links and sensitive text are rejected before transport',()=>{
    const f = load({});
    const input = {...ticket,scope:'app',kind:'bug'};
    for (const note of ['  ', 'a'.repeat(2001),'Cookie: sample','https://example.invalid/?auth=sample','密码：示例','<input type="password">']) {
        assert.throws(()=>f.submitFeedback({...input,note}));
    }
    assert.throws(()=>f.submitFeedback({...input,kind:'wrong-answer'}));
    assert.throws(()=>f.submitFeedback({...input,request_id:'not-a-uuid'}));
    assert.equal(f.calls.length,0);
    assert.equal(f.feedbackBody({...input,note:'无法查看账号设置。'}).note,'无法查看账号设置。');
});

// Exercise the real GM storage, header selection and request adapter without a browser or network.
for (const manager of ['Tampermonkey', 'ScriptCat']) {
    test(manager + ' sends both feedback types anonymously with the stable installation ID', async () => {
        const api = 'https://bank.example.test/api', calls = [], reads = [];
        const storage = new Map([['backendToken:' + api, JSON.stringify('expired')]]);
        const value = result => manager === 'ScriptCat' ? Promise.resolve(result) : result;
        const gm = {
            GM_getValue(key, fallback) { reads.push(key); return value(storage.get(key) ?? fallback); },
            GM_setValue(key, data) { storage.set(key, data); return value(undefined); },
            GM_xmlhttpRequest(options) {
                calls.push(options);
                options.onload({status: 200, response: {status: true, data: {id: 'receipt'}}});
            },
        };
        const modules = {
            '$': gm, '@/metadata.json': {default:{apiServer:api}},
            '../logger': {}, '../../logger': {}, './extension/inject': {}, '@utils/polyfill/extension/inject': {},
            'query-string': {default:{stringifyUrl:({url})=>url}},
        };
        function loadModule(file) {
            const exports = {};
            const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/', file + '.ts'), 'utf8'), {
                compilerOptions:{module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2020},
            }).outputText;
            vm.runInNewContext(code, {
                exports, URL, crypto:require('node:crypto').webcrypto, require:id=>modules[id],
                process:{env:{COMPILE_PLATFORM:'welearn', WELEARN_API_SERVER:api, WELEARN_DEV_TOKEN:'fixture'}},
            });
            return exports;
        }
        modules['./backend-policy'] = loadModule('api/backend-policy');
        modules['@utils/polyfill'] = loadModule('utils/polyfill/index');
        modules['@src/api/backend-credential'] = loadModule('api/backend-credential');
        modules['./implement'] = loadModule('utils/polyfill/request/implement');
        modules['@utils/polyfill/request'] = loadModule('utils/polyfill/request/index');
        const f = loadModule('api/feedback');
        await f.submitFeedback({...ticket, scope:'question', kind:'missing-answer'});
        storage.delete('backendToken:' + api);
        await f.submitFeedback({...ticket, scope:'app', kind:'bug'});
        assert.deepEqual([...new Set(reads)], ['aiQuotaV1:' + api]);
        const bucket = JSON.parse(storage.get('aiQuotaV1:' + api));
        assert.equal(bucket.expires, 0);
        assert.equal(calls.length, 2);
        for (const call of calls) {
            assert.equal(call.url, api + '/welearn/v2/feedback/');
            assert.equal(call.method, 'POST');
            assert.equal(call.anonymous, true);
            assert.equal(call.redirect, 'error');
            assert.deepEqual(Object.keys(call.headers).sort(), ['Content-Type','X-WELearn-Install']);
            assert.equal(call.headers['X-WELearn-Install'], bucket.id);
            assert.ok(!call.data.includes(bucket.id));
        }
    });
}
