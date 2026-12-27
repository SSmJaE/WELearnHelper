import { SectionSetting } from "@/src/utils/setting";

export interface IWELearnTimeSettings {
    autoRefresh: boolean;
    loopRefresh: boolean;
    randomRefresh: boolean;
    refreshIntervalMin: number;
    refreshIntervalMax: number;
}

export const WELearnTimeSettings: SectionSetting<IWELearnTimeSettings>[] = [
    {
        title: "时长相关",
        settings: [
            {
                id: "autoRefresh",
                name: "自动挂机",
                // type: "switch",
                default: false,
                valueType: "boolean",
                description: "定时切换下一页；答题时等待，不代表平台已记录学习时长",
            },
            {
                id: "loopRefresh",
                name: "循环挂机",
                // type: "switch",
                default: false,
                valueType: "boolean",
                description: "到达最后一页后，是否通过课程原有入口返回第一页",
            },
            {
                id: "randomRefresh",
                name: "随机延时",
                // type: "switch",
                default: false,
                valueType: "boolean",
                description: "关闭将以上限为切换时长，开启将取上下限区间内随机时长",
            },
            {
                id: "refreshIntervalMin",
                name: "切换下限",
                default: 5,
                valueType: "number",
                description: "单位分钟；随机下限必须大于0且不超过上限",
            },
            {
                id: "refreshIntervalMax",
                name: "切换上限",
                default: 10,
                valueType: "number",
                description: "单位分钟",
            },
        ],
    },
];
