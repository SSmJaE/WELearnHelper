import { SectionSetting } from "@utils/setting";

export interface IWELearnExamSettings {
    infiniteListening: boolean;
}

export const WELearnExamSettings: SectionSetting<IWELearnExamSettings>[] = process.env.CRX ? [] : [
    {
        title: "测试",
        settings: [
            {
                id: "infiniteListening",
                name: "重复播放听力",
                default: false,
                valueType: "boolean",
                description: "适用于允许重听的测试。",
            },
        ],
    },
];
