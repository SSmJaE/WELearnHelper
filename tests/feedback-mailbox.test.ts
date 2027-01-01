import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { JSDOM } from 'jsdom';
import * as threads from '../src/api/feedback-threads.ts';
import * as policy from '../src/api/backend-policy.ts';

const require = createRequire(import.meta.url);
const api = 'https://example.invalid/api';
const report = { request_id: crypto.randomUUID(), note: '刷新无响应', scope: 'app', kind: 'bug' };
const id = 'new-ticket';
const saved = { status: true, data: { id, state: 'open', thread: true, replayed: false } };
const first = [{ role: 'user', note: report.note, created: 1 }, { role: 'maintainer', note: '请补充说明', created: 2 }];
function fixture(extension: boolean) {
    const { window } = new JSDOM('<main></main>', { url: 'https://course.invalid', pretendToBeVisual: true });
    const { document, Event, MouseEvent, CustomEvent, HTMLElement } = window;
    const storage = new Map();
    const modules: Record<string, any> = {
        '@/metadata.json': { default: { apiServer: api, projects: { welearn: { version: '1.3.1' } } } },
        '@api/feedback-threads': threads, '@api/backend-policy': policy,
        '@utils/polyfill': {
            getValue: async (key: string) => structuredClone(storage.get(key)),
            setValue: async (key: string, data: any) => storage.set(key, structuredClone(data)),
        },
        react: require('react'), 'react/jsx-runtime': require('react/jsx-runtime'),
        './Art': { Icon: () => null }, './Motion': { play() {}, shake() {}, drawTick() {} },
        '../../projects/welearn/provenance': {},
    };
    const chrome: any = { storage: { local: {
        get: async (key: string) => ({ [key]: structuredClone(storage.get(key)) }),
        set: async (data: object) => Object.entries(data).forEach(([k,v]) => storage.set(k, structuredClone(v))),
    } }, runtime: {} };
    function load(path: string): any {
        const exports = {};
        const code = ts.transpileModule(readFileSync(new URL('../src/' + path, import.meta.url), 'utf8'), {
            fileName: path, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
        }).outputText;
        vm.runInNewContext(code, {
            exports, require: (name: string) => modules[name], URL, crypto, document, window, chrome,
            Event, MouseEvent, CustomEvent, HTMLElement, clearTimeout: window.clearTimeout.bind(window),
            clearInterval: window.clearInterval.bind(window),
            process: { env: { CRX: extension, COMPILE_PLATFORM: 'welearn' } },
        });
        return exports;
    }
    modules['./FeedbackBridge'] = load('views/V9/FeedbackBridge.ts');
    return { window, document, storage, modules, load, chrome };
}

test('isolated extension stores keys locally, never on a page event or URL', async t => {
    const { window, document, chrome, storage, modules } = fixture(true);
    t.after(() => window.close());
    const bridge = modules['./FeedbackBridge'];
    const script = document.createElement('script');
    assert.equal(bridge.connectFeedback(), undefined);
    Object.defineProperty(document, 'currentScript', { value: script });
    const observed: string[] = [];
    script.addEventListener('welearn-mail-connect', (e: any) => {
        for (const type of ['welearn-mail', 'welearn-mail-result'])
            e.relatedTarget.addEventListener(type, (event: any) => observed.push(event.detail));
    });
    window.postMessage = () => { throw Error('unexpected public message'); };
    const urls: string[] = [];
    let secret: string;
    chrome.runtime.sendMessage = async ({ payload }: any) => {
        urls.push(payload.url);
        const body = JSON.parse(payload.init.body);
        let result = saved;
        if (body.op) {
            assert.ok(secret === body.thread_secret);
            result = { status: true, data: { id, state: 'waiting', messages: first, updated: Date.now(),
                thread_secret: secret, internal_note: 'private' } } as any;
        } else secret = body.thread_secret;
        return { payload: { ok: true, status: 200, text: JSON.stringify(result) } };
    };
    bridge.bindFeedback(script);
    const box = bridge.connectFeedback();
    assert.ok(box);
    await box.submit(report);
    await box.list(true);
    const thread = await box.thread({ id, op: 'read' });
    assert.equal(thread.messages.length, 2);
    assert.ok(storage.get(bridge.mailboxKey)[0].secret === secret!);
    assert.ok(observed.length >= 6);
    assert.ok(!observed.join('').includes(secret!));
    assert.ok(!observed.join('').includes('private'));
    assert.ok(urls.every(url => [api + '/welearn/v2/feedback/', api + '/welearn/v2/feedback/thread/'].includes(url)));
});

