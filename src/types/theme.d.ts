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
            GPT: string;
            标答: string;
            参考: string;
            无答案: string;
        };
    }
}
