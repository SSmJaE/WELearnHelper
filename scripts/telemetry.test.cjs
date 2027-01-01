const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const crypto = require('node:crypto').webcrypto;

function load(file, context = {}, deps = {}) {
    const source = fs.readFileSync(path.resolve(__dirname, '../src', file + '.ts'), 'utf8');
    const code = ts.transpileModule(source, { compilerOptions: {
        module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
    } }).outputText;
    const exports = {};
    vm.runInNewContext(code, { exports, crypto, URL, AbortSignal, setTimeout, clearTimeout, ...context,
        require(id) { assert.ok(id in deps, id); return deps[id]; } });
    return exports;
}

const core = load('api/telemetry-events');
const fact = { feature: 'query', result: 'bound', course: 0, unit: 0, kind: 'choice', filled: 0 };
test('supplement outcomes are a closed vocabulary with no question, answer or job fields', () => {
    const end = { ...fact, feature:'supplement', result:'ai', op:1 };
    for (const result of ['ai','reference','missing','auth','forbidden','quota','rate','failed','timeout',
        'network','invalid','cancelled','error']) assert.ok(core.validEvents([{...end, result}]));
    for (const field of ['job','question','answer','message','token'])
        assert.ok(!core.validEvents([{...end, [field]:'private'}]));
    assert.ok(!core.validEvents([{...end,result:'queued'}]));
});
test('telemetry accepts exact event fields and bounded integers only', () => {
    const event = { ...fact, op: 1 };
    assert.ok(core.validEvents([event]));
    assert.ok(core.validEvents([{ ...event, feature: 'practice', result: 'submitted', filled: 200 }]));
    for (const change of [{ feature: 'constructor' }, { result: 'open' }, { filled: 1 }, { course: 1000000 },
        { unit: -1 }, { unit: '0' }, { unit: 1.5 }, { kind: 'page' }, { op: 100000001 }, { op: 0 }, { url: '' }])
        assert.ok(!core.validEvents([{ ...event, ...change }]));
    for (const batch of [[], [event, event], Array.from({ length: 25 }, (_, i) => ({ ...event, op: i + 1 }))])
        assert.ok(!core.validEvents(batch));
});

test('one result per subject and stage, 48 pending, 24 per batch, no retries', async () => {
    const timers = [], batches = [];
    const { observations, queueEvents } = load('api/telemetry-events', { setTimeout: f => timers.push(f) });
    const record = observations(queueEvents(async events => { batches.push(events); throw Error(); }));
    const subject = { private: 'ignored' };
    record(subject, 'query', 'bound');
    record(subject, 'query', 'missing');
    record(subject, 'match', 'ai');
    for (let i = 0; i < 100; i++) record({}, 'page', 'ready');
    assert.equal(batches.length, 0);
    while (timers.length) await timers.shift()();
    assert.deepEqual(batches.map(b => b.length), [24, 24]);
    assert.deepEqual(batches.flat().map(e => e.op), Array.from({ length: 48 }, (_, i) => i + 1));
    assert.deepEqual(batches.flat().slice(0, 2).map(e => e.result), ['bound', 'ai']);
    assert.ok(!JSON.stringify(batches).includes('private'));

});

