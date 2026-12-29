import { proxy, subscribe, useSnapshot } from "valtio";
import { devtools } from "valtio/utils";

import type { IRecord } from "../utils/logger";
import { getValue, setValue } from "../utils/polyfill";
import { IWELearnSettings, SectionSetting } from "../utils/setting";
import { ICommonSettings } from "../utils/setting/common";

export type SettingsSection = "user" | "practice" | "writing" | "exam" | "time" | "ui";

class Store {
    visibility = {
        log: true,
        config: false,
        floating: false,
    };
    setVisibility(key: keyof typeof this.visibility, value: boolean) {
        this.visibility[key] = value;
    }
    position = {
        floating: {
            x: 0,
            y: 0,
        },
        log: {
            x: 0,
            y: 0,
        },
    };
    setPosition(key: keyof typeof this.position, value: any) {
        this.position[key] = value;
    }

    settingsSection: SettingsSection = "practice";
    settingsSaveFailed = false;

    userSettings = {} as IWELearnSettings & ICommonSettings;
    sectionSettings: SectionSetting<IWELearnSettings & ICommonSettings>[] = [];

    /** 因为subscribe了这个key，如果直接替换(=)，会导致subscribe失效 */
    setUserSettings(userSettings: Partial<IWELearnSettings & ICommonSettings>) {
        // Preserve old profiles that previously had continuous mode on and single-page fill off.
        // Apply both values in the same update so subscribers never persist a conflicting pair.
        if (userSettings?.autoCourseRun === true) userSettings = { ...userSettings, autoSolve: true };
        else if (userSettings?.autoSolve === false) userSettings = { ...userSettings, autoCourseRun: false };
        for (const [key, value] of Object.entries(userSettings || {})) {
            // @ts-ignore
            this.userSettings[key] = value;
        }
    }

    /**
     * 通过集成了所有插件设置的设置中心，设置USER_SETTINGS的默认值
     */
    setDefaultValues() {
        for (const section of this.sectionSettings) {
            for (const generic of section.settings) {
                if (this.userSettings[generic.id] === undefined) {
                    // @ts-ignore
                    this.userSettings[generic.id] = generic.default;
                }
            }
        }
    }

    /** 恢复默认值 */
    resetDefaultValues() {
        for (const section of this.sectionSettings) {
            for (const generic of section.settings) {
                // @ts-ignore
                this.userSettings[generic.id] = generic.default;
            }
        }
    }

    // Live controls are scoped to the open page. Never persist them with user settings.
    queryControl?: { stop: () => void; expected: number };
    logs: IRecord[] = [];
    clearLogs(remain?: number) {
        if (remain) {
            this.logs = this.logs.slice(0, remain);
        } else {
            this.logs = [];
        }
    }
    getRecordById(id: string) {
        return this.logs.find((record) => record.id === id);
    }
    // 不知道是不是因为是proxy，所以这个方法不起作用
    // updateRecord(record: Pick<IRecord, "id"> & Partial<IRecord>) {
    //     const index = this.logs.findIndex((log) => log.id === record.id);
    //     if (index !== -1) {
    //         logger.debug("in updateRecord", record)

    //         this.logs[index] = { ...this.logs[index], ...record };
    //     }
    // }
}

export const store = proxy(new Store());

export const useStore = () => useSnapshot(store);

devtools(store, {
    name: "store",
});

// The host and course frame can both write settings. Hydration is read-only,
// and a timer update must not replace unrelated edits from the other frame.
let pending = Promise.resolve();
export function persistSettings() {
    let unsaved: Partial<typeof store.userSettings> = {};
    return subscribe(store.userSettings, operations => {
        const changes = Object.fromEntries(operations.map(([, [key]]) =>
            [key, store.userSettings[key as keyof typeof store.userSettings]]));
        if ("autoCourseRun" in changes || "autoSolve" in changes) {
            changes.autoCourseRun = store.userSettings.autoCourseRun;
            changes.autoSolve = store.userSettings.autoSolve;
        }
        const fixed = store.userSettings.refreshIntervalFixed;
        pending = pending.then(async () => {
            Object.assign(unsaved, changes);
            const current = await getValue<Partial<typeof store.userSettings> & { shareCourseReferences?: boolean }>("userSettings", {});
            const updated = { ...current, ...unsaved };
            if (updated.refreshIntervalFixed === undefined && "refreshIntervalMax" in unsaved)
                updated.refreshIntervalFixed = fixed;
            delete updated.shareCourseReferences;
            await setValue("userSettings", updated);
            unsaved = {};
            store.settingsSaveFailed = false;
        }).catch(() => { store.settingsSaveFailed = true; });
    });
}

export const CONSTANT = {
    QUERY_INTERVAL: 1000,
    DEBUG_MODE: false,
} as const;
