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
    const calls = [], exports = {}, controller = new AbortController();
    const request = { post: async (...args) => { calls.push(args); return { json: async () => responses.shift() }; }, get: async (...args) => { calls.push(args); return { json: async () => responses.shift() }; } };
    vm.runInNewContext(providerSource, { exports, require: id => id.endsWith('/reference-contract') ? contract : id.includes('provenance') ? { currentProvenance: () => ({ version: 1, evidence: [] }) } : ({ default: request }), Date, Promise,
        setTimeout: callback => setTimeout(callback, 1), clearTimeout, URL, URLSearchParams });
    return { run: exports.backendAnswerProvider, calls, controller };
}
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
});
test('abort during generation stops polling', async () => {
    const f = provider([{ status: true, data: { id, status: 'running' } }]);
    const result = f.run({}, f.controller.signal); queueMicrotask(() => f.controller.abort());
    await assert.rejects(result, /cancelled/); assert.equal(f.calls.length, 1);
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
    await assert.rejects(budget.requestForUserscript('/v2/answer/'), /全站.*8 点重置/);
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
        ['今日免费 AI 补答额度已用完', /你今天.*未收录答案.*8 点重置/],
        ['Daily AI request budget reached', /全站.*8 点重置/],
        ['Authentication required', /题库访问/],
        ['Invalid or expired credential', /更换或清除/],
    ]) {
        const text = JSON.stringify({error:{message}});
        const t = transportModule(o => o.onload({status:429,responseText:text}),
            (_name, _request, callback) => callback({payload:{ok:false,text}}));
        await assert.rejects(t.requestForExtension('/v2/answer/'),expected);
        await assert.rejects(t.requestForUserscript('/v2/answer/'),expected);
    }
});
