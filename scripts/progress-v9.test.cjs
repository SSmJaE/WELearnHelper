const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const { proxy } = require('valtio/vanilla');

const compiled = new Map();
const tick = () => new Promise(resolve => setImmediate(resolve));
const key = 'a'.repeat(64);
const job = '01234567-89ab-cdef-0123-456789abcdef';
const block = n => '<div class="itemDiv"><span id="question_' + n + '"></span><p class="stem">Prompt ' + n +
    '</p><textarea id="q' + n + '">PRIVATE</textarea><div class="xm_answer">PRIVATE</div></div>';
const row = n => ({ question_id: 'q' + n, question_type: 7, key });

function fixture(t, html, replies = [], ai = true) {
    const { window } = new JSDOM(html, { url: 'https://welearn.sflep.com/synthetic/page?cid=27' });
    t.after(() => window.close());
    const { document, location } = window;
    const store = proxy({ logs: [], userSettings: { backendAnswers: ai }, clearLogs() { this.logs = []; } });
    const events = [], requests = [], phases = [], waits = [];
    const telemetry = { enabled: false, position: () => ({}), cause() {}, record: (_, kind, value) => events.push(kind + '/' + value) };
    function load(file, deps = {}) {
        if (!compiled.has(file)) compiled.set(file, ts.transpileModule(
            fs.readFileSync(path.resolve(__dirname, '../src', file + '.ts'), 'utf8'),
            { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true } }
        ).outputText);
        const exports = {};
        vm.runInNewContext(compiled.get(file), { exports, window, document, location, URL, URLSearchParams,
            Event:window.Event, HTMLTextAreaElement:window.HTMLTextAreaElement, HTMLSelectElement:window.HTMLSelectElement,
            HTMLInputElement:window.HTMLInputElement,
            AbortController, Error, crypto: require('node:crypto').webcrypto, DOMParser: window.DOMParser, clearTimeout, setTimeout: fn => setTimeout(fn, 0),
            require(id) { assert.ok(id in deps, id); return deps[id]; } });
        return exports;
    }
    const provenance = load('projects/welearn/provenance');
    const presentation = load('utils/logger/presentation', { '../../projects/welearn/provenance': provenance });
    const logger = load('utils/logger/index', { '@store': { store }, './presentation': presentation, valtio: require('valtio/vanilla') });
    const log = logger.default;
    const publish = log.question.bind(log);
    log.question = params => { phases.push([params.id, params.content.phase]); publish(params); };
    const bodies = [];
    const send = async (route, options) => {
        if (options?.body) bodies.push(options.body);
        requests.push(route);
        assert.ok(replies.length, route);
        const index = replies.findIndex(value => Array.isArray(value) === (route === 'bank') || value instanceof Promise);
        assert.notEqual(index, -1);
        const reply = await replies.splice(index, 1)[0];
        if (reply instanceof Error) throw reply;
        return { json: async () => ({ status: true, data: reply }) };
    };
    const answers = load('api/exercise-answers', {
        './ai-quota': { acceptQuota() {}, refreshQuota() {} },
        '@utils/setting/writing': load('utils/setting/writing', { '@utils/polyfill': { getValue: async () => ({}) } }),
        '@utils/setting/answer-permissions': { answerPermission: async () => store.userSettings.backendAnswers },
        '@utils/polyfill/request': { default: { get: send, post: send } }, './telemetry': telemetry,
        '../projects/welearn/provenance': provenance, '../projects/welearn/exercise/reference-contract': {},
    });
    const bank = load('api/bank-answer-completion', { './exercise-answers': answers });
    const api = load('api/welearn', {
        './client-content': {},
        './exercise-answers': answers,
        '@/metadata.json': {}, '@utils/logger': logger, '@utils/polyfill/request': {}, '../utils/polyfill': {},
        './decorators': { requestErrorHandler: () => () => {}, perSession: () => () => {} },
        './bank-answer-completion': bank, './compact-query': { queryDom: async () => (await send('bank')).json() },
        '../projects/welearn/provenance': provenance,
    });
    const bindings = load('projects/welearn/exam/bindings', {
        '@api/telemetry': telemetry, '../exercise/controls': load('projects/welearn/exercise/controls'),
    });
    const parser = load('projects/welearn/exam/parser', {
        '@api/welearn': api, '@src/store': { CONSTANT: { QUERY_INTERVAL: 123 } }, '@store': { store },
        '@utils': { sleep: async ms => { waits.push(ms); } }, '@utils/logger': logger, './bindings': bindings,
        '@api/telemetry': telemetry,
    });
    const rows = () => store.logs.filter(r => r.type === 'question');
    return { window, document, store, events, requests, phases, waits, logger, log, rows, parser, load, answers, telemetry, bodies };
}

