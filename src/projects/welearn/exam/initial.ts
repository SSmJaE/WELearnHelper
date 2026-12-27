import { store } from "@/src/store";
import { sleep } from "@/src/utils";
import logger from "@/src/utils/logger";

import { getAnswers, isFinished } from "./parser";
import { hackPlaySound } from "./utils";

// 确保页面已经加载完成，扩展有可能先于页面加载完成
// ~onLoad不一定靠谱，因为页面上本身也会执行js，这就有了额外的延迟~
// https://welearn.sflep.com/test/Test.aspx 返回的页面中，直接就可以获取到#aSubmit，所以onLoad很靠谱
// 手机上(页面加载过慢)，onLoad也不靠谱，还是手动判断一下好了
let isPageReady = false;
let elapsedTime = 0;
const MAX_WAIT_TIME = 10000;

function checkPageReady() {
    const element = document.querySelector("#spTimer");
    if (element) {
        isPageReady = true;
    }
}

async function watcher() {
    while (elapsedTime < MAX_WAIT_TIME) {
        // 哪怕一直没有判断成功，过了MAX_WAIT_TIME也会退出
        if (isPageReady) {
            break;
        }

        await sleep(200);
        elapsedTime += 200;
        checkPageReady();
    }

    logger.debug(`页面加载完成，耗时${elapsedTime}ms`);

    notify();
}

function notify() {
    logger.debug("页面加载完成，开始检测完成情况");

    const finished = isFinished();

    const recordId = `${Math.random()}`;

    logger.info({
        id: recordId,
        content: finished ? '可以上传本页答案。' : '可以查询本页答案。',
        extra: undefined,
        action: [
            {
                children: `${finished ? "上传" : "查询"}答案`,
                disabled: 5000,
                onClick() {
                    getAnswers();
                },
            },
        ],
    });

    // The browser extension has no userscript globals, including on upgraded profiles.
    if (!process.env.CRX && typeof unsafeWindow !== "undefined" && store.userSettings.infiniteListening) {
        hackPlaySound();
        logger.debug("已开启无限听力");
    }
}

if (location.href.includes(".sflep.com/test/") || location.href.includes("wetest.sflep.com/Test")) {
    // iife不允许顶层await
    (async () => {
        await watcher();
    })();
}
