import { CONSTANT, store } from "@src/store";
import { sleep } from "@utils";
// import {  } from "@src/store/actions";

import logger from "@utils/logger";

import { MANIFEST, DATA_SOLUTION, ET, READING, APP, UNSOLVED } from "./courses";

import { parseEt } from "./et/parser";
import { solveEt } from "./et/solver";

import { parseManifest } from "./manifest/parser";
import { solveManifest } from "./manifest/solver";
import { readManifestResource } from './manifest/resource';
import { parseWordTest } from "./wordTest/parser";
import { vocabularyPracticeAvailable } from './wordTest/automation';

import { parseDataSolution } from "./dataSolution/parser";
import { solveDataSolution } from "./dataSolution/solver";

import { parseReading } from "./reading/parser";
import { WELearnAPI } from "@api/welearn";
import { waitForCourseReady, fillSingleAnswer, hasRecordingTask, inspectUpload, hasAppOnlyExercise } from './automation';
import { acquireActivity } from './activity';

export async function initialCourseCatalog() {
    const catalog = await WELearnAPI.getCourseCatalog();

    // 通过perSession装饰器，无法实现客制化的，请求结束后的响应
    // 比如，不用perSession装饰器的话，可以直接把这段逻辑写在getCourseCatalog这个请求里
    // 但是现在，
    // 1.要将合并catalog的逻辑和网络请求的逻辑分开；
    // 2.perSession装饰器必须要返回值，配合requestErrorHandler装饰器使用
    // 所以想要同时实现这两点的话，需要在此处手动判断catalog的返回值是否有效
    // 不想在此处判断的话，就将此处进行的操作，放在getCourseCatalog中即可

    logger.debug({ catalog });
    if (catalog === undefined) return;

    const { dataSolution, et, manifest, reading, app } = catalog;

    MANIFEST.push(...manifest);
    DATA_SOLUTION.push(...dataSolution);
    ET.push(...et);
    READING.push(...reading);
    APP.push(...app);

    logger.debug({
        MANIFEST,
        DATA_SOLUTION,
        ET,
        READING,
        APP,
    });
}

const PARSER = new DOMParser();

async function queryData(answerUrl: string, signal?: AbortSignal) {
    const response = await fetch(answerUrl, { signal });
    if (!response.ok) throw new Error(`Course resource HTTP ${response.status}`);
    const text = await response.text();

    let htmlDom = PARSER.parseFromString(text, "text/html");
    // if (DEBUG_MODE)
    logger.debug(htmlDom);
    return htmlDom;
}

export interface Answer {
    text: string;
    type: string;
    element: HTMLElement;
    index: number;
    [prop: string]: any;
}

function outputAnswers(answers: Answer[], page: string, kind?: 'ET' | 'DATA_SOLUTION' | 'MANIFEST', filled: Answer[] = []) {
    let bufferTag = "";
    for (const answer of answers) {
        if (store.userSettings.autoSolve) {
            // await sleep(store.userSettings.solveInterval);
        }

        logger.question({
            content: {
                order: `${String(answer.index).padStart(2, "0")}`,
                info: {
                    content: answer.answerSource === 'publisher-example' ? '参考' : '标答',
                },
                answerText: answer.text,
                raw: {
                    element: answer.element,
                },
                solve: {
                    couldSolve: !!kind && !!answer.text?.trim() && !answer.unsupported && answer.type !== 'et-reference',
                    hasSolved: filled.includes(answer),
                    solveThis: async (text: string) => {
                        if (!kind) throw new Error('该题型尚未接入单题填入');
                        await fillSingleAnswer({ ...answer, text }, kind, page);
                    },
                },
            },
        });

        const currentTag = answer.element.tagName;
        if (bufferTag !== "" && currentTag !== bufferTag) {
            logger.hr();
            bufferTag = currentTag;
        }

    }
}

export async function determineCourseType(iframeUrl: string, signal?: AbortSignal) {
    const release = acquireActivity();
    try { await determineCurrentCourseType(iframeUrl, signal); }
    finally { release(); }
}

async function determineCurrentCourseType(iframeUrl: string, signal?: AbortSignal) {
    await waitForCourseReady(signal);
    if (location.href !== iframeUrl) return;
    let courseInfo = /com\/(.*?)\//.exec(iframeUrl)![1];
    courseInfo = decodeURI(courseInfo);
    logger.debug(courseInfo);

    let identifier: string | undefined = undefined;
    try {
        identifier = /#(.*)\?/.exec(iframeUrl)![1];
    } catch (error) {}

    let answerUrl = `https://centercourseware.sflep.com/${courseInfo}/data${identifier}.html`;
    let dom: Document;
    let answers: Answer[] = [];

    let kind: 'ET' | 'DATA_SOLUTION' | 'MANIFEST' | undefined;
    let filled: Answer[] = [];
    const current = () => !signal?.aborted && location.href === iframeUrl;

    if (MANIFEST.includes(courseInfo)) {
        //需要查询名单
        dom = await readManifestResource(signal);
        if (!current()) return;

        kind = 'MANIFEST';
        answers = parseManifest(dom);
        if (document.querySelector('div[id^="word"]')) parseWordTest();

        if (store.userSettings.autoSolve) {
            const result = await solveManifest(answers, signal);
            filled = answers.filter(a => !result.unresolved.includes(a));
        }
    } else if (ET.includes(courseInfo) || document.querySelector('et-blank,et-choice,et-tof,et-select,et-matching,et-sort,et-checking')) {
        dom = await queryData(answerUrl, signal);
        if (!current()) return;

        kind = 'ET';
        answers = parseEt(dom);
        if (store.userSettings.autoSolve) {
            const result = await solveEt(answers, signal);
            filled = answers.filter(a => a.type !== 'et-reference' && !result.unresolved.includes(a));
        }
    } else if (DATA_SOLUTION.includes(courseInfo) || document.querySelector('[data-solution]') || document.querySelector('.self_assessment')) {
        kind = 'DATA_SOLUTION';
        if (!current()) return;
        answers = parseDataSolution();
        if (store.userSettings.autoSolve) {
            const result = await solveDataSolution(answers, signal);
            filled = answers.filter(a => !result.unresolved.includes(a));
        }
        if (!answers.length) logger.info({ content: hasAppOnlyExercise()
            ? '请在 WE Learn 手机应用中完成这页练习。'
            : document.querySelector('[data-controltype="writing"]')
            ? '本页有写作练习。'
            : "此页面已适配，无答案" });
    } else if (READING.includes(courseInfo)) {
        let answerUrl =
            location.href.split("&")[0].replace("web.html?courseurl=", "data/") + ".xml";
        dom = await queryData(answerUrl, signal);
        if (!current()) return;
        answers = parseReading(dom);
    } else {
        logger.info({ content: vocabularyPracticeAvailable()
            ? '本页有词汇练习。'
            : hasRecordingTask() || inspectUpload()
            ? '本页需要录音或上传作品，请在课程页完成。'
            : '本页未找到可填写的题目。' });
        logger.debug("未处理的课程类型");
        logger.debug(courseInfo);
        logger.debug(identifier);
        // add_to_container("", document.querySelectorAll(".daan"));
        // add_to_container("", document.querySelectorAll(".tianking .tl_daan"));
    }

    logger.debug(answers);

    if (answers.length && current()) {
        outputAnswers(answers, iframeUrl, kind, filled);
    }
}
