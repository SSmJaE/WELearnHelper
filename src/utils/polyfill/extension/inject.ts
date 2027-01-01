import isEqual from "lodash/isEqual";
import { bindFeedback } from "@src/views/V9/FeedbackBridge";
import { queueEvents, randomId } from '@src/api/telemetry-events';

import { ExtensionMessageCallback, ExtensionMessageType, IExtensionMessage } from "./types";

function injectJs(source: string) {
    const parent = document;

    const scriptElement = parent.createElement("script");
    scriptElement.setAttribute("type", "text/javascript");
    scriptElement.src = source;
    scriptElement.className = "injected-js";

    // The executing bundle supplies a detached node once. No window message,
    // URL, request options, installation or session ID cross this boundary.
    if (process.env.WELEARN_TELEMETRY === '1') {
        const connect = (event: Event) => {
            if (document.currentScript !== scriptElement || !(event instanceof MouseEvent)) return;
            const port = event.relatedTarget;
            if (!(port instanceof HTMLElement) || port.isConnected || port.ownerDocument !== document) return;
            scriptElement.removeEventListener('welearn-connect', connect);
            let session: string;
            const offer = queueEvents(async events => {
                session ||= randomId();
                await chrome.runtime.sendMessage({ type: 'welearnMetrics', session, events });
            });
            port.addEventListener('welearn-event', e => {
                if (!(e instanceof CustomEvent) || typeof e.detail !== 'string' || e.detail.length > 160) return;
                try { offer(JSON.parse(e.detail)); } catch { /* ignore malformed observations */ }
            });
        };
        scriptElement.addEventListener('welearn-connect', connect);
        scriptElement.addEventListener('load', () => scriptElement.removeEventListener('welearn-connect', connect), { once: true });
    }

    if (process.env.COMPILE_PLATFORM === 'welearn') bindFeedback(scriptElement);
    parent.documentElement.appendChild(scriptElement);

    return scriptElement;
}

// Only the extension content-world entry can load the page-world bundle.
// This module is also imported by userscript/page code, where runtime is absent.
if (process.env.CRX && typeof chrome !== 'undefined' && chrome.runtime?.id) {
    injectJs(chrome.runtime.getURL("index.js"));
}

const EXTENSION_NAME = "eocs-helper";

/**
 * 只有background可以跨域，所以需要通过background来转发跨域请求
 * 只有content可以和background通信，所以需要通过content来转发请求给background
 * content可以调用chrome.runtime.sendMessage，有callback参数，可以直接返回background的响应
 * inject不能调用chrome.runtime.sendMessage，只能用window.postMessage，没有callback参数，
 * 所以要自己实现一套事件监听，通过sessionId来区分不同的请求
 */
const sessions = new Map<string, ExtensionMessageCallback>();

export async function injectToContent<T = any>(
    type: ExtensionMessageType,
    payload: any,
    callback: ExtensionMessageCallback<T> = async () => {},
) {
    // 只能发送jsonable的数据，Promise不行
    // 如果无法序列化，让其直接在inject中报错，方便调试
    const jsonablePayload = JSON.parse(JSON.stringify(payload));

    // const isEqual = (await import("lodash/isEqual")).default;

    if (!isEqual(jsonablePayload, payload)) {
        throw new Error("payload is not jsonable");
    }

    const sessionId = String(Math.random());

    const messageToContent: IExtensionMessage = {
        extensionName: EXTENSION_NAME,
        sessionId,
        sessionSource: "inject",
        sessionTarget: "content",
        type,
        payload,
    };

    window.postMessage(JSON.parse(JSON.stringify(messageToContent)), "*");

    sessions.set(sessionId, callback);
}

async function fromContentToInject(messageEvent: MessageEvent<IExtensionMessage>) {
    const message = messageEvent.data;

    if (messageEvent.source !== window || !message || message.extensionName !== EXTENSION_NAME) {
        return;
    }

    if (!(message.sessionSource === "content" && message.sessionTarget === "inject")) {
        return;
    }

    const callback = sessions.get(message.sessionId);
    try {
        callback && (await callback(message));
    } catch (error) {
        console.error(error);
    } finally {
        sessions.delete(message.sessionId);
    }
}

window.addEventListener("message", fromContentToInject, false);
