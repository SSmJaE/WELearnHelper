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
function transport(context, gm) {
    return load('api/telemetry-transport', { process: { env }, navigator, ...context }, {
        '@/metadata.json': { default: metadata }, './backend-policy': policy, './telemetry-events': core, '$': gm,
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
            GM_xmlhttpRequest: r => { calls.push(r); r.onerror(); },
        });
        await sendScriptReport(events, session);
        now += 30 * 86400000 - 1;
        await sendScriptReport(events, session);
        now++;
        await sendScriptReport(events, session);
        assert.deepEqual(Object.keys(values), ['telemetryInstallationV1']);
        assert.equal(calls.length, 3);
        const bodies = calls.map(call => {
            assert.equal(call.url, api + '/welearn/v2/telemetry');
            assert.equal(call.method, 'POST');
            assert.equal(call.anonymous, true);
            assert.equal(call.redirect, 'error');
            assert.deepEqual(Object.keys(call.headers), ['Content-Type']);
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
    const context = { chrome, Headers, process: { env }, fetch: async (url, options) => calls.push({ url, options }) };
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
    assert.equal(await send(message), undefined);
    assert.equal(calls.length, 1);
    const { url, options } = calls[0];
    assert.equal(url, api + '/welearn/v2/telemetry');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.deepEqual(Object.keys(options.headers), ['Content-Type']);
    assert.deepEqual(Object.keys(values), ['telemetryInstallationV1']);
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

function selectBank() {
    const { JSDOM } = require('jsdom');
    const choice = '<option value=""></option><option value="17">A) ice</option><option value="42">B) rain</option>';
    const { window } = new JSDOM('<section><div class="test_sty_5"><span>A) ice</span><span>B) rain</span></div>' +
        '<select id="sl_1" data-qnum="1">' + choice + '</select><select id="sl_2" data-qnum="2">' + choice + '</select></section>');
    const { document, location, Event, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement } = window;
    const context = { window, document, location, Event, HTMLInputElement, HTMLTextAreaElement, HTMLSelectElement, Error, AbortController };
    const { createExamBindings } = load('projects/welearn/exam/bindings', context, {
        '../exercise/controls': load('projects/welearn/exercise/controls', context), '@api/telemetry': fixture().telemetry });
    const item = document.querySelector('section');
    const q = { question_id: 'txt_' + 'B'.repeat(64), question_type: 2, options: ['ice', 'rain'], answer_text_gpt: 'B、A' };
    const menus = [...item.querySelectorAll('select')];
    return { window, item, menus, q, bind: () => createExamBindings(item, [q])[0] };
}

test('banked cloze uses the actual select values and emits input and change for each slot', async () => {
    const f = selectBank();
    try {
        const events = [];
        for (const type of ['input','change']) f.item.addEventListener(type, e => events.push([e.target.id,type]));
        const action = f.bind();
        assert.equal(action.couldSolve, true);
        assert.equal((await action.solveThis('rain、ice')).filled, 2);
        assert.deepEqual(f.menus.map(x => x.value), ['42','17']);
        assert.deepEqual(events, [['sl_1','input'],['sl_1','change'],['sl_2','input'],['sl_2','change']]);
        f.menus[1].dataset.qnum = '3';
        await assert.rejects(action.solveThis('A、B'));
        assert.deepEqual(f.menus.map(x => x.value), ['42','17']);
    } finally { f.window.close(); }
});

test('a word bank without identifiers binds each blank to its own menu in document order', async () => {
    const f = selectBank();
    try {
        for (const node of f.menus) {
            node.removeAttribute('id');
            node.removeAttribute('data-qnum');
        }
        f.menus[1].options[1].value = 'local-ice';
        await f.bind().solveThis('B、A');
        assert.deepEqual(f.menus.map(x => x.value), ['42','local-ice']);
    } finally { f.window.close(); }
});

test('a linked Youdao gloss does not replace the native menu word or change the page', async () => {
    for (const translated of [true, false]) {
        const f = selectBank();
        try {
            const term = f.item.querySelector('span');
            term.setAttribute('dy-tran-visited', 'youdao');
            term.setAttribute('yd-root-id', 'one');
            term.insertAdjacentHTML('beforeend', '<font dy-tran-visited="youdao" class="yd-translate-container" yd-parent-id="one"> 冰</font>');
            if (translated) f.q.options[0] = 'ice 冰';
            await f.bind().solveThis('B、A');
            assert.deepEqual(f.menus.map(x => x.value), ['42','17']);
            assert.equal(term.textContent, 'A) ice 冰');
        } finally { f.window.close(); }
    }
});

test('a mismatched gloss, modified native word or unrelated suffix still prevents filling', () => {
    for (const change of [
        el => el.firstElementChild.setAttribute('yd-parent-id', 'other'),
        el => el.firstChild.nodeValue = 'A) fog',
        el => el.firstElementChild.removeAttribute('class'),
        el => el.removeAttribute('dy-tran-visited'),
        el => el.append(' additional text'),
    ]) {
        const f = selectBank();
        try {
            const term = f.item.querySelector('span');
            term.setAttribute('dy-tran-visited', 'youdao');
            term.setAttribute('yd-root-id', 'one');
            term.insertAdjacentHTML('beforeend', '<font dy-tran-visited="youdao" class="yd-translate-container" yd-parent-id="one"> 冰</font>');
            change(term);
            f.q.options[0] = term.textContent.slice(3);
            assert.equal(f.bind().couldSolve, false);
            assert.deepEqual(f.menus.map(x => x.value), ['', '']);
        } finally { f.window.close(); }
    }
});

test('banked cloze rejects mixed widgets, changed menus and ambiguous slots before the first write', () => {
    for (const change of [
        f => f.menus[1].id = 'sl_1', f => f.menus[1].dataset.qnum = '4',
        f => { f.menus[0].removeAttribute('id'); f.menus[0].removeAttribute('data-qnum'); },
        f => f.menus.forEach(menu => menu.removeAttribute('id')),
        f => f.menus[1].multiple = true, f => f.menus[1].options[1].disabled = true,
        f => f.menus[1].options[2].value = '17', f => f.menus[1].options[1].textContent = 'A) altered',
        f => f.menus[1].remove(), f => f.q.answer_text_gpt = 'B、Z', f => f.q.options.reverse(),
        f => f.item.insertAdjacentHTML('beforeend','<input id="txt_1">'),
    ]) {
        const f = selectBank();
        try {
            change(f);
            assert.equal(f.bind().couldSolve, false);
            assert.deepEqual(f.menus.map(x => x.value), ['','']);
        } finally { f.window.close(); }
    }
});

test('text inputs still accept letters for a one-question word bank', async () => {
    const f = selectBank();
    try {
        f.menus.forEach(menu => menu.remove());
        f.item.insertAdjacentHTML('beforeend','<input id="txt_11"><input id="txt_12">');
        await f.bind().solveThis('rain、ice');
        assert.deepEqual([...f.item.querySelectorAll('input')].map(c => c.value), ['B','A']);
    } finally { f.window.close(); }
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
        '@api/unified-practice': { UNIFIED_BUILD_ENABLED: false },
    });
    await main.determineCourseType(href);
    await main.determineCourseType(href);
    assert.deepEqual(await f.drain(), ['view/open', 'page/ready', 'match/reference', 'match/missing',
        'query/missing', 'bind/ok', 'readback/unknown', 'query/bound', 'auto/partial']);
    assert.equal(f.batches.flat().find(e => e.feature === 'auto').filled, 1);
});
