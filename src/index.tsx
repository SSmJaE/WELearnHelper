import { startVersionUpdates } from "@src/projects/welearn/initial";
import { initializeExercise } from "@src/projects/welearn/exercise/initial";
import { initializeTime } from "@src/projects/welearn/time/initial";
import { isAssistantPage, watchWeTest, type WeTestPage } from "@src/projects/welearn/pages";
import "@icon-park/react/styles/index.css";

import React from "react";
import { createRoot } from "react-dom/client";

import { store } from "./store";
import { initialUserSettings } from "./utils/setting";
import App from "./views/App";

const EXTENSION_ID = "eocs-helper";

function mount() {
    if (document.getElementById(EXTENSION_ID)) return;
    const container = document.createElement("div");
    container.id = EXTENSION_ID;
    document.body.append(container);
    const root = createRoot(container);
    return {
        render(page?: WeTestPage) {
            root.render(<React.StrictMode><App testPage={page} /></React.StrictMode>);
        },
        remove() {
            root.unmount();
            container.remove();
        },
    };
}

function initializeWeTest() {
    // A second injection in the same document must not install another router listener.
    const doc = document as Document & { eocsWatchingWeTest?: boolean };
    if (doc.eocsWatchingWeTest) return;
    doc.eocsWatchingWeTest = true;
    let panel: ReturnType<typeof mount>;
    watchWeTest(window, page => {
        if (!page) {
            panel?.remove();
            panel = undefined;
            return;
        }
        if (!panel) {
            panel = mount();
            if (!panel) return;
            // Leave the list and review content unobscured until the user opens the assistant.
            store.setVisibility("config", false);
            store.setVisibility("log", false);
            store.setVisibility("floating", true);
        }
        panel.render(page);
    });
}

(async function () {
    await initialUserSettings();
    if (location.hostname === "wetest.sflep.com" && !isAssistantPage(location)) {
        initializeWeTest();
        return;
    }

    // The course host and its frame still use these even when only one has a panel.
    initializeExercise();
    initializeTime();
    if (!isAssistantPage(location)) return;
    const panel = mount();
    if (!panel) return;
    startVersionUpdates();
    panel.render();
})();
