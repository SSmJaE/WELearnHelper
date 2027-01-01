import type { Receipt, feedbackBody } from './feedback';

export type Report = ReturnType<typeof feedbackBody>;
export type ThreadState = 'open' | 'processing' | 'waiting' | 'resolved' | 'rejected';
export type Letter = { role: 'user' | 'maintainer'; note: string; created: number };
export type Thread = { id: string; state: ThreadState; updated: number; messages: Letter[] };
export type Summary = Omit<Thread, 'messages'> & { title: string; unread: boolean };
export type Operation = { id: string } & (
    | { op: 'read' }
    | { op: 'message'; request_id: string; note: string }
    | { op: 'confirm'; request_id: string }
);
export interface Mailbox {
    submit(body: Report): Promise<Receipt>;
    list(check?: boolean): Promise<Summary[]>;
    thread(action: Operation): Promise<Thread>;
    seen(id: string, replies: number): Promise<void>;
}
type Entry = Omit<Summary, 'unread'> & {
    secret: string; replies: number; seen: number; checked: number; synced?: boolean;
};
type Store = {
    read(): Promise<unknown>;
    write(value: Entry[]): Promise<void>;
    post(path: string, body: object): Promise<unknown>;
};
const states = ['open', 'processing', 'waiting', 'resolved', 'rejected'];
const uuid = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const isId = (id: unknown): id is string => typeof id === 'string' && /^[\w-]{1,100}$/.test(id) && !/[a-f\d]{64}/i.test(id);
const millis = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000;
export const replyCount = (thread: Thread) => thread.messages.filter(m => m.role === 'maintainer').length;
export const checkInterval = 10 * 60_000;
const failed = (status?: number) => Object.assign(Error('未能确认反馈结果'), { status });

