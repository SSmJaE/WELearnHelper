import { SectionSetting } from "@/src/utils/setting";

export interface IWELearnTimeSettings {
    autoRefresh: boolean;
    loopRefresh: boolean;
    randomRefresh: boolean;
    refreshIntervalFixed: number;
    refreshIntervalMin: number;
    refreshIntervalMax: number;
}

export const WELearnTimeSettings: SectionSetting<IWELearnTimeSettings>[] = [
    {
        title: "翻页",
        settings: [
            {
                id: "autoRefresh",
                name: "定时翻页",
                default: false,
                valueType: "boolean",
                description: "按设定的时间进入下一页，答题期间暂停。",
            },
            {
                id: "loopRefresh",
                name: "循环翻页",
                default: false,
                valueType: "boolean",
                description: "到达最后一页后，返回第一页继续。",
            },
            {
                id: "randomRefresh",
                name: "翻页间隔",
                default: false,
                valueType: "boolean",
                description: "",
            },
            {
                id: "refreshIntervalFixed",
                name: "每隔多少分钟翻页",
                default: 10,
                valueType: "number",
                description: "",
            },
            {
                id: "refreshIntervalMin",
                name: "最短等待时间",
                default: 5,
                valueType: "number",
                description: "",
            },
            {
                id: "refreshIntervalMax",
                name: "最长等待时间",
                default: 10,
                valueType: "number",
                description: "",
            },
        ],
    },
];
