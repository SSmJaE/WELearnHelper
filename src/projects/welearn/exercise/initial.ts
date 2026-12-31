import logger, { answerNotice } from "@/src/utils/logger";
import { store } from "@store";
import { determineCourseType, initialCourseCatalog } from "./main";
import { installCourseRunner } from './course-runner';
import { pageWindow } from './controls';
import { activityBusy, navigationPending } from './activity';
import { watchPracticeStructure } from '@api/unified-practice';
import { backendAnswerProvider, reviseAnswer } from '../../../api/exercise-answers';
import { answerPermission } from '../../../utils/setting/answer-permissions';
import { cause } from '@api/telemetry';
import type { AnswerProvider, AnswerStage, ExerciseDisplay } from './automation';

// Only the course frame owns the controls. Keep these rows read-only while the runner owns them.
// Reference text is captured before any local response can change the field.
const displayPage: ExerciseDisplay = (answers, page, signal) => {
    logger.clearQuestions();
    const rows = new Map(answers.map(answer => [answer, {
        id: crypto.randomUUID(), initial: answer.text?.trim() || '', stage: undefined as AnswerStage | undefined,
        draft: '',
    }]));
    const owner = store.logs;
    const current = () => owner === store.logs && location.href === page;
    const show: ReturnType<ExerciseDisplay> = (answer, update) => {
        if (!current() || signal?.aborted) return;
        const row = rows.get(answer);
        if (!row) return;
        if (typeof update === 'object') {
            row.stage = update;
            if (update.phase === 'ready') return; // Wait for the response matched to this binding.
        }
        const stage = row.stage;
        const answerText = row.initial || row.draft || (stage?.phase === 'ready' ? answer.text?.trim() || '' : '');
        const phase = answerText ? 'ready' : stage?.phase === 'ready' ? 'missing' : stage?.phase || 'missing';
        const ai = stage?.source === 'ai_candidate';
        logger.question({ id: row.id, content: {
            order: String(answer.index).padStart(2, '0'), phase, answerText, prompt: answer.manifestContext,
            raw: { element: answer.element }, notice: typeof stage?.notice === 'string' ? stage.notice.slice(0, 130) : undefined,
            info: { content: !answerText ? '无答案' : ai ? 'AI 参考' : '参考' },
            solve: { couldSolve: false, hasSolved: !row.draft && update === 'filled' && !!answerText, solveThis() {} },
            revision: ai && !row.initial && stage?.key && ['open', 'et-textarea', 'adl-fillinglong'].includes(answer.type) ? {
                label: '换个回答',
                async run(progress) {
                    const valid = () => current() && !signal?.aborted && answer.element?.isConnected &&
                        row.stage === stage && store.logs.some(item => item.id === row.id);
                    if (!valid()) return false;
                    const next = await reviseAnswer(stage.key!, answer.type, store.userSettings.backendAnswers, signal, progress);
                    if (!valid()) return false;
                    // Do not change the runner's original input, completion or submission state.
                    row.draft = next.answer!.trim();
                    row.stage = { ...stage, version: next.answer_version };
                    show(answer, 'returned');
                    return true;
                },
            } : undefined,
            feedback: { key: stage?.key, version: stage?.version, source: stage?.source || answer.answerSource, pageKey: stage?.pageKey },
        } });
    };
    answers.forEach(answer => show(answer, 'returned'));
    signal?.addEventListener('abort', () => {
        if (!current()) return;
        const ids = new Set([...rows.values()].map(row => row.id));
        store.logs = store.logs.filter(row => !ids.has(row.id));
    }, { once: true });
    return show;
};