test('explicit single retry updates only the same row with no AI job or input write', async t => {
    const f = fixture(t,block(1)+block(2),[[row(1)],[{...row(2),answer_text:'second'}],
        [{...row(1),answer_text:'found'}]],false);
    await f.parser.getAnswers();
    const first=f.rows()[0], retry=first.content.retryLookup;
    assert.equal(typeof retry,'function');
    assert.equal(f.rows()[1].content.retryLookup,undefined);
    assert.equal(await retry(),'ready');
    assert.equal(await retry(),'stale');
    assert.equal(f.rows()[0],first);
    assert.equal(first.content.answerText,'found');
    assert.equal(f.rows()[1].content.answerText,'second');
    assert.deepEqual(f.requests,['bank','bank','bank']);
    assert.equal(f.document.querySelector('textarea').value,'PRIVATE');
});

test('retry rejects group lookups, changed inputs and late arrivals', async t => {
    const group=fixture(t,block(1),[[row(1),row(2)]],false);
    await group.parser.getAnswers();
    assert.ok(group.rows().every(r=>!r.content.retryLookup));
    const changed=fixture(t,block(1),[[row(1)]],false);
    await changed.parser.getAnswers();
    changed.document.querySelector('textarea').value='edit';
    await assert.rejects(changed.rows()[0].content.retryLookup(),/已变化/);
    assert.equal(changed.requests.length,1);
    let resolve;
    const f=fixture(t,block(1),[[row(1)],new Promise(done=>{resolve=done;})],false);
    await f.parser.getAnswers();
    const first=f.rows()[0];
    const result=first.content.retryLookup();
    assert.equal(await first.content.retryLookup(),'stale');
    f.store.clearLogs();
    resolve([{...row(1),answer_text:'late'}]);
    assert.equal(await result,'stale');
    assert.equal(f.rows().length,0);
    assert.equal(f.requests.length,2);
});

test('bank reads progress while AI waits and only validated job transitions update the same row', async t => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const f = fixture(t, '<ul id="ulParts"><li class="active">Part A</li></ul>' + block(1) + block(2), [
        [row(1)], { id: job, status: 'queued' }, [{ ...row(2), answer_text: 'second' }],
        { id: job, status: 'running' }, pending,
    ]);
    const work = f.parser.getAnswers();
    const first = f.rows()[0];
    assert.equal(first.content.phase, 'querying');
    for (let n = 0; n < 30 && f.requests.length < 5; n++) await new Promise(resolve => setTimeout(resolve, 2));
    assert.equal(first.content.phase, 'generating');
    assert.equal(f.rows()[1].content.answerText, 'second');
    finish({ id: job, status: 'completed', answer: 'first', source: 'ai_candidate', answer_version: 'v1' });
    await work;
    assert.equal(f.rows().length, 2);
    assert.equal(f.rows()[0], first);
    assert.equal(first.content.answerText, 'first');
    assert.equal(first.content.phase, undefined);
    assert.equal(first.content.part, 'Part A');
    assert.equal(first.content.prompt, 'Prompt 1');
    assert.equal(first.content.raw.element, f.document.querySelector('.itemDiv'));
    assert.equal(first.content.feedback.courseId, '27');
    assert.equal(first.content.feedback.key, key);
    assert.equal(first.content.feedback.version, 'v1');
    assert.equal(first.content.solve.couldSolve, true);
    assert.ok(f.phases.some(([id, phase]) => id === first.id && phase === 'queued'));
    assert.deepEqual(f.waits, [123, 123]);
    assert.deepEqual(f.events.filter(e => e.startsWith('supplement/')), ['supplement/ai']);
});

