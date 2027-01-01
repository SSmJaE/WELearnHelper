import { css, Global, Theme, ThemeProvider } from "@emotion/react";
import type { WeTestPage } from "@src/projects/welearn/pages";

import { ErrorBoundary } from "./components/ErrorBoundary";
import { Assistant } from "./V9";

export const theme: Theme = {
    colors: {
        primary: "rgb(255, 255, 255)", // 60%
        secondary: "rgb(230, 230, 230)", // 30%
        active: "#2196f3", // 10%
        activeSecondary: "rgb(231, 243, 255)",
        error: "rgb(231, 71, 93)",
    },
    answerTypeColorMapping: {
        "AI 参考": "#a95704",
        标答: "limegreen",
        参考: "#3579b8",
        题库参考: "#19724a",
        多人提供: "#3579b8",
        按选项匹配: "#3579b8",
        无答案: "rgb(231, 71, 93)",
    },
};

export default function App({ testPage }: { testPage?: WeTestPage }) {
    return (
        <>
            <Global
                // 某些页面，会修改lineHeight，所以手动重置回来
                styles={css`
                    #eocs-helper {
                        all: initial;
                        position: fixed;
                        top: 0;
                        left: 0;
                        z-index: 2147483600;
                        width: 0;
                        height: 0;
                        isolation: isolate;
                    }
                `}
            ></Global>
            <ThemeProvider theme={theme}>
                <ErrorBoundary>
                    <Assistant testPage={testPage} />
                </ErrorBoundary>
            </ThemeProvider>
        </>
    );
}
