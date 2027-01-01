const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const sources = new Map();
function load(file, imports = {}, globals = {}) {
    if (!sources.has(file)) {
        const source = fs.readFileSync(path.resolve(__dirname, '../src', file), 'utf8');
        sources.set(file, ts.transpileModule(source, { fileName: file, compilerOptions: {
            module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX,
        } }).outputText);
    }
    const exports = {};
    Function('exports', 'require', ...Object.keys(globals), sources.get(file))(exports, id => {
        if (Object.hasOwn(imports, id)) return imports[id];
        throw Error('Unexpected import: ' + id);
    }, ...Object.values(globals));
    return exports;
}

const contract = load('api/content-contract.ts');
const { defaults, matchingRelease, matchingNotices, validContentLink, repo } = contract;
const now = Date.UTC(2026, 11, 30);
const envelope = (latest, config = defaults) => ({ revision: 7, updated_at: now, latest, config });
const notice = {
    id: 'course', title: '临时公告', body: '正文', enabled: true, level: 'normal', frequency: 'once',
    start: null, end: null, min_version: '', max_version: '', courses: [],
};
function client({ version = '1.3.0', storage = new Map(), clock = () => now, crx = false } = {}) {
    return load('api/client-content.ts', {
        './content-contract': contract,
        '@/metadata.json': { default: { apiServer: 'https://example.invalid', projects: { welearn: { version } } } },
    }, {
        process: { env: { CRX: crx } }, Date: class extends Date { static now() { return clock(); } },
        sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (k, v) => storage.set(k, v) },
    });
}

test('a version read from another tab keeps its original expiry, including old notice responses', async () => {
    for (const content of [envelope('1.3.1'), undefined]) {
        const storage = new Map();
        let t = now;
        const first = client({storage, clock: () => t});
        first.acceptVersion({data:[], content, checkedAt: now - 899999});
        assert.equal(first.refreshDue(), now + 1);
        const next = client({storage, clock: () => t});
        let checks = 0;
        await next.checkContent(async()=>{checks++;});
        t++;
        await next.checkContent(async()=>{checks++;});
        assert.equal(checks, 1);
    }
});

test('only the trusted stable version enables matching channel settings', () => {
    const channels = { extension: false, greasyfork: true, scriptcat: false };
    const release = { version: '1.10.0', level: 'important', summary: '更新说明', channels };
    const match = (channel, latest = release.version, version = '1.9.9') =>
        matchingRelease({ ...defaults, release }, latest, version, channel);
    for (const latest of [null, '1.10.0-beta', '1.9.8', '1.9.9']) assert.equal(match('extension', latest), undefined);
    assert.equal(match('extension'), undefined);
    assert.equal(match('scriptcat'), undefined);
    assert.equal(match('unknown'), undefined);
    assert.equal(match('greasyfork').href, 'https://greasyfork.org/zh-CN/scripts/398601');
    assert.equal(match('greasyfork').level, 'important');
    channels.scriptcat = true;
    assert.equal(match('scriptcat').href, 'https://scriptcat.org/zh-CN/script-show-page/174');
    assert.equal(match('unknown').href, repo + '/releases/tag/v1.10.0');
    assert.equal(match('greasyfork', '1.10.1'), undefined);
    assert.deepEqual(match('extension', '1.10.1'), {
        version: '1.10.1', level: 'normal', summary: '', href: repo + '/releases/tag/v1.10.1',
    });
});

test('distribution comes from the build or script source, with an unknown fallback', () => {
    const { installChannel } = client();
    assert.equal(client({ crx: true }).installChannel(), 'extension');
    assert.equal(installChannel({ script: { updateURL: 'https://update.greasyfork.org/scripts/398601/a.meta.js' } }), 'greasyfork');
    assert.equal(installChannel({ script: { downloadUrl: 'https://scriptcat.org/scripts/174/a.user.js' } }), 'scriptcat');
    assert.equal(installChannel({ scriptHandler: 'Tampermonkey' }), 'unknown');
    for (const updateURL of ['invalid', 'http://scriptcat.org/', 'https://greasyfork.org.example.invalid/']) {
        assert.equal(installChannel({ script: { updateURL } }), 'unknown');
    }
});