test('Part switches invalidate in-flight results and old actions, retaining the original entry', async t => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const f = fixture(t, '<ul id="ulParts"><li class="active">Part A</li><li>Part B</li></ul>' + block(1),
        [[{ ...row(1), answer_text: 'first' }], pending, [{ ...row(1), answer_text: 'new' }]]);
    f.log.info({ content: 'entry', action: [{ children: 'query' }] });
    await f.parser.getAnswers();
    const old = f.rows()[0].content.solve;
    const work = f.parser.getAnswers();
    const [a, b] = f.document.querySelectorAll('li');
    a.className = '';
    b.className = 'active';
    await tick();
    assert.equal(f.rows().length, 0);
    await f.parser.getAnswers();
    finish([{ ...row(1), answer_text: 'late' }]);
    await work;
    assert.equal(f.rows().length, 1);
    assert.equal(f.rows()[0].content.answerText, 'new');
    assert.equal(f.store.logs[0].content, 'entry');
    b.className = '';
    a.className = 'active';
    await assert.rejects(old.solveThis('ignored'), /变化/);
});

test('show a supplied quota reset time without assuming it on legacy responses', t => {
    const { answerNotice } = fixture(t, block(1)).logger;
    for (const scope of ['你', '全站']) {
        const headline = scope + '今天的 AI 补答次数已用完';
        const message = headline + '，未收录答案的题目暂时无法补答。';
        assert.equal(answerNotice(message + '北京时间早上 8 点重置。'), headline + '。北京时间早上 8 点重置。');
        assert.equal(answerNotice(message), headline + '。');
        assert.equal(answerNotice(message + 'PRIVATE'), headline + '。');
    }
    assert.equal(answerNotice('AI queue full', 429), 'AI 补答繁忙，请稍后再试。');
});

test('quota, failed jobs and missing answers remain distinct without exposing upstream details', async t => {
    const f = fixture(t, block(1) + block(2) + block(3), [
        [row(1)], Object.assign(Error('今日免费 AI 补答额度已用完'), { status: 429, aiQuota: true }),
        [row(2)], { status: 'failed', error: 'PRIVATE' },
        [row(3)], { status: 'missing' },
    ]);
    await f.parser.getAnswers();
    const [a, b, c] = f.rows().map(r => r.content);
    assert.match(a.notice, /次数已用完/);
    assert.equal(a.phase, 'error');
    assert.equal(b.phase, 'error');
    assert.doesNotMatch(b.notice, /PRIVATE/);
    assert.equal(c.phase, 'missing');
    assert.equal(c.answerText, '');
});

test('long pages retain every question and action while pruning ordinary messages', t => {
    const { log, store, rows } = fixture(t, '');
    log.info({ content: 'entry', action: [{ children: 'query' }] });
    for (let i = 1; i <= 140; i++) {
        log.question({ id: String(i), content: { raw: {}, order: String(i), feedback: { key: 'invalid' } } });
        log.info({ content: 'message' });
    }
    assert.equal(rows().length, 140);
    assert.equal(rows()[0].content.feedback.key, undefined);
    assert.equal(store.logs[0].content, 'entry');
    assert.ok(store.logs.length <= 251);
    log.clearQuestions();
    assert.equal(rows().length, 0);
});

test('a refusal skips later supplements but keeps ordinary queries and safe notices', async t => {
    const f = fixture(t, block(1) + block(2) + block(3), [
        [row(1)], Object.assign(Error('PRIVATE'), { status: 403 }), [row(2)], [{ ...row(3), answer_text: 'known' }],
    ]);
    await f.parser.getAnswers();
    const [a, b, c] = f.rows().map(r => r.content);
    assert.equal(a.phase, 'missing');
    assert.equal(b.phase, 'missing');
    assert.equal(b.notice, a.notice);
    assert.doesNotMatch(b.notice, /PRIVATE/);
    assert.equal(c.answerText, 'known');
    assert.equal(f.requests.filter(route => route !== 'bank').length, 1);
});

