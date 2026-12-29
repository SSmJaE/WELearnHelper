import { store } from "@store";
import { ref } from "valtio";
import type { IButtonProps } from "@components/Button";
import { courseId, presentation } from './presentation';
export { answerNotice } from './presentation';

export const RECORD_TYPES = ["info", "error", "question", "hr"] as const;

export type RecordType = typeof RECORD_TYPES[number];

export type IDynamicButton = Pick<IButtonProps, "children" | "onClick" | "disabled">;

export interface IRecord<T = RecordType, C = any> {
    id: string;
    timestamp: string;
    type: T;
    content: C;
    extra?: string;
    /**
     * 动态挂载额外的可交互按钮
     *
     * 因为valtio会snapshot(frozen)，如果直接传入component，会触发Cannot assign to read only property 'validated' of object '#<Object>'
     * 所以这里只传入props，
     *
     * 理论上来说，在类redux中存函数的引用，也是不规范的，但是无所谓了
     * */
    action?: IDynamicButton[];
}

export interface IQuestionContent {
    /** Same-page bank read, only exposed for an unambiguous single question. */
    retryLookup?: () => Promise<'ready'|'missing'|'stale'>;
    revision?: {
        label: '再写一篇' | '换个译法' | '换个回答';
        run: (progress: (phase: 'queued' | 'generating') => void) => Promise<boolean>;
    };
    part?: string;
    prompt?: string;
    phase?: 'querying' | 'queued' | 'generating' | 'error' | 'missing' | 'ready';
    notice?: string;
    feedback?: { key?: string; version?: string; source?: string; courseId?: string; pageKey?: string };
    order: string;
    info: {
        content: "标答" | "参考" | "题库参考" | "按选项匹配" | "多人提供" | "无答案" | "AI 参考";
        color?: string;
    };
    answerText: string;
    raw: {
        element?: HTMLElement;
        questionType?: number;
        /** Display only. Feedback always uses the bounded prompt excerpt. */
        readingPrompt?: string;
    };
    solve: {
        couldSolve: boolean;
        hasSolved: boolean;
        solveThis: (answerText: string) => void | Promise<unknown>;
    };
}

export type IQuestionRecord = IRecord<"question", IQuestionContent>;

export type IInfoRecord = IRecord<"info", string>;

export interface IErrorContent {
    message: string;
}

export type IErrorRecord = IRecord<"error", IErrorContent>;

interface ILoggerRecordParams<C = any> {
    id?: string;
    content: C;
    extra?: string;
    action?: IDynamicButton[];
}

export class Logger {
    private courses = new WeakMap<IRecord[], string | undefined>();
    maxSize: number;
    shiftOffset: number;

    constructor(maxSize = 100, shiftOffset = 10) {
        this.maxSize = maxSize;
        this.shiftOffset = shiftOffset;
    }

    get logs() {
        return store.logs;
    }

    private addLog(log: IRecord) {
        store.logs.push(log);
        // The view follows new row IDs. Keep the current page and its entry actions intact.
        if (log.type !== 'question' && store.logs.length > this.maxSize + this.shiftOffset) {
            const messages = store.logs.filter(row => row.type !== 'question' && !row.action?.length);
            if (messages.length > this.maxSize + this.shiftOffset) {
                const expired = new Set(messages.slice(0, -this.maxSize));
                for (let i = store.logs.length - 1; i >= 0; i--) {
                    if (expired.has(store.logs[i])) store.logs.splice(i, 1);
                }
            }
        }
    }

    log(option: Pick<IRecord, "type" | "content" | "extra" | "action"> & Partial<IRecord>) {
        this.addLog({
            ...option,
            timestamp: new Date().toISOString(),
            id: option.id ?? `${Math.random()}`,
        });
    }

    info({ id, content, extra, action }: ILoggerRecordParams<string>) {
        return this.log({ type: "info", id, content, extra, action });
    }
    question({ id, content, extra, action }: ILoggerRecordParams<IQuestionContent>) {
        const existing = id && store.logs.find(row => row.type === 'question' && row.id === id);
        if (!this.courses.has(store.logs)) this.courses.set(store.logs, courseId());
        const next = presentation(content, this.courses.get(store.logs), existing ? existing.content : undefined);
        // DOM getters require a real element receiver. This is an opaque, page-local binding.
        next.raw = ref(next.raw);
        if (existing) {
            existing.content = next;
            existing.action = action;
            existing.extra = extra;
            return;
        }
        this.log({ type: "question", id, content: next, extra, action });
    }
    clearQuestions() {
        store.logs = store.logs.filter(row => row.type !== 'question');
    }
    error({ id, content, extra, action }: ILoggerRecordParams<IErrorContent>) {
        return this.log({ type: "error", id, content, extra, action });
    }
    hr() {
        // return this.log({ type: "info", content: "即将切换题型" });
        this.info({ content: "即将切换题型" });
    }
    debug(...content: any) {
        console.log(`[eocs-helper]`, ...content);
    }
}

const logger = new Logger();
export default logger;
