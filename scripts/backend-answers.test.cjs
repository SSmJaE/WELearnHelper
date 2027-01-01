const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');
const compile = file => ts.transpileModule(fs.readFileSync(path.join(__dirname, '../', file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const providerSource = compile('src/api/exercise-answers.ts');
const contract = {};
vm.runInNewContext(compile('src/projects/welearn/exercise/reference-contract.ts'), { exports: contract, URL, URLSearchParams });
require('./practice-references.test.cjs');
const compactSource = compile('src/api/compact-query.ts');
const welearnSource = compile('src/api/welearn.ts');
const handle = 'a'.repeat(48);
const issued = { status: true, data: [], compact: 'dom-v1', page_handle: handle };
const miss = { status: false, compact: 'dom-v1', miss: true };
function domQueries(responses, crypto = require('node:crypto').webcrypto) {
    const calls = [], completed = [], source = { version: 1, evidence: [] };
    const deps = {
        '@utils/polyfill/request': { default: { post: async (path, { body }) => {
            assert.equal(path, '/query/');
            calls.push(JSON.parse(JSON.stringify(body)));
            const next = responses.shift();
            if (next instanceof Error) throw next;
            return { json: async () => next };
        } } },
        '../projects/welearn/provenance': { currentProvenance: () => source },
        './decorators': { requestErrorHandler: () => () => {}, perSession: () => () => {},
            backendErrorToString: error => error.message },
        './bank-answer-completion': { completeBankAnswers: data => { completed.push(data); return data; } },
        './compact-query': {},
        './exercise-answers': {},
    };
    const clock = { now: () => 1000 };
    const api = {}, context = { require: id => deps[id], crypto, TextEncoder, Date: clock };
    vm.runInNewContext(compactSource, { ...context, exports: deps['./compact-query'] });
    vm.runInNewContext(welearnSource, { ...context, exports: api });
    return { run: api.WELearnAPI.queryByDomString, calls, completed, source, clock };
}
test('DOM reference requires negotiation and identical source and HTML', async () => {
    const f = domQueries([{ status: true, data: [] }, issued, { status: true, data: ['new'] }, issued, issued]);
    await f.run('AB');
    await f.run('AB');
    assert.deepEqual(await f.run('AB'), ['new']);
    await f.run('BA');
    f.source.evidence.push({ field: 'course_id', value: '2' });
    await f.run('AB');
    assert.deepEqual(f.calls.map(body => body.dom_string), ['AB', 'AB', undefined, 'BA', 'AB']);
    assert.deepEqual(f.calls[2], { query_type: 2, compact: 'dom-v1', page_handle: handle });
});
test('only an explicit miss resends HTML once, with one AI completion', async () => {
    const f = domQueries([issued, miss, issued]);
    await f.run('A');
    await f.run('A', { allowAI: true });
    assert.deepEqual(f.calls.map(body => body.dom_string), ['A', undefined, 'A']);
    assert.equal(f.completed.length, 1);
    for (const failure of [Error('network'), Error('429'), Error('503'),
        { ...miss, error: { message: 'busy' } }, { ...miss, compact: 'other', error: { message: 'bad' } }]) {
        const g = domQueries([issued, failure]);
        await g.run('A');
        await assert.rejects(g.run('A', { allowAI: true }));
        assert.equal(g.calls.length, 2);
        assert.equal(g.completed.length, 0);
    }
});
test('DOM cache is bounded, expires locally and can run without Web Crypto', async () => {
    const f = domQueries(Array(67).fill(issued));
    for (let i = 0; i < 65; i++) await f.run(String(i));
    await f.run('0');
    assert.equal(f.calls[65].dom_string, '0');
    f.clock.now = () => 106000;
    await f.run('0');
    assert.equal(f.calls[66].dom_string, '0');
    const g = domQueries([issued, issued], null);
    await g.run('A');
    await g.run('A');
    assert.ok(g.calls.every(body => body.dom_string === 'A' && !body.compact));
});
test('aborted DOM requests do not fall back or run AI', async () => {
    const controller = new AbortController();
    const f = domQueries([issued, { ...miss, get miss() { controller.abort(); return true; } }]);
    await f.run('A');
    await assert.rejects(f.run('A', { allowAI: true, signal: controller.signal }), { name: 'AbortError' });
    assert.equal(f.calls.length, 2);
    assert.equal(f.completed.length, 0);
});
const id = '12345678-1234-1234-1234-123456789abc';
function provider(responses) {
    const calls = [], events = [], waits = [], balances = [], exports = {}, controller = new AbortController();
    const send = async (...args) => {
        calls.push(args);
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return { json: async () => next };
    };
    const telemetry = { record(_attempt, feature, result) { events.push([feature, result]); } };
    vm.runInNewContext(providerSource, { exports, Error, require: id => id === './ai-quota' ? {acceptQuota(){}, refreshQuota(...args){balances.push(args);}} : id === './telemetry' ? telemetry : id.endsWith('/writing') ? { writingBody: async () => ({}) } : id.endsWith('/reference-contract') ? contract : id.includes('provenance') ? { currentProvenance: () => ({ version: 1, evidence: [] }) } : ({ default: { post: send, get: send } }), Date, Promise,
        setTimeout: (callback, ms) => { waits.push(ms); return setTimeout(callback, 1); }, clearTimeout, URL, URLSearchParams,
        crypto: require('node:crypto').webcrypto, TextEncoder });
    return { run: exports.backendAnswerProvider, byKey: exports.backendBankAnswer, calls, controller, events, waits, balances };
}
test('only one terminal observation per supplement, with slower polling on long jobs', async () => {
    const ongoing = {status: true, data: {id, status: 'running'}};
    const f = provider([ongoing, ongoing, ongoing, ongoing, ongoing,
        {status: true, data: {id, status:'completed', source:'ai_candidate', answer:'private'}},
        {status: true, data: {status:'completed', source:'reference', answer_id:'selected'}},
        {status: true, data: {status:'missing'}},
        {status: true, data: {status:'failed', error:'private'}}]);
    assert.equal(await f.run({context:'private'}), 'private');
    assert.deepEqual(f.waits, [500, 1000, 2000, 3000, 3000]);
    await f.byKey('1'.repeat(64));
    await f.run({});
    await assert.rejects(f.run({}), /private/);
    assert.deepEqual(f.events.map(([f, r]) => f+'.'+r), ['supplement.ai','supplement.reference','supplement.missing','supplement.failed']);
});
test('transport status survives translation, credentials and raw errors stay out of metrics', async () => {
    for (const [status, result] of [[401,'auth'], [403,'forbidden'], [429,'rate'], [503,'error']]) {
        const f = provider([Object.assign(new Error('private'), {status})]);
        await assert.rejects(f.run({}), /private/);
        assert.deepEqual(f.events, [['supplement',result]]);
    }
    const f = provider([Object.assign(new Error('private'), {status:429, aiQuota:true})]);
    await assert.rejects(f.run({}));
    assert.deepEqual(f.events, [['supplement','quota']]);
});
test('reject an unrelated job result, and missing status cannot carry a stale answer', async () => {
    const f = provider([{status:true,data:{id,status:'queued'}},
        {status:true,data:{id:'different',status:'completed',answer:'stale'}},
        {status:true,data:{status:'missing',answer:'stale'}}]);
    await assert.rejects(f.run({}), /Invalid answer job/);
    await assert.rejects(f.run({}), /Invalid answer response/);
    assert.deepEqual(f.events, [['supplement','invalid'], ['supplement','invalid']]);
});
test('course auth refusal affects only its frame run, leaving collection and the next run available', async () => {
    const f = provider([Object.assign(new Error('denied'), {status:401}), {status:true,data:{collected:1}},
        {status:true,data:{status:'completed',source:'reference',answer:'recovered'}}]);
    const signal = f.controller.signal;
    await assert.rejects(f.run({},signal), /denied/);
    assert.equal(await f.run({},signal), undefined);
    const question = {id:'b1',type:'et-blank',context:'We ___ here.',courseUrl:'https://centercourseware.sflep.com/u1.html?cid=50'};
    await f.run.collect([{kind:'ET',question,answer:'live'}],signal);
    assert.equal(await f.run({},new AbortController().signal), 'recovered');
    assert.deepEqual(f.calls.map(call=>call[0]), ['/v2/answer/','/collect/','/v2/answer/']);
    assert.deepEqual(f.events, [['supplement','auth'],['supplement','reference']]);
});
test('only a parsed new choice sends the matching minimal fields, without learner values', async () => {
    const f = provider(Array.from({length:2}, () => ({status:true,data:{status:'missing'}})));
    const key = '1'.repeat(64);
    const row = {key, question_id:'A'.repeat(64), question_type:4, question_text:'Choose', options:['A','B'],
        choice_proof:'b'.repeat(64), answer_text:'private', provenance:{cid:'private'}, url:'private'};
    await f.byKey(key, undefined, row);
    await f.byKey('2'.repeat(64), undefined, row);
    assert.equal(f.calls[0][1].body.parsed_choice.question_text, 'Choose');
    assert.equal(f.calls[0][1].body.choice_proof, row.choice_proof);
    assert.deepEqual(Object.keys(f.calls[1][1].body), ['question_key','allow_ai']);
    assert.doesNotMatch(JSON.stringify(f.calls), /private/);
});
test('writing sends the parsed prompt only and carries delivery through a poll', async () => {
    const f = provider([{status:true,data:{id,status:'queued',delivery:'new'}},
        {status:true,data:{id,status:'completed',source:'ai_candidate',answer:'A sample paragraph.'}}]);
    const key = '1'.repeat(64);
    const row = {key, question_id:'ta_'+'a'.repeat(32), question_type:7, question_text:'Write about spring.',
        choice_proof:'b'.repeat(64), answer_text:'private', context_text:'private', options:['private']};
    const answer = await f.byKey(key, undefined, row);
    assert.equal(answer.delivery, 'new');
    assert.deepEqual(Object.keys(f.calls[0][1].body.parsed_choice), ['question_id','question_type','question_text']);
    assert.doesNotMatch(JSON.stringify(f.calls), /private/);
    assert.deepEqual(f.events, [['delivery','new'],['supplement','ai']]);
});
test('automatic collection uses only the course reference and content route, with no AI request',async()=>{
    const f=provider([{status:true,data:{collected:1}}]);
    const question={id:'b1',type:'et-blank',context:'We ___ here.',courseUrl:'https://centercourseware.sflep.com/u1.html?cid=50&uid=private#/page?classId=private&page=2',provenance:{identity:'private'}};
    await f.run.collect([{kind:'ET',question,answer:'live',learnerAnswer:'private'}]);
    assert.equal(f.calls.length,1);
    assert.equal(f.calls[0][0],'/collect/');
    assert.deepEqual(Object.keys(f.calls[0][1].body),['course_references']);
    assert.deepEqual(Object.keys(f.calls[0][1].body.course_references[0].question).sort(),['context','courseUrl','id','type']);
    assert.equal(f.calls[0][1].body.course_references[0].question.courseUrl,'https://centercourseware.sflep.com/u1.html?cid=50#/page?page=2');
    assert.doesNotMatch(JSON.stringify(f.calls),/private|allow_ai|provenance/);
    await assert.rejects(f.run.collect([{kind:'ET',question:{...question,courseUrl:'https://example.com'},answer:'live'}]));
    assert.equal(f.calls.length,1);
});
test('backend provider polls job and returns only final answer text', async () => {
    const f = provider([{ status: true, data: { id, status: 'running' } }, { status: true, data: { id, status: 'completed', answer: 'goes', source: 'ai_candidate' } }]);
    assert.equal(await f.run({ context: 'She ___ to school.' }), 'goes');
    assert.equal(f.calls.length, 2); assert.equal(f.calls[1][0], '/v2/ai/jobs/' + id);
});
test('cancelled provider makes no request and returns no stale answer', async () => {
    const f = provider([]); f.controller.abort();
    await assert.rejects(f.run({}, f.controller.signal), /cancelled/); assert.equal(f.calls.length, 0);
    assert.deepEqual(f.events, []);
});
test('abort during generation stops polling', async () => {
    const f = provider([{ status: true, data: { id, status: 'running' } }]);
    const result = f.run({}, f.controller.signal); queueMicrotask(() => f.controller.abort());
    await assert.rejects(result, /cancelled/); assert.equal(f.calls.length, 1);
    assert.deepEqual(f.events, [['supplement','cancelled']]);
});
test('missing content and malformed AI output cannot become an answer', async () => {
    assert.equal(await provider([{ status: true, data: { status: 'completed', answer: null } }]).run({}), undefined);
    await assert.rejects(provider([{ status: true, data: { status: 'completed', answer: 12 } }]).run({}), /Invalid answer/);
    await assert.rejects(provider([{ status: true, data: { status: 'running', id: '../../other' } }]).run({}), /Invalid answer job/);
});
test('backend failure is surfaced rather than substituted with generic text', async () => {
    await assert.rejects(provider([{ status: false, error: { message: 'Budget reached' } }]).run({}), /Budget reached/);
    await assert.rejects(provider([{ status: true, data: { status: 'failed', error: 'Upstream failed' } }]).run({}), /Upstream failed/);
});

function bankCompletion(answer) {
    const calls = [], exports = {};
    vm.runInNewContext(compile('src/api/bank-answer-completion.ts'), { exports, Error, require: () => ({ backendBankAnswer: async (key, signal) => { calls.push(key); return answer(key, signal); } }) });
    return { run: exports.completeBankAnswers, calls };
}
test('bank completion skips references, ID-only keys and conflicts, keeping generated text distinct', async () => {
    const f = bankCompletion(async () => ({ source: 'ai_candidate', status: 'completed', answer: 'A useful answer.' }));
    const questions = [{ question_id: '1', answer_text: 'Reference' }, { question_id: '2', answer_id: 'radio1' }, { question_id: '3', answer_source: 'conflict' }, { question_id: '4', key: 'missing' }];
    const output = await f.run(questions);
    assert.deepEqual(f.calls, ['missing']); assert.equal(output[0], questions[0]); assert.equal(output[1], questions[1]);
    assert.equal(output[3].answer_text, undefined); assert.equal(output[3].answer_text_gpt, 'A useful answer.'); assert.equal(output[3].question_id, '4');
});
test('one failed generation does not discard successful references or later candidates', async () => {
    const f = bankCompletion(async key => { if (key === 'fail') throw Error('Budget reached'); return { source: 'ai_candidate', answer: null, status: 'completed' }; });
    const result = await f.run([{ question_id: '1', key: 'fail' }, { question_id: '2', answer_text: 'Keep me' }, { question_id: '3', key: 'abstain' }]);
    assert.equal(result[0].ai_error, 'Budget reached'); assert.equal(result[1].answer_text, 'Keep me');
    assert.equal(result[2].ai_attempted, true); assert.equal(result[2].answer_text_gpt, undefined);
});
test('stop a denied batch, preserve other answers and retry on next query, never suppress cache hits after quota', async () => {
    for (const status of [401, 403, 429, 503]) {
        const f = bankCompletion(async key => {
            if (key === 'fail') throw Object.assign(new Error('failure'), {status});
            return { source: 'reference', answer: 'cached', status:'completed' };
        });
        const denied = status === 401 || status === 403;
        const out = await f.run([{key:'fail'}, {answer_text:'keep'}, {key:'next'}]);
        assert.deepEqual(f.calls, denied ? ['fail'] : ['fail','next']);
        assert.equal(out[1].answer_text,'keep');
        assert.equal(denied ? out[2].ai_error : out[2].answer_text, denied ? 'failure' : 'cached');
        assert.equal((await f.run([{key:'next'}]))[0].answer_text,'cached');
    }
});
test('a page sends separate DOM queries for each block but shares a refusal only within one click', async () => {
    const f = bankCompletion(async key => {
        if (key==='one') throw Object.assign(new Error('denied'),{status:401});
        return {status:'completed',source:'ai_candidate',answer:'returned'};
    });
    const page = new AbortController();
    await f.run([{key:'one'}],page.signal);
    const more = await f.run([{key:'two'}, {answer_text:'keep'}],page.signal);
    assert.deepEqual(f.calls,['one']);
    assert.equal(more[1].answer_text,'keep');
    assert.equal((await f.run([{key:'two'}],new AbortController().signal))[0].answer_text_gpt,'returned');
});
test('bank completion cancellation stops subsequent requests', async () => {
    const controller = new AbortController();
    const f = bankCompletion(async () => { controller.abort(); return { source: 'ai_candidate', answer: 'stale' }; });
    await assert.rejects(f.run([{ key: 'first' }, { key: 'second' }], controller.signal), /取消/);
    assert.deepEqual(f.calls, ['first']);
});
test('bank reference returned after query retains reference provenance, not AI provenance', async () => {
    const f = bankCompletion(async () => ({ source: 'reference_remapped', status: 'completed', answer: 'Hello', answer_id: null }));
    const [result] = await f.run([{ question_id: 'q', key: 'known' }]);
    assert.equal(result.answer_text, 'Hello'); assert.equal(result.answer_text_gpt, undefined); assert.equal(result.answer_source, 'reference_remapped');
});
test('extension page transport routes locally but leaves credentials to isolated background', async () => {
    const exports = {}, calls = [];
    const imports = {
        'query-string': { default: { stringifyUrl: value => value.url } }, '@/metadata.json': { default: { apiServer: 'https://production.invalid/api' } },
        '@utils/polyfill/extension/inject': { injectToContent(_name, request, callback) { calls.push(request); callback({ payload: { ok: true, text: '{}' } }); } },
        '../../logger': { default: { debug() {} } },
    };
    vm.runInNewContext(compile('src/utils/polyfill/request/implement.ts'), { exports, require: id => imports[id], process: { env: { CRX: true, COMPILE_PLATFORM: 'welearn', WELEARN_API_SERVER: 'http://127.0.0.1:18765/api', WELEARN_DEV_TOKEN: 'local-only' } } });
    await exports.requestForExtension('/query/', { method: 'POST', body: {} });
    await exports.requestForExtension('https://welearn.sflep.com/native', { method: 'GET' });
    assert.equal(calls[0].url, 'http://127.0.0.1:18765/api/welearn/query/');
    assert.equal(calls[0].init.headers.Authorization, undefined);
    assert.equal(calls[1].init.headers.Authorization, undefined);
});

function transportModule(gm, inject) {
    const exports = {};
    const imports = {
        'query-string': { default: { stringifyUrl: value => value.url } }, '@/metadata.json': { default: { apiServer: 'http://localhost/api' } },
        '@utils/polyfill/extension/inject': { injectToContent: inject }, '../../logger': { default: { debug() {} } },
        '@src/api/backend-credential': { backendCredentialHeaders: async () => ({}) },
    };
    vm.runInNewContext(compile('src/utils/polyfill/request/implement.ts'), { exports, require: id => {
        if (id === '$') { if (!gm) throw Error('GM initialization failed'); return { GM_xmlhttpRequest: gm }; }
        return imports[id];
    }, process: { env: { CRX: false, COMPILE_PLATFORM: 'welearn' } } });
    return exports;
}
test('userscript exposes structured backend errors and does not leak HTML responses', async () => {
    const budget = transportModule(options => options.onload({ status: 429, responseText: '{"error":{"message":"Daily AI request budget reached"}}' }));
    await assert.rejects(budget.requestForUserscript('/v2/answer/'), /全站.*次数已用完，未收录答案的题目暂时无法补答。$/);
    const html = transportModule(options => options.onload({ status: 500, responseText: '<html>private upstream response</html>' }));
    await assert.rejects(html.requestForUserscript('/v2/answer/'), error => /HTTP 500/.test(error.message) && !/private/.test(error.message));
});
test('GM initialization failures reject promptly rather than leave a pending request', { timeout: 1000 }, async () => {
    await assert.rejects(transportModule().requestForUserscript('/query/'), /GM initialization failed/);
});
test('extension transport reports backend and serialization failures', async () => {
    const rejected = transportModule(null, async () => { throw Error('payload is not jsonable'); });
    await assert.rejects(rejected.requestForExtension('/query/'), /not jsonable/);
    const unavailable = transportModule(null, (_name, _request, callback) => callback({ payload: { ok: false, text: '{"error":{"message":"DeepSeek is not configured"}}' } }));
    await assert.rejects(unavailable.requestForExtension('/query/'), /服务端尚未启用 AI/);
});
test('both transports distinguish personal and global quotas and explain how to recover access', async () => {
    for (const [message, expected] of [
        ['今日免费 AI 补答额度已用完', /你今天.*未收录答案的题目暂时无法补答。$/],
        ['Daily AI request budget reached', /全站.*次数已用完，未收录答案的题目暂时无法补答。$/],
        ['AI generation paused', /AI 补答暂时关闭。$/],
        ['Authentication required', /题库访问/],
        ['Invalid or expired credential', /更换或清除/],
    ]) {
        const text = JSON.stringify({error:{message}});
        const status = message.includes('额度') || message.includes('budget') || message === 'AI generation paused' ? 429 : 401;
        const t = transportModule(o => o.onload({status,responseText:text}),
            (_name, _request, callback) => callback({payload:{ok:false,text,status}}));
        const matches = e => expected.test(e.message) && e.status === status && e.aiQuota === (status === 429);
        await assert.rejects(t.requestForExtension('/v2/answer/'),matches);
        await assert.rejects(t.requestForUserscript('/v2/answer/'),matches);
    }
});

test('re-read balance only for own failed or abstained jobs after polling',async()=>{
    for(const delivery of ['new','reuse']){
        for(const status of ['failed','completed']){
            const f=provider([{status:true,data:{id,status:'queued',delivery}}, {status:true,data:{id,status,answer:null}}]);
            if (status==='failed') await assert.rejects(f.run({}));
            else await f.run({});
            assert.deepEqual(f.events.filter(([op])=>op==='delivery'),[['delivery',delivery]]);
            assert.deepEqual(f.balances,delivery==='new'?[[false,true]]:[]);
        }
    }
});

test('ordinary course: missing keys preserve the same fields as native references', async () => {
    const {capture} = require('./export-practice-references.cjs');
    const html = '<et-item><div class="passage">Two colors.</div>Which is a color?<et-choice id="s"><ol><li>Blue</li><li>Round</li></ol></et-choice></et-item>'
        + '<et-item>They <et-blank id="g"></et-blank> here.</et-item><et-item>Water is wet.<et-tof id="t"></et-tof></et-item>';
    const page = 'https://centercourseware.sflep.com/synthetic/unit.html?cid=42&uid=PRIVATE#/lesson?page=3&token=PRIVATE';
    const yes = await capture({html,page,controllers:{s:{key:[0]},g:{key:['live']},t:{key:['T']}}});
    const no = await capture({html,page,controllers:{s:{key:[]},g:{key:[]},t:{key:[]}}});
    assert.equal(yes.questions.length,0);
    assert.equal(no.bodies.length,0);
    const expected = yes.bodies.flatMap(b=>b.course_references.map(r=>r.question));
    assert.equal(expected.length,3);
    assert.equal(expected[0].context_text,'Two colors.');
    assert.deepEqual(no.questions,expected);
    assert.doesNotMatch(JSON.stringify(no.questions),/PRIVATE|uid=|token=/);
});

test('same-tab collection shares in-flight and confirmed batches only, with a short expiry',async t=>{
    const accepted={status:true,data:{collected:1}};
    const f=provider([accepted,accepted,accepted,new Error('offline'),{status:true,data:{collected:0}},accepted,accepted]);
    const page='https://centercourseware.sflep.com/synthetic/a.html?cid=42';
    const send=(courseUrl=page,answer='live')=>f.run.collect([{kind:'ET',answer,
        question:{id:'g',type:'et-blank',context:'They ___ here.',courseUrl}}]);
    let time=1000;
    t.mock.method(Date,'now',()=>time);
    await Promise.all([send(),send(),send()]);
    await send(page+'&nocache=12');
    assert.equal(f.calls.length,1);
    await send(page,'work');
    await send(page+'&page=2');
    assert.equal(f.calls.length,3);
    await assert.rejects(send(page,'stay'),/offline/);
    await send(page,'stay');
    await send(page,'stay');
    await send(page,'stay');
    assert.equal(f.calls.length,6);
    time+=300001;
    await send();
    assert.equal(f.calls.length,7);
});

test('an ET select numbered zero is a native key even when displayed last',async()=>{
    const {capture}=require('./export-practice-references.cjs');
    const html='<et-item>Over the <et-select id="place"><select><option value="">Choose</option>'
        +'<option value="choice7">lake</option><option value="choice0">hill</option></select></et-select>.</et-item>';
    const known=await capture({html,controllers:{place:{key:0}}});
    const missing=await capture({html,controllers:{place:{key:[]}}});
    assert.equal(known.questions.length,0);
    const [record]=known.bodies[0].course_references;
    assert.equal(record.answer,'2');
    assert.deepEqual(missing.questions,[record.question]);
});
