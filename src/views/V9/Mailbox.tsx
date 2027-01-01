import { useCallback, useEffect, useRef, useState } from 'react';
import { getValue, setValue } from '@utils/polyfill';
import request from '@utils/polyfill/request';
import { feedbackNote } from '@api/feedback';
import { checkInterval, createMailbox, replyCount, type Operation, type Summary, type Thread } from '@api/feedback-threads';
import { connectFeedback, mailboxKey } from './FeedbackBridge';
import { Icon } from './Art';

export const mailbox = process.env.CRX ? connectFeedback() : createMailbox({
    read: () => getValue(mailboxKey, null),
    write: rows => setValue(mailboxKey, rows),
    post: async (path, body) => (await request.post(path, { body })).json(),
});

const labels = { open: '已收到', processing: '处理中', waiting: '等你回复', resolved: '已解决', rejected: '未采纳' };
const time = (ms: number) => new Date(ms).toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

export function useMailbox(active: boolean) {
    const [items, set] = useState<Summary[]>();
    const [error, warn] = useState(false);
    const latest = useRef(0);
    const refresh = useCallback(async (check = false) => {
        const seq = ++latest.current;
        try {
            const result = await mailbox?.list(check);
            if (seq === latest.current) { set(result); warn(false); }
        } catch { if (seq === latest.current) warn(true); }
    }, []);
    useEffect(() => {
        if (!mailbox || !active) return;
        const check = () => { if (!document.hidden) void refresh(true); };
        check();
        const timer = window.setInterval(check, checkInterval);
        document.addEventListener('visibilitychange', check);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', check);
        };
    }, [active, refresh]);
    return { items, error, refresh, unread: items?.some(item => item.unread) };
}
export type Inbox = ReturnType<typeof useMailbox>;

export function MailboxView({ inbox, back, visible }: { inbox: Inbox; back: () => void; visible: boolean }) {
    const [selected, select] = useState<string>();
    const { refresh, items, error } = inbox;
    useEffect(() => { if (!selected) void refresh(true); }, [selected, refresh]);
    if (selected) return <Conversation id={selected} visible={visible} back={() => select(undefined)} refresh={refresh}/>;
    return <div className="mail9">
        <div className="mailTools">
            <button onClick={back}><Icon name="back" size={15}/>关于与通知</button>
            <span className="small">仅限本次安装</span>
        </div>
        {!mailbox ? <p className="small">当前安装只能提交反馈，暂时无法查看回复。</p> :
            error ? <p className="attention" role="alert">无法读取本机反馈。<button className="soft" onClick={() => refresh()}>重试</button></p> :
            !items ? <p role="status">正在读取…</p> :
            !items.length ? <p className="small">还没有可跟进的反馈。旧版服务收到的反馈无法追问。</p> :
            items.map(item => <button key={item.id} className="mailRow" onClick={() => select(item.id)}>
                <span className="mailMeta">{item.unread && <i className="mailDot" aria-label="有新回复"/>}
                    {labels[item.state]}<time>{time(item.updated)}</time></span>
                <span className="mailTitle">{item.title}</span>
            </button>)}
    </div>;
}

function Conversation({ id, back, refresh, visible }: {
    id: string; back: () => void; refresh: Inbox['refresh']; visible: boolean;
}) {
    const [thread, show] = useState<Thread>();
    const [note, edit] = useState('');
    const [warning, warn] = useState('');
    const [busy, working] = useState(false);
    const pending = useRef<Exclude<Operation, {op:'read'}>>();
    const sending = useRef(false);
    const log = useRef<HTMLDivElement>(null);
    const run = useCallback(async (op: Operation['op'], text = '') => {
        if (sending.current || !mailbox) return;
        sending.current = true;
        working(true); warn('');
        try {
            let action: Operation = { id, op: 'read' };
            if (op !== 'read') {
                let note = '';
                if (op === 'message') {
                    try { note = feedbackNote(text); }
                    catch (err) { warn((err as Error).message); return; }
                }
                if (pending.current?.op !== op || (pending.current.op === 'message' && pending.current.note !== note)) {
                    const request_id = crypto.randomUUID();
                    pending.current = op === 'message' ? { id, op, request_id, note } : { id, op, request_id };
                }
                action = pending.current;
            }
            const result = await mailbox.thread(action);
            show(result);
            if (op !== 'read') { pending.current = undefined; edit(''); }
        } catch (err) {
            const status = (err as any)?.status;
            warn(status === 429 ? '操作太频繁，请稍后再试。' :
                status === 404 || status === 403 ? '暂时无法查看这条反馈，请检查是否使用了原来的安装。' :
                op === 'read' ? '暂时无法读取对话，请稍后刷新。' :
                status === 400 || status === 422 ? '请检查内容，移除个人信息和链接。' :
                '未收到回执，请先刷新查看结果，避免重复发送。');
        } finally { sending.current = false; working(false); }
    }, [id]);
    useEffect(() => { void run('read'); }, [run]);
    useEffect(() => {
        if (!thread || !visible || !mailbox) return;
        const mark = () => {
            if (document.hidden) return;
            if (log.current) log.current.scrollTop = log.current.scrollHeight;
            void mailbox!.seen(id, replyCount(thread)).then(() => refresh()).catch(() => {});
        };
        mark();
        document.addEventListener('visibilitychange', mark);
        return () => document.removeEventListener('visibilitychange', mark);
    }, [id, thread, visible, refresh]);
    const closed = thread && ['resolved', 'rejected'].includes(thread.state);
    return <div className="mail9">
        <div className="mailTools">
            <button onClick={back}><Icon name="back" size={15}/>全部反馈</button>
            {thread && <span className="small">{labels[thread.state]}</span>}
            <button disabled={busy} onClick={() => run('read')}><Icon name="loop" size={15}/>刷新</button>
        </div>
        {busy && !thread && <p role="status">正在读取对话…</p>}
        {thread && <div className="mailLog" ref={log} role="log" aria-label="反馈对话" tabIndex={0}>
            {thread.messages.map((message, i) => <div className="letter" data-role={message.role} key={i}>
                <div className="mailMeta">{message.role === 'maintainer' ? '维护者' : '我'}<time>{time(message.created)}</time></div>
                <p>{message.note}</p>
            </div>)}
        </div>}
        {warning && <p className="attention" role="alert">{warning}</p>}
        {thread && !closed && <>
            <label>补充说明或追问<textarea value={note} rows={2} maxLength={2000} disabled={busy}
                placeholder="请勿填写账号、密码或联系方式" onChange={e => { edit(e.target.value); warn(''); }}/></label>
            <div className="actions">
                <button className="btn" disabled={busy || !!note.trim()} onClick={() => run('confirm')}>确认解决</button>
                <button className="primary move" disabled={busy || !note.trim()} onClick={() => run('message', note)}>发送追问</button>
            </div>
        </>}
    </div>;
}