test('structured latest replaces old hints even on rollback or null, legacy text only supplies a stable tag', () => {
    const api = client();
    const data = ['新版本 9.0.0 已发布 <a href="https://example.invalid">更新</a>'];
    api.acceptVersion({ data });
    assert.equal(api.snapshot().latest, '9.0.0');
    assert.deepEqual(api.snapshot().config, defaults);
    assert.equal(api.isLegacy(), true);
    for (const latest of ['1.5.0', '1.4.0', null]) {
        api.acceptVersion({ data, content: envelope(latest) });
        assert.equal(api.isLegacy(), false);
        assert.equal(api.snapshot().latest, latest);
    }
    api.acceptVersion({ data: ['新版本 2.0.0-beta 已发布'], content: { revision: 8 } });
    assert.equal(api.snapshot().latest, null);
    assert.deepEqual(api.snapshot().config, defaults);
});

test('cache skips duplicate requests, refreshes after expiry and isolates installed versions', async () => {
    let time = now, calls = 0;
    const storage = new Map([['LAST_CHECK_DATE', String(now)]]);
    const start = version => client({ storage, version, clock: () => time });
    const load = async api => {
        calls++;
        api.acceptVersion({ data: [], content: envelope('1.4.0') });
    };
    const first = start();
    await Promise.all([first.checkContent(() => load(first)), first.checkContent(() => load(first))]);
    assert.equal(calls, 1);
    const same = start();
    await same.checkContent(() => load(same));
    assert.equal(same.snapshot().latest, '1.4.0');
    assert.equal(calls, 1);
    time += 15 * 60_000;
    await same.checkContent(() => load(same));
    assert.equal(calls, 2);
    const changed = start('1.4.0');
    await assert.rejects(changed.checkContent(async () => { throw Error('offline'); }), /offline/);
    assert.equal(changed.snapshot(), undefined);
    await changed.checkContent(() => load(changed));
    assert.equal(calls, 3);
});

test('course, inclusive version range, start and exclusive end must all match', () => {
    const targeted = { ...notice, courses: ['4395'], min_version: '1.9.0', max_version: '1.10.0',
        start: now, end: now + 1000 };
    const config = { ...defaults, notices: [targeted, { ...notice, id: 'off', enabled: false }] };
    assert.ok(client().acceptContent(envelope(null, config)));
    for (const version of ['1.9.0', '1.10.0']) {
        assert.deepEqual(matchingNotices(config, version, '4395', now), [targeted]);
    }
    for (const [version, course, time] of [
        ['1.8.9', '4395', now], ['1.10.1', '4395', now], ['1.9.1', '', now], ['1.9.1', '04395', now],
        ['1.9.1', '4395', now - 1], ['1.9.1', '4395', now + 1000],
    ]) assert.deepEqual(matchingNotices(config, version, course, time), []);
});

test('invalid links, markup and duplicate notice IDs cannot replace accepted content', () => {
    for (const url of ['https://t.me/abc', 'https://t.me/+a-B', 'https://t.me/joinchat/a_B', 'https://qm.qq.com/q/abc']) {
        assert.ok(validContentLink('group', url));
    }
    for (const url of ['http://t.me/a', 'https://t.me:443/a', 'https://t.me/a%20b', 'https://t.me/a?b', 'https://x@t.me/a']) {
        assert.equal(validContentLink('group', url), false);
    }
    const api = client();
    const accepted = envelope(null);
    assert.ok(api.acceptContent(accepted));
    for (const patch of [
        { links: { ...defaults.links, docs: repo + '/wiki/../other' } },
        { notices: [notice, notice] }, { notices: [{ ...notice, body: '<b>正文</b>' }] },
        { ai_pause: '<a href="#">说明</a>' }, { welcome: [] },
    ]) {
        assert.equal(api.acceptContent(envelope(null, { ...defaults, ...patch })), false);
        assert.deepEqual(api.snapshot(), accepted);
    }
});