function secret() {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), n => n.toString(16).padStart(2, '0')).join('');
}
function oldContract(error: any) {
    // 1.3.0 returns exactly this error for an extra key on a validated scoped report.
    return (error?.status === 400 && error.message === 'Invalid feedback') ||
        ([400, 422].includes(error?.status) &&
            /^(?:unknown|unexpected|unrecognized|unsupported|extra) (?:feedback )?field[: ]+['"]?thread_secret['"]?\.?$/i.test(error.message));
}
function parseThread(data: any, entry: Entry): Thread {
    if (data?.id !== entry.id || !states.includes(data.state) || !millis(data.updated) ||
        !Array.isArray(data.messages) || data.messages[0]?.role !== 'user') throw failed();
    const messages = data.messages.map((m: Letter) => {
        if ((m?.role !== 'user' && m?.role !== 'maintainer') || !millis(m.created) ||
            typeof m.note !== 'string' || !m.note.trim() || m.note.toLowerCase().includes(entry.secret)) throw failed();
        return { role: m.role, note: m.note, created: m.created };
    });
    return { id: entry.id, state: data.state, updated: data.updated, messages };
}

// Instantiated only in the isolated extension world or the userscript sandbox.
// No raw storage values, server errors, or echoed request fields cross the boundary.
export function createMailbox(store: Store): Mailbox {
    const attempts = new Map<string, { key: string; legacy: boolean }>();
    let checking: Promise<Summary[]> | undefined;
    let writing = Promise.resolve();
    async function entries(): Promise<Entry[]> {
        const raw = await store.read();
        if (raw == null) return [];
        if (!Array.isArray(raw) || !raw.every(e => isId(e?.id) && typeof e.secret === 'string' &&
            /^[a-f0-9]{64}$/.test(e.secret) && states.includes(e.state) && millis(e.updated) &&
            typeof e.title === 'string' && !e.title.includes(e.secret) && millis(e.checked) &&
            Number.isSafeInteger(e.replies) && Number.isSafeInteger(e.seen))) throw failed();
        return raw;
    }
    function change(edit: (all: Entry[]) => void) {
        const work = writing.then(async () => {
            const all = await entries();
            edit(all);
            await store.write(all);
        });
        writing = work.catch(() => {});
        return work;
    }
    async function post(path: string, body: object) {
        const result: any = await store.post(path, body);
        if (result?.status !== true || !isId(result.data?.id)) throw failed();
        return result.data;
    }
    async function submit(body: Report): Promise<Receipt> {
        if (!uuid.test(body.request_id) || !['app', 'question'].includes(body.scope) ||
            typeof body.note !== 'string' || !body.note.trim() || body.note.length > 2000 || 'thread_secret' in body)
            throw failed(400);
        const retry = attempts.get(body.request_id);
        const attempt = retry || { key: secret(), legacy: false };
        attempts.set(body.request_id, attempt);
        let data;
        try {
            if (!attempt.legacy) {
                try { data = await post('/v2/feedback/', { ...body, thread_secret: attempt.key }); }
                catch (err) {
                    if (!oldContract(err)) throw err;
                    attempt.legacy = true;
                }
            }
            if (attempt.legacy) data = await post('/v2/feedback/', body);
        } catch (err) { throw failed((err as any)?.status); }
        attempts.delete(body.request_id);
        const receipt: Receipt = { id: data.id, state: states.includes(data.state) ? data.state : 'open',
            replayed: data.replayed === true, thread: !attempt.legacy && data.thread === true };
        if (!receipt.thread) return receipt;
        try {
            await change(all => {
                // Content deduplication may return an earlier receipt. Never replace its original key.
                if (all.some(e => e.id === receipt.id)) return;
                if (receipt.replayed && !retry) { receipt.thread = false; return; }
                all.unshift({ id: receipt.id, state: receipt.state as ThreadState, title: body.note.slice(0, 80),
                    updated: Date.now(), secret: attempt.key, replies: 0, seen: 0, checked: 0 });
            });
        } catch { receipt.localFailure = true; receipt.thread = false; }
        return receipt;
    }
    async function load(entry: Entry, action: Operation) {
        const body = { id: entry.id, thread_secret: entry.secret, op: action.op };
        if (action.op !== 'read') {
            if (!['message','confirm'].includes(action.op) || !uuid.test(action.request_id)) throw failed(400);
            Object.assign(body, { request_id: action.request_id });
            if (action.op === 'message') {
                if (!action.note?.trim() || action.note.length > 2000) throw failed(400);
                Object.assign(body, { note: action.note.trim() });
            }
        }
        const thread = parseThread(await post('/v2/feedback/thread/', body), entry);
        const replies = replyCount(thread);
        await change(all => {
            const row = all.find(e => e.id === entry.id);
            if (row && replies >= row.replies && (!row.synced || row.updated <= thread.updated))
                Object.assign(row, { updated: thread.updated, state: thread.state, replies, checked: Date.now(), synced: true });
        });
        return thread;
    }
    async function list(check = false) {
        let all = await entries();
        const now = Date.now();
        if (check && all.length && all.every(e => e.checked <= now - checkInterval || e.checked > now)) {
            const next = all.filter(e => !['resolved','rejected'].includes(e.state))
                .sort((a,b) => a.checked - b.checked)[0];
            if (next) {
                // Reserve before the read, including on failure. Never poll all tickets at once.
                await change(rows => { const row = rows.find(e => e.id === next.id); if (row) row.checked = now; });
                await load(next, { id: next.id, op: 'read' }).catch(() => {});
                all = await entries();
            }
        }
        return all.map(({ id, state, updated, title, replies, seen }) =>
            ({ id, state, updated, title, unread: replies > seen })).sort((a,b) => b.updated - a.updated);
    }
    return {
        submit,
        list(check = false) {
            if (!check) return list();
            return checking ??= list(true).finally(() => { checking = undefined; });
        },
        async thread(action) {
            const row = (await entries()).find(e => e.id === action.id);
            if (!row) throw failed(404);
            try { return await load(row, action); }
            catch (err) { throw failed((err as any)?.status); }
        },
        seen(id, replies) {
            return change(all => {
                const row = all.find(e => e.id === id);
                if (row && Number.isSafeInteger(replies)) row.seen = Math.max(row.seen, Math.min(row.replies, replies));
            });
        },
    };
}
