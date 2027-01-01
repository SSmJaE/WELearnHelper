import { runExercisePage, requestAnswer, inspectSubmissionRecovery, authorizeSubmissionRetry, type AnswerProvider, type ExerciseQuestion } from './automation';
import type { SubmissionRecoveryState } from './submission-recovery';
import type { ExerciseDisplay, Progress } from './automation';
import { registerSubmissionIdentityBridge, submissionIdentityKey } from './submission-recovery';
import { pageWindow } from './controls';
import { activityBusy, navigationPending, reserveNavigation, releaseNavigation } from './activity';
import { captureProvenance, receiveHostProvenance } from '../provenance';
import { ordinaryReference, referenceRoute } from './reference-contract';
import { record } from '@api/telemetry';
import { observePractice, resetExercisePage } from './metrics';

const CHANNEL = 'WELearnHelper.exercise.v1';
const DESKTOP_COURSE_ORIGIN = 'https://centercourseware.sflep.com';
const APP_COURSE_ORIGIN = 'https://appcourse.sflep.com';
const HOST_ORIGIN = 'https://welearn.sflep.com';
const FRAME_READY_TIMEOUT_MS = 30000;
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export interface CourseRunOptions { maxPages?: number; confirmCourseSubmission?: boolean; testAnswers?: boolean; startCourseTest?: boolean; skipRecording?: boolean; skipMobileOnly?: boolean; skipUnanswered?: boolean }
interface FrameRunOptions extends CourseRunOptions { expectedPage?: string; useHostProvider?: boolean; recoveryAttemptId?: string }
export interface CoursePendingPage { page: string; label: string; status: string; canVisit?: boolean }
/** Preserve meaningful course parameters while ignoring the platform's reload nonce. */
export function coursePageKey(page: string): string | undefined {
    try {
        const url = new URL(page);
        if (![DESKTOP_COURSE_ORIGIN, APP_COURSE_ORIGIN].includes(url.origin) || url.username || url.password) return;
        url.searchParams.delete('nocache');
        const question = url.hash.indexOf('?');
        if (question >= 0) {
            const route = url.hash.slice(0, question);
            const parameters = new URLSearchParams(url.hash.slice(question + 1));
            parameters.delete('nocache');
            const query = parameters.toString();
            url.hash = route + (query ? '?' + query : '');
        }
        return url.href;
    } catch { return; }
}
export interface CourseAnswerRequest { id: string; page: string; questions: ExerciseQuestion[]; answers?: string[] }
function validQuestion(question: any, page: string): question is ExerciseQuestion {
    return !!question && question.courseUrl === page
        && typeof question.id === 'string' && question.id.length > 0 && question.id.length <= 1000
        && typeof question.type === 'string' && question.type.length > 0 && question.type.length <= 100
        && typeof question.context === 'string' && question.context.length <= 24000
        && (question.context_text === undefined || typeof question.context_text === 'string' && question.context_text.length <= 24000)
        && (question.options === undefined || Array.isArray(question.options) && question.options.length <= 100
            && question.options.every((v: unknown) => typeof v === 'string' && v.length <= 2000));
}
function questionKey(question: ExerciseQuestion): string {
    return JSON.stringify([question.courseUrl, question.id, question.type, question.context,
        question.context_text, question.options]);
}
function validAnswerRequest(value: any): value is CourseAnswerRequest {
    return !!value && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 100
        && typeof value.page === 'string' && !!coursePageKey(value.page)
        && Array.isArray(value.questions) && value.questions.length > 0 && value.questions.length <= 200
        && value.questions.every((question: any) => validQuestion(question, value.page))
        && new Set(value.questions.map(questionKey)).size === value.questions.length
        && (value.answers === undefined || Array.isArray(value.answers) && value.answers.length === value.questions.length
            && value.answers.every((answer: any) => typeof answer === 'string' && answer.length <= 20000));
}
export interface CoursePanelState {
    status: 'idle' | 'running' | 'navigating' | 'stopped' | 'pending' | 'finished' | 'error';
    processed: number;
    submitted: number;
    pending: number;
    outstanding?: CoursePendingPage[];
    canContinue?: boolean;
    answerRequest?: CourseAnswerRequest;
    lastStatus?: string;
    error?: string;
    recovery?: SubmissionRecoveryState;
    evidence?: { filled: number; native: string; save: string; readback: 'unverified' | 'native-restored' };
}
function validRecovery(value: any): value is SubmissionRecoveryState {
    return !!value && ['clear', 'blocked', 'retry-authorized'].includes(value.state)
        && (value.reason === undefined || ['identity-unavailable', 'storage-unavailable', 'lock-unavailable', 'crypto-unavailable', 'active', 'uncertain', 'accepted-unverified', 'record-invalid', 'context-changed'].includes(value.reason))
        && (value.attemptId === undefined || typeof value.attemptId === 'string' && /^[A-Za-z0-9_.-]{1,160}$/.test(value.attemptId))
        && (value.updatedAt === undefined || Number.isSafeInteger(value.updatedAt) && value.updatedAt >= 0)
        && (value.saveStatus === undefined || ['unverified', 'trial-no-save', 'commit-failed', 'save-rejected', 'save-uncertain', 'save-accepted-unverified', 'commit-accepted-unverified'].includes(value.saveStatus))
        && (value.nativeRestored === undefined || typeof value.nativeRestored === 'boolean')
        && (value.sameDocument === undefined || typeof value.sameDocument === 'boolean');
}
export function validCoursePanelState(value: any): value is CoursePanelState {
    return !!value && ['idle', 'running', 'navigating', 'stopped', 'pending', 'finished', 'error'].includes(value.status)
        && ['processed', 'submitted', 'pending'].every(key => Number.isSafeInteger(value[key]) && value[key] >= 0 && value[key] <= 200)
        && value.submitted + value.pending <= value.processed
        && (value.outstanding === undefined || Array.isArray(value.outstanding) && value.outstanding.every((page: any) =>
            page && typeof page.page === 'string' && !!coursePageKey(page.page)
            && typeof page.label === 'string' && typeof page.status === 'string'
            && (page.canVisit === undefined || typeof page.canVisit === 'boolean')))
        && (value.answerRequest === undefined || validAnswerRequest(value.answerRequest))
        && (value.canContinue === undefined || typeof value.canContinue === 'boolean')
        && (value.lastStatus === undefined || typeof value.lastStatus === 'string')
        && (value.error === undefined || typeof value.error === 'string')
        && (value.recovery === undefined || validRecovery(value.recovery))
        && (value.evidence === undefined || value.evidence && Number.isSafeInteger(value.evidence.filled) && value.evidence.filled >= 0 && value.evidence.filled <= 10000
            && ['accepted', 'restored', 'unverified'].includes(value.evidence.native)
            && ['unverified', 'trial-no-save', 'commit-failed', 'save-rejected', 'save-uncertain', 'save-accepted-unverified', 'commit-accepted-unverified'].includes(value.evidence.save)
            && ['unverified', 'native-restored'].includes(value.evidence.readback));
}

