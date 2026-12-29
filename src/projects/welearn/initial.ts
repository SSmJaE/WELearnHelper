// 在此处注册(直接调用)各个插件中，app初始化时要执行的函数
import "./exam/initial";
import "./exercise/initial";
import "./time/initial";

import { WELearnAPI } from "@/src/api/welearn";
import { refreshDue } from "@/src/api/client-content";

/** Install once per mounted assistant. Dormant tabs catch up only when visible again. */
export function startVersionUpdates() {
    let timer = 0, busy = false, retryAt = 0;
    const refresh = async () => {
        window.clearTimeout(timer);
        if (document.hidden || busy) return;
        if (Date.now() >= Math.max(retryAt, refreshDue())) {
            busy = true;
            try {
                await WELearnAPI.checkVersion();
                retryAt = 0;
            } catch {
                retryAt = Date.now() + 5 * 60_000;
            } finally {
                busy = false;
            }
        }
        if (!document.hidden) {
            const wait = Math.max(retryAt, refreshDue()) - Date.now();
            timer = window.setTimeout(refresh, wait > 0 ? wait : 5 * 60_000);
        }
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    void refresh();
}