const metadata = require('../metadata.json');
const policy = load('api/backend-policy');
const api = 'https://test.invalid/api';
const env = { COMPILE_PLATFORM: 'welearn', WELEARN_TELEMETRY: '1', WELEARN_API_SERVER: api };
const session = crypto.randomUUID();
const events = [{ ...fact, op: 1 }];
const navigator = { userAgent: 'Chrome/112.0.0.0 Edg/113.0.0.0' };
const policyKey = 'welearn.public.v1:' + api + ':' + metadata.projects.welearn.version;
const rule = {format:1, revision:1, features:['query'], sample:100};
const tag = '"' + 'a'.repeat(64) + '"';
const info = (telemetry=rule) => JSON.stringify({ status: true, data: [], telemetry });
function policyModule(context) {
    return load('api/telemetry-policy', context, {
        './telemetry-events': core, './content-contract': load('api/content-contract', { TextEncoder }),
    });
}
function transport(context, gm) {
    return load('api/telemetry-transport', { process: { env }, navigator, ...context }, {
        '@/metadata.json': { default: metadata }, './backend-policy': policy, './telemetry-events': core, '$': gm,
        './telemetry-policy': policyModule(context),
    });
}
function checkBatch(batch, client) {
    assert.deepEqual(Object.keys(batch).sort(), ['batch', 'browser', 'client', 'events', 'install', 'major', 'session', 'version']);
    assert.equal(batch.client, client);
    assert.equal(batch.browser, 'edge');
    assert.equal(batch.major, 113);
    assert.equal(batch.version, metadata.projects.welearn.version);
    assert.deepEqual(batch.events, events);
    assert.equal(batch.session, session);
    assert.notEqual(batch.batch, batch.install);
}

test('anonymous userscript reports use only separate 30-day storage and a fixed route', async () => {
    for (const scriptHandler of ['Tampermonkey', 'ScriptCat', 'unknown']) {
        const values = {}, calls = [];
        let now = 1000;
        const { sendScriptReport } = transport({ GM: { info: { scriptHandler } }, Date: { now: () => now } }, {
            GM_getValue: k => values[k], GM_setValue: (k, v) => { values[k] = v; },
            GM_xmlhttpRequest: r => {
                if (r.method === 'GET') return r.onload({status:200,responseText:info(),responseHeaders:'ETag: '+tag});
                calls.push(r); r.onload({status:202});
            },
        });
        await sendScriptReport(events, session);
        now += 30 * 86400000 - 1;
        await sendScriptReport(events, session);
        now++;
        await sendScriptReport(events, session);
        assert.deepEqual(Object.keys(values), [policyKey, 'telemetryInstallationV1']);
        assert.equal(calls.length, 3);
        const bodies = calls.map(call => {
            assert.equal(call.url, api + '/welearn/v2/telemetry');
            assert.equal(call.method, 'POST');
            assert.equal(call.anonymous, true);
            assert.equal(call.redirect, 'error');
            assert.deepEqual(Object.keys(call.headers), ['Content-Type', 'X-WELearn-Policy']);
            assert.equal(call.headers['X-WELearn-Policy'], '1');
            return JSON.parse(call.data);
        });
        checkBatch(bodies[0], scriptHandler === 'unknown' ? 'other' : scriptHandler.toLowerCase());
        assert.equal(bodies[0].install, bodies[1].install);
        assert.notEqual(bodies[1].install, bodies[2].install);
        assert.notEqual(bodies[0].batch, bodies[1].batch);
    }
});

