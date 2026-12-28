import { activeFrame, directory, exercise } from './read';
import { exerciseRoute, hostCourse } from './policy';
import { fingerprint, sender } from './send';

declare const __LOCAL_CATALOG_BASE__: string;

function worker() {
    const send = sender(__LOCAL_CATALOG_BASE__);
    chrome.runtime.onMessage.addListener((message, source, reply) => {
        const tab = source.tab?.id;
        if (source.id !== chrome.runtime.id || tab === undefined || !source.url) return;
        const url = new URL(source.url);
        async function handle() {
            if (source.frameId === 0 && hostCourse(url) && message.kind === 'directory') {
                const { course_id, nodes, title } = message.data;
                if (course_id !== hostCourse(url)) return;
                for (let i = 0; i < nodes.length; i += 200)
                    await send({ course_id, title, nodes: nodes.slice(i, i + 200) });
            } else if (source.frameId && exerciseRoute(url) && (message.kind === 'check' || message.kind === 'exercise')) {
                const hash = await fingerprint(url.href);
                if (message.hash !== hash) return;
                if (message.kind === 'check') {
                    const host = await chrome.tabs.sendMessage(tab!, 'active', { frameId: 0 });
                    return host?.hash === hash;
                }
                const { template, questions } = message.data;
                if (template !== exerciseRoute(url)) return;
                for (let i = 0; i < questions.length; i += 100) {
                    const host = await chrome.tabs.sendMessage(tab!, 'active', { frameId: 0 });
                    if (!host || host.hash !== hash) return;
                    const { course_id, node } = host;
                    await send({ course_id, page: { id: node, node, template, questions: questions.slice(i, i + 100) } });
                }
            }
        }
        void handle().then(result => reply(result === true), () => reply(false));
        return true;
    });
}

function observe() {
    const root = window === window.top;
    const url = new URL(location.href);
    if (root ? !hostCourse(url) : window.parent !== window.top || !exerciseRoute(url)) return;
    if (root) chrome.runtime.onMessage.addListener((message, source, reply) => {
        if (source.id !== chrome.runtime.id || message !== 'active') return;
        const active = activeFrame(document, new URL(location.href));
        if (!active) return;
        const { course_id, node, frame } = active;
        void fingerprint(frame.href).then(hash => reply({ course_id, node, hash }));
        return true;
    });
    async function scan() {
        const here = new URL(location.href);
        if (root) {
            const data = directory(document, here);
            if (data) await chrome.runtime.sendMessage({ kind: 'directory', data });
        } else {
            const hash = await fingerprint(here.href);
            if (!await chrome.runtime.sendMessage({ kind: 'check', hash })) return;
            if (location.href !== here.href) return;
            const data = exercise(document, here);
            if (data) await chrome.runtime.sendMessage({ kind: 'exercise', data, hash });
        }
    }
    let timer = 0;
    function schedule() {
        clearTimeout(timer);
        timer = window.setTimeout(() => void scan().catch(() => {}), 500);
    }
    const observer = new MutationObserver(schedule);
    observer.observe(document, { childList: true, subtree: true });
    document.addEventListener('visibilitychange', schedule);
    window.addEventListener('pagehide', () => {
        observer.disconnect();
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', schedule);
    }, { once: true });
    schedule();
}

if (typeof document === 'undefined') worker();
else observe();
