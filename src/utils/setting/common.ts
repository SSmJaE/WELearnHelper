import type { SectionSetting } from ".";

export interface ICommonSettings {
    aiReminders: boolean;
    autoScrollDown: boolean;
    enableTyping: boolean;
    effects: "system" | "full" | "simple" | "off";
    breath: boolean;
}

export const commonSettings: SectionSetting<ICommonSettings>[] = [
    {
        title: "用户",
        settings: [
            {
                id: "aiReminders", name: "次数提醒", default: true, valueType: "boolean",
                description: "剩最后 1 次和用完时各提醒一次。",
            },
        ],
    },
    {
        title: "界面",
        settings: [
            {
                id: "effects", name: "动效", default: "system", valueType: "string",
                description: "",
            },
            {
                id: "autoScrollDown", name: "自动跟随最新答案", default: true, valueType: "boolean",
                description: "查询时自动滚动，手动滚动后暂停跟随。",
            },
            {
                id: "enableTyping", name: "逐字显示答案", default: true, valueType: "boolean",
                description: "新查到的答案以打字效果显示。",
            },
            {
                id: "breath", name: "悬浮窗呼吸效果", default: true, valueType: "boolean",
                description: "缩小助手后，图标会随当前状态变化。",
            },
        ],
    },
];