test('only the restricted extension channel can post exact telemetry batches', async () => {
    const calls = [], values = {};
    let listener;
    const chrome = { runtime: { id: 'test', onMessage: { addListener: fn => { listener = fn; } } },
        storage: { local: { get: async k => ({ [k]: values[k] }), set: async v => Object.assign(values, v) } } };
    const context = { chrome, Headers, process: { env }, fetch: async (url, options) => {
        calls.push({url, options});
        return {status:options.method==='POST'?202:200,text:async()=>info(),headers:new Headers({ETag:tag})};
    } };
    load('utils/polyfill/extension/background', context, { '@/metadata.json': { default: metadata },
        '@src/api/backend-policy': policy, '@src/api/telemetry-transport': transport(context) });
    const sender = { id: 'test', tab: {}, url: 'https://welearn.sflep.com/synthetic' };
    const send = (message, source = sender) => new Promise(done => listener(message, source, done));
    const message = { type: 'welearnMetrics', events, session };
    for (const route of ['telemetry', 'admin', 'payments']) {
        await send({ type: 'request', sessionSource: 'content', sessionTarget: 'background',
            payload: { url: api + '/welearn/v2/' + route, init: { method: 'POST' } } });
    }
    await send({ ...message, url: api });
    await send({ ...message, events: [{ ...events[0], extra: 'private' }] });
    await send({ ...message, session: 'private' });
    await send(message, { ...sender, id: 'other' });
    await send(message, { ...sender, url: 'https://example.invalid/' });
    assert.equal(calls.length, 0);
    const pageVersion = await send({type:'request', sessionSource:'content',sessionTarget:'background',
        payload:{url:api+'/welearn/version/',init:{method:'POST',body:JSON.stringify({
            version:metadata.projects.welearn.version,content_schema:1,telemetry:{features:['fill']},
        })}}});
    assert.equal(JSON.parse(pageVersion.payload.text).telemetry,undefined);
    assert.equal(calls[0].url, api+'/welearn/version/?schema=1&version='+metadata.projects.welearn.version);
    assert.equal(calls[0].options.credentials, 'omit');
    assert.equal(Object.keys(calls[0].options.headers).length,0);
    assert.equal(await send(message), undefined);
    assert.equal(calls.length, 2);
    const { url, options } = calls[1];
    assert.equal(url, api + '/welearn/v2/telemetry');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.deepEqual(Object.keys(options.headers), ['Content-Type', 'X-WELearn-Policy']);
    assert.equal(options.headers['X-WELearn-Policy'],'1');
    assert.deepEqual(Object.keys(values), [policyKey, 'telemetryInstallationV1']);
    checkBatch(JSON.parse(options.body), 'extension');

});

function fixture(overrides = {}, search = '', hash = '') {
    const batches = [], timers = [];
    const local = load('api/telemetry-events', { setTimeout: fn => timers.push(fn) });
    const telemetry = load('api/telemetry', { process: { env: { ...env, ...overrides } }, Error, URLSearchParams, location: { search, hash } }, {
        './telemetry-events': local,
        './telemetry-transport': { sendScriptReport: async batch => batches.push(batch) },
    });
    const metrics = load('projects/welearn/exercise/metrics', { URLSearchParams, location: { search } }, { '@api/telemetry': telemetry });
    return { telemetry, metrics, batches, async drain() {
        while (timers.length) await timers.shift()();
        const all = batches.flat();
        assert.ok(batches.every(core.validEvents));
        assert.ok(!JSON.stringify(all).includes('PRIVATE'));
        return all.map(e => e.feature + '/' + e.result);
    } };
}

