import "@emotion/react";

declare module "@emotion/react" {
    export interface Theme {
        colors: {
            primary: string;
            secondary: string;
            active: string;
            activeSecondary: string;
            error: string;
        };
        answerTypeColorMapping: {
            "AI 参考": string;
            标答: string;
            参考: string;
            题库参考: string;
            多人提供: string;
            按选项匹配: string;
            无答案: string;
        };
    }
}
