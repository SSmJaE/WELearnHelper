import { SectionSetting } from "@utils/setting";

export interface IWELearnExerciseSettings {
    showReference: boolean;
    autoSolve: boolean;
    solveInterval: number;
    autoCourseRun: boolean;
    courseRunMaxPages: number;
    courseRunSkipMobile: boolean;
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
                id: 'autoCourseRun',
                name: '连续练习',
                default: false,
                valueType: 'boolean',
                description: '开启后自动答题并翻页。答不出的题会跳过，没答完的页面留在待办里。',
            },
            {
                id: 'courseRunSkipMobile',
                name: '跳过手机专用页',
                default: false,
                valueType: 'boolean',
                description: '遇到需要在手机上完成的页面，记为待完成，继续下一页。',
            },
            {
                id: 'courseRunMaxPages',
                name: '连续处理页数',
                default: 10,
                valueType: 'number',
                description: '每轮最多处理多少页，可填 1 到 200。',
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