function copyPanelState(state: CoursePanelState): CoursePanelState {
    return { ...state, recovery: state.recovery && { ...state.recovery }, evidence: state.evidence && { ...state.evidence }, outstanding: state.outstanding?.map(page => ({ ...page })),
        answerRequest: state.answerRequest && { ...state.answerRequest, questions: state.answerRequest.questions.map(question => ({ ...question })), answers: state.answerRequest.answers?.slice() } };
}

/** Same userscript runs in both origins; communicate only with the actual course iframe. */
export function installCourseRunner(display?: ExerciseDisplay) {
    if ((pageWindow as any).WELearnExercise) return;
    const mobileHost = location.origin === HOST_ORIGIN && /^\/app\/(?:onlineCourse|TryCourse)\.aspx$/i.test(location.pathname);
    const COURSE_ORIGIN = mobileHost || location.origin === APP_COURSE_ORIGIN ? APP_COURSE_ORIGIN : DESKTOP_COURSE_ORIGIN;
    if (location.origin === COURSE_ORIGIN && window.parent !== window) {
        const documentId = crypto.randomUUID();
        let identityPending: { page: string; document: Document; promise: Promise<string | undefined> } | undefined;
        let documentActive = true;
        window.addEventListener('pagehide', () => { documentActive = false; });
        registerSubmissionIdentityBridge(pageWindow, () => {
            if (!documentActive) return Promise.resolve(undefined);
            const currentDocument = pageWindow.document, page = location.href;
            if (identityPending?.page === page && identityPending.document === currentDocument) return identityPending.promise;
            const promise = new Promise<string | undefined>(resolve => {
                const id = crypto.randomUUID();
                let settled = false;
                const finish = (key?: string) => {
                    if (settled) return;
                    settled = true;
                    clearTimeout(timer);
                    window.removeEventListener('message', listener);
                    window.removeEventListener('hashchange', changed);
                    window.removeEventListener('pagehide', changed);
                    resolve(documentActive && pageWindow.document === currentDocument && location.href === page ? key : undefined);
                };
                const changed = () => finish();
                const listener = (event: MessageEvent) => {
                    if (event.source !== window.parent || event.origin !== HOST_ORIGIN || event.data?.channel !== CHANNEL
                        || event.data.command !== 'submission-identity-result' || event.data.id !== id
                        || event.data.documentId !== documentId || event.data.page !== page) return;
                    finish(typeof event.data.key === 'string' && /^[a-f0-9]{64}$/.test(event.data.key) ? event.data.key : undefined);
                };
                const timer = setTimeout(changed, 3000);
                window.addEventListener('message', listener);
                window.addEventListener('hashchange', changed, { once: true });
                window.addEventListener('pagehide', changed, { once: true });
                window.parent.postMessage({ channel: CHANNEL, command: 'submission-identity', id, page, documentId }, HOST_ORIGIN);
            });
            const pending = identityPending = { page, document: currentDocument, promise };
            void promise.then(() => { if (identityPending === pending) identityPending = undefined; });
            return promise;
        });
        let provider: AnswerProvider | undefined;
        let active: AbortController | undefined;
        let managed = false;
        let panelState: CoursePanelState | undefined;
        const panelListeners = new Set<(state: CoursePanelState) => void>();
        const remoteProvider = (runId: string): AnswerProvider => {
          const request = (command: string, payload: object, signal?: AbortSignal, report?: Progress): Promise<any> => new Promise((resolve, reject) => {
            const id = crypto.randomUUID();
            const finish = () => { clearTimeout(timer); window.removeEventListener('message', listener); signal?.removeEventListener('abort', cancel); };
            const cancel = () => { finish(); reject(new Error('Exercise run cancelled')); };
            const listener = (event: MessageEvent) => {
                if (event.source !== window.parent || event.origin !== HOST_ORIGIN || event.data?.channel !== CHANNEL || event.data.id !== id) return;
                if (event.data.command === 'answer-stage') {
                    const stage = event.data.stage;
                    if (command === 'answer' && !signal?.aborted && ['querying','queued','generating','error','missing','ready'].includes(stage?.phase))
                        report?.(stage);
                    return;
                }
                finish();
                event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.answer);
            };
            const timer = setTimeout(() => { finish(); reject(new Error('Host answer provider timed out')); }, 60000);
            window.addEventListener('message', listener);
            signal?.addEventListener('abort', cancel, { once: true });
            window.parent.postMessage({ channel: CHANNEL, command, id, runId, ...payload }, HOST_ORIGIN);
        });
          const enrich = (question: ExerciseQuestion) => ({ ...question, provenance: captureProvenance(typeof document === 'undefined' ? undefined : document, location.href) });
          const remote: AnswerProvider = (question, signal, report) => request('answer', { question: enrich(question) }, signal, report);
          remote.collect = (references, signal) => request('collect-references', { references }, signal);
          return remote;
        };
        const api = {
            subscribeCourseState(listener: (state: CoursePanelState) => void) {
                panelListeners.add(listener);
                if (panelState) listener(copyPanelState(panelState));
                window.parent.postMessage({ channel: CHANNEL, command: 'panel-state', page: location.href }, HOST_ORIGIN);
                return () => { panelListeners.delete(listener); };
            },
            controlCourse(command: 'start' | 'stop' | 'continue', options?: CourseRunOptions) {
                window.parent.postMessage({ channel: CHANNEL, command: `panel-${command}`, page: location.href, options }, HOST_ORIGIN);
            },
            supplyAnswers(requestId: string, answers: string[]) {
                window.parent.postMessage({ channel: CHANNEL, command: 'panel-answers', page: location.href, requestId, answers }, HOST_ORIGIN);
            },
            visitPending(pendingPage: string) {
                window.parent.postMessage({ channel: CHANNEL, command: 'panel-visit-pending', page: location.href, pendingPage }, HOST_ORIGIN);
            },
            async recheckSubmission() {
                window.parent.postMessage({ channel: CHANNEL, command: 'panel-recheck-submission', page: location.href }, HOST_ORIGIN);
            },
            async authorizeSubmissionRetry(attemptId: string) {
                window.parent.postMessage({ channel: CHANNEL, command: 'panel-authorize-retry', page: location.href, attemptId }, HOST_ORIGIN);
            },
            get busy() { return !!active || activityBusy(); },
            get managed() { return managed; },
            get outstanding() { return panelState?.outstanding?.map(page => ({ ...page })) || []; },
            setAnswerProvider(value?: AnswerProvider) { provider = value; },
            async run(options: FrameRunOptions = {}, source = provider) {
                if (active) throw new Error('Course automation already running');
                if (options.expectedPage && options.expectedPage !== location.href) throw new Error('Course page changed before execution');
                active = new AbortController();
                try { return await runExercisePage({ submit: true, confirmCourseSubmission: options.confirmCourseSubmission, testAnswers: options.testAnswers, startCourseTest: options.startCourseTest, answerProvider: source, signal: active.signal, display }); }
                finally { active = undefined; }
            },
            stop() { active?.abort(); },
        };
        window.addEventListener('hashchange', () => {
            resetExercisePage();
            api.stop();
            window.parent.postMessage({ channel: CHANNEL, command: 'panel-state', page: location.href }, HOST_ORIGIN);
        });
        window.addEventListener('pagehide', () => {
            api.stop();
            window.parent.postMessage({ channel: CHANNEL, command: 'document-leaving', documentId }, HOST_ORIGIN);
        });
        (pageWindow as any).WELearnExercise = api;
        window.addEventListener('message', async event => {
            if (event.origin !== HOST_ORIGIN || event.source !== window.parent || event.data?.channel !== CHANNEL) return;
            const { id, command, options } = event.data;
            if (command === 'host-ready') {
                if (event.data.page === location.href)
                    window.parent.postMessage({ channel: CHANNEL, command: 'document-ready', page: location.href, documentId }, HOST_ORIGIN);
                return;
            }
            if (command === 'page-provenance') {
                if (event.data.page === location.href && event.data.documentId === documentId && event.data.provenance?.version === 1 && Array.isArray(event.data.provenance.evidence))
                    receiveHostProvenance(location.href, event.data.provenance);
                return;
            }
            if (command === 'panel-state') {
                if (validCoursePanelState(event.data.state)) {
                    panelState = copyPanelState(event.data.state);
                    for (const listener of panelListeners) listener(copyPanelState(panelState!));
                }
                return;
            }
            if (command === 'release-navigation') { releaseNavigation(id); return; }
            if (command === 'reserve-navigation') {
                const ready = typeof id === 'string' && !active && !managed && reserveNavigation(id);
                window.parent.postMessage({ channel: CHANNEL, id, result: { ready, page: location.href, lease: id } }, HOST_ORIGIN);
                return;
            }
            if (command === 'stop' || command === 'release') { managed = false; api.stop(); return; }
            if (command === 'inspect-recovery' || command === 'authorize-retry') {
                try {
                    if (active || managed || activityBusy() || navigationPending()) throw new Error('Course automation already running');
                    if (command === 'authorize-retry' && typeof options?.recoveryAttemptId !== 'string') throw new Error('Invalid submission attempt');
                    const result = command === 'inspect-recovery' ? await inspectSubmissionRecovery()
                        : await authorizeSubmissionRetry(options.recoveryAttemptId);
                    window.parent.postMessage({ channel: CHANNEL, id, result }, HOST_ORIGIN);
                } catch (error) {
                    window.parent.postMessage({ channel: CHANNEL, id, error: String(error) }, HOST_ORIGIN);
                }
                return;
            }
            if (command !== 'ping' && command !== 'run') return;
            managed = true;
            try {
                const result = command === 'ping' ? { ready: !active && !activityBusy() && !navigationPending(), page: location.href, documentId } : await api.run(options, options?.useHostProvider ? remoteProvider(id) : provider);
                window.parent.postMessage({ channel: CHANNEL, id, result }, HOST_ORIGIN);
            } catch (error) {
                window.parent.postMessage({ channel: CHANNEL, id, error: String(error) }, HOST_ORIGIN);
            }
        });
        window.parent.postMessage({ channel: CHANNEL, command: 'document-ready', page: location.href, documentId }, HOST_ORIGIN);
        return;
    }
    if (location.origin !== HOST_ORIGIN || !/^\/(Course\/TryCourse|student\/StudyCourse|app\/onlineCourse|app\/TryCourse)\.aspx$/i.test(location.pathname)) return;
    const hostDocument = pageWindow.document, hostPage = location.href;
    const currentHost = () => pageWindow.document === hostDocument && location.href === hostPage;
    let stopped = false;
    let running = false;
    let navigating = false;
    let provider: AnswerProvider | undefined;
    let active: AbortController | undefined;
    let answerRequest: CourseAnswerRequest | undefined;
    let suppliedPage: string | undefined;
    const suppliedAnswers = new Map<string, string>();
    const resolveAnswer: AnswerProvider = (question, signal, report) => {
        if (!validQuestion(question, frame()?.src || '')) throw new Error('题目页面已切换，请重新获取当前题目');
        const supplied = suppliedPage === question.courseUrl ? suppliedAnswers.get(questionKey(question)) : undefined;
        const provenance = captureProvenance(document, location.href);
        provenance.host_url = provenance.page_url;
        provenance.page_url = question.courseUrl;
        if (Array.isArray(question.provenance?.evidence)) provenance.evidence = [...provenance.evidence, ...question.provenance!.evidence].slice(0, 64);
        return supplied !== undefined ? Promise.resolve(supplied) : provider ? requestAnswer(provider, { ...question, provenance }, signal, report) : Promise.resolve(undefined);
    };
    const pending = new Set<() => void>();
    const history: unknown[] = [];
    const pendingPages: unknown[] = [];
    // The outer course page owns the ledger; a new batch or iframe must not clear it.
    const outstanding = new Map<string, CoursePendingPage>();
    const pendingTargets = new Map<string, string>();
    const pendingLink = (page: string) => {
        const target = pendingTargets.get(page);
        return target ? Array.from(document.querySelectorAll<HTMLAnchorElement>('a[onclick^="SelectSCO"]'))
            .find(link => link.getAttribute('onclick') === target) : undefined;
    };
    const outstandingSnapshot = () => {
        const targets = new Set(Array.from(document.querySelectorAll<HTMLAnchorElement>('a[onclick^="SelectSCO"]'), link => link.getAttribute('onclick')));
        return Array.from(outstanding.values(), page => ({ ...page, canVisit: targets.has(pendingTargets.get(page.page) || '') }));
    };
    let frameVersion = 0;
    let observedPage = {};
    let inspectedRecovery: SubmissionRecoveryState | undefined;
    let lastResultVersion: number | undefined;
    let currentDocumentId: string | undefined;
    let observedFrame: HTMLIFrameElement | null | undefined;
    let observedFrameUrl: string | undefined;
    const frame = () => {
        const candidates = mobileHost ? Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe'))
            : [document.querySelector<HTMLIFrameElement>('#contentFrame')];
        const trusted = candidates.filter((candidate): candidate is HTMLIFrameElement => {
            try { const url = new URL(candidate?.src || ''); return url.origin === COURSE_ORIGIN && !url.username && !url.password; }
            catch { return false; }
        });
        const target = trusted.length === 1 ? trusted[0] : null;
        if (target !== observedFrame || target?.src !== observedFrameUrl) {
            const hadFrame = !!observedFrame;
            observedFrame = target; observedFrameUrl = target?.src;
            currentDocumentId = undefined;
            // Synchronize before a new request starts, so a late readiness notice
            // for this already-selected URL cannot cancel that fresh request.
            if (hadFrame) invalidateDocument(false);
        }
        return target;
    };
    function invalidateDocument(notify = true) {
        // A WindowProxy and URL can survive reload. Use the child document's identity;
        // a plain iframe load event may merely finish loading the current document.
        frameVersion++;
        observedPage = {};
        continuation = undefined;
        answerRequest = undefined;
        inspectedRecovery = undefined;
        suppliedAnswers.clear(); suppliedPage = undefined;
        if (notify) publishPanel();
    }
    let continuation: { page: string; target: string; frame: HTMLIFrameElement; source: Window | null } | undefined;
    function canContinue() {
        const current = frame();
        const checkpoint = continuation;
        return !!checkpoint && current === checkpoint.frame && current?.src === checkpoint.page
            && current?.contentWindow === checkpoint.source
            && Array.from(document.querySelectorAll<HTMLAnchorElement>('a[onclick^="SelectSCO"]'))
                .some(link => link.getAttribute('onclick') === checkpoint.target);
    }
    function rememberNextPage() {
        const currentFrame = frame();
        const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[onclick^="SelectSCO"]'));
        const current = document.querySelector('li.courseware_current a');
        const index = current ? links.indexOf(current as HTMLAnchorElement) : -1;
        const target = index >= 0 ? links[index + 1]?.getAttribute('onclick') : undefined;
        continuation = currentFrame && target ? {
            page: currentFrame.src, target, frame: currentFrame, source: currentFrame.contentWindow,
        } : undefined;
    }
    const panelListeners = new Set<(state: CoursePanelState) => void>();
    let panelState: CoursePanelState = { status: 'idle', processed: 0, submitted: 0, pending: 0 };
    function publishPanel(status = panelState.status, error?: string) {
        if (answerRequest && answerRequest.page !== frame()?.src) answerRequest = undefined;
        if (suppliedPage !== frame()?.src) { suppliedAnswers.clear(); suppliedPage = undefined; }
        const pages = history as Array<{ page?: string; filled?: number; submission?: { status?: string; persistence?: { status?: string }; recovery?: SubmissionRecoveryState } }>;
        const last = pages[pages.length - 1];
        const currentResult = lastResultVersion === frameVersion && last?.page === frame()?.src ? last : undefined;
        const saveStatus = currentResult?.submission?.persistence?.status;
        panelState = { status, processed: pages.length,
            submitted: pages.filter(page => ['submitted', 'already-submitted'].includes(page.submission?.status || '')).length,
            pending: pendingPages.length, outstanding: outstandingSnapshot(), canContinue: canContinue(), answerRequest,
            lastStatus: currentResult?.submission?.status, error, recovery: inspectedRecovery || currentResult?.submission?.recovery,
            evidence: currentResult ? { filled: Number.isSafeInteger(currentResult.filled) && currentResult.filled! >= 0 ? Math.min(currentResult.filled!,10000) : 0,
                native: currentResult.submission?.status === 'submitted' || currentResult.submission?.recovery?.sameDocument ? 'accepted' : currentResult.submission?.status === 'already-submitted' ? 'restored' : 'unverified',
                save: ['trial-no-save','commit-failed','save-rejected','save-uncertain','save-accepted-unverified','commit-accepted-unverified'].includes(saveStatus || '') ? saveStatus! : 'unverified',
                readback: currentResult.submission?.status === 'already-submitted' && !currentResult.submission.recovery?.sameDocument ? 'native-restored' : 'unverified' } : undefined };
        for (const listener of panelListeners) listener(copyPanelState(panelState));
        frame()?.contentWindow?.postMessage({ channel: CHANNEL, command: 'panel-state', state: panelState }, COURSE_ORIGIN);
    }
    window.addEventListener('message', event => {
        if (!currentHost() || event.origin !== COURSE_ORIGIN || event.source !== frame()?.contentWindow || event.data?.channel !== CHANNEL) return;
        const documentId = event.data.documentId;
        if (typeof documentId === 'string' && documentId.length > 0 && documentId.length <= 100) {
            if (event.data.command === 'document-ready' && event.data.page === frame()?.src) {
                if (currentDocumentId && currentDocumentId !== documentId) invalidateDocument();
                currentDocumentId = documentId;
                frame()?.contentWindow?.postMessage({ channel: CHANNEL, command: 'page-provenance', page: event.data.page, documentId, provenance: captureProvenance(document, location.href) }, COURSE_ORIGIN);
                return;
            }
            if (event.data.command === 'document-leaving' && currentDocumentId === documentId) {
                currentDocumentId = undefined;
                invalidateDocument();
                return;
            }
        }
        if (event.data.page !== frame()?.src) return;
        if (event.data.command === 'submission-identity') {
            const { id, documentId, page } = event.data;
            if (documentId !== currentDocumentId || typeof id !== 'string' || id.length > 100) return;
            const target = frame(), version = frameVersion, source = event.source as Window;
            void (async () => {
                let key: string | undefined;
                try {
                    key = await submissionIdentityKey(pageWindow);
                    if (key !== await submissionIdentityKey(pageWindow)) key = undefined;
                } catch { /* Unavailable identity or crypto must not become a guessed account. */ }
                if (currentHost() && frame() === target && frameVersion === version && target?.src === page && currentDocumentId === documentId)
                    source.postMessage({ channel: CHANNEL, command: 'submission-identity-result', id, documentId, page, key }, COURSE_ORIGIN);
            })();
            return;
        }
        if (event.data.command === 'panel-state') { publishPanel(); return; }
        const api = (pageWindow as any).WELearnExercise;
        if (event.data.command === 'panel-stop') api.stop();
        if (event.data.command === 'panel-start') api.controlCourse('start', event.data.options);
        if (event.data.command === 'panel-continue') api.controlCourse('continue', event.data.options);
        if (event.data.command === 'panel-recheck-submission') void api.recheckSubmission().catch((error: unknown) => publishPanel('error', String(error)));
        if (event.data.command === 'panel-authorize-retry') void api.authorizeSubmissionRetry(event.data.attemptId).catch((error: unknown) => publishPanel('error', String(error)));
        if (event.data.command === 'panel-answers') {
            void api.supplyAnswers(event.data.requestId, event.data.answers).catch((error: unknown) => publishPanel('error', String(error)));
        }
        if (event.data.command === 'panel-visit-pending') {
            void api.visitPending(event.data.pendingPage).catch((error: unknown) => publishPanel('error', String(error)));
        }
    });
    // A fast course frame may have announced itself before the host listener existed.
    // Repeat the same document-bound handshake once, without polling or reading the parent URL.
    const initialFrame = frame();
    initialFrame?.contentWindow?.postMessage({ channel: CHANNEL, command: 'host-ready', page: initialFrame.src }, COURSE_ORIGIN);
    let navigation: { from: string; target?: string; error?: string } | undefined;
    async function advanceCourse(loop: boolean, signal?: AbortSignal): Promise<'advanced' | 'complete'> {
        if (signal?.aborted) throw new Error('Course run cancelled');
        const previous = frame()?.src;
        if (!previous) throw new Error('Course frame not available');
        // A user navigation or successful late response supersedes a failed attempt.
        if (navigation && navigation.from !== previous) navigation = undefined;
        const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[onclick^="SelectSCO"]'));
        let next: HTMLAnchorElement | null | undefined;
        if (navigation) {
            next = links.find(link => link.getAttribute('onclick') === navigation!.target);
            if (!navigation.target || !next) throw new Error('Failed course target is unavailable; reload the course before retrying');
        } else {
            const current = document.querySelector('li.courseware_current a');
            const index = current ? links.indexOf(current as HTMLAnchorElement) : -1;
            const atEnd = index >= 0 && index === links.length - 1;
            if (atEnd && (!loop || links.length < 2)) return 'complete';
            next = index >= 0 ? links[atEnd ? 0 : index + 1]
                : document.querySelector<HTMLAnchorElement>('a[href="javascript:NextSCO();"]');
            if (!next) throw new Error('Next course page action unavailable');
            navigation = { from: previous, target: next.getAttribute?.('onclick') || undefined };
        }
        let responseError: string | undefined;
        const jq = (pageWindow as any).jQuery;
        const events = typeof jq === 'function' ? jq(document) : undefined;
        const eventName = 'ajaxComplete.welearnHelperNavigation';
        const observer = (_event: unknown, xhr: any, settings: any) => {
            if (!/\/Ajax\/SCO\.aspx\s*$/i.test(settings?.url || '') || !/action=scoAddr(?:&|$)/.test(settings?.data || '')) return;
            if (String(xhr.responseText || '').trim() === 'need userinfo' || xhr.status === 401 || xhr.status === 403)
                responseError = 'Course session expired; reload the course or sign in, then retry the same target';
            else if (xhr.status >= 400) responseError = `Course navigation request failed (HTTP ${xhr.status}); retry will keep the same target`;
        };
        const observing = typeof events?.on === 'function' && typeof events?.off === 'function';
        if (observing) events.on(eventName, observer);
        try {
            next.click();
            for (let n = 0; n < 100; n++) {
                if (signal?.aborted) throw new Error('Course run cancelled');
                if (responseError) throw new Error(responseError);
                if (frame()?.src !== previous) { navigation = undefined; return 'advanced'; }
                await delay(100);
            }
            throw new Error('Course navigation did not advance; retry will keep the same target');
        } catch (error) {
            if (navigation) navigation.error = String(error);
            throw error;
        } finally { if (observing) events.off(eventName, observer); }
    }
    async function request(command: string, options?: FrameRunOptions, timeout = 30000, signal?: AbortSignal): Promise<any> {
        if (signal?.aborted) throw new Error('Course run cancelled');
        const target = frame();
        const source = target?.contentWindow;
        const page = target?.src;
        const documentVersion = frameVersion;
        if (!source) throw new Error('Course frame not available');
        const id = crypto.randomUUID();
        return new Promise((resolve, reject) => {
            let finished = false;
            let pageCheck: ReturnType<typeof setTimeout> | undefined;
            const answerAbort = new AbortController();
            const current = () => frame() === target && target?.contentWindow === source && target?.src === page && frameVersion === documentVersion;
            const answered = new Set<string>();
            const finish = () => { finished = true; clearTimeout(timer); clearTimeout(pageCheck); answerAbort.abort(); window.removeEventListener('message', listener); pending.delete(cancel); signal?.removeEventListener('abort', cancel); };
            const releaseReservation = () => {
                if (command === 'reserve-navigation') source.postMessage({ channel: CHANNEL, command: 'release-navigation', id }, COURSE_ORIGIN);
            };
            const cancel = () => { finish(); releaseReservation(); reject(new Error('Course run cancelled')); };
            const checkPage = () => {
                if (finished) return false;
                if (current()) return true;
                finish(); releaseReservation(); reject(new Error('Course page changed; old request cancelled'));
                return false;
            };
            const listener = (event: MessageEvent) => {
                if (event.origin !== COURSE_ORIGIN || event.source !== source || event.data?.channel !== CHANNEL) return;
                if (!checkPage()) return;
                if (['answer','collect-references'].includes(event.data.command) && event.data.runId === id && (provider || suppliedAnswers.size) && !answered.has(event.data.id)) {
                    answered.add(event.data.id);
                    const answerId = event.data.id;
                    const collect = async () => {
                        const references = event.data.references;
                        const route = referenceRoute(frame()?.src || '');
                        if (!Array.isArray(references) || !references.length || references.length > 100)
                            throw new Error('Invalid course reference batch');
                        const records = references.map(r => {
                            if (!validQuestion(r?.question, route)) throw new Error('Invalid course reference page');
                            const record = ordinaryReference(r);
                            if (!record) throw new Error('Invalid course reference');
                            return record;
                        });
                        await provider?.collect?.(records, answerAbort.signal);
                    };
                    const report: Progress = stage => {
                        if (checkPage()) source.postMessage({ channel: CHANNEL, command: 'answer-stage', id: answerId, stage }, COURSE_ORIGIN);
                    };
                    void (event.data.command === 'collect-references' ? collect() : requestAnswer(resolveAnswer, event.data.question, answerAbort.signal, report)).then(answer => {
                        if (checkPage()) source.postMessage({ channel: CHANNEL, id: answerId, answer }, COURSE_ORIGIN);
                    }, error => {
                        if (checkPage()) source.postMessage({ channel: CHANNEL, id: answerId, error: String(error) }, COURSE_ORIGIN);
                    });
                    return;
                }
                if (event.data.id !== id) return;
                if (command === 'ping' && !currentDocumentId && typeof event.data.result?.documentId === 'string')
                    currentDocumentId = event.data.result.documentId;
                finish();
                event.data.error ? reject(new Error(event.data.error)) : resolve(event.data.result);
            };
            const timer = setTimeout(() => { finish(); releaseReservation(); reject(new Error('Course frame response timed out')); }, timeout);
            pending.add(cancel);
            signal?.addEventListener('abort', cancel, { once: true });
            window.addEventListener('message', listener);
            const watchPage = () => { if (checkPage()) pageCheck = setTimeout(watchPage, 100); };
            pageCheck = setTimeout(watchPage, 100);
            source.postMessage({ channel: CHANNEL, id, command, options }, COURSE_ORIGIN);
        });
    }
    (pageWindow as any).WELearnExercise = {
        subscribeCourseState(listener: (state: CoursePanelState) => void) {
            panelListeners.add(listener); listener(copyPanelState(panelState));
            return () => { panelListeners.delete(listener); };
        },
        controlCourse(command: 'start' | 'stop' | 'continue', options: CourseRunOptions = {}) {
            const api = (pageWindow as any).WELearnExercise;
            if (command === 'stop') { api.stop(); return; }
            if (!['start', 'continue'].includes(command) || running || navigating) return;
            // Panel actions do not enable test answers, diagnostic starts or recording skips.
            void api.start({ maxPages: options.maxPages ?? 10, confirmCourseSubmission: true, skipUnanswered: true,
                skipMobileOnly: options.skipMobileOnly === true }, command === 'continue').catch((error: unknown) => publishPanel('error', String(error)));
        },
        get busy() { return running || navigating; },
        get outstanding() { return outstandingSnapshot(); },
        get navigation() { return navigation ? { ...navigation } : undefined; },
        setAnswerProvider(value?: AnswerProvider) { provider = value; },
        async recheckSubmission() {
            if (running || navigating) throw new Error('Course automation already running');
            const result = await request('inspect-recovery', undefined, 5000);
            if (!validRecovery(result)) throw new Error('Invalid submission recovery state');
            inspectedRecovery = result;
            if (result.state === 'retry-authorized') continuation = undefined;
            publishPanel();
            return { ...result };
        },
        async authorizeSubmissionRetry(attemptId: string) {
            if (running || navigating) throw new Error('Course automation already running');
            if (typeof attemptId !== 'string' || !/^[A-Za-z0-9_.-]{1,160}$/.test(attemptId)) throw new Error('Invalid submission attempt');
            const result = await request('authorize-retry', { recoveryAttemptId: attemptId }, 60000);
            if (!validRecovery(result)) throw new Error('Invalid submission recovery state');
            inspectedRecovery = result;
            if (result.state === 'retry-authorized') continuation = undefined;
            publishPanel();
            return { ...result };
        },
        async supplyAnswers(requestId: string, answers: string[]) {
            if (running || navigating) throw new Error('Course automation already running');
            const currentPage = frame()?.src;
            const request = answerRequest;
            if (!request || request.id !== requestId || request.page !== currentPage)
                throw new Error('补答请求已失效，请重新获取当前题目');
            if (!Array.isArray(answers) || answers.length !== request.questions.length
                || answers.some(answer => typeof answer !== 'string' || !answer.trim() || answer.length > 20000))
                throw new Error('请填写每道题的答案，每题不超过20000字');
            if (suppliedPage !== request.page) suppliedAnswers.clear();
            suppliedPage = request.page;
            request.questions.forEach((question, index) => suppliedAnswers.set(questionKey(question), answers[index].trim()));
            answerRequest = undefined;
            // Retry this page, never the next page; only native confirmed submission permits continuation.
            try {
                return await (pageWindow as any).WELearnExercise.start({ maxPages: 1, confirmCourseSubmission: true });
            } catch (error) {
                if (frame()?.src === request.page) {
                    answerRequest = { ...request, answers: answers.slice() };
                    publishPanel('error', String(error));
                }
                throw error;
            }
        },
        history,
        stop() {
            stopped = true;
            active?.abort();
            frame()?.contentWindow?.postMessage({ channel: CHANNEL, command: 'stop' }, COURSE_ORIGIN);
            for (const cancel of pending) cancel();
            publishPanel('stopped');
        },
        /** Reopen through the official menu without invoking the solver. Page auto-fill still follows user settings. */
        async visitPending(page: string): Promise<'advanced' | 'current' | 'stopped'> {
            if (running || navigating) throw new Error('Course automation already running');
            if (!outstanding.has(page)) throw new Error('Unknown pending course page');
            if (!pendingLink(page)) throw new Error('Pending course target is unavailable in the current directory');
            const target = frame();
            const source = target?.contentWindow;
            const previous = target?.src;
            if (!previous || !source) throw new Error('Course frame not available');
            if (coursePageKey(previous) === page) return 'current';
            stopped = false; navigating = true; active = new AbortController();
            publishPanel('navigating');
            let lease: string | undefined;
            try {
                const reservation = await request('reserve-navigation', undefined, 1000, active.signal);
                if (reservation.ready) lease = reservation.lease;
                if (!reservation.ready || reservation.page !== previous || frame() !== target || target.src !== previous)
                    throw new Error('Current page is busy or changed; pending navigation was not started');
                const link = pendingLink(page);
                if (!link) throw new Error('Pending course target was removed');
                navigation = { from: previous, target: link.getAttribute('onclick') || undefined };
                await advanceCourse(false, active.signal);
                continuation = undefined;
                return 'advanced';
            } catch (error) {
                if (stopped) return 'stopped';
                publishPanel('error', String(error));
                throw error;
            } finally {
                if (lease) source.postMessage({ channel: CHANNEL, command: 'release-navigation', id: lease }, COURSE_ORIGIN);
                active?.abort(); active = undefined; navigating = false;
                if (panelState.status !== 'error') publishPanel(stopped ? 'stopped' : outstanding.size ? 'pending' : 'finished');
            }
        },
        /** Timer navigation obtains a short child-side lease before touching NextSCO. */
        async navigateNext({ loop = false, signal }: { loop?: boolean; signal?: AbortSignal } = {}): Promise<'advanced' | 'complete' | 'busy'> {
            if (running || navigating) return 'busy';
            if (signal?.aborted) throw new Error('Course run cancelled');
            navigating = true;
            const target = frame();
            const source = target?.contentWindow;
            const previous = target?.src;
            let lease: string | undefined;
            try {
                const reservation = await request('reserve-navigation', undefined, 1000, signal);
                if (reservation.ready) lease = reservation.lease;
                if (signal?.aborted) throw new Error('Course run cancelled');
                if (!reservation.ready || reservation.page !== previous || frame() !== target || target?.src !== previous) return 'busy';
                return await advanceCourse(loop, signal);
            } finally {
                if (lease) source?.postMessage({ channel: CHANNEL, command: 'release-navigation', id: lease }, COURSE_ORIGIN);
                navigating = false;
            }
        },
        async continue(options: CourseRunOptions = {}) {
            return (pageWindow as any).WELearnExercise.start(options, true);
        },
        async start(options: CourseRunOptions = {}, resume = false) {
            if (running || navigating) throw new Error('Course automation already running');
            const limit = options.maxPages ?? 10;
            if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new Error('maxPages must be between 1 and 200');
            if (resume && !canContinue()) throw new Error('No valid continuation for the current page; start from the current page instead');
            const checkpoint = resume ? continuation : undefined;
            if (!resume) continuation = undefined;
            stopped = false; running = true; history.length = 0; pendingPages.length = 0; answerRequest = undefined; inspectedRecovery = undefined;
            record(hostDocument, 'continuous', 'start');
            publishPanel('running');
            active = new AbortController();
            try {
                if (checkpoint) {
                    let lease: string | undefined;
                    try {
                        const reservation = await request('reserve-navigation', undefined, 1000, active.signal);
                        if (reservation.ready) lease = reservation.lease;
                        if (!reservation.ready || reservation.page !== checkpoint.page || !canContinue())
                            throw new Error('Current page is busy or changed; continuation navigation was not started');
                        // Keep this exact target on failure; never submit the boundary page again.
                        navigation = { from: checkpoint.page, target: checkpoint.target };
                        await advanceCourse(false, active.signal);
                        continuation = undefined;
                    } finally {
                        if (lease) checkpoint.source?.postMessage({ channel: CHANNEL, command: 'release-navigation', id: lease }, COURSE_ORIGIN);
                    }
                }
                for (let page = 0; page < limit && !stopped; page++) {
                    let initialized = false;
                    for (const deadline = Date.now() + FRAME_READY_TIMEOUT_MS; Date.now() < deadline && !stopped;) {
                        try {
                            const response = await request('ping', undefined, 1000);
                            if (response.ready && response.page === frame()?.src) { initialized = true; break; }
                            await delay(100);
                        } catch { /* iframe initialization */ }
                    }
                    if (stopped) break;
                    if (!initialized) throw new Error('Course automation is not ready');
                    const result = await request('run', { ...options, expectedPage: frame()?.src, useHostProvider: !!provider || suppliedAnswers.size > 0 }, 180000);
                    // Only the host decides when an unfinished page can be left. Never
                    // advance on a failed/unknown submission or an unstarted assessment.
                    const status = result.submission.status;
                    const skipReason = options.skipRecording === true && status === 'needs-recording' ? 'recording'
                        : options.skipMobileOnly === true && result.kind === 'APP_ONLY' && status === 'app-required' ? 'mobile-only'
                        : options.skipUnanswered === true && ['needs-answer', 'unsupported-questions'].includes(status)
                            && !result.submission.recovery && !result.submission.persistence && !result.recording && !result.upload
                            && ['ET', 'MANIFEST', 'DATA_SOLUTION'].includes(result.kind) ? 'unanswered'
                        : undefined;
                    if (skipReason) { result.skipped = true; result.skipReason = skipReason; }
                    if (!options.testAnswers) observePractice(observedPage, result);
                    answerRequest = undefined;
                    if (result.submission.status === 'needs-answer' && result.page === frame()?.src) {
                        const candidate = { id: crypto.randomUUID(), page: result.page, questions: result.missingQuestions };
                        if (validAnswerRequest(candidate)) answerRequest = candidate;
                    }
                    history.push(result);
                    lastResultVersion = frameVersion;
                    const resolved = ['submitted', 'already-submitted', 'no-questions'].includes(result.submission.status);
                    if (!resolved) pendingPages.push(result);
                    const pageKey = coursePageKey(result.page);
                    if (pageKey) {
                        if (['submitted', 'already-submitted'].includes(result.submission.status)) {
                            outstanding.delete(pageKey); pendingTargets.delete(pageKey);
                        }
                        else if (!resolved) {
                            const current = result.page === frame()?.src && navigation?.from !== result.page
                                ? document.querySelector('li.courseware_current a') : null;
                            const title = current?.textContent?.trim();
                            const target = current?.getAttribute('onclick');
                            if (target) pendingTargets.set(pageKey, target);
                            outstanding.set(pageKey, { page: pageKey, label: title || `练习第 ${history.length} 页`, status: result.submission.status });
                        }
                    }
                    publishPanel('running');
                    if (!resolved && !skipReason) break;
                    if (stopped) break;
                    // Retain the exact next target if a session warning or failed
                    // request interrupts navigation after this page was handled.
                    rememberNextPage();
                    if (page + 1 === limit) break;
                    const advanced = await advanceCourse(false, active.signal);
                    continuation = undefined;
                    if (advanced === 'complete') break;
                    // The iframe may be replaced, so discover readiness through its new script.
                    let ready = false;
                    for (const deadline = Date.now() + FRAME_READY_TIMEOUT_MS; Date.now() < deadline && !stopped;) {
                        try {
                            const response = await request('ping', undefined, 1000);
                            if (response.ready && response.page === frame()?.src) { ready = true; break; }
                            await delay(100);
                        } catch { /* loading */ }
                    }
                    if (!ready && !stopped) throw new Error('Automation did not load in the next course page');
                }
                return { stopped, pages: history.slice(), pending: pendingPages.slice(), outstanding: outstandingSnapshot() };
            } catch (error) {
                if (stopped) return { stopped: true, pages: history.slice(), pending: pendingPages.slice(), outstanding: outstandingSnapshot() };
                record(observedPage, 'continuous', 'error');
                publishPanel('error', String(error));
                throw error;
            } finally {
                active?.abort(); active = undefined; running = false;
                if (panelState.status !== 'error') publishPanel(stopped ? 'stopped' : pendingPages.length ? 'pending' : 'finished');
                frame()?.contentWindow?.postMessage({ channel: CHANNEL, command: 'release' }, COURSE_ORIGIN);
            }
        },
    };
    window.addEventListener('pagehide', () => (pageWindow as any).WELearnExercise.stop());
    // A fast course frame can request state before the outer userscript loads.
    // Publish once after installation so that initial request is not lost.
    publishPanel();
}
