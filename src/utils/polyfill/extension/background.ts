import metadata from '@/metadata.json';
import { publicExtensionVersion, sendExtensionReport } from '@src/api/telemetry-transport';
import { credentialHeaders, isBackendRequest, isFeedbackPost, isPracticePost, quotaHeaders } from '@src/api/backend-policy';
const api = (process.env.WELEARN_API_SERVER || metadata.apiServer).replace(/\/$/, '');
const secretKey = `backendToken:${api}`;

async function handle(message: any, sender: chrome.runtime.MessageSender) {
    if (sender.id !== chrome.runtime.id || !message || typeof message !== 'object') throw new Error('Unknown sender');
    if (process.env.WELEARN_TELEMETRY === '1' && message.type === 'welearnMetrics')
        return sendExtensionReport(message, sender);
    if (message.type === 'backendConfig' && sender.url?.startsWith(chrome.runtime.getURL(''))) return { api, secretKey };
    if (message.type === 'openOptions') { await chrome.runtime.openOptionsPage(); return { opened: true }; }
    if (message.type !== 'request' || message.sessionSource !== 'content' || message.sessionTarget !== 'background') throw new Error('Unsupported request');
    const { url, init } = message.payload || {};
    const target = new URL(url), headers = new Headers(init?.headers || {});
    headers.delete('Authorization'); headers.delete('Cookie'); headers.delete('X-WELearn-Install');
    if (!['http:','https:'].includes(target.protocol) || target.username || target.password) throw new Error('Unsupported URL');
    if (isBackendRequest(url, api, process.env.COMPILE_PLATFORM)) {
        if (/\/v2\/(admin|payments|telemetry)(\/|$)/.test(decodeURIComponent(target.pathname))) throw new Error('Management endpoints are unavailable from course pages');
        const prefix = new URL(api).pathname.replace(/\/$/, '') + '/' + process.env.COMPILE_PLATFORM;
        const route = target.pathname.slice(prefix.length);
        if (process.env.WELEARN_TELEMETRY === '1' && route === '/version/' && init?.method === 'POST' &&
            !target.search && !target.hash && typeof init.body === 'string' && init.body.length <= 160) {
            const body = JSON.parse(init.body);
            if (body?.content_schema === 1 && body.version === metadata.projects.welearn.version) {
                const data = await publicExtensionVersion();
                if (data) return { text: JSON.stringify(data), ok: true, status: 200 };
            }
        }
        if (!isFeedbackPost(route, init?.method) && !isPracticePost(route, init?.method)) {
            const stored = await chrome.storage.local.get(secretKey);
            if (stored[secretKey]) headers.set('Authorization', credentialHeaders('/request', stored[secretKey], api).Authorization);
            else if (process.env.WELEARN_DEV_TOKEN) headers.set('Authorization', 'Bearer ' + process.env.WELEARN_DEV_TOKEN);
        }
        if (!headers.has('Authorization')) {
            const quota = await quotaHeaders(route, init?.method, api,
                async key => (await chrome.storage.local.get(key))[key],
                (key, value) => chrome.storage.local.set({ [key]: value }));
            for (const [name, value] of Object.entries(quota)) headers.set(name, value);
        }
    }
    const response = await fetch(url, { method: init?.method || 'GET', headers, body: init?.body, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
    return { text: await response.text(), ok: response.ok, status: response.status };
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const wrap = (payload: unknown) => message?.type === 'request' ? { extensionName: message.extensionName, sessionId: message.sessionId, sessionSource: 'background', sessionTarget: 'content', type: 'request', payload } : payload;
    void handle(message, sender).then(result => sendResponse(wrap(result))).catch(() => sendResponse(wrap({ text: '{"error":{"message":"扩展后端请求失败"}}', ok: false })));
    return true;
});
