const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = new Map();
function load(file, imports = {}, crx = false, environment = {}) {
    if (!source.has(file)) source.set(file, ts.transpileModule(
        fs.readFileSync(path.resolve(__dirname, '../src', file + '.ts'), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }
    ).outputText);
    const exports = {};
    Function('exports', 'require', 'process', ...Object.keys(environment), source.get(file))(exports, id => {
        if (id in imports) return imports[id];
        throw Error('Unexpected import: ' + id);
    }, { env: { CRX: crx } }, ...Object.values(environment));
    return exports;
}

const permission = 'welearn.permission.backendAnswers';
const flush = () => new Promise(resolve => setImmediate(resolve));

async function profile(settings = {}, enabled, crx = false) {
    const data = { userSettings: settings };
    if (enabled !== undefined) data[permission] = { enabled };
    const storage = {
        async getValue(key, fallback) { return structuredClone(data[key] ?? fallback); },
        async setValue(key, value) { data[key] = structuredClone(value); },
    };
    const state = load('store/index', {
        valtio: require('valtio'), 'valtio/utils': { devtools() {} }, '../utils/polyfill': storage,
    });
    const permissions = load('utils/setting/answer-permissions', { '@utils/polyfill': storage });
    const modules = { '@store': state, '@utils/polyfill': storage, './answer-permissions': permissions,
        './common': load('utils/setting/common') };
    for (const name of ['exercise', 'exam', 'time']) {
        const file = 'projects/welearn/' + name + '/setting';
        modules['@src/' + file] = load(file, {}, crx);
    }
    const { initialUserSettings: reload } = load('utils/setting/index', modules);
    await reload();
    return { data, store: state.store, reload, storage, permissions };
}

test('defaults, explicit legacy opt-out and independent AI permission', async () => {
    const { store } = await profile();
    assert.equal(store.settingsSection, 'practice');
    assert.equal(store.userSettings.backendAnswers, true);
    assert.equal(store.userSettings.effects, 'system');
    assert.equal(store.userSettings.breath, true);
    assert.equal((await profile({ backendAnswers: false })).store.userSettings.backendAnswers, false);
    const old = await profile({ backendAnswers: true }, false);
    assert.equal(old.store.userSettings.backendAnswers, false);
    await old.permissions.saveAnswerPermission('backendAnswers', true);
    await old.reload();
    assert.equal(old.store.userSettings.backendAnswers, true);
    old.storage.getValue = async () => { throw Error('unavailable'); };
    assert.equal(await old.permissions.answerPermission('backendAnswers', true), false);
});

test('motion follows the system until an explicit choice, including full, is saved', async () => {
    const { store, data, reload } = await profile();
    assert.equal(store.userSettings.effects, 'system');
    for (const effects of ['full','simple','off','system']) {
        store.setUserSettings({ effects });
        await flush();
        assert.equal(data.userSettings.effects, effects);
        await reload();
        assert.equal(store.userSettings.effects, effects);
    }
});

test('legacy profiles, channel applicability and practice dependencies', async () => {
    const { store, data, reload } = await profile({ autoCourseRun: true, autoSolve: false,
        courseRunMaxPages: '17', autoScrollDown: false, enableTyping: false, courseRunSkipMobile: false,
        effects: 'invalid', infiniteListening: true, shareCourseReferences: true }, undefined, true);
    assert.equal(store.userSettings.infiniteListening, undefined);
    assert.equal(store.userSettings.autoSolve, true);
    assert.equal(store.userSettings.courseRunMaxPages, 17);
    assert.equal(store.userSettings.courseRunSkipMobile, false);
    assert.equal(store.userSettings.effects, 'system');
    assert.equal(store.userSettings.autoScrollDown, false);
    assert.equal(store.userSettings.enableTyping, false);
    store.setUserSettings({ autoSolve: false, effects: 'simple', breath: false });
    assert.equal(store.userSettings.autoCourseRun, false);
    await flush();
    assert.equal(data.userSettings.shareCourseReferences, undefined);
    await reload();
    assert.equal(store.userSettings.effects, 'simple');
    assert.equal(store.userSettings.breath, false);
    store.setUserSettings({ autoCourseRun: true });
    assert.equal(store.userSettings.autoSolve, true);
    await flush();
    assert.equal(data.userSettings.autoSolve, true);
});

