import metadata from '@/metadata.json';
import { secureBackend } from '@api/backend-policy';
import { createMailbox, type Mailbox } from '@api/feedback-threads';

const api = (process.env.WELEARN_API_SERVER || metadata.apiServer).replace(/\/$/, '');
export const mailboxKey = 'welearn.feedback.v1:' + api + '/' + process.env.COMPILE_PLATFORM;
const connect = 'welearn-mail-connect', ask = 'welearn-mail', answer = 'welearn-mail-result';
const failure = (status?: number) => Object.assign(Error('反馈服务暂不可用'), { status });

// Called from the isolated inject entry before appending its script. The usual
// request/getValue bridge uses window.postMessage and must never carry a key.
export function bindFeedback(script: HTMLScriptElement) {
    function attach(event: Event) {
        if (document.currentScript !== script || !(event instanceof MouseEvent)) return;
        const port = event.relatedTarget;
        if (!(port instanceof HTMLElement) || port.isConnected || port.ownerDocument !== document) return;
        script.removeEventListener(connect, attach);
        const box = createMailbox({
            read: async () => (await chrome.storage.local.get(mailboxKey))[mailboxKey],
            write: rows => chrome.storage.local.set({ [mailboxKey]: rows }),
            async post(path, body) {
                if (!secureBackend(api)) throw failure();
                const response = await chrome.runtime.sendMessage({
                    type: 'request', sessionSource: 'content', sessionTarget: 'background',
                    payload: { url: api + '/' + process.env.COMPILE_PLATFORM + path, init: {
                        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
                    } },
                });
                const { ok, status, text } = response.payload;
                const envelope = JSON.parse(text);
                if (!ok) throw Object.assign(Error(envelope?.error?.message), { status });
                return envelope;
            },
        });
        port.addEventListener(ask, async e => {
            if (!(e instanceof CustomEvent) || typeof e.detail !== 'string' || e.detail.length > 32000) return;
            let request;
            try { request = JSON.parse(e.detail); } catch { return; }
            if (!Number.isSafeInteger(request?.seq) || !Array.isArray(request.args)) return;
            const { seq, method, args } = request;
            const respond = (data: object) => port.dispatchEvent(new CustomEvent(answer, { detail: JSON.stringify({seq, ...data}) }));
            try {
                let value;
                switch (method) {
                    case 'submit': value = await box.submit(args[0]); break;
                    case 'list': value = await box.list(args[0] === true); break;
                    case 'thread': value = await box.thread(args[0]); break;
                    case 'seen': value = await box.seen(args[0], args[1]); break;
                    default: return;
                }
                respond({ ok: true, value });
            } catch (err) {
                const status = (err as any)?.status;
                respond({ ok: false, status: Number.isInteger(status) ? status : undefined });
            }
        });
        port.dispatchEvent(new Event('welearn-mail-ready'));
    }
    script.addEventListener(connect, attach);
    script.addEventListener('load', () => script.removeEventListener(connect, attach), { once: true });
}

// The page receives only public DTOs. Connect synchronously while currentScript
// identifies this bundle. A missing listener leaves one-way feedback available.
export function connectFeedback(): Mailbox | undefined {
    const port = document.createElement('span');
    let ready = false, seq = 0;
    port.addEventListener('welearn-mail-ready', () => { ready = true; }, { once: true });
    document.currentScript?.dispatchEvent(new MouseEvent(connect, { relatedTarget: port }));
    if (!ready) return;
    function call<T>(method: keyof Mailbox, ...args: unknown[]): Promise<T> {
        return new Promise((resolve, reject) => {
            const id = ++seq;
            const finish = () => { clearTimeout(timeout); port.removeEventListener(answer, receive); };
            function receive(event: Event) {
                if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
                let result;
                try { result = JSON.parse(event.detail); } catch { return; }
                if (result?.seq !== id) return;
                finish();
                if (result.ok) resolve(result.value); else reject(failure(result.status));
            }
            const timeout = window.setTimeout(() => { finish(); reject(failure()); }, 35000);
            port.addEventListener(answer, receive);
            port.dispatchEvent(new CustomEvent(ask, { detail: JSON.stringify({ seq: id, method, args }) }));
        });
    }
    return {
        submit: body => call('submit', body),
        list: check => call('list', check),
        thread: action => call('thread', action),
        seen: (id, count) => call('seen', id, count),
    };
}
