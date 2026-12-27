import { SectionSetting } from "@utils/setting";

export interface IWELearnExerciseSettings {
    showReference: boolean;
    autoSolve: boolean;
    solveInterval: number;
    backendAnswers: boolean;
}

export const WELearnExerciseSettings: SectionSetting<IWELearnExerciseSettings>[] = [
    {
        title: "练习",
        settings: [
            {
                id: 'backendAnswers', name: 'AI 补答', default: false, valueType: 'boolean',
                description: '题库没有答案时，由 DeepSeek 根据题目和相关材料提供参考答案。请先在「题库访问」填写助手访问令牌。',
            },
            {
                id: "showReference",
                name: "显示参考",
                default: true,
                valueType: "boolean",
                description: "显示视听说课程的听力和口语参考。",
            },
            {
                id: "autoSolve",
                name: "自动答题",
                default: false,
                valueType: "boolean",
                description: "",
            },
            {
                id: "solveInterval",
                name: "答题间隔",
                default: 1000,
                valueType: "number",
                description: "每道题之间等待的毫秒数。",
            },
        ],
    },
];