test('oversize content cannot replace the last good configuration', () => {
    const api = client();
    assert.ok(api.acceptContent(envelope(null)));
    const oversized = { ...defaults, junk: '界'.repeat(4200) };
    assert.equal(api.acceptContent(envelope(null, oversized)), false);
    assert.equal(api.snapshot().config, defaults);
});

test('an open page defers hidden updates and refreshes when due on return', async () => {
    let time = now, hits = 0, timer;
    const events = {}, document = {hidden:false, addEventListener: (key, cb) => {events[key] = cb}};
    const window = {addEventListener: document.addEventListener, clearTimeout() { timer = undefined; },
        setTimeout(cb, delay) {timer = {cb, delay}; return 1;}};
    const api = client({clock: () => time});
    const WELearnAPI = { checkVersion: () => api.checkContent(async () => {
        hits++;
        api.acceptVersion({data:[], content:envelope(hits === 1 ? '1.4.0' : null)});
    }) };
    const module = load('projects/welearn/initial.ts', {
        './exam/initial': {}, './exercise/initial': {}, './time/initial': {},
        '@/src/api/welearn': { WELearnAPI }, '@/src/api/client-content': api,
    }, {document, window, Date: class extends Date { static now() {return time;} }});
    module.startVersionUpdates();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(hits, 1);
    assert.equal(timer.delay, 15 * 60_000);
    time += 1000;
    await events.pageshow();
    assert.equal(hits, 1);
    document.hidden = true;
    await events.visibilitychange();
    assert.equal(timer, undefined);
    time += 15 * 60_000;
    document.hidden = false;
    await events.visibilitychange();
    assert.equal(hits, 2);
    assert.equal(api.snapshot().latest, null);
});

test('opening frequency is independent of unread status and About retains all notices', async t => {
    const { JSDOM } = require('jsdom');
    const React = require('react');
    const { createRoot } = require('react-dom/client');
    const act = React.act || require('react-dom/test-utils').act;
    const { window } = new JSDOM('<main></main>', { url: 'https://example.invalid', pretendToBeVisual: true });
    const { document, location, sessionStorage } = window;
    const previous = { window: global.window, IS_REACT_ACT_ENVIRONMENT: global.IS_REACT_ACT_ENVIRONMENT };
    Object.assign(global, { window, IS_REACT_ACT_ENVIRONMENT: true });
    const root = createRoot(document.querySelector('main'));
    t.after(async () => {
        await act(async () => root.unmount());
        window.close();
        Object.assign(global, previous);
    });
    const saved = new Map();
    const api = client();
    const frequencies = ['once', 'session', 'always'];
    const notices = frequencies.map(frequency => ({ ...notice, id: frequency, frequency }));
    assert.ok(api.acceptContent(envelope(null, { ...defaults, notices })));
    const { useBulletins } = load('views/V9/Content.tsx', {
        react: React, 'react/jsx-runtime': require('react/jsx-runtime'),
        '../../api/client-content': api, '../../api/content-contract': contract,
        '../../projects/welearn/provenance': { currentProvenance: () => ({ evidence: [] }) },
        './Art': {}, '@utils/polyfill': {
            getValue: async (key, fallback) => saved.get(key) ?? fallback,
            setValue: async (key, value) => saved.set(key, value),
        },
    }, { window, document, location, sessionStorage, clearInterval: window.clearInterval.bind(window) });
    let state;
    function Probe({ opening, about }) {
        state = useBulletins(opening, about, true);
        return null;
    }
    const render = (key, opening, about = false) => act(async () => {
        root.render(React.createElement(Probe, { key, opening, about }));
    });
    const front = () => state.front.notices.map(n => n.id);
    await render('busy', false);
    assert.equal(saved.size, 0);
    assert.equal(sessionStorage.length, 0);
    await render('opening', true);
    assert.deepEqual(front(), frequencies);
    assert.equal(state.unread, true);
    await render('reload', true);
    assert.deepEqual(front(), ['always']);
    assert.equal(state.unread, true);
    await render('reload', true, true);
    assert.equal(state.unread, false);
    assert.deepEqual(state.all.notices, notices);
    sessionStorage.clear();
    await render('new tab', true);
    assert.deepEqual(front(), ['session', 'always']);
    assert.equal(state.unread, false);
});
