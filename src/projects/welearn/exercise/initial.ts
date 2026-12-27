import logger from "@/src/utils/logger";
import { store } from "@store";
import { determineCourseType, initialCourseCatalog } from "./main";
import { installCourseRunner } from './course-runner';
import { pageWindow } from './controls';
import { activityBusy, navigationPending } from './activity';
import { backendAnswerProvider } from '../../../api/exercise-answers';
import { answerPermission } from '../../../utils/setting/answer-permissions';
import type { AnswerProvider } from './automation';

let initialized = false;
/** Called after persisted settings and new setting defaults have been loaded. */
export function initializeExercise() {
    if (initialized) return;
    initialized = true;
    installCourseRunner();
    if (location.hostname === 'welearn.sflep.com') {
        const provider: AnswerProvider = async (question, signal) => {
            if (!await answerPermission('backendAnswers', store.userSettings.backendAnswers) || signal?.aborted) return;
            try {
                return await backendAnswerProvider(question, signal);
            } catch (error) {
                if (signal?.aborted) throw error;
                // A failed optional answer must not prevent filling the other questions.
                logger.debug('AI 补答未完成', error);
                return undefined;
            }
        };
        provider.collect = async (references, signal) => {
            if (signal?.aborted) throw signal.reason || new Error('Aborted');
            // Native keys are already captured before any input or AI call. Do not
            // make the learner wait for storage or turn a network error into a failed exercise.
            void backendAnswerProvider.collect?.(references, signal).catch(() => undefined);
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

    if (location.href.includes("centercourseware.sflep.com")) {
        let bufferUrl = "";
        let pageWork: AbortController | undefined;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let catalogReady = false;
        let disposed = false;
        const cancelPageWork = () => pageWork?.abort();
        const onHashChange = () => { cancelPageWork(); watcher(); };
        window.addEventListener('hashchange', onHashChange);
        window.addEventListener('pagehide', () => {
            disposed = true;
            cancelPageWork();
            clearTimeout(retry);
            window.removeEventListener('hashchange', onHashChange);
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
                logger.info({ content: `练习处理失败：${String(error)}` });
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
