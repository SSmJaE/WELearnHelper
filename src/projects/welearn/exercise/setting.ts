import { SectionSetting } from "@utils/setting";

export interface IWELearnExerciseSettings {
    showReference: boolean;
    autoSolve: boolean;
    solveInterval: number;
    autoCourseRun: boolean;
    courseRunMaxPages: number;
    courseRunSkipMobile: boolean;
    backendAnswers: boolean;
    unifiedPractice: boolean;
}

export const WELearnExerciseSettings: SectionSetting<IWELearnExerciseSettings>[] = [
    {
        title: "练习",
        settings: [
            {
                id: 'backendAnswers', name: 'AI 补答', default: true, valueType: 'boolean',
                description: '题库暂无答案时，由 AI 生成参考答案。',
            },
            {
                id: 'unifiedPractice', name: '帮助诊断新课件', default: false, valueType: 'boolean',
                description: '同意在普通练习遇到新结构或解析异常时自动上传脱敏课件快照和控件读回结果，供维护者离线复现。关闭后停止采样，普通解析仍可使用。',
            },
            {
                id: 'autoCourseRun',
                name: '连续练习',
                default: false,
                valueType: 'boolean',
                description: '自动答题、提交并翻页，跳过无法作答的题目。',
            },
            {
                id: 'courseRunSkipMobile',
                name: '跳过需要在手机上完成的练习',
                default: true,
                valueType: 'boolean',
                description: '遇到这类页面时，继续下一页。',
            },
            {
                id: 'courseRunMaxPages',
                name: '每次连续练习的页数',
                default: 10,
                valueType: 'number',
                description: '达到指定页数后停止，可设置为 1 到 200 页。',
            },
            {
                id: "showReference",
                name: "显示听力和口语参考内容",
                default: true,
                valueType: "boolean",
                description: "适用于部分视听说课程。",
            },
            {
                id: "autoSolve",
                name: "自动填入答案",
                default: false,
                valueType: "boolean",
                description: "查到答案后，自动填入对应的题目。",
            },
            {
                id: "solveInterval",
                name: "自动填入间隔",
                default: 1000,
                valueType: "number",
                description: "每填完一道题后等待的时间，单位为毫秒。",
            },
        ],
    },
];