test('a shared block maps each numbered stem independently and never derives feedback keys from DOM ids', async t => {
    const group = n => '<div class="test_hov"><span id="question_' + n + '"></span><p class="stem">Stem ' + n +
        '</p><label>PRIVATE</label><input id="q' + n + '"></div>';
    const f = fixture(t, '<div class="itemDiv">' + group(10) + group(11) + '</div>',
        [[{ ...row(10), answer_text: 'known' }, { ...row(11), key: 'untrusted' }]], false);
    await f.parser.getAnswers();
    const [a, b] = f.rows().map(r => r.content);
    assert.equal(a.prompt, 'Stem 10');
    assert.equal(b.prompt, 'Stem 11');
    assert.equal(a.feedback.key, key);
    assert.equal(b.feedback.key, undefined);
    assert.equal(b.order, '11');
    assert.equal(b.phase, 'missing');
    assert.deepEqual(f.requests, ['bank']);
});

test('stop retains finished rows, drops pending work and ignores a late response', async t => {
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    const f = fixture(t, block(1) + block(2), [[{ ...row(1), answer_text: 'first' }], pending], false);
    const work = f.parser.getAnswers();
    await tick();
    assert.equal(f.store.queryControl.expected, 2);
    assert.equal(f.rows().length, 2);
    f.store.queryControl.stop();
    finish([row(2)]);
    await work;
    assert.equal(f.store.queryControl, undefined);
    assert.deepEqual(f.requests, ['bank', 'bank']);
    assert.equal(f.rows().length, 1);
    assert.equal(f.rows()[0].content.answerText, 'first');
});

test('clearing the page while a bank read is pending prevents later rows and requests', async t => {
    let finish;
    const f = fixture(t, block(1) + block(2), [new Promise(resolve => { finish = resolve; })]);
    const work = f.parser.getAnswers();
    f.store.clearLogs();
    finish([row(1)]);
    await work;
    assert.deepEqual(f.requests, ['bank']);
    assert.equal(f.rows().length, 0);
});

test('disabling AI while the previous group is pending prevents a queued group from starting', async t => {
    let finish;
    // Translation has no style read before the first request, so this fixture can reserve the next reply.
    const f = fixture(t, block(1) + block(2), [[{...row(1),question_type:8}], new Promise(resolve => { finish = resolve; }), [row(2)]]);
    const work = f.parser.getAnswers();
    await tick();
    f.store.userSettings.backendAnswers = false;
    finish({ status: 'completed', source: 'ai_candidate', answer: 'first' });
    await work;
    assert.deepEqual(f.requests, ['bank', '/v2/bank/answer/', 'bank']);
    assert.equal(f.rows()[1].content.phase, 'missing');
});

test('a new draft keeps the original binding and never fills on arrival, or replays coverage', async t => {
    const draft = (answer, answer_version) => ({ status:'completed', answer, answer_version, source:'ai_candidate' });
    const f = fixture(t, block(1), [[row(1)], draft('First draft.', 'one'), draft('Second draft.', 'two'),
        Object.assign(new Error('budget'), {status:429})]);
    await f.parser.getAnswers();
    const item = f.rows()[0], initial = item.content;
    assert.equal(initial.revision.label, '再写一篇');
    assert.equal(await initial.revision.run(() => {}), true);
    assert.equal(f.rows().length, 1);
    assert.equal(f.rows()[0].id, item.id);
    assert.equal(item.content.answerText, 'Second draft.');
    assert.equal(initial.feedback.version, 'one');
    assert.equal(item.content.feedback.version, 'two');
    assert.equal(f.document.querySelector('textarea').value, 'PRIVATE');
    assert.equal(f.events.filter(e => e.startsWith('coverage/')).length, 1);
    assert.match(f.bodies.at(-1).revision, /^[a-f0-9]{32}$/);
    await assert.rejects(item.content.revision.run(() => {}), /budget/);
    assert.equal(item.content.answerText, 'Second draft.');
    await item.content.solve.solveThis(item.content.answerText);
    assert.equal(f.document.querySelector('textarea').value, 'Second draft.');
});

test('a late draft cannot replace answers on another page or a learner edit', async t => {
    for (const change of ['page','edit']) {
        let finish;
        const f = fixture(t, block(1), [[row(1)], {status:'completed',source:'ai_candidate',answer:'Original'},
            new Promise(resolve => { finish = resolve; })]);
        await f.parser.getAnswers();
        const old = f.rows()[0].content;
        const result = old.revision.run(() => {});
        await tick();
        if (change === 'page') f.store.clearLogs();
        else f.document.querySelector('textarea').value = 'My new text';
        finish({status:'completed',source:'ai_candidate',answer:'Late'});
        if (change === 'page') {
            assert.equal(await result, false);
            assert.equal(f.rows().length, 0);
        } else {
            await assert.rejects(result, /变化/);
            assert.equal(f.rows()[0].content.answerText, 'Original');
            assert.equal(f.document.querySelector('textarea').value, 'My new text');
        }
    }
});

