const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (module, path) => module._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText, path);
const { directory, exercise } = require('../src/projects/welearn/local-catalog/read.ts');
const { endpoint } = require('../src/projects/welearn/local-catalog/policy.ts');
const { sender } = require('../src/projects/welearn/local-catalog/send.ts');
const sample = require('../docs/local-catalog.synthetic.json');
const host = new URL('https://welearn.sflep.com/student/StudyCourse.aspx?cid=123&classid=50');
const frame = new URL('https://centercourseware.sflep.com/Synthetic/index.html#/1/1-1?nocache=0.2');
const base = 'http://127.0.0.1:18766/api';
function dom(html) {
    const { window } = new JSDOM(html, { pretendToBeVisual: true });
    window.Element.prototype.getClientRects = () => [{}];
    Object.defineProperty(window.HTMLInputElement.prototype, 'value', { get() { throw Error('read input'); } });
    return window.document;
}
const menu = '<h1 class="course_name">Synthetic English</h1><li class="courseware_current"><a onclick="SelectSCO(&quot;s1&quot;)">Unit One</a></li>';
const et = '<et-item><li>Which is a color?<et-choice id="q1" key="secret"><ul><li>Blue</li><li>Desk</li></ul></et-choice></li>' +
    '<li>A day has 24 hours.<et-tof id="q2"><input value="secret"></et-tof></li></et-item>';
test('only static labels and structure reach the combined fixture', () => {
    const { current, ...catalog } = directory(dom(menu + '<input value="secret">'), host);
    const page = exercise(dom(et + '<textarea>secret</textarea><output>secret</output>'), frame);
    assert.deepEqual({ ...catalog, page: { id: current, node: current, ...page } }, sample);
});
test('ADL options ignore state and result', () => {
    const data = exercise(dom('<div class="normal_choice"><p>Which is a color?</p><div data-controltype="choice" id="q1">' +
        '<ul data-itemtype="options"><li data-choiced>Blue</li><li data-solution="secret">Desk</li></ul><div data-itemtype="result">secret</div></div></div>'),
        new URL('https://centercourseware.sflep.com/Synthetic/unit_01/main2.html?1-1-2'));
    assert.deepEqual(data.questions, [sample.page.questions[0]]);
});
test('unknown, ambiguous, assessment, private and hidden content fails closed', () => {
    for (const extra of ['&cid=2','&testid=1','&sttid=2','&uid=3']) assert.equal(directory(dom(menu), new URL(host.href + extra)), undefined);
    for (const label of ['https://invalid.example','user@example.com','<input value="private">','<span class="answer">secret</span>','Unit Test','x'.repeat(121)])
        assert.equal(directory(dom(menu.replace('Unit One', label)), host), undefined);
    for (const extra of ['<div class="exam"></div>', '<title>Quiz</title>', '<input name="testid">'])
        assert.equal(exercise(dom(et + extra), frame), undefined);
    assert.equal(exercise(dom(et.replace('Blue','<span contenteditable>secret</span>')),frame).questions.length, 1);
    assert.equal(exercise(dom(et),new URL(frame.href.replace('Synthetic','Test'))), undefined);
});
test('strict loopback, no credentials, dedupe and delayed retry', async t => {
    for (const wrong of ['https://remote.example/api','http://127.1/api',base+'?x',base+'#',base.replace('127','a@127'),base.replace('127.0.0.1','localhost.example')])
        assert.equal(endpoint(wrong), undefined);
    let calls = 0;
    t.mock.method(global, 'fetch', async (url, init) => {
        assert.equal(url, base + '/welearn/v2/catalog/');
        assert.equal(init.credentials,'omit');
        assert.equal(init.redirect,'error');
        assert.equal(init.referrerPolicy,'no-referrer');
        assert.deepEqual(JSON.parse(init.body),sample);
        return { ok: ++calls > 1 };
    });
    const send = sender(base);
    await send(sample);
    await send(sample);
    assert.equal(calls, 1);
    const later = Date.now() + 31000;
    t.mock.method(Date, 'now', () => later);
    await send(sample);
    await send(sample);
    assert.equal(calls, 2);
});

test('dedicated build rejects production and missing opt-in', t => {
    const build = require('../build/vite.local-catalog.ts').default;
    const config = { command: 'build', mode: 'development' };
    const old = process.env;
    t.after(() => { process.env = old; });
    process.env = { ...old, WELEARN_API_SERVER: base, WELEARN_LOCAL_CATALOG: '' };
    assert.throws(() => build(config));
    process.env.WELEARN_LOCAL_CATALOG = '1';
    assert.throws(() => build({ ...config, mode: 'production' }));
    assert.equal(build(config).build.outDir, 'dist-local/catalog');
    process.env.WELEARN_API_SERVER = 'https://example.invalid/api';
    assert.throws(() => build(config));
});

test('worker batches by contract and drops stale frames', async t => {
    const { fingerprint } = require('../src/projects/welearn/local-catalog/send.ts');
    const sent = [];
    let receive, hash = 'stale';
    global.__LOCAL_CATALOG_BASE__ = base;
    global.chrome = {
        runtime: { id: 'local', onMessage: { addListener(fn) { receive = fn; } } },
        tabs: { sendMessage: async () => ({ course_id: '123', node: 's1', hash }) },
    };
    t.after(() => { delete global.chrome; delete global.__LOCAL_CATALOG_BASE__; });
    t.mock.method(global, 'fetch', async (_, init) => {
        sent.push(JSON.parse(init.body));
        return { ok: true };
    });
    require('../src/projects/welearn/local-catalog/index.ts');
    const run = (frameId, message) => new Promise(resolve => receive(message, {
        id: 'local', tab: { id: 42 }, frameId, url: (frameId ? frame : host).href,
    }, resolve));
    await run(0, { kind: 'directory', data: { course_id: '123', nodes: Array.from({ length: 201 },
        (_, i) => ({ id: String(i), position: i + 1, title: 'Unit' })) } });
    assert.deepEqual(sent.map(body => body.nodes.length), [201]);
    const message = { kind: 'exercise', hash: await fingerprint(frame.href), data: {
        template: 'et', questions: Array.from({ length: 101 }, (_, i) => ({ ...sample.page.questions[0], id: String(i) })),
    } };
    assert.equal(await run(1, { kind: 'check', hash: message.hash }), false);
    await run(1, message);
    assert.equal(sent.length, 1);
    hash = message.hash;
    assert.equal(await run(1, { kind: 'check', hash }), true);
    await run(1, message);
    assert.deepEqual(sent.slice(1).map(body => body.page.questions.length), [101]);
    await run(1, {...message, data:{template:'et',questions:Array(301).fill(sample.page.questions[0])}});
    await run(1, {...message, data:{template:'et',questions:[{context:'字'.repeat(350000)}]}});
    assert.equal(sent.length, 2);
});
