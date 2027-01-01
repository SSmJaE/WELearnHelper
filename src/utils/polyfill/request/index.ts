import implement from "./implement";
import type { CustomRequestInit, CustomRequestMethod } from "./types";

// Preserve request(url) and request.get(url) without compiling strings during page startup.
function request<T = any>(url: string, init: CustomRequestInit = {}) {
    return implement<T>(url, { ...init, method: init.method ?? 'GET' });
}

function withMethod(method: CustomRequestMethod) {
    return <T = any>(url: string, init: CustomRequestInit = {}) => implement<T>(url, { ...init, method });
}

export default Object.assign(request, {
    post: withMethod('POST'),
    delete: withMethod('DELETE'),
    put: withMethod('PUT'),
    patch: withMethod('PATCH'),
    get: withMethod('GET'),
    head: withMethod('HEAD'),
    options: withMethod('OPTIONS'),
});
