// import { VERSION } from "@src/store";
// import { addMessage } from "@src/store/actions";

import metadata from "@/metadata.json";
import logger from "@utils/logger";
import request from "@utils/polyfill/request";

import { setValue } from "../utils/polyfill";
import { backendErrorToString, perSession, requestErrorHandler } from "./decorators";
import { ICommonResponse } from "./types";
import { completeBankAnswers, needsSupplement } from './bank-answer-completion';
import { reviseAnswer } from './exercise-answers';
import { queryDom } from './compact-query';
import { currentProvenance } from '../projects/welearn/provenance';
import { acceptVersion, checkContent } from './client-content';

export interface IQuestionWithAnswer {
    question_id: string;
    question_type: number;
    choice_proof?: string;
    question_text?: string;
    context_text?: string;
    options_mapping?: Record<string, string>;
    answer_id?: string;
    answer_text?: string;
    answer_text_gpt?: string;
    key?: string;
    page_key?: string;
    answer_source?: string;
    answer_version?: string;
    answer_option_index?: number;
    ai_error?: string;
    ai_status?: number;
    ai_attempted?: boolean;
    ai_delivery?: 'new' | 'reuse';
    options?: string[];
}

interface IGetCourseCatalog {
    dataSolution: string[];
    et: string[];
    manifest: string[];
    reading: string[];
    app: string[];
}

type ICheckVersionReturn = ICommonResponse<string[]> & {content?:unknown; checkedAt?:number};
type IQueryByTaskIdResponse = ICommonResponse<IQuestionWithAnswer[]>;
type IQueryByQuestionIdResponse = ICommonResponse<IQuestionWithAnswer[]>;
type IGetCourseCatalogResponse = ICommonResponse<IGetCourseCatalog>;

enum QueryTypes {
    queryByTaskId,
    queryByQuestionId,
}

export class WELearnAPI {
    @requestErrorHandler("脚本版本查询异常")
    static async checkVersion() {
        return checkContent(() => WELearnAPI.loadVersion());
    }

    private static async loadVersion() {
        const shared = !process.env.CRX && process.env.WELEARN_TELEMETRY === '1'
            ? await (await import('./telemetry-transport')).publicScriptVersion() : undefined;
        const returnJson = shared ?? await (await request.post<ICheckVersionReturn>("/version/", {
            body: { version: metadata.projects.welearn.version, content_schema: 1 },
        })).json();

        if (returnJson.status === false) {
            throw new Error(backendErrorToString(returnJson.error));
        } else {
            // Earlier servers sent a maintenance note through the public version route.
            const messages = (Array.isArray(returnJson.data) ? returnJson.data : [])
                .filter(message => typeof message === 'string' && !message.startsWith('题库服务；AI 输出为候选答案'));
            acceptVersion({data:messages,content:returnJson.content,checkedAt:returnJson.checkedAt});
            await setValue("VERSION_INFO", messages);
        }
    }

    @requestErrorHandler("答案查询失败")
    static async queryByTaskId({
        typical,
        is_school_test,
        tt_id,
        sheet_id,
        stt_id,
    }: {
        typical: boolean;
        is_school_test: boolean;
        tt_id: string | null;
        sheet_id: string | null;
        stt_id: string | null;
    }) {
        const response = await request.post<IQueryByTaskIdResponse>("/query/", {
            body: {
                query_type: QueryTypes.queryByTaskId,
                typical,
                is_school_test,
                tt_id,
                sheet_id,
                stt_id,
            },
        });

        return await response.json();
    }

    @requestErrorHandler("答案查询失败")
    static async queryByQuestionId(questionId: string) {
        const response = await request.post<IQueryByQuestionIdResponse>("/query/", {
            body: {
                query_type: QueryTypes.queryByQuestionId,
                question_id: questionId,
            },
        });

        const returnJson = await response.json();

        if (returnJson.status === false) {
            throw new Error(backendErrorToString(returnJson.error));
        } else {
            return returnJson.data;
        }
    }

    // The page owns the error row and discards late failures after navigation.
    static completeBankAnswers = completeBankAnswers;
    static reviseAnswer = reviseAnswer;
    static needsSupplement = needsSupplement;

    static async queryByDomString(domString: string, options: { allowAI?: boolean; signal?: AbortSignal } = {}) {
        const returnJson = await queryDom(domString, options.signal);
        options.signal?.throwIfAborted();

        if (returnJson.status === false) {
            throw new Error(backendErrorToString(returnJson.error));
        } else {
            return options.allowAI ? completeBankAnswers(returnJson.data, options.signal) : returnJson.data;
        }
    }

    @requestErrorHandler("答案收录失败")
    static async collectAll({
        task_id,
        dom_string,
        part_index,
        typical,
        is_school_test,
        tt_id,
        sheet_id,
        stt_id,
    }: {
        task_id: string | null;
        dom_string: string;
        part_index: number | null;
        typical: boolean;
        is_school_test: boolean;
        tt_id: string | null;
        sheet_id: string | null;
        stt_id: string | null;
    }) {
        const response = await request.post<ICommonResponse<{ collected?: number }>>("/collect/", {
            body: {
                task_id,
                dom_string,
                part_index,
                typical,
                is_school_test,
                tt_id,
                sheet_id,
                stt_id,
                provenance: currentProvenance(),
            },
        });

        const returnJson = await response.json();

        if (returnJson.status === false) {
            throw new Error(backendErrorToString(returnJson.error));
        } else {
            logger.info({ content: returnJson.data?.collected === 0
                ? '本页没有新收录的答案。'
                : '收录成功。切换到下一页后，再点「上传答案」即可继续收录。' });
        }
    }

    @requestErrorHandler("课程目录获取失败")
    @perSession("HAS_GET_COURSE_CATALOG")
    static async getCourseCatalog() {
        const response = await request.post<IGetCourseCatalogResponse>("/catalog/");

        const returnJson = await response.json();

        if (returnJson.status === false) {
            throw new Error(backendErrorToString(returnJson.error));
        } else {
            logger.info({ content: "成功获取了最新的课程目录" });

            return returnJson.data;
        }
    }
}