test('disabled build never schedules reports and HTTP pages use random UUIDv4', async () => {
    const f = fixture({ WELEARN_TELEMETRY: '' });
    f.telemetry.record({}, 'view', 'open');
    assert.deepEqual(await f.drain(), []);
    const { randomId } = load('api/telemetry-events', { crypto: { getRandomValues: crypto.getRandomValues.bind(crypto) } });
    assert.match(randomId(), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.notEqual(randomId(), randomId());
});

test('manual query, repeat query and model readback use final outcomes once', async () => {
    const { JSDOM } = require('jsdom');
    for (const [mode, expected] of [['native', 'unknown'], ['angular', 'ok'], ['rejected', 'model'], ['reset', 'lost']]) {
        const f = fixture();
        const { window } = new JSDOM('<div class="itemDiv"><input type="text" id="PRIVATE"></div>', {
            url: 'https://welearn.sflep.com/synthetic?PRIVATE' });
        const { document, location, Event, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement } = window;
        const globals = { window, document, location, Event, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement,
            Error, AbortController };
        const model = { $valid: true, $setViewValue(v) { this.$viewValue = v; },
            $commitViewValue() { if (mode !== 'rejected') this.$modelValue = this.$viewValue; }, $render() {} };
        if (mode === 'angular' || mode === 'rejected') window.angular = { element: () => ({
            controller: () => model, injector: () => null }) };
        if (mode === 'reset') document.querySelector('input').onchange = e => { e.target.value = ''; };
        const controls = load('projects/welearn/exercise/controls', globals);
        const bindings = load('projects/welearn/exam/bindings', globals, {
            '../exercise/controls': controls, '@api/telemetry': f.telemetry });
        let solve;
        const parser = load('projects/welearn/exam/parser', globals, {
            '@api/welearn': { WELearnAPI: { queryByDomString: async () => [
                { question_type: 7, question_id: 'PRIVATE', answer_text: 'PRIVATE' }] } },
            '@src/store': { CONSTANT: { QUERY_INTERVAL: 0 } }, '@store': { store: { userSettings: {}, clearLogs() {} } },
            '@utils': { sleep: async () => {} }, '@utils/logger': { default: { debug() {}, question({ content }) { solve = content.solve; } } },
            './bindings': bindings, '@api/telemetry': f.telemetry,
        });
        await parser.getAnswers();
        await parser.getAnswers();
        assert.equal(solve.couldSolve, true);
        const success = mode === 'native' || mode === 'angular';
        if (success) await solve.solveThis('PRIVATE');
        else await assert.rejects(solve.solveThis('PRIVATE'));
        assert.deepEqual(await f.drain(), ['view/open', 'page/ready', 'match/reference', 'coverage/reference', 'query/bound', 'bind/ok',
            success ? 'fill/filled' : 'fill/error', 'readback/' + expected]);
        window.close();
    }
});

test('missing, ambiguous, conflicting and AI results remain disjoint', async () => {
    const { JSDOM } = require('jsdom');
    const { window } = new JSDOM('<div><input id="x"><input id="x"><input id="y"></div>');
    const f = fixture();
    const { createExamBindings } = load('projects/welearn/exam/bindings', { Error }, {
        '../exercise/controls': { ANSWER_OVERLAYS: '.overlay' }, '@api/telemetry': f.telemetry });
    const item = window.document.querySelector('div');
    createExamBindings(item, [
        { question_type: 7, question_id: 'a', answer_text: 'PRIVATE' },
        { question_type: 7, question_id: 'x', answer_text: 'PRIVATE' },
        { question_type: 7, question_id: 'y', answer_text_gpt: 'PRIVATE' },
        { question_type: 7, question_id: 'z', answer_source: 'conflict' },
    ]);
    const results = await f.drain();
    assert.deepEqual(results.filter(x => x.startsWith('bind/')), ['bind/missing', 'bind/ambiguous', 'bind/ok']);
    assert.deepEqual(results.filter(x => x.startsWith('match/')), ['match/reference', 'match/reference', 'match/ai', 'match/conflict']);
    assert.deepEqual(results.filter(x => x.startsWith('coverage/')), ['coverage/reference', 'coverage/reference', 'coverage/ai_other', 'coverage/conflict']);
    window.close();
});

test('practice status, persistence and page identity stay independent', async () => {
    const f = fixture();
    const observe = (status, persistence, recovery) => {
        const result = { kind: 'ET', filled: 2, submission: { status, persistence: { status: persistence }, recovery } };
        const page = {};
        f.metrics.observePractice(page, result);
        f.metrics.observePractice(page, result);
    };
    observe('submitted', 'unverified');
    observe('submitted', 'trial-no-save');
    observe('submitted', 'commit-accepted-unverified');
    observe('save-failed', 'save-rejected');
    observe('already-submitted', 'unverified');
    observe('already-submitted', 'unverified', { reason: 'accepted-unverified', sameDocument: false, nativeRestored: true });
    assert.deepEqual(await f.drain(), ['practice/submitted', 'save/unknown', 'practice/submitted', 'save/trial',
        'practice/submitted', 'save/accepted', 'practice/error', 'save/failed', 'practice/restored', 'save/unknown',
        'practice/restored', 'save/verified']);
});

test('only unambiguous numeric course and unit fields reach practice and save events', async () => {
    for (const [search, course, unit] of [['?cid=99&unit=2&classid=9381&uid=PRIVATE', 99, 2],
        ['?cid=99&courseid=98&unit=1000', 0, 0], ['?courseid=7&unit=PRIVATE', 7, 0]]) {
        const f = fixture({}, search);
        f.metrics.observePractice({}, { kind: 'ET', filled: 1, submission: { status: 'submitted' } });
        await f.drain();
        assert.deepEqual(f.batches.flat().map(e => [e.course, e.unit, e.filled]), [[course, unit, 1], [course, unit, 0]]);
    }
});

test('attribute failures to numeric course only, keep ambiguous routes anonymous', async () => {
    for (const [hash, course] of [['#lesson?unit=4', 42], ['#lesson?unit=4&courseid=43', 0]]) {
        const f = fixture({}, '?cid=42&uid=PRIVATE', hash);
        f.telemetry.record({}, 'bind', 'missing');
        for (const message of ['Origin denied', 'Host denied', 'Request rate exceeded', 'PRIVATE'])
            f.telemetry.cause({}, new Error(message));
        assert.deepEqual(await f.drain(), ['bind/missing', 'cause/origin', 'cause/forbidden', 'cause/rate', 'cause/other']);
        assert.ok(f.batches.flat().every(e => e.course === course && e.unit === 4));
    }
});

test('automatic query and fill use actual solver totals once per exercise page', async () => {
    const f = fixture();
    const href = 'https://centercourseware.sflep.com/synthetic/PRIVATE';
    const main = load('projects/welearn/exercise/main', { DOMParser: class {}, location: { href },
        document: { querySelector: s => s === '[data-solution]' } }, {
        '@src/store': { store: { userSettings: { autoSolve: true } } }, '@utils': {}, '@api/welearn': {},
        '@utils/logger': { default: { debug() {}, question() {} } },
        './courses': { MANIFEST: [], ET: [], DATA_SOLUTION: [], READING: [] },
        './et/parser': {}, './et/solver': {}, './manifest/parser': {}, './manifest/solver': {},
        './manifest/resource': {}, './wordTest/parser': {}, './wordTest/automation': {}, './reading/parser': {},
        './dataSolution/parser': { parseDataSolution: () => [{ type: 'blank', text: 'PRIVATE', element: {} },
            { type: 'open', text: '', element: {} }] },
        './dataSolution/solver': { solveDataSolution: async a => ({ filled: 1, unresolved: [a[1]] }) },
        './activity': { acquireActivity: () => () => {} }, './automation': { waitForCourseReady: async () => {} },
        '@api/telemetry': f.telemetry, './metrics': f.metrics,
    });
    await main.determineCourseType(href);
    await main.determineCourseType(href);
    assert.deepEqual(await f.drain(), ['view/open', 'page/ready', 'practice_src/reference', 'match/reference', 'practice_src/open', 'match/missing',
        'query/missing', 'bind/ok', 'readback/unknown', 'query/bound', 'auto/partial']);
    assert.equal(f.batches.flat().find(e => e.feature === 'auto').filled, 1);
});

test('practice source separates examples, open questions and unread answer keys without sending their content', () => {
    const { referenceKind } = fixture().metrics;
    const a = { type: 'choice', text: '', element: { getAttribute: k => k === 'data-solution' ? 'PRIVATE' : '' } };
    assert.equal(referenceKind(a), 'parse_gap');
    assert.equal(referenceKind({ ...a, unsupported: true }), 'unsupported');
    assert.equal(referenceKind({ ...a, text: 'PRIVATE', answerSource: 'publisher-example' }), 'sample');
    assert.equal(referenceKind({ type: 'et-textarea', text: '', etSource:{getAttribute: ()=>'Answers will vary.'} }), 'open');
    assert.equal(referenceKind({ type: 'et-blank', text: '' }), 'no_key');
});

test('cold tabs re-read the cache after the manager has propagated a write', async () => {
    let busy=Promise.resolve(), time=1, downloads=0;
    const mock={ Date:{now:()=>time},navigator:{locks:{request:(_,options,fn)=>{
        const next=busy.then(fn);
        busy=next.catch(()=>{});
        return next;
    }}}};
    const {versionCache}=policyModule(mock);
    let shared;
    const open=()=>versionCache(api,'1.3.1',{
        read:async()=>shared,
        write:async(k,v)=>{ setTimeout(()=>{shared=v;}, 5); },
    },async()=>{
        downloads++; await new Promise(done=>setImmediate(done)); time+=100;
        return {status:200,text:info(),tag};
    });
    const both=await Promise.all([open().forPage(),open().forEvents()]);
    assert.equal(both[1].revision,1);
    assert.equal(downloads,1);
});
test('a rejected or overloaded reporting endpoint backs off without replaying the rejected batch', async()=>{
    for(const status of [0,404,409,429,503]) {
        const values={}, sent=[];
        let time=100;
        const page=transport({Date:{now:()=>time}},{
            GM_getValue:k=>values[k],GM_setValue:(k,v)=>{values[k]=v;},
            GM_xmlhttpRequest:r=>{
                if(r.method==='GET')return r.onload({status:200,responseText:info(rule),responseHeaders:'etag: '+tag});
                sent.push(JSON.parse(r.data).events[0].op);
                if(status)r.onload({status});else r.onerror();
            },
        });
        await page.sendScriptReport(events,session);
        time+=59999;
        await page.sendScriptReport([{...events[0],op:2}],session);
        time++;
        await page.sendScriptReport([{...events[0],op:3}],session);
        assert.deepEqual(sent,[1,3]);
    }
});

function controller() {
    const values = new Map(), requests = [];
    let time = 10000000, reply = { status: 200, tag, text: info() };
    const mod = policyModule({ Date: { now: () => time } });
    const store = {
        read: async k => structuredClone(values.get(k)),
        write: async (k,v) => { values.set(k, structuredClone(v)); },
    };
    const open = () => mod.versionCache(api, metadata.projects.welearn.version, store, async (url, etag) => {
        requests.push({ url, etag });
        if (reply instanceof Error) throw reply;
        return typeof reply === 'function' ? reply() : reply;
    });
    return { open, requests, values, mod, advance(ms) { time += ms; }, respond(next) { reply = next; } };
}
test('version requests and events share one check; another tab does not extend the original TTL', async () => {
    const c = controller(), cache = c.open();
    const [page, ...policies] = await Promise.all([cache.forPage(), ...Array.from({length:20},()=>cache.forEvents())]);
    assert.equal(c.requests.length, 1);
    assert.ok(policies.every(p => p.revision === 1));
    assert.equal(page.telemetry, undefined);
    c.advance(899999);
    for(let i=0;i<5;i++) assert.equal((await c.open().forPage()).checkedAt, page.checkedAt);
    assert.equal(c.requests.length,1);
    c.advance(1);
    c.respond({status:304,tag});
    assert.equal((await c.open().forEvents()).revision,1);
    assert.equal(c.requests.length,2);
    assert.equal(c.requests[1].etag,tag);
    c.advance(900000);
    c.respond({status:304,tag:'"different"'});
    assert.equal(await cache.forEvents(),null);
});
test('closed JSON schema, monotonic updates, stricter policy and explicit restoration', async () => {
    const c=controller(), cache=c.open();
    for(const delta of [{revision:-1},{sample:101},{sample:0},{sample:true},{format:2},{features:['constructor']},
        {features:['view','view']},{features:['unreviewed']},{source:'remote'},{url:'external'}])
        assert.equal(c.mod.validPolicy({...rule,...delta}),false);
    assert.equal((await cache.forEvents()).revision,1);
    async function apply(next, delay=900000) {
        c.advance(delay);
        c.respond({status:200,tag,text:info(next)});
        return cache.forEvents();
    }
    assert.equal((await apply({...rule,revision:2,sample:0,features:[]})).sample,0);
    assert.equal(await apply(rule),null);
    assert.equal(await apply({...rule,revision:2},60000),null);
    assert.equal((await apply({...rule,revision:3},60000)).revision,3);
    assert.equal(await apply(null),null);
    assert.equal(await apply({...rule,revision:1}),null);
    assert.equal((await apply({...rule,revision:4})).sample,100);
    await cache.rejected(3);
    assert.equal((await cache.forEvents()).revision,4);
    await cache.rejected(4);
    assert.equal(await cache.forEvents(),null);
});
test('transient faults back off across tabs, legacy servers use original POST and never grant reporting', async () => {
    for(const reply of [{status:503},new Error('offline'),{status:304,tag},{status:200,text:'{'},{status:200,text:'x'.repeat(65537)}]) {
        const c=controller(), cache=c.open();
        c.respond(reply);
        assert.equal(await cache.forEvents(),null);
        c.advance(59999);
        assert.equal(await c.open().forEvents(),null);
        assert.equal(c.requests.length,1);
        c.advance(1);
        c.respond({status:200,text:info(),tag});
        assert.equal((await c.open().forEvents()).revision,1);
    }
    for(const status of [401,404,405]) {
        const c=controller();
        c.respond({status});
        assert.equal(await c.open().forPage(),undefined);
        assert.equal(await c.open().forEvents(),null);
        assert.equal(c.requests.length,1);
    }
});
test('a slow old response cannot replace a fresh revision committed by a second tab', async () => {
    const c=controller();
    let finish;
    c.respond(()=>new Promise(done=>{finish=done;}));
    const slow=c.open().forEvents();
    await new Promise(r=>setImmediate(r));
    c.advance(10);
    c.respond({status:200,text:info({...rule,revision:5,sample:0,features:[]}),tag});
    await c.open().forPage();
    finish({status:200,text:info(),tag});
    assert.equal((await slow).revision,5);
    assert.equal((await c.open().forEvents()).sample,0);
});
test('no telemetry identity or POST for off, invalid, or entirely filtered policies', async () => {
    for(const telemetry of [null, {...rule,sample:0,features:[]}, {...rule,features:['timer']}, {...rule,unknown:true}]) {
        const values={}, calls=[];
        const client=transport({},{
            GM_getValue:k=>values[k],GM_setValue:(k,v)=>{ values[k]=v; },
            GM_xmlhttpRequest:r=>{
                calls.push(r);
                r.onload({status:200,responseText:info(telemetry),responseHeaders:'etag: '+tag});
            },
        });
        await client.sendScriptReport(events,session);
        assert.equal(calls.length,1);
        assert.equal(calls[0].method,'GET');
        assert.equal(calls[0].anonymous,true);
        assert.equal(calls[0].redirect,'error');
        assert.equal(values.telemetryInstallationV1,undefined);
    }
});
test('rotating identity bucket and feature filter agree with server; policy rejection stops repeated posts', async () => {
    for(const [prefix, count] of [['00000018',1],['00000019',0]]) {
        const values={telemetryInstallationV1:{id:prefix+crypto.randomUUID().slice(8),expires:Date.now()+20000}};
        const sent=[];
        const client=transport({},{
            GM_getValue:k=>values[k],GM_setValue:(k,v)=>{values[k]=v;},
            GM_xmlhttpRequest:r=>{
                if(r.method==='GET')return r.onload({status:200,responseText:info({...rule,sample:25}),responseHeaders:'etag: '+tag});
                sent.push(JSON.parse(r.data));r.onload({status:409});
            },
        });
        const mixed=[...events,{...events[0],feature:'view',result:'open',op:2}];
        await client.sendScriptReport(mixed,session);
        await client.sendScriptReport(mixed,session);
        assert.equal(sent.length,count);
        if(count)assert.deepEqual(sent[0].events,events);
    }
});