test('V9 real form, inbox, unread marker, uncertain follow-up, explicit retry and confirmation', async t => {
    const { window, document, modules, load, storage } = fixture(false);
    const React = modules.react;
    const previous = { window: globalThis.window, document: globalThis.document,
        IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT };
    Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
    const act = React.act || require('react-dom/test-utils').act;
    const root = require('react-dom/client').createRoot(document.querySelector('main'));
    t.after(async () => {
        await act(async () => root.unmount());
        Object.assign(globalThis, previous);
        window.close();
    });
    const requests: any[] = [];
    const messages = [...first];
    let uncertain = true;
    modules['@utils/polyfill/request'] = { default: { async post(path: string, { body }: any) {
        requests.push(body);
        if (!body.op) return { json: async () => saved };
        assert.equal(path, '/v2/feedback/thread/');
        if (body.op === 'message') {
            if (uncertain) { uncertain = false; throw Error('timeout'); }
            messages.push({ role: 'user', note: body.note, created: 3 });
        }
        const state = body.op === 'confirm' ? 'resolved' : 'waiting';
        return { json: async () => ({ status: true, data: { id, state, updated: Date.now(), messages } }) };
    } } };
    modules['@api/feedback'] = load('api/feedback.ts');
    const { useMailbox, MailboxView } = modules['./Mailbox'] = load('views/V9/Mailbox.tsx');
    const { FeedbackForm } = load('views/V9/Feedback.tsx');
    const text = () => document.body.textContent!;
    const click = async (name: string) => {
        const button = [...document.querySelectorAll('button')].find(b => b.textContent?.includes(name));
        assert.ok(button && !button.disabled, name);
        await act(async () => button.click());
    };
    const type = async (value: string) => act(async () => {
        const area = document.querySelector('textarea')!;
        Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(area, value);
        area.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    function Probe() {
        const inbox = useMailbox(true);
        return React.createElement(MailboxView, { inbox, back() {}, visible: true });
    }
    await act(async () => root.render(React.createElement(FeedbackForm, { target: {}, close() {} })));
    await type(report.note);
    await click('预览反馈');
    assert.equal(requests.length, 0);
    await click('提交反馈');
    assert.match(text(), /我的反馈/);
    assert.ok(!document.body.innerHTML.includes(requests[0].thread_secret));
    assert.equal(storage.size, 1);
    await act(async () => root.render(React.createElement(Probe)));
    assert.ok(document.querySelector('.mailDot'));
    await click(report.note);
    assert.match(text(), /维护者.*请补充说明/);
    await click('全部反馈');
    assert.equal(document.querySelector('.mailDot'), null);
    await click(report.note);
    await type('https://example.invalid/');
    await click('发送追问');
    assert.match(text(), /移除/);
    assert.equal(requests.filter(r => r.op === 'message').length, 0);
    await type('第二次刷新时');
    await click('发送追问');
    assert.match(text(), /未收到回执/);
    await click('刷新');
    assert.equal(requests.filter(r => r.op === 'message').length, 1);
    await click('发送追问');
    const sent = requests.filter(r => r.op === 'message');
    assert.equal(sent.length, 2);
    assert.equal(sent[0].request_id, sent[1].request_id);
    assert.match(text(), /第二次刷新时/);
    await click('确认解决');
    assert.match(text(), /已解决/);
    assert.equal(document.querySelector('textarea'), null);
    assert.equal(requests.filter(r => r.op === 'confirm').length, 1);
});
