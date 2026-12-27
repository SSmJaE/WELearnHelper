import { WELearnAPI } from "@api/welearn";
import { CONSTANT } from "@src/store";
import { store } from "@store";
import { sleep } from "@utils";
import logger, { IDynamicButton } from "@utils/logger";
import { createExamBindings, captureExamQuery, overlays } from './bindings';

/** 判断当前页面是否是详情/解析页面，或是答题页面 */
export function isFinished() {
    return !document.querySelector('#spSubmit') && Array.from(document.querySelectorAll('[class*="answers_"] strong'))
        .some(label => !label.closest(overlays) && /^\s*(?:参考|正确)?答案\s*[:：]\s*$/.test(label.textContent || ''));
}

function getTaskId() {
    // https://welearn.sflep.com/test/schooltest.aspx?schooltestid=1330
    let isSchoolTest = false;
    let taskId: string | null = null;

    try {
        if (location.href.includes("schooltest")) {
            isSchoolTest = true;
            taskId = /schooltestid=(\d*)/.exec(location.href)![1];
        } else {
            taskId = /testId=(\d*)/.exec(location.href)![1];
        }
    } catch {
        logger.debug("testId获取失败");
    }

    return {
        isSchoolTest,
        taskId,
    };
}

function getPartIndex() {
    let index: number | undefined = undefined;

    for (const [index, element] of document.querySelectorAll("#ulParts > li").entries()) {
        if (element.classList.contains("active")) {
            return index + 1;
        }
    }

    return index;
}

/** 获取真实题号 */
function getQuestionIndex(questionItemDiv: HTMLElement) {
    const indexOfQuestions: string[] = [];

    for (const element of questionItemDiv.querySelectorAll('span[id^="question_"]')) {
        // 有些题型，test number可能不存在，比如小猫钓鱼
        // id一定存在
        const index = /question_(\d*)/.exec(<string>element.id)![1];
        indexOfQuestions.push(index);
    }

    return indexOfQuestions;
}

async function querySingleQuestion(questionItemDiv: HTMLElement, signal: AbortSignal, notices: Set<string>) {
    const domString = questionItemDiv.outerHTML;
    const page = location.href;
    const unchanged = captureExamQuery(questionItemDiv);
    const current = () => {
        if (signal.aborted || location.href !== page || !questionItemDiv.isConnected)
            throw new Error('题目页面已变化，本次查询已取消');
        unchanged();
    };
    current();
    const questionWithAnswers = await WELearnAPI.queryByDomString(domString, { allowAI: store.userSettings.backendAnswers === true, signal });
    current();

    const bindings = createExamBindings(questionItemDiv, questionWithAnswers);
    for (const [index, questionWithAnswer] of questionWithAnswers.entries()) {
        current();
        const questionIndex = getQuestionIndex(questionItemDiv)[index];
        const questionIndexString = questionIndex ? questionIndex.padStart(2, '0') : '';

        const isListening = !!questionItemDiv.querySelector('a[href^="javascript:PlaySound"]');

        const replayButton: IDynamicButton = {
            children: "播放音频",
            onClick: () => {
                const mainAudio = <HTMLElement>questionItemDiv.querySelector('a[id*="btnPlay"]');
                const questionId = /btnPlay_(.*)/.exec(mainAudio.id)![1];

                let mainAudioFile: string | null = null;
                const match = /"(.*?.mp3)"/.exec(<string>mainAudio.getAttribute("href"));
                if (match) {
                    mainAudioFile = match[1];
                } else {
                    mainAudioFile = mainAudio.getAttribute("data-soundsrc");
                }

                logger.debug(mainAudioFile, questionId);

                PlaySound(mainAudioFile, questionId);
            },
        };

        logger.question({
            content: {
                order: `${questionIndexString}`,
                info: {
                    content: questionWithAnswer.answer_text
                        ? questionWithAnswer.answer_source === 'client_reference_corroborated' ? '多人提供' : questionWithAnswer.answer_source === 'reference_remapped' ? '按选项匹配' : "题库参考"
                        : questionWithAnswer.answer_text_gpt
                        ? "AI 参考"
                        : "无答案",
                },
                answerText:
                    questionWithAnswer.answer_text ||
                    questionWithAnswer.answer_text_gpt ||
                    "尚未收录答案",
                raw: {
                    element: questionItemDiv,
                },
                solve: bindings[index],
                feedback: questionWithAnswer.key && /^[a-f0-9]{64}$/.test(questionWithAnswer.key) ? { key:questionWithAnswer.key, version:questionWithAnswer.answer_version, source:questionWithAnswer.answer_source } : undefined,
            },
            action: isListening ? [replayButton] : undefined,
        });

        const error = questionWithAnswer.ai_error || '';
        const notice = questionWithAnswer.answer_source === 'conflict'
            ? '本题参考答案存在冲突，需核对后使用。'
            : /AI 补答次数已用完|题库访问/.test(error) && !/[<>]/.test(error) ? error : '';
        if (notice && !notices.has(notice)) {
            notices.add(notice);
            logger.info({ content: notice });
        }

        await sleep(CONSTANT.QUERY_INTERVAL);
    }
}

let activeQuery: AbortController | undefined;
export async function getAnswers() {
    if (activeQuery) return;
    const controller = activeQuery = new AbortController();
    const cancel = () => controller.abort();
    window.addEventListener('pagehide', cancel, { once: true });
    try { await getCurrentAnswers(controller.signal); }
    finally { window.removeEventListener('pagehide', cancel); if (activeQuery === controller) activeQuery = undefined; }
}

async function getCurrentAnswers(signal: AbortSignal) {
    // 在不同的Part间，保留查询按钮
    // 不管是测试页面还是解析页面，都会有按钮
    store.clearLogs(1);

    const { isSchoolTest, taskId } = getTaskId();

    if (isFinished()) {
        try {
            const domString = document.querySelector(".tab-content")!.outerHTML;
            const questionItemDivNodes = document.querySelectorAll<HTMLElement>(".itemDiv");

            const html_string = document.head.innerHTML;

            const tt_id = /ttid\s*:\s*(-?\d*)/.exec(html_string);
            const sheet_id = /sheetid\s*:\s*(-?\d*)/.exec(html_string);
            const stt_id = /sttid\s*:\s*(-?\d*)/.exec(html_string);

            await WELearnAPI.collectAll({
                dom_string: domString,
                typical: !!questionItemDivNodes.length,
                is_school_test: isSchoolTest,
                part_index: getPartIndex() || null,
                task_id: taskId,
                tt_id: tt_id ? tt_id[1] : null,
                sheet_id: sheet_id ? sheet_id[1] : null,
                stt_id: stt_id ? stt_id[1] : null,
            });
        } catch (e) {
            logger.debug(e);
        }
    } else {
        const notices = new Set<string>();
        for (const questionItemDiv of document.querySelectorAll<HTMLElement>(".itemDiv")) {
            if (signal.aborted || !questionItemDiv.isConnected) break;
            try {
                await querySingleQuestion(questionItemDiv, signal, notices);
            } catch (error) {
                logger.debug(error);
            }
        }

        if (!signal.aborted && document.querySelectorAll('#ulParts > li').length > 1)
            logger.info({ content: '换到下一部分后，请再点一次「查询答案」。' });
    }
}