test('writing settings keep only coarse language features from a local sample', async t => {
    const f = fixture(t, block(1));
    let saved = {};
    const w = f.load('utils/setting/writing', { '@utils/polyfill': {
        getValue: async () => saved, setValue: async (_, v) => { saved = v; },
    } });
    const text = "I waited at the library for my friend. We decided to bring some sandwiches and fresh fruit. " +
        "But it was raining outside. We couldn't take the usual path through the park.";
    const features = w.inferStyle(text);
    assert.equal(features.sentences, 'short');
    assert.equal(features.voice, 'first');
    assert.equal(w.inferStyle('Not enough.'), undefined);
    await w.writeStyle({ ...features, sample:text, level:'CET4', note:'account@example.test' });
    const request = await w.writingBody(7);
    assert.equal(request.writing.level, 'CET4');
    assert.doesNotMatch(JSON.stringify([request,saved]), /library|example|sample|friend/);
    assert.equal((await w.writingBody(8)).writing, undefined);
    assert.equal((await w.writingBody(4, 'bad')).revision, undefined);
    assert.equal((await w.writingBody('open')).writing.voice, 'first');
});

test('writing shows a longer local instruction without extending the feedback excerpt', t => {
    const f = fixture(t, '<div></div>');
    const prompt = 'Explain how a regular morning walk can change your routine. '.repeat(4) + 'Write 200–250 words.';
    const content = { order:'1', prompt, raw:{ questionType:7 }, answerText:'First paragraph.' };
    f.log.question({ id:'long', content });
    f.log.question({ id:'private', content:{ ...content, prompt:prompt+' Email me at a@example.com.' } });
    const [a,b] = f.rows().map(r=>r.content);
    assert.equal(a.raw.readingPrompt,prompt);
    assert.equal(a.prompt.length,150);
    assert.equal(b.raw.readingPrompt,undefined);
    assert.equal(b.prompt,undefined);
});

test('exercise rows expose a short local stem, never editor values or placeholder keys, and expire on cancellation', async t => {
    const f = fixture(t, '<section data-part="Part B"><p>Short stem <textarea data-solution="">PRIVATE</textarea>' +
        '<span data-itemtype="result">PRIVATE</span><span contenteditable>PRIVATE</span></p></section>');
    const element = f.document.querySelector('textarea');
    const data = [{ element, index: 5, text: 'synthetic', type: 'blank' }, { element, index: 6, text: '', type: 'open' }];
    const main = f.load('projects/welearn/exercise/main', {
        '@src/store': { store: f.store }, '@utils': {}, '@api/welearn': {}, '@utils/logger': f.logger,
        './courses': { MANIFEST: [], ET: [], DATA_SOLUTION: [], READING: [] },
        './et/parser': {}, './et/solver': {}, './manifest/parser': {}, './manifest/solver': {},
        './manifest/resource': {}, './wordTest/parser': {}, './wordTest/automation': {}, './reading/parser': {},
        './dataSolution/parser': { parseDataSolution: () => data }, './dataSolution/solver': {},
        './activity': { acquireActivity: () => () => {} }, './automation': { waitForCourseReady: async () => {} },
        '@api/telemetry': f.telemetry, './metrics': { exercisePage: () => ({}) },
        '@api/unified-practice': { UNIFIED_BUILD_ENABLED: false },
    });
    const controller = new AbortController();
    await main.determineCourseType(f.window.location.href, controller.signal);
    const [first, second] = f.rows().map(r => r.content);
    assert.equal(first.order, '05');
    assert.equal(first.prompt, 'Short stem');
    assert.equal(first.part, 'Part B');
    assert.equal(first.feedback.key, undefined);
    assert.equal(second.phase, 'missing');
    controller.abort();
    await assert.rejects(first.solve.solveThis('ignored'), /切换/);
    assert.equal(element.value, 'PRIVATE');
});