let initialized = false;
/** Called after persisted settings and new setting defaults have been loaded. */
export function initializeExercise() {
    if (initialized) return;
    initialized = true;
    installCourseRunner(displayPage);
    if (location.hostname === 'welearn.sflep.com') {
        const provider: AnswerProvider = async (question, signal, report) => {
            if (!await answerPermission('backendAnswers', store.userSettings.backendAnswers) || signal?.aborted) return;
            try {
                return await backendAnswerProvider(question, signal, phase => report?.({ phase }), job => report?.({
                    phase: job.answer?.trim() ? 'ready' : 'missing',
                    key: job.question_key, version: job.answer_version, source: job.source, pageKey: job.page_key,
                }));
            } catch (error) {
                if (signal?.aborted) throw error;
                cause(question, error);
                report?.({ phase: 'error', notice: answerNotice(error instanceof Error ? error.message : '', (error as { status?: number })?.status) });
                return undefined;
            }
        };
        provider.collect = async (references, signal) => {
            if (signal?.aborted) throw signal.reason || new Error('Aborted');
            // Native keys are already captured before any input or AI call. Do not
            // make the learner wait for storage or turn a network error into a failed exercise.
            void backendAnswerProvider.collect?.(references, signal).catch(error => {
                if (!signal?.aborted) cause(references, error);
            });
        };
        (pageWindow as any).WELearnExercise?.setAnswerProvider(provider);
    }

    if (location.hostname === 'welearn.sflep.com' && store.userSettings.autoCourseRun && (pageWindow as any).WELearnExercise) {
        void (pageWindow as any).WELearnExercise.start({
            maxPages: store.userSettings.courseRunMaxPages,
            confirmCourseSubmission: true,
            skipUnanswered: true,
            skipMobileOnly: store.userSettings.courseRunSkipMobile === true,
        }).then((result: { pages: unknown[]; pending: unknown[] }) => {
            logger.debug(result);
            logger.info({ content: `连续练习已处理 ${result.pages.length} 页，仍有 ${result.pending.length} 页待完成。` });
        }).catch((error: unknown) => {
            logger.debug('连续练习已停止', error);
        });
    }

    watchPracticeStructure(() => {
        const runner=(pageWindow as any).WELearnExercise;
        return activityBusy() || navigationPending() || runner?.busy || runner?.managed || store.userSettings.autoCourseRun;
    });
    if (location.href.includes("centercourseware.sflep.com") ||
        (process.env.WELEARN_UNIFIED === '1' && location.hostname === 'appcourse.sflep.com')) {
        let bufferUrl = "";
        let pageWork: AbortController | undefined;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let catalogReady = false;
        let disposed = false;
        const cancelPageWork = () => pageWork?.abort();
        const onHashChange = () => {
            if (location.href === bufferUrl && !pageWork?.signal.aborted) return;
            cancelPageWork();
            logger.clearQuestions();
            bufferUrl = '';
            watcher();
        };
        window.addEventListener('hashchange', onHashChange);
        window.addEventListener('popstate', onHashChange);
        window.addEventListener('pagehide', () => {
            disposed = true;
            cancelPageWork();
            logger.clearQuestions();
            clearTimeout(retry);
            window.removeEventListener('hashchange', onHashChange);
            window.removeEventListener('popstate', onHashChange);
        });

        function watcher() {
            clearTimeout(retry);
            if (!catalogReady || disposed) return;
            const currentUrl = location.href;
            if (currentUrl === bufferUrl) return;
            cancelPageWork();
            const runner = (pageWindow as any).WELearnExercise;
            if (store.userSettings.autoCourseRun || runner?.managed) {
                bufferUrl = currentUrl;
                store.clearLogs();
                return;
            }
            // The old iframe may retain a short navigation lease across hash routes.
            // Retry this page after release instead of losing it or logging a false failure.
            if (runner?.busy || activityBusy() || navigationPending()) {
                retry = setTimeout(watcher, 200);
                return;
            }
            bufferUrl = currentUrl;
            store.clearLogs();
            pageWork = new AbortController();
            const signal = pageWork.signal;
            void determineCourseType(currentUrl, signal).catch(error => {
                if (signal.aborted || location.href !== currentUrl) return;
                logger.info({ content: '练习处理失败，请稍后再试。' });
            });
        }

        // Remote-only course mappings must be merged before the first classification.
        void (async () => {
            try {
                await initialCourseCatalog();
            } catch {
                // The API decorator reports failures; built-in course mappings still work.
            }
            catalogReady = true;
            watcher();
        })();
    }

}
