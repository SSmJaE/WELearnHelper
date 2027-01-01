import test from 'node:test';
import assert from 'node:assert/strict';
import { createMailbox, checkInterval, type Report } from '../src/api/feedback-threads.ts';
import { isFeedbackPost, quotaHeaders } from '../src/api/backend-policy.ts';

const id = 'ticket-1';
const body = { request_id: crypto.randomUUID(), scope: 'app', kind: 'bug', note: '某个按钮无响应' } as Report;
const success = (data: object) => ({ status: true, data });
const saved = success({ id, state: 'open', replayed: false, thread: true });
const error = (status: number, message: string) => Object.assign(Error(message), { status });
const user = { role: 'user', note: body.note, created: 1 };
const reply = { role: 'maintainer', note: '哪个按钮？', created: 2 };
const update = (messages = [user, reply], state = 'waiting') =>
    success({ id, updated: Date.now() + messages.length, state, messages, internal_note: 'hidden' });

function fixture(handler: (path: string, data: any) => unknown) {
    const calls: { path: string; data: any }[] = [];
    let rows: any;
    const store = {
        read: async () => structuredClone(rows),
        write: async (value: unknown) => { rows = structuredClone(value); },
        post: async (path: string, data: object) => {
            calls.push({ path, data });
            return handler(path, data);
        },
    };
    return { box: createMailbox(store), calls, store, rows: () => rows };
}

test('thread uses the same anonymous installation and only the exact POST paths', async () => {
    const values = new Map();
    const headers = (path: string) => quotaHeaders(path, 'POST', 'https://example.invalid/api',
        async key => values.get(key), async (key, value) => { values.set(key, value); });
    const owner = await headers('/v2/feedback/');
    assert.ok(owner['X-WELearn-Install']);
    for (const suffix of ['thread', 'thread/']) assert.deepEqual(await headers('/v2/feedback/' + suffix), owner);
    assert.equal(isFeedbackPost('/v2/feedback/thread/', 'GET'), false);
    assert.equal(isFeedbackPost('/v2/feedback/thread/other', 'POST'), false);
    assert.equal(values.size, 1);
});

test('only a confirmed unsupported field permits one legacy submission with the same request id', async () => {
    for (const err of [error(400, 'Invalid feedback'), error(422, 'Unknown field: thread_secret')]) {
        const f = fixture((_, data) => {
            if (data.thread_secret) throw err;
            return success({ id, state: 'open', replayed: false });
        });
        assert.equal((await f.box.submit(body)).thread, false);
        assert.equal(f.calls.length, 2);
        assert.deepEqual(f.calls[1].data, body);
        assert.deepEqual(await f.box.list(true), []);
        await assert.rejects(f.box.thread({ id, op: 'read' }));
        assert.equal(f.calls.length, 2);
    }
    const old = fixture(() => success({ id, state: 'open', replayed: true }));
    assert.equal((await old.box.submit(body)).thread, false);
    assert.deepEqual(await old.box.list(true), []);
});

test('uncertain response never resubmits or downgrades and manual retry keeps both identifiers', async () => {
    for (const e of [Error('timeout'), error(500, 'Invalid feedback'), error(400, 'Invalid feedback text'),
        error(409, 'Conflict'), error(429, 'Rate limit'), error(403, 'Unknown field: thread_secret'), null]) {
        let first = true;
        const f = fixture(() => {
            if (!first) return saved;
            first = false;
            if (e) throw e;
            return { status: false, error: { message: 'Invalid feedback' } };
        });
        await assert.rejects(f.box.submit(body));
        assert.equal(f.calls.length, 1);
        await f.box.submit(body);
        assert.ok(f.calls[0].data.thread_secret === f.calls[1].data.thread_secret);
        assert.equal(f.calls[1].data.request_id, body.request_id);
    }
});

test('only public messages reach the UI, read markers track maintainer replies, requests are minimal', async () => {
    const f = fixture((_, data) => data.op ? update([{ ...user }, { ...reply, internal_note: 'hidden' } as typeof reply]) : saved);
    const receipt = await f.box.submit(body);
    const key = f.calls[0].data.thread_secret;
    assert.ok(/^[a-f0-9]{64}$/.test(key));
    const box = createMailbox(f.store);
    const list = await box.list(true);
    assert.equal(list[0].unread, true);
    assert.ok(!JSON.stringify([receipt, list, f.calls.map(c => c.path)]).includes(key));
    assert.equal(f.calls[1].path, '/v2/feedback/thread/');
    assert.deepEqual(Object.keys(f.calls[1].data).sort(), ['id','op','thread_secret']);
    assert.ok(f.calls[1].data.thread_secret === key);
    await box.list(true);
    assert.equal(f.calls.length, 2);
    const thread = await box.thread({ id, op: 'read' });
    assert.deepEqual(thread.messages, [user, reply]);
    assert.ok(!JSON.stringify(thread).includes('hidden'));
    await box.seen(id, 1);
    assert.equal((await box.list())[0].unread, false);
    const request_id = crypto.randomUUID();
    await box.thread({ id, op: 'message', note: '   刷新按钮  ', request_id });
    assert.equal(f.calls[3].data.note, '刷新按钮');
    assert.equal(f.calls[3].data.request_id, request_id);
    await box.thread({ id, op: 'confirm', request_id: crypto.randomUUID() });
    assert.ok(!('note' in f.calls[4].data));
    await assert.rejects(box.thread({ id, op: 'confirm', request_id: 'bad' }));
    await assert.rejects(box.thread({ id, op: 'message', request_id, note: ' ' }));
    assert.equal(f.calls.length, 5);
});

test('replayed receipt cannot overwrite an existing key and invalid replies fail closed', async () => {
    let response: any;
    const f = fixture((_, data) => data.op ? response : saved);
    await f.box.submit(body);
    const key = f.rows()[0].secret;
    await f.box.submit({ ...body, request_id: crypto.randomUUID() });
    assert.ok(f.calls[1].data.thread_secret !== key);
    assert.ok(f.rows()[0].secret === key);
    for (response of [update([user, { ...reply, role: 'internal' }]), update([user,{ ...reply, note: key }]),
        update([], 'unknown'), success({ ...update().data, id: 'another' })]) {
        await assert.rejects(f.box.thread({ id, op: 'read' }), e => !String(e).includes(key));
    }
    assert.equal((await f.box.list())[0].unread, false);
});

test('one check per interval, including failed checks, no writes sent by polling', async () => {
    const f = fixture((_, data) => {
        if (data.op) throw Error('offline');
        return saved;
    });
    await f.box.submit(body);
    await f.box.list(true);
    await f.box.list(true);
    assert.equal(f.calls.length, 2);
    f.rows()[0].checked -= checkInterval;
    await f.box.list(true);
    assert.deepEqual(f.calls.slice(1).map(c => c.data.op), ['read','read']);
});

test('overlapping checks share one read even when the server clock trails the client', async () => {
    const f = fixture((_, data) => data.op ? success({ ...update().data, updated: 10 }) : saved);
    await f.box.submit(body);
    const results = await Promise.all([f.box.list(true), f.box.list(true)]);
    assert.equal(f.calls.length, 2);
    assert.ok(results.every(rows => rows[0].unread && rows[0].updated === 10));
});

test('deduplicated historical receipts cannot create local ownership', async () => {
    const f = fixture(() => success({ id, state: 'open', replayed: true, thread: true }));
    assert.equal((await f.box.submit(body)).thread, false);
    assert.deepEqual(await f.box.list(true), []);
    assert.equal(f.calls.length, 1);
});
