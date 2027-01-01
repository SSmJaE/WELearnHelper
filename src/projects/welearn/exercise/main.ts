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
import { enabled, position, record, cause } from '@api/telemetry';
import { exercisePage, observeAnswers, observeSolved, readback } from './metrics';
import { UNIFIED_BUILD_ENABLED, readUnifiedExercise, reportUnified, type PracticeOverlay } from '@api/unified-practice';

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

let visibleRun: object | undefined;

function outputAnswers(answers: Answer[], page: string, current: () => boolean, kind?: 'ET' | 'DATA_SOLUTION' | 'MANIFEST', filled: Answer[] = []) {
    const scope = position(exercisePage(), 0);
    for (const [index, answer] of answers.entries()) {
        const available = !!answer.text?.trim();
        logger.question({
            content: {
                order: `${String(answer.index).padStart(2, "0")}`,
                phase: available ? undefined : 'missing',
                prompt: answer.manifestContext,
                info: {
                    content: !available ? '无答案' : answer.answerSource === 'publisher-example' ? '参考' : '标答',
                },
                feedback: { source: answer.answerSource },
                answerText: answer.text,
                raw: {
                    element: answer.element,
                },
                solve: {
                    couldSolve: !!kind && !!answer.text?.trim() && !answer.unsupported && answer.type !== 'et-reference',
                    hasSolved: filled.includes(answer),
                    solveThis: async (text: string) => {
                        if (!current() || (answer.element.ownerDocument === document && !answer.element.isConnected))
                            throw new Error('题目页面已切换，请使用当前页面的答案');
                        if (!kind) throw new Error('该题型尚未接入单题填入');
                        const subject = position(scope, index);
                        try {
                            await fillSingleAnswer({ ...answer, text }, kind, page);
                            record(subject, 'fill', 'filled', kind);
                            record(subject, 'bind', 'ok', kind);
                            record(subject, 'readback', readback(answer), kind);
                        } catch (error) {
                            record(subject, 'fill', 'error', kind);
                            throw error;
                        }
                    },
                },
            },
        });

    }
}

export async function determineCourseType(iframeUrl: string, signal?: AbortSignal) {
    const release = acquireActivity();
    const progress: { stage?: 'page' | 'parse' | 'auto' } = { stage: 'page' };
    visibleRun = progress;
    try { await determineCurrentCourseType(iframeUrl, signal, progress); }
    catch (error) {
        if (enabled && progress.stage && !signal?.aborted && location.href === iframeUrl) {
            record(exercisePage(), progress.stage, 'error');
            cause(exercisePage(), error);
        }
        throw error;
    }
    finally { release(); }
}

async function determineCurrentCourseType(iframeUrl: string, signal: AbortSignal | undefined, progress: { stage?: 'page' | 'parse' | 'auto' }) {
    const current = () => visibleRun === progress && !signal?.aborted && location.href === iframeUrl;
    await waitForCourseReady(signal);
    if (!current()) return;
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
    let apply: PracticeOverlay | undefined;

    let kind: 'ET' | 'DATA_SOLUTION' | 'MANIFEST' | undefined;
    let filled: Answer[] = [];
    const scope = exercisePage();
    const parsed = () => {
        if (kind) apply?.(kind,answers);
        progress.stage = undefined;
        if (!enabled || !current()) return;
        observeAnswers(scope, kind || 'unknown', answers);
        answers.forEach((answer, index) => {
            if (answer.type === 'et-reference') return;
            const subject = position(position(scope, 0), index);
            if (!answer.text?.trim()) {
                record(subject, 'match', 'missing', kind);
                record(subject, 'query', 'missing', kind);
            } else if (answer.unsupported || !kind) record(subject, 'query', 'unbound', kind);
        });
    };
    const solved = (result: { filled: number; unresolved: Answer[] }) => {
        progress.stage = undefined;
        if (!enabled || !kind || !current() || !answers.some(a => a.type !== 'et-reference')) return;
        observeSolved(scope, kind, answers, result.unresolved);
        answers.forEach((answer, index) => {
            if (answer.type !== 'et-reference' && !result.unresolved.includes(answer))
                record(position(position(scope, 0), index), 'query', 'bound', kind);
        });
        record(scope, 'auto', result.unresolved.length ? 'partial' : 'filled', kind, result.filled);
    };

    const remote = UNIFIED_BUILD_ENABLED && !hasRecordingTask() && !inspectUpload()
        ? await readUnifiedExercise(signal, overlay=>{apply=overlay}) : undefined;
    if (!current()) return;
    if (remote) {
        ({kind, answers} = remote);
        parsed();
        if (store.userSettings.autoSolve) {
            progress.stage = 'auto';
            const solve = kind === 'ET' ? solveEt : kind === 'MANIFEST' ? solveManifest : solveDataSolution;
            const result = await solve(answers, signal);
            solved(result);
            filled = answers.filter(a => !result.unresolved.includes(a));
            void reportUnified(answers, result.unresolved);
        } else void reportUnified(answers);
    } else if (MANIFEST.includes(courseInfo)) {
        //需要查询名单
        dom = await readManifestResource(signal);
        if (!current()) return;

        kind = 'MANIFEST';
        progress.stage = 'parse';
        answers = parseManifest(dom);
        parsed();
        if (document.querySelector('div[id^="word"]')) parseWordTest();

        if (store.userSettings.autoSolve) {
            progress.stage = 'auto';
            const result = await solveManifest(answers, signal);
            solved(result);
            filled = answers.filter(a => !result.unresolved.includes(a));
        }
    } else if (ET.includes(courseInfo) || document.querySelector('et-blank,et-choice,et-tof,et-select,et-matching,et-sort,et-checking')) {
        dom = await queryData(answerUrl, signal);
        if (!current()) return;

        kind = 'ET';
        progress.stage = 'parse';
        answers = parseEt(dom);
        parsed();
        if (store.userSettings.autoSolve) {
            progress.stage = 'auto';
            const result = await solveEt(answers, signal);
            solved(result);
            filled = answers.filter(a => a.type !== 'et-reference' && !result.unresolved.includes(a));
        }
    } else if (DATA_SOLUTION.includes(courseInfo) || document.querySelector('[data-solution]') || document.querySelector('.self_assessment')) {
        kind = 'DATA_SOLUTION';
        if (!current()) return;
        progress.stage = 'parse';
        answers = parseDataSolution();
        parsed();
        if (store.userSettings.autoSolve) {
            progress.stage = 'auto';
            const result = await solveDataSolution(answers, signal);
            solved(result);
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
        progress.stage = 'parse';
        answers = parseReading(dom);
        parsed();
    } else {
        record(scope, 'page', 'unsupported');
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
        outputAnswers(answers, iframeUrl, current, kind, filled);
    }
}
