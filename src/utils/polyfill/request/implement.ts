import queryString from "query-string";

import metadata from "@/metadata.json";
import { injectToContent } from "@utils/polyfill/extension/inject";

import {
    CustomRequestInit,
    CustomRequestMethod,
    CustomRequestResponse,
    GM_xmlhttpResponse,
    RequestMessagePayload,
} from "./types";
import logger from "../../logger";
import { backendCredentialHeaders } from '@src/api/backend-credential';

/**
 * 如果url以/开头，则自动拼接BASE_URL，比如 /query => [apiServer]/[platform]/xxx
 *
 * 不然，则直接使用url，比如 https://www.baidu.com => https://www.baidu.com
 */
export function getFullUrl(url: string, query: any = {}) {
    for (const [, value] of Object.entries(query)) {
        if (typeof value === "object")
            throw new Error("query params不应为嵌套对象，拍平或者手动序列化子对象");
    }

    return queryString.stringifyUrl({
        url: url.startsWith("/")
            ? `${process.env.WELEARN_API_SERVER || metadata.apiServer}/${process.env.COMPILE_PLATFORM}${url}`
            : url,
        query: query,
    });
}

function responseError(text: string, status?: number): Error {
    const failure = (message: string, aiQuota = false) => Object.assign(new Error(message), { status, aiQuota });
    try {
        const body = JSON.parse(text);
        const message = body?.error?.message;
        switch (message) {
            case 'Authentication required': return failure('请先在「题库访问」填写助手访问令牌。');
            case 'Invalid or expired credential': return failure('访问令牌无效或已过期，请在“题库访问”中更换或清除。');
            case '今日免费 AI 补答额度已用完': return failure('你今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。', true);
            case 'Daily AI request budget reached': return failure('全站今天的 AI 补答次数已用完，未收录答案的题目暂时无法补答。', true);
            case 'AI generation paused': return failure('AI 补答暂时关闭。', true);
            case 'DeepSeek is not configured': return failure('服务端尚未启用 AI 补答。');
        }
        if (typeof message === 'string') return failure(message.slice(0, 500));
    } catch { /* Do not expose arbitrary upstream HTML or raw response bodies. */ }
    return failure(status ? `后端请求失败（HTTP ${status}）` : '后端请求失败');
}

/**对crx sendMessage的封装，以实现一致的fetch风格的request通用接口 */
export async function requestForExtension<T = any>(
    url: string,
    {
        method,
        headers = {},
        query,
        body /* = {} */, // 允许undefined，JSON.stringify(undefined)也不会报错
    }: CustomRequestInit & { method: CustomRequestMethod } = {
        method: "GET",
        headers: {},
        body: undefined,
        query: undefined,
    },
): Promise<CustomRequestResponse<T>> {
    return new Promise((resolve, reject) => {
        Promise.resolve(injectToContent<RequestMessagePayload>(
            "request",
            {
                url: getFullUrl(url, query),
                init: {
                    method,
                    headers: {
                        "Content-Type": "application/json;charset=UTF-8",
                        ...headers,
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                },
            },
            async (extensionMessage) => {
                const {
                    payload: { text, ok, status },
                } = extensionMessage;

                if (ok) {
                    resolve({
                        text: () => new Promise<string>((resolve) => resolve(text)),
                        json: () => new Promise<any>((resolve) => resolve(JSON.parse(text))),
                    });
                } else {
                    reject(responseError(text, status));
                }
            },
        )).catch(reject);
    });
}

// 避免在浏览器环境(非脚本管理器)下报错
// typeof GM_xmlhttpRequest === "function" || function GM_xmlhttpRequest() {};
let hasInitializeXhr = false;
let GM_xmlhttpRequest: any;

async function initializeXhr() {
    if (process.env.CRX) {
        GM_xmlhttpRequest = (options: any) => {
            logger.debug("should not invoke placeholder function GM_xmlhttpRequest");
        };
    } else {
        GM_xmlhttpRequest = await import("$").then((module) => module.GM_xmlhttpRequest);
    }
}

// 不想在requestForUserscript里面再套一层Promise，所以在这里初始化
// 因为并不像setValue和getValue那样一启动app就会调用，这里稍微有点不一致性也没关系
// 可以保证用得上request的时候，已经初始化完毕了
// (async () => {
//     if (!hasInitializeXhr) {
//         await initializeXhr();
//         hasInitializeXhr = true;
//     }
// })();

/**对GM_xmlhttpRequest的封装，以实现一致的fetch风格的request通用接口 */
export async function requestForUserscript<T = any>(
    url: string,
    { method, headers={}, query, body }: CustomRequestInit & { method: CustomRequestMethod } = {
        method: "GET",
        headers: {},
        body: undefined,
        query: undefined,
    },
) {
    if (!hasInitializeXhr) {
        await initializeXhr();
        hasInitializeXhr = true;
    }
    const authentication = await backendCredentialHeaders(url, method);
    const supplied = Object.fromEntries(Object.entries(headers).filter(([key]) =>
        !/^(x-welearn-install|authorization|cookie)$/i.test(key)));
    return new Promise<CustomRequestResponse<T>>((resolve, reject) => {

        // throw new Error("GM_xmlhttpRequest is xxxxxxxxxx");

        GM_xmlhttpRequest({
            url: getFullUrl(url, query),
            method: method as any,
            // GM_xmlhttpRequest需要手动设置Content-Type，不然默认是text/plain，后端无法识别
            headers: {
                "Content-Type": "application/json;charset=UTF-8",
                ...supplied,
                ...authentication,
            },
            ...(Object.keys(authentication).length ? { anonymous: true, redirect: 'error' } : {}),
            data: typeof body === "object" ? JSON.stringify(body) : body,
            timeout: 5000,
            responseType: "json",
            // @ts-ignore
            onload(response: GM_xmlhttpResponse) {
                const { status: statusCode } = response;
                if (statusCode >= 200 && statusCode < 300) {
                    resolve({
                        text: () =>
                            new Promise<string>((resolve) => resolve(response.responseText)),
                        json: () => new Promise((resolve) => resolve(response.response as any)),
                    });
                } else {
                    reject(responseError(response.responseText, statusCode));
                }
            },
            // @ts-ignore
            onabort: () => reject(new Error('后端请求已取消')),
            // @ts-ignore
            onerror: () => reject(new Error('无法连接后端服务')),
            // @ts-ignore
            ontimeout: () => reject(new Error('后端请求超时')),
        });
    });
}

export default process.env.CRX ? requestForExtension : requestForUserscript;
