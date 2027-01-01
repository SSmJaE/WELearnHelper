type Page = Pick<Location, "hostname" | "pathname" | "search" | "protocol">;
const wetest = "wetest.sflep.com";

export function isDesktopTest({ hostname, pathname }: Page) {
    return (hostname.endsWith(".sflep.com") && pathname.startsWith("/test/")) ||
        (hostname === wetest && (pathname === "/Test" || pathname.startsWith("/Test/")));
}

export function isAssistantPage(page: Page) {
    const { hostname, pathname, protocol, search } = page;
    return isDesktopTest(page) ||
        (hostname.endsWith(".sflep.com") && pathname === "/student/course_info.aspx" && !!search) ||
        hostname === "centercourseware.sflep.com" ||
        (hostname === "appcourse.sflep.com" && protocol === "https:");
}

export type WeTestPage = "classList" | "onlineList" | "info" | "review";

// The student application reuses the same path for taking and reviewing a test.
// A view name determines the panel label only. It never grants access to a paper.
export function weTestPage({ hostname, pathname, search }: Page): WeTestPage | undefined {
    if (hostname !== wetest) return;
    switch (pathname.replace(/\/$/, "")) {
        case "/teacher/studentClassTest/testIndex": return "classList";
        case "/student/onlinetest/testlist": return "onlineList";
        case "/student/onlinetest/testinfo": return "info";
        case "/student/welearnClassTest/test": {
            const actions = new URLSearchParams(search).getAll("action");
            if (actions.length === 1 && actions[0] === "markOrViewTest") return "review";
        }
    }
}

// Observe the router without replacing the site's history methods. Older browsers
// need a fallback for pushState/replaceState, which don't dispatch popstate.
export function watchWeTest(win: Window & { navigation?: EventTarget }, render: (view?: WeTestPage) => void) {
    let current: WeTestPage | undefined;
    let timer: number | undefined;
    const sync = () => {
        const next = weTestPage(win.location);
        if (next === current) return;
        current = next;
        render(next);
    };
    const start = () => {
        if (!win.navigation && timer === undefined) timer = win.setInterval(sync, 500);
        sync();
    };
    win.navigation?.addEventListener("currententrychange", sync);
    win.addEventListener("popstate", sync);
    win.addEventListener("pageshow", start);
    win.addEventListener("pagehide", () => {
        if (timer !== undefined) win.clearInterval(timer);
        timer = undefined;
    });
    start();
}