test('timer writes preserve foreign edits and migrate fixed minutes before changing the old upper bound', async () => {
    const { store, data, reload } = await profile({ refreshIntervalMax: '14', refreshIntervalMin: 6 });
    assert.equal(store.userSettings.refreshIntervalFixed, 14);
    data.userSettings.effects = 'off';
    store.setUserSettings({ randomRefresh: true, refreshIntervalMax: 20 });
    await flush();
    await reload();
    assert.equal(store.userSettings.effects, 'off');
    assert.equal(store.userSettings.refreshIntervalFixed, 14);
    assert.equal(store.userSettings.refreshIntervalMax, 20);
    assert.equal(store.userSettings.refreshIntervalMin, 6);
    const broken = await profile({ autoRefresh: true, refreshIntervalFixed: 0, courseRunMaxPages: 999 });
    assert.equal(broken.store.userSettings.autoRefresh, false);
    assert.equal(broken.store.userSettings.courseRunMaxPages, 10);
    const malformed = await profile({ autoRefresh: true, refreshIntervalMax: 'invalid' });
    assert.equal(malformed.store.userSettings.autoRefresh, false);
});

test('edits survive a failed write and rapid subsequent changes', async () => {
    const { store, data, storage } = await profile();
    const write = storage.setValue;
    storage.setValue = async () => { throw Error('unavailable'); };
    store.setUserSettings({ effects: 'off' });
    await flush();
    assert.equal(store.settingsSaveFailed, true);
    storage.setValue = write;
    store.setUserSettings({ breath: false });
    await Promise.resolve();
    store.setUserSettings({ autoScrollDown: false });
    await flush();
    assert.equal(store.settingsSaveFailed, false);
    assert.deepEqual(data.userSettings, { effects: 'off', breath: false, autoScrollDown: false });
});

test('course frame publishes fixed minutes and accepts host updates without echoing', async () => {
    const { store } = await profile();
    const messages = [], listeners = {};
    const parent = { postMessage: (data, origin) => messages.push({ data, origin }) };
    const { initializeTime } = load('projects/welearn/time/main', {
        valtio: require('valtio'), '@src/store': { store }, '../exercise/controls': { pageWindow: {} },
        './scheduler': load('projects/welearn/time/scheduler'), './status': { receiveTimeState() {} },
    }, false, {
        location: { origin: 'https://centercourseware.sflep.com' },
        window: { parent, addEventListener: (type, fn) => { listeners[type] = fn; } },
    });
    initializeTime();
    assert.equal(messages[0].data.command, 'ready');
    store.setUserSettings({ refreshIntervalFixed: 12 });
    await flush();
    const { data, origin } = messages[1];
    assert.equal(data.settings.refreshIntervalFixed, 12);
    assert.equal(data.settings.refreshIntervalMax, 10);
    data.settings.refreshIntervalFixed = 19;
    listeners.message({ data, origin, source: parent });
    await flush();
    assert.equal(store.userSettings.refreshIntervalFixed, 19);
    assert.equal(messages.length, 2);
    listeners.pagehide();
});

test('fixed and random scheduling use independent settings and remain cancellable', () => {
    const { intervalMs, RefreshScheduler } = load('projects/welearn/time/scheduler');
    const timing = { autoRefresh: true, loopRefresh: false, randomRefresh: false,
        refreshIntervalMin: 3, refreshIntervalMax: 9 };
    assert.equal(intervalMs(timing), 9 * 60000);
    timing.refreshIntervalFixed = 16;
    assert.equal(intervalMs(timing), 16 * 60000);
    timing.randomRefresh = true;
    assert.equal(intervalMs(timing, () => .5), 6 * 60000);
    assert.throws(() => intervalMs({ ...timing, refreshIntervalMin: 10 }));
    assert.throws(() => intervalMs({ ...timing, randomRefresh: false, refreshIntervalFixed: 1441 }));
    const scheduler = new RefreshScheduler(async () => assert.fail('timer should be stopped'));
    scheduler.configure(timing);
    assert.equal(scheduler.snapshot.status, 'waiting');
    scheduler.stop();
    assert.equal(scheduler.snapshot.status, 'stopped');
});
