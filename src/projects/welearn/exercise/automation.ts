import type { Answer } from './main';
import { parseDataSolution } from './dataSolution/parser';
import { readUnifiedExercise, reportUnified, type PracticeOverlay } from '@api/unified-practice';
import { solveDataSolution } from './dataSolution/solver';
import { parseEt, unusedChoiceBlank } from './et/parser';
import { solveEt, questionFor as resolveEtQuestion } from './et/solver';
import { parseManifest } from './manifest/parser';
import { solveManifest } from './manifest/solver';
import { isManifestCourse, readManifestResource } from './manifest/resource';
import { visible, pageWindow, ANSWER_OVERLAYS, selectValue } from './controls';
import { acquireActivity, activityBusy } from './activity';
import { vocabularyPracticeAvailable, runVocabularyPractice } from './wordTest/automation';
import { prepareWriting, parseWriting, writingSubmissionEvidence, writingContext } from './writing';
import { submissionRecovery, recoveryOutcome } from './submission-recovery';
import type { SubmissionRecoveryState } from './submission-recovery';
import { courseReferences, lookupQuestion } from './references';
import { position, record } from '@api/telemetry';
import { exercisePage, courseKind, observeAnswers, observeSolved } from './metrics';

export interface ExerciseQuestion {
    id: string;
    type: string;
    context: string;
    courseUrl: string;
    options?: string[];
    context_text?: string;
    provenance?: import('../provenance').PageProvenance;
}
export interface CourseReference {
    question: Omit<ExerciseQuestion, 'provenance'>;
    answer: string;
    kind: string;
}
/** Display events travel beside an existing request. They never supply or authorize an answer. */
export interface AnswerStage {
    phase: 'querying' | 'queued' | 'generating' | 'error' | 'missing' | 'ready';
    notice?: string;
    source?: string;
    version?: string;
    key?: string;
    pageKey?: string;
}
export type Progress = (stage: AnswerStage) => void;
export type ExerciseDisplay = (answers: Answer[], page: string, signal?: AbortSignal) =>
    (answer: Answer, stage: AnswerStage | 'returned' | 'filled') => void;
export type AnswerProvider = ((question: ExerciseQuestion, signal?: AbortSignal, report?: Progress) => Promise<string | undefined>) & {
    collect?: (references: CourseReference[], signal?: AbortSignal) => Promise<void>;
};

/** Even a provider which ignores AbortSignal must not hold a stopped page run open. */
export function requestAnswer(provider: AnswerProvider, question: ExerciseQuestion, signal?: AbortSignal, report?: Progress): Promise<string | undefined> {
    check(signal);
    return new Promise((resolve, reject) => {
        const finish = () => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); };
        const cancel = () => { finish(); reject(new Error('Exercise run cancelled')); };
        const timer = setTimeout(() => { finish(); reject(new Error('Answer provider timed out')); }, 60000);
        signal?.addEventListener('abort', cancel, { once: true });
        Promise.resolve().then(() => { check(signal); return provider(question, signal, report); }).then(value => {
            finish();
            if (signal?.aborted) reject(new Error('Exercise run cancelled'));
            else resolve(value);
        }, error => { finish(); reject(error); });
    });
}
export interface RunOptions {
    display?: ExerciseDisplay;
    submit?: boolean;
    confirmCourseSubmission?: boolean;
    answerProvider?: AnswerProvider;
    signal?: AbortSignal;
    /** Explicit development-only fallback; never enabled by normal user settings. */
    testAnswers?: boolean;
    startCourseTest?: boolean;
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
// Self-assessment retains Submit after success. Only remember an observed
// successful submission; a pre-existing timestamp alone is not proof.
const submittedAssessments = new WeakMap<HTMLElement, { page: string; text: string; evidence: string }>();
function persistenceSubmissionStatus(status: string) {
    if (status === 'save-uncertain') return 'save-uncertain';
    if (status === 'commit-failed' || status === 'save-rejected') return 'save-failed';
}
function check(signal?: AbortSignal) {
    if (signal?.aborted) throw new Error('Exercise run cancelled');
}

export function action(label: RegExp): HTMLElement | undefined {
    const candidates = Array.from(document.querySelectorAll<HTMLElement>('button,a,input[type=submit],[data-controltype]'))
        .filter(e => visible(e) && !(e as HTMLButtonElement).disabled)
        .filter(e => label.test((e instanceof HTMLInputElement ? e.value : e.textContent || '').trim()));
    if (candidates.length > 1) throw new Error('Ambiguous course action');
    return candidates[0];
}

function mirrorSubmitControl(mirror: HTMLElement): Element | undefined {
    if (mirror.getAttribute('data-controltype') !== 'mirrorcmd') return;
    const reference = mirror.getAttribute('data-refids')?.split('|')[0];
    if (reference) return Array.from(document.querySelectorAll('[data-controltype="submit"]'))
        .find(e => e.getAttribute('data-id') === reference);
}

function submissionAction(): HTMLElement | undefined {
    const submit = action(/^(Submit|提交)$/i);
    if (submit) return submit;
    const mirror = action(/^Check$/i);
    // ADL turns repeat practice into a mirror of the hidden Submit control.
    // Do not treat arbitrary "Check" links (e.g. answer reveal) as submission.
    if (mirror && mirrorSubmitControl(mirror)) return mirror;
}

function completedPage() {
    const submit = action(/^(Submit|提交)$/i);
    if (submit?.getAttribute?.('data-controltype') === 'submit' && submit.hasAttribute('data-submitted')) {
        // Some ADL open questions intentionally keep Submit enabled after reload.
        // Require restored native state on the button and its questions, plus its
        // own filled time template. ADL does not restore submitinfo's submitted flag.
        const group = submit.closest('[data-controltype="group"]');
        const info = group && Array.from(group.querySelectorAll('[data-controltype="submitinfo"]'))
            .find(e => e.closest('[data-controltype="group"]') === group && /\[(?:LastTime|FirstTime)\]/.test(e.getAttribute('data-model') || ''));
        const questions = group ? Array.from(group.querySelectorAll('[data-controltype][data-score]'))
            .filter(e => e.closest('[data-controltype="group"]') === group) : [];
        if (info && /\d{4}[-/]\d{1,2}[-/]\d{1,2}\s+\d{1,2}:\d{2}/.test(info.textContent || '')
            && questions.length > 0 && questions.every(e => e.hasAttribute('data-submitted'))) return true;
    }
    const mirror = action(/^Check$/i);
    if (!submit && mirror && mirror.hasAttribute('data-submitted')
        && mirrorSubmitControl(mirror)?.hasAttribute('data-submitted')) return true;
    if (!action(/^(Submit|提交|Check)$/i) && action(/^Reset$/i)) return true;
    const writing = document.querySelector?.('.my_writing_submited .my_writing_content');
    if (!writing || !visible(writing) || !writing.textContent?.trim() || !writingSubmissionEvidence()) return false;
    const editors = Array.from(document.querySelectorAll('[data-controltype="writing"] textarea[data-itemtype="textarea"]'));
    return editors.length > 0 && !editors.some(visible);
}

/** Wait for route requests and rendered content, instead of treating the old page as ready. */
export async function waitForCourseReady(signal?: AbortSignal) {
    const url = location.href;
    const deadline = Date.now() + 15000;
    let changedAt = Date.now();
    const observer = new MutationObserver(() => { changedAt = Date.now(); });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    try {
        while (Date.now() < deadline) {
            check(signal);
            if (location.href !== url) throw new Error('Course changed while loading');
            const injector = (pageWindow as any).angular?.element(document.documentElement).injector();
            const pending = injector?.has('$http') ? injector.get('$http').pendingRequests.length : 0;
            const text = document.body?.innerText.trim() || '';
            if (document.readyState !== 'loading' && !pending && text && !/^loading[.\s…]*$/i.test(text) && Date.now() - changedAt >= 300) return;
            await wait(100);
        }
        throw new Error('Course content did not finish loading');
    } finally { observer.disconnect(); }
}

/** Read the current page structure; the course catalog is a hint, not a fixed whitelist. */
export async function readExercise(signal?: AbortSignal, ordinary = false): Promise<{ kind: string; answers: Answer[]; recordingRequired: boolean; upload: ReturnType<typeof inspectUpload> }> {
    if (!['centercourseware.sflep.com', 'appcourse.sflep.com'].includes(location.hostname)) throw new Error('Not a courseware frame');
    await waitForCourseReady(signal);
    const recordingRequired = hasRecordingTask();
    const upload = inspectUpload();
    const writing = parseWriting();
    let apply: PracticeOverlay | undefined;
    if (ordinary && !writing.length && !recordingRequired && !upload) {
        const remote = await readUnifiedExercise(signal, overlay=>{apply=overlay});
        if (remote) return { ...remote, recordingRequired, upload };
    }
    const local = (kind:string, answers:Answer[]) => {
        apply?.(kind,answers);
        return {kind,answers,recordingRequired,upload};
    };
    if (document.querySelector('[data-solution]') || document.querySelector('.self_assessment') || writing.length) return local('DATA_SOLUTION', [...parseDataSolution(), ...writing]);
    const etSelector = 'et-blank,et-choice,et-tof,et-select,et-matching,et-sort,et-checking';
    const etControls = Array.from(document.querySelectorAll<HTMLElement>(etSelector));
    if (etControls.length) {
        // Bind the live page before either network await. Binding only after the
        // response could attach an old reference to rebuilt controls with reused IDs.
        const assertControls = answerPreparationGuard(etControls.map((element, index) => ({
            element, index, type: element.tagName.toLowerCase(), text: '',
        })), location.href, signal);
        const assertResourcePage = () => {
            assertControls();
            const current = Array.from(document.querySelectorAll(etSelector));
            if (current.length !== etControls.length || current.some((element, index) => element !== etControls[index]))
                throw new Error('Course questions changed during resource loading');
        };
        const route = location.hash.slice(1).split('?')[0];
        if (!route.startsWith('/')) throw new Error('Unsupported course resource route');
        const base = new URL('./', location.href);
        const response = await fetch(new URL(`data${route}.html`, base), { signal });
        assertResourcePage();
        if (!response.ok) throw new Error(`Course resource HTTP ${response.status}`);
        const text = await response.text();
        assertResourcePage();
        const parsed = parseEt(new DOMParser().parseFromString(text, 'text/html'));
        // The source-only parser returns nodes in a separate document. Bind the
        // actual course control before sending a prompt or waiting for its reply.
        const answers = parsed.map(answer => answer.type === 'et-reference' ? answer
            : { ...answer, etSource: answer.element, element: resolveEtQuestion(answer) });
        return local('ET',answers);
    }
    if (isManifestCourse() && document.querySelector('#divTest .pattern'))
        return local('MANIFEST',parseManifest(await readManifestResource(signal)));
    return { kind: upload ? 'UPLOAD' : recordingRequired ? 'SPEAKING' : 'NO_QUESTIONS', answers: [], recordingRequired, upload };
}

function legacyRecordingControls() {
    return Array.from(document.querySelectorAll<HTMLElement>('[data-xbindclick="record"],[data-controltype="record"]'))
        .filter(e => (e.getAttribute?.('data-xbindclick') === 'record' || e.getAttribute?.('data-controltype') === 'record')
            && !e.closest?.(ANSWER_OVERLAYS) && visible(e));
}

export function hasRecordingTask() {
    const followMe = document.querySelector<HTMLElement>('et-follow-me');
    return !!document.querySelector('et-talk,et-recorder') || !!(followMe && visible(followMe)) || legacyRecordingControls().length > 0;
}

export function hasAppOnlyExercise() {
    const required = /请使用WE Learn移动应用扫描二维码，进行该练习/;
    return Array.from(document.querySelectorAll('.qr_frame')).some(frame => visible(frame)
        && required.test(frame.querySelector?.('.qr_intro')?.textContent || ''))
        || Array.from(document.querySelectorAll('.qrcode_text')).some(text => visible(text)
            && required.test(text.textContent || ''));
}

/** Known ADL media assignment controls; never open the camera or file chooser. */
export function inspectUpload() {
    const actions = Array.from(document.querySelectorAll('[data-xbindclick="choicePhoto"],[data-xbindclick="takePhoto"],[data-xbindclick="choiceVideo"],[data-xbindclick="takeVideo"]'))
        .filter(e => visible(e))
        .map(e => e.getAttribute?.('data-xbindclick'))
        .filter((value): value is string => !!value && ['choicePhoto', 'takePhoto', 'choiceVideo', 'takeVideo'].includes(value));
    const hasVideo = actions.some(value => value.endsWith('Video'));
    const hasImage = actions.some(value => value.endsWith('Photo'));
    return actions.length ? { reason: hasVideo ? hasImage ? 'media-upload-required' : 'video-upload-required' : 'image-upload-required', actions: [...new Set(actions)] } : undefined;
}

function submittedEvidence(): string {
    const writing = writingSubmissionEvidence();
    if (writing) return writing;
    // A percentage can be visible before submission. It is not evidence by itself.
    const text = document.body.innerText;
    return text.match(/(?:最新答题时间|首次答题正确率|上次在|提交时间)[^\n]{0,120}/g)?.join('\n') || '';
}

/** Inspect capability only; never allocate a recording or alter completion state. */
export function inspectRecording() {
    const followMe = document.querySelector<HTMLElement>('et-follow-me');
    const activeFollowMe = followMe && visible(followMe) ? followMe : undefined;
    // ADL's native app recording bridge differs from the Angular recorder.
    // Its presence does not prove that the Angular InitRecord API is required.
    if (!document.querySelector('et-talk,et-recorder') && !activeFollowMe && hasRecordingTask()) {
        // The observed ADL recorder passes data-script to the native evaluator.
        // Missing/empty script can be populated later, so do not assert unscored.
        const scored = legacyRecordingControls().some(e => e.getAttribute?.('data-controltype') === 'record'
            && !!e.getAttribute?.('data-script')?.trim()) ? true : undefined;
        return { scored, mobile: undefined, bridge: 'unknown' as const, reason: 'legacy-recording-required' };
    }
    const angular = (pageWindow as any).angular;
    let scored = false;
    let mobile: boolean | undefined;
    let followMeMobile: boolean | undefined;
    try {
        const injector = angular?.element(document.body).injector();
        if (injector?.has('appConfig')) mobile = !!injector.get('appConfig').mobile;
        for (const node of Array.from(document.querySelectorAll('et-talk,et-recorder'))) {
            const ctrl = angular?.element(node).controller(node.tagName?.toLowerCase() === 'et-talk' ? 'etTalk' : 'etRecorder');
            if (ctrl?.isScored === true) scored = true;
        }
        if (activeFollowMe) {
            const ctrl = angular?.element(activeFollowMe).controller('etFollowMe');
            if (typeof ctrl?.isMobile === 'boolean') followMeMobile = ctrl.isMobile;
        }
    } catch { /* Missing controller data is not evidence of a working recorder. */ }
    let bridge: 'available' | 'missing' | 'unknown' = 'unknown';
    try {
        let host: any = pageWindow;
        for (let depth = 0; host && depth < 10; depth++) {
            if (host.API_1484_11) {
                bridge = typeof host.InitRecord === 'function' && typeof host.StopRecord === 'function' ? 'available' : 'missing';
                break;
            }
            if (!host.parent || host.parent === host) break;
            host = host.parent;
        }
    } catch { /* Cross-origin access can prevent inspection; report unknown. */ }
    const reason = followMeMobile === false || (scored && mobile === false) ? 'app-required'
        : mobile === true ? 'native-recording-required'
        : bridge === 'missing' ? 'recording-bridge-missing' : 'audio-response-required';
    return { scored, mobile, bridge, reason };
}

/** Observe the existing LMS commit without changing its result or sending extra requests. */
export function observePersistence(root: any = pageWindow) {
    let environment: 'trial' | 'study' | 'unknown' = 'unknown';
    let api: any;
    let apiHost: any;
    let mobileStudy = false;
    try {
        let host = root;
        for (let depth = 0; host && depth < 10; depth++) {
            if (host.location?.hostname === 'welearn.sflep.com') {
                if (/^\/(?:Course|app)\/TryCourse\.aspx$/i.test(host.location.pathname)) environment = 'trial';
                if (/^\/student\/StudyCourse\.aspx$/i.test(host.location.pathname)) environment = 'study';
                if (/^\/app\/onlineCourse\.aspx$/i.test(host.location.pathname)) { environment = 'study'; mobileStudy = true; }
            }
            if (host.API_1484_11) { api = host.API_1484_11; apiHost = host; break; }
            if (!host.parent || host.parent === host) break;
            host = host.parent;
        }
    } catch { /* Cross-origin or unavailable LMS: leave persistence unverified. */ }
    const commits: { accepted: boolean; errorCode?: string }[] = [];
    const saves: { accepted?: boolean; error?: 'native-network-unknown' }[] = [];
    let commitDepth = 0;
    const original = api?.Commit;
    const descriptor = api && Object.getOwnPropertyDescriptor(api, 'Commit');
    let installed = false;
    const wrapped = function(this: any, ...args: any[]) {
        commitDepth++;
        try {
            const result = original.apply(this, args);
            const accepted = result === true || result === 'true' || result === 1 || result === '1';
            let errorCode: string | undefined;
            // Error retrieval is read-only and must not replace the original result.
            try { if (typeof this.GetLastError === 'function') errorCode = String(this.GetLastError()); } catch {}
            commits.push({ accepted, errorCode });
            return result;
        } catch (error) {
            commits.push({ accepted: false });
            throw error;
        } finally { commitDepth--; }
    };
    if (typeof original === 'function') {
        try {
            Object.defineProperty(api, 'Commit', descriptor ? { ...descriptor, value: wrapped } : { configurable: true, writable: true, value: wrapped });
            installed = api.Commit === wrapped;
        } catch { /* Non-writable APIs cannot be observed. */ }
    }
    // The formal host's Commit ignores SetStudyInfo's boolean return. Observe that
    // native result within this API's Commit only; never retry or alter the save.
    const originalSave = apiHost?.SetStudyInfo;
    const saveDescriptor = apiHost && Object.getOwnPropertyDescriptor(apiHost, 'SetStudyInfo');
    let saveInstalled = false;
    const wrappedSave = function(this: any, ...args: any[]) {
        const relevant = commitDepth > 0 && args[0] === api;
        try {
            const result = originalSave.apply(this, args);
            if (relevant) saves.push({ accepted: result === true || result === 'true' ? true
                : result === false || result === 'false' ? false : undefined });
            return result;
        } catch (error) { if (relevant) saves.push({ accepted: false }); throw error; }
    };
    if (installed && environment === 'study' && !mobileStudy && typeof originalSave === 'function') {
        try {
            Object.defineProperty(apiHost, 'SetStudyInfo', saveDescriptor ? { ...saveDescriptor, value: wrappedSave }
                : { configurable: true, writable: true, value: wrappedSave });
            saveInstalled = apiHost.SetStudyInfo === wrappedSave;
        } catch { /* Unknown or immutable native save API remains unverified. */ }
    }
    // The observed mobile host returns before ssit.asyn's callback. Its immediate
    // SetStudyInfo false is not a rejection. Observe only the callback belonging
    // to the save issued inside this Commit, without retrying or changing it.
    const bridge = mobileStudy ? apiHost?.dsBridge : undefined;
    const originalCall = bridge?.call;
    const callDescriptor = bridge && Object.getOwnPropertyDescriptor(bridge, 'call');
    let callInstalled = false;
    const wrappedCall = function(this: any, ...args: any[]) {
        if (commitDepth <= 0 || args[0] !== 'ssit.asyn' || args[1]?.action !== 'setscoinfo_v7' || typeof args[2] !== 'function')
            return originalCall.apply(this, args);
        const save: { accepted?: boolean; error?: 'native-network-unknown' } = {};
        saves.push(save);
        const callback = args[2];
        args[2] = function(this: any, ...callbackArgs: any[]) {
            try {
                const data = typeof callbackArgs[0] === 'string' ? JSON.parse(callbackArgs[0]) : callbackArgs[0];
                delete save.error;
                if (data?.ret === 0 || data?.ret === '0') {
                    save.accepted = data.info === true || data.info === 'true' ? true
                        : data.info === false || data.info === 'false' ? false : undefined;
                } else if (data?.ret === 999 || data?.ret === '999') {
                    // The observed Android bridge synthesizes 999 for offline,
                    // timeout and exception paths after caching the save locally.
                    // It is not evidence of a server-side rejection or no write.
                    save.accepted = undefined;
                    save.error = 'native-network-unknown';
                }
            } catch { /* Preserve malformed responses for the original callback. */ }
            return callback.apply(this, callbackArgs);
        };
        try { return originalCall.apply(this, args); }
        catch (error) {
            // Dispatch can throw after handing the request to native code. A
            // publisher callback can also throw after an actual response; keep
            // that response instead of replacing it with a synthetic rejection.
            if (save.accepted === undefined) save.error = 'native-network-unknown';
            throw error;
        }
    };
    if (installed && mobileStudy && typeof originalCall === 'function') {
        try {
            Object.defineProperty(bridge, 'call', callDescriptor ? { ...callDescriptor, value: wrappedCall }
                : { configurable: true, writable: true, value: wrappedCall });
            callInstalled = bridge.call === wrappedCall;
        } catch { /* A missing or immutable bridge leaves saving unverified. */ }
    }
    return () => {
        if (installed && api.Commit === wrapped) {
            if (descriptor) Object.defineProperty(api, 'Commit', descriptor);
            else delete api.Commit;
            installed = false;
        }
        if (saveInstalled && apiHost.SetStudyInfo === wrappedSave) {
            if (saveDescriptor) Object.defineProperty(apiHost, 'SetStudyInfo', saveDescriptor);
            else delete apiHost.SetStudyInfo;
            saveInstalled = false;
        }
        if (callInstalled && bridge.call === wrappedCall) {
            if (callDescriptor) Object.defineProperty(bridge, 'call', callDescriptor);
            else delete bridge.call;
            callInstalled = false;
        }
        const failed = commits.some(c => !c.accepted || (c.errorCode !== undefined && c.errorCode !== '' && c.errorCode !== '0'));
        return { environment, status: saves.some(s => s.error === 'native-network-unknown') ? 'save-uncertain'
            : failed ? 'commit-failed' : saves.some(s => s.accepted === false) ? 'save-rejected'
            : environment === 'trial' ? 'trial-no-save' : saves.length && saves.every(s => s.accepted === true) ? 'save-accepted-unverified'
            : commits.length ? 'commit-accepted-unverified' : 'unverified', commits: commits.slice(), saves: saves.map(save => ({ ...save })) };
    };
}

export async function submitExercise(options: RunOptions = {}) {
    if (!submissionAction() && !completedPage()) return { status: 'no-submit', evidence: submittedEvidence() };
    const recovery = await submissionRecovery(pageWindow).inspect();
    if (recovery.reason === 'accepted-unverified' && completedPage()) return restoredSubmission(recovery);
    const operation = submissionAction()?.textContent?.trim().toLowerCase() === 'check' ? 'check' : 'submit';
    let saveStatus: string | undefined;
    return submissionRecovery(pageWindow).run(operation,
        beforeDispatch => submitWithPersistence(options, beforeDispatch, operation, status => { saveStatus = status; }), () => saveStatus);
}

function restoredSubmission(recovery: SubmissionRecoveryState) {
    return { status: 'already-submitted', operation: 'recovery', evidence: submittedEvidence(),
        persistence: { status: recovery.saveStatus || 'unverified', source: 'journal' },
        recovery: { ...recovery, nativeRestored: !recovery.sameDocument } };
}

function unchangedAcceptedAssessment(recovery: SubmissionRecoveryState, page: string) {
    if (recovery.reason !== 'accepted-unverified' || !recovery.sameDocument) return false;
    const answers = document.querySelector('.self_assessment') ? parseDataSolution()
        : document.querySelector('et-checking') ? parseEt(document) : [];
    if (answers.length !== 1 || !['et-checking', 'adl-self-assessment'].includes(answers[0].type)) return false;
    const remembered = submittedAssessments.get(answers[0].element);
    return !!remembered && remembered.page === page && remembered.text === answers[0].text
        && !!remembered.evidence && remembered.evidence === submittedEvidence();
}

function currentSubmissionRecovery() {
    return submissionRecovery(pageWindow, vocabularyPracticeAvailable() ? 'vocabulary' : 'page');
}

export async function inspectSubmissionRecovery() {
    const recovery = await currentSubmissionRecovery().inspect();
    return { ...recovery, nativeRestored: !recovery.sameDocument && completedPage() };
}

export async function authorizeSubmissionRetry(attemptId: string) {
    return currentSubmissionRecovery().authorizeRetry(attemptId, () => pageWindow.confirm(
        '确认本页尚未提交，也没有正在进行的提交？\n确认后可手动重试，本次不会提交。'));
}

async function submitWithPersistence(options: RunOptions, beforeDispatch: () => Promise<void>, operation: string, observeSave: (status: string) => void) {
    const original = pageWindow.confirm;
    const finishPersistence = observePersistence();
    // Older courseware asks asynchronously (after its 300 ms save debounce).
    if (options.confirmCourseSubmission) pageWindow.confirm = message => /(?:习题答案|客观题的作答).*提交一次.*(?:继续提交|确定现在提交)|^习作(?:共能提交\d+次|还能提交\d+次|最后一次提交)，您是否确认提交？$/.test(message || '') ? true : original.call(pageWindow, message);
    try {
        const result = await submitAndVerify(options, beforeDispatch);
        const persistence = finishPersistence();
        const outcome = { ...result, status: persistenceSubmissionStatus(persistence.status) || result.status, operation, persistence };
        return outcome;
    } finally {
        pageWindow.confirm = original;
        observeSave(finishPersistence().status);
    }
}

/** Different questions must not write the same publisher interaction record. */
export function dataSolutionIdentityConflicts(root: ParentNode = document) {
    const pages = new Map<Element | ParentNode, Map<string, string[]>>();
    for (const control of Array.from(root.querySelectorAll('[data-controltype][data-id]'))) {
        const type = control.getAttribute?.('data-controltype') || '';
        if (!['filling', 'fillinglong', 'choice'].includes(type) || control.closest?.(ANSWER_OVERLAYS)) continue;
        const scope = control.closest?.('[data-controltype="page"]');
        if (!visible(scope || control)) continue;
        const id = control.getAttribute('data-id')?.trim();
        if (!id) continue;
        const key = scope || root;
        let ids = pages.get(key);
        if (!ids) pages.set(key, ids = new Map());
        const types = ids.get(id) || [];
        types.push(type); ids.set(id, types);
    }
    return Array.from(pages.values()).flatMap(ids => Array.from(ids, ([id, types]) => ({ id, types })).filter(c => c.types.length > 1));
}

async function submitAndVerify(options: RunOptions, beforeDispatch: () => Promise<void>) {
    check(options.signal);
    const before = submittedEvidence();
    if (completedPage()) return { status: 'already-submitted', evidence: before };
    const conflicts = dataSolutionIdentityConflicts();
    if (conflicts.length) return { status: 'incomplete', reason: 'duplicate-interaction-id', conflicts,
        evidence: `课件题目标识重复，提交会覆盖答案：${conflicts.map(c => c.id).join(', ')}` };
    const submit = submissionAction();
    if (!submit) return { status: completedPage() ? 'already-submitted' : 'no-submit', evidence: before };
    const label = submit.textContent?.trim() || 'Submit';
    const control = label.toLowerCase() === 'check' ? mirrorSubmitControl(submit) : submit;
    const wasSubmitted = control?.hasAttribute?.('data-submitted');
    await beforeDispatch();
    check(options.signal);
    submit.click();
    let confirmed = false;
    for (let n = 0; n < 80; n++) {
        check(options.signal);
        await wait(100);
        check(options.signal);
        await beforeDispatch();
        check(options.signal);
        const text = document.body.innerText;
        const failure = text.match(/还有\d+题未完成[^\n]*|请全部完成再提交[^\n]*|提交失败[^\n]*/)?.[0];
        if (failure) return { status: 'incomplete', evidence: failure };
        const confirm = action(/^(继续提交|是|Yes)$/i);
        if (confirm && /确认提交|确定现在提交|只能提交一次/.test(text)) {
            if (!options.confirmCourseSubmission) return { status: 'confirmation-required', evidence: '' };
            if (!confirmed) { await beforeDispatch(); check(options.signal); confirm.click(); confirmed = true; }
            continue;
        }
        const evidence = submittedEvidence();
        if (wasSubmitted === false && control?.hasAttribute('data-submitted')) {
            return { status: 'submitted', evidence: `${label} accepted by course control` };
        }
        if ((evidence && evidence !== before) || completedPage()) {
            return { status: 'submitted', evidence: evidence && evidence !== before ? evidence : `${label} completed; Reset visible` };
        }
    }
    return { status: 'unverified', evidence: submittedEvidence() };
}

/** One run owns the current page; no manual fill or implicit placeholder fallback. */
/** Panel actions use the same solvers and execution lock as a whole-page run. */
export async function fillSingleAnswer(answer: Answer, kind: 'ET' | 'DATA_SOLUTION' | 'MANIFEST', page: string) {
    if (activityBusy() || (pageWindow as any).WELearnExercise?.busy || (pageWindow as any).WELearnExercise?.managed)
        throw new Error('连续练习正在运行，请先停止后再单题填入');
    if (location.href !== page) throw new Error('题目页面已切换，请使用当前页面的答案');
    const release = acquireActivity();
    const abort = new AbortController();
    const cancel = () => abort.abort();
    window.addEventListener('hashchange', cancel);
    window.addEventListener('pagehide', cancel);
    try {
        const result = await (kind === 'ET' ? solveEt : kind === 'MANIFEST' ? solveManifest : solveDataSolution)([answer], abort.signal);
        check(abort.signal);
        if (location.href !== page) throw new Error('题目页面已切换');
        if (result.unresolved.length || result.filled !== 1) throw new Error('该题尚无可填入的答案');
        return result;
    } finally {
        window.removeEventListener('hashchange', cancel);
        window.removeEventListener('pagehide', cancel);
        release();
    }
}

export function answerContext(answer: Answer) {
    if (typeof answer.manifestContext === 'string') return answer.manifestContext;
    if (answer.type === 'adl-self-assessment') return 'Self-assessment: supply one-based option numbers in row order, separated by commas. Do not infer personal mastery.\n'
        + (answer.element.textContent || '').trim();
    const scopedWriting = writingContext(answer.element);
    if (scopedWriting !== undefined) return scopedWriting;
    const scopedLongAnswer = longAnswerContext(answer.element);
    if (scopedLongAnswer !== undefined) return scopedLongAnswer;
    const root = answer.element?.closest('et-item,article,section,li') || answer.element?.parentElement;
    if (!root) return '';
    const roots = [root];
    // Older writing pages place directions and criteria in the article immediately
    // before the editor. Bind only this explicit, single-editor layout.
    const prior = root.previousElementSibling;
    if (answer.element.matches?.('[data-controltype="writing"] textarea[data-itemtype="textarea"]')
        && root.matches?.('article') && prior?.matches('article')
        && prior.querySelector('.directionsubtitle') && prior.querySelector('.writing_tip')
        && !prior.querySelector('input,textarea,select,[contenteditable],[data-controltype="writing"]')) {
        const editors = root.querySelectorAll('[data-controltype="writing"] textarea[data-itemtype="textarea"]');
        if (editors.length === 1 && editors[0] === answer.element) roots.unshift(prior);
    }
    return roots.map(part => {
        const copy = part.cloneNode?.(true) as Element | undefined;
        if (!copy) return (part.textContent || '').trim();
        // Player clocks, grading feedback and learner input are not question text.
        // They change after writing/Next even when the same preloaded question remains.
        copy.querySelectorAll('script,style,output,.video-js,.audio_play_box,et-video,et-audio,et-my-words,et-item > .controls,' +
            '[data-itemtype="result"],[data-controltype="submitinfo"],.cmdbox,' + ANSWER_OVERLAYS)
            .forEach(node => node.remove());
        copy.querySelectorAll('input,textarea,[contenteditable]').forEach(node => { node.textContent = ''; });
        return (copy.textContent || '').replace(/\s+/g, ' ').trim();
    }).filter(Boolean).join(' ');
}

/** Publisher ADL pages share an article but give each long answer its own numbered row. */
function longAnswerContext(element: HTMLElement): string | undefined {
    if (!element?.matches?.('textarea[data-solution]')) return undefined;
    const control = element.closest('[data-controltype="fillinglong"]');
    const row = control?.closest('.p.filling.normal_filling');
    if (!row) return undefined;
    const article = row.closest('article');
    const fields = row.querySelectorAll('textarea[data-solution]');
    // Do not turn an ambiguous row back into an entire article for the model.
    if (!article || fields.length !== 1 || fields[0] !== element) return '';
    const clean = (source: Element) => {
        const copy = source.cloneNode(true) as Element;
        copy.querySelectorAll('script,style,output,input,textarea,select,[contenteditable],[data-itemtype="result"],.cmdbox,[data-controltype="submitinfo"],.script_note,.script_content,'+ANSWER_OVERLAYS)
            .forEach(node => node.remove());
        copy.querySelectorAll('p,div,li,tr,td,th,br').forEach(node => node.append(copy.ownerDocument.createTextNode(' ')));
        return (copy.textContent || '').replace(/\s+/g, ' ').trim();
    };
    // Only this observed layout may contribute shared material. Unknown additional
    // question components must not silently become context for this one response.
    const sharedCopy = article.cloneNode(true) as Element;
    sharedCopy.querySelectorAll('.p.filling.normal_filling').forEach(node => node.remove());
    if (sharedCopy.querySelector('textarea[data-solution],[data-controltype="choice"],[data-controltype="filling"]')) return '';
    const question = clean(row);
    if (!question || /^\d+[.)]?\s*$/.test(question)) return '';
    const shared = clean(sharedCopy);
    return `Current question (answer only this question): ${question}`
        + (shared ? `\nShared material: ${shared}` : '');
}
function questionForAnswer(answer: Answer, page: string): ExerciseQuestion {
    const structured = lookupQuestion(answer, page);
    if (structured) return structured;
    return { id: answer.element?.id || `${answer.type}:${answer.index}`, type: answer.type,
        context: answerContext(answer).slice(0, 24000), courseUrl: page };
}
function answerSignature(answer: Answer, sourceText: string) {
    return JSON.stringify([answer.type, sourceText, answer.element?.id, answerContext(answer)]);
}

/** Bind asynchronous preparation to the original questions and learner input. */
function answerPreparationGuard(answers: Answer[], page: string, signal?: AbortSignal) {
    const selector = 'input,textarea,select,[contenteditable]';
    const controls = (element: HTMLElement) => element.matches?.(selector) ? [element]
        : Array.from(element.querySelectorAll?.<HTMLElement>(selector) || []);
    const value = (element: HTMLElement) => JSON.stringify([
        (element as HTMLInputElement).value, (element as HTMLInputElement).checked,
        (element as HTMLInputElement).disabled, (element as HTMLInputElement).readOnly,
        element.hasAttribute?.('contenteditable') ? element.textContent : undefined,
    ]);
    const snapshots = answers.map(answer => {
        const element = answer.element;
        return { answer, element, parent: element?.parentElement, source: answer.text,
            signature: answerSignature(answer, answer.text),
            declared: element?.getAttribute?.('data-solution'), selected: element?.getAttribute?.('data-choiced'),
            inputs: element ? controls(element).map(control => ({ control, value: value(control) })) : [] };
    });
    return () => {
        check(signal);
        if (location.href !== page) throw new Error('Course changed during answer preparation');
        for (const snapshot of snapshots) {
            const { answer, element } = snapshot;
            if (element?.isConnected === false || element?.parentElement !== snapshot.parent
                || answerSignature(answer, snapshot.source) !== snapshot.signature
                || element?.getAttribute?.('data-solution') !== snapshot.declared
                || element?.getAttribute?.('data-choiced') !== snapshot.selected)
                throw new Error('题目或控件在等待答案时发生变化，请重新运行当前页');
            const current = element ? controls(element) : [];
            if (current.length !== snapshot.inputs.length || current.some((control, index) =>
                control !== snapshot.inputs[index].control || value(control) !== snapshot.inputs[index].value))
                throw new Error('输入控件或已填写内容在等待答案时发生变化，请重新运行当前页');
            answer.assertCurrent?.();
        }
    };
}

export async function runExercisePage(options: RunOptions = {}) {
    const release = acquireActivity();
    const page = location.href;
    try {
        check(options.signal);
        await waitForCourseReady(options.signal);
        if (hasAppOnlyExercise()) return { kind: 'APP_ONLY', page, filled: 0, testAnswersUsed: 0, unresolved: [],
            submission: { status: 'app-required', evidence: 'This exercise explicitly requires the WE Learn mobile app' } };
        const recovery = submissionAction() || vocabularyPracticeAvailable() || completedPage()
            ? await currentSubmissionRecovery().inspect() : { state: 'clear' as const };
        if (unchangedAcceptedAssessment(recovery, page)) return { kind: 'COMPLETED', page, filled: 0, testAnswersUsed: 0, unresolved: [],
            submission: restoredSubmission(recovery) };
        if (recovery.state === 'blocked' && (options.submit || recovery.attemptId)
            && !(recovery.reason === 'accepted-unverified' && completedPage())) return {
            kind: 'SAVE_FAILED', page, filled: 0, testAnswersUsed: 0, unresolved: [],
            submission: recoveryOutcome(recovery) };
        if (await prepareWriting(options.signal) === 'completed') return { kind: 'WRITING', page, filled: 0, testAnswersUsed: 0, unresolved: [],
            submission: recovery.reason === 'accepted-unverified' ? restoredSubmission(recovery)
                : { status: 'already-submitted', evidence: document.querySelector('#divSubmitInfoShow')?.textContent || '' } };
        if (vocabularyPracticeAvailable()) {
            if (!options.submit) return { kind: 'VOCABULARY', page, filled: 0, testAnswersUsed: 0, unresolved: [],
                submission: { status: 'not-requested', evidence: 'Vocabulary choices submit immediately; submit mode is required' } };
            let saveStatus: string | undefined;
            return submissionRecovery(pageWindow, 'vocabulary').run('vocabulary', async beforeDispatch => {
                const finish = observePersistence();
                try {
                    const result = await runVocabularyPractice(options.signal, beforeDispatch);
                    const persistence = finish();
                    return { ...result, submission: { ...result.submission, status: persistenceSubmissionStatus(persistence.status) || result.submission.status, persistence } };
                } finally { saveStatus = finish().status; }
            }, () => saveStatus).then(result => 'kind' in result ? result : { kind: 'VOCABULARY', page, filled: 0, testAnswersUsed: 0, unresolved: [], submission: result });
        }
        if (completedPage()) {
            const upload = inspectUpload();
            if (upload) return { kind: 'UPLOAD', page, filled: 0, testAnswersUsed: 0, unresolved: [], upload,
                submission: { status: 'needs-upload', evidence: upload.reason } };
            if (hasRecordingTask()) {
                const recording = inspectRecording();
                return { kind: 'SPEAKING', page, filled: 0, testAnswersUsed: 0, unresolved: [], recording,
                    submission: { status: 'needs-recording', evidence: recording.reason } };
            }
            return { kind: 'COMPLETED', page, filled: 0, testAnswersUsed: 0, unresolved: [], submission: recovery.reason === 'accepted-unverified'
                ? restoredSubmission(recovery) : { status: 'already-submitted', evidence: submittedEvidence() || 'Native submission state restored' } };
        }
        const start = document.querySelector<HTMLElement>('button[data-click="CourseService.controlTypes.gdctestmyself.events.___pretest_start"]');
        if (start && visible(start)) {
            if (!options.startCourseTest) return { kind: 'COURSE_TEST', page, filled: 0, testAnswersUsed: 0, unresolved: [], submission: { status: 'start-required', evidence: 'Course diagnostic test requires explicit startCourseTest' } };
            start.click();
            for (let n = 0; n < 80 && visible(start); n++) {
                check(options.signal);
                await wait(100);
                if (/诊断性测试只能提交一次，现在开始测试吗/.test(document.body.innerText)) action(/^Yes$/i)?.click();
            }
            if (visible(start)) throw new Error('Course diagnostic test did not load');
        }
        const written = new WeakMap<HTMLElement, string>();
        let totalFilled = 0;
        let totalTestAnswers = 0;
        for (let screen = 0; ; screen++) {
            const { kind, answers: parsed, recordingRequired, upload } = await readExercise(options.signal,
                !options.testAnswers && !start && !options.startCourseTest);
            const scope = exercisePage();
            if (!options.testAnswers) observeAnswers(scope, courseKind(kind), parsed, screen);
            // Some courses preload all screens; others create new controls after Next.
            // Reused controls with a changed question or source answer must be filled again.
            const sources = new Map(parsed.map(answer => [answer, answer.text]));
            const answers = parsed.filter(answer => !answer.element || written.get(answer.element) !== answerSignature(answer, answer.text));
            const display = !options.testAnswers && options.display ? options.display(answers, page, options.signal) : undefined;
            if (options.answerProvider?.collect && !options.testAnswers && !start && !options.startCourseTest && answers.some(a=>!a.unified)) {
                const references = courseReferences(answers, kind, page);
                if (references.length) {
                    const current = answerPreparationGuard(parsed, page, options.signal);
                    for (let offset = 0; offset < references.length; offset += 100) { current(); await options.answerProvider.collect(references.slice(offset, offset + 100), options.signal); }
                    current();
                }
            }
            const missing = answers.filter(a => a.type !== 'et-reference' && !a.unsupported && !a.text?.trim());
            const assertPrepared = options.answerProvider && missing.length ? answerPreparationGuard(parsed, page, options.signal) : undefined;
            let testAnswersUsed = 0;
            for (const answer of missing) {
                check(options.signal);
                if (kind === 'ET' && ['et-blank', 'et-textarea'].includes(answer.type)
                    && unusedChoiceBlank(answer, answers)) continue;
                if (!options.answerProvider) {
                    if (options.testAnswers && ['open', 'blank', 'et-blank', 'et-textarea'].includes(answer.type)) {
                        answer.text = ['open', 'et-textarea'].includes(answer.type)
                            ? 'I believe that clear goals and regular practice can help us make steady progress. We should learn from our experiences and remain open to new ideas.'
                            : 'learning';
                        testAnswersUsed++;
                    }
                    continue;
                }
                const question = questionForAnswer(answer, page);
                if (!options.testAnswers) record(position(position(scope, screen), parsed.indexOf(answer)),
                    'parse', question.context.trim() ? 'ok' : 'no_prompt', courseKind(kind));
                if (!question.context.trim()) continue; // Ambiguous parsing must not spend a model request.
                assertPrepared?.();
                let source: string | undefined;
                const result = await requestAnswer(options.answerProvider, question, options.signal, stage => {
                    if (stage.phase === 'ready') source = stage.source;
                    display?.(answer, stage);
                });
                assertPrepared?.();
                if (result?.trim()) {
                    if (answer.type === 'et-select' && source === 'guest_reference_corroborated') {
                        const label = question.options?.[Number(result) - 1];
                        answer.text = label && selectValue(answer.element, label) || '';
                    } else answer.text = result.trim();
                }
                display?.(answer, 'returned');
            }
            check(options.signal);
            if (location.href !== page) throw new Error('Course changed during answer preparation');
            assertPrepared?.();
            const solved = kind === 'ET' ? await solveEt(answers, options.signal) : kind === 'DATA_SOLUTION' ? await solveDataSolution(answers, options.signal) : kind === 'MANIFEST' ? await solveManifest(answers, options.signal) : { filled: 0, unresolved: [] };
            check(options.signal);
            if (location.href !== page) throw new Error('Course changed during answer entry');
            if (!options.testAnswers) observeSolved(scope, courseKind(kind), parsed, solved.unresolved, screen, answers);
            if (!options.testAnswers && answers.some(a=>a.unified)) void reportUnified(answers, solved.unresolved);
            for (const answer of answers) {
                if (answer.element && !solved.unresolved.includes(answer)) written.set(answer.element, answerSignature(answer, sources.get(answer)!));
                if (!solved.unresolved.includes(answer)) display?.(answer, 'filled');
            }
            totalFilled += solved.filled;
            totalTestAnswers += testAnswersUsed;
            const result = { kind, page, screensProcessed: screen + 1, filled: totalFilled, testAnswersUsed: totalTestAnswers, unresolved: solved.unresolved.map(a => ({ index: a.index, type: a.type })), missingQuestions: solved.unresolved.filter(a => a.needsAnswer || !a.text?.trim()).map(a => questionForAnswer(a, page)), ...(recordingRequired ? { recording: inspectRecording() } : {}), ...(upload ? { upload } : {}), submission: { status: 'not-requested', evidence: '' } };
            if (solved.unresolved.length) {
                result.missingQuestions = result.missingQuestions.filter(question => !answers.some(a => a.unsupported && questionForAnswer(a, page).id === question.id));
                result.submission.status = solved.unresolved.some(a => a.unsupported) ? 'unsupported-questions' : 'needs-answer';
                return result;
            }
            if (upload) {
                result.submission = { status: 'needs-upload', evidence: upload.reason };
                return result;
            }
            // Text and recording tasks can coexist. Fill supported controls, but do not
            // submit or label the page complete while an audio response is outstanding.
            if (recordingRequired) {
                result.submission = { status: 'needs-recording', evidence: result.recording!.reason };
                return result;
            }
            if (!parsed.some(a => a.type !== 'et-reference')) {
                result.submission.status = action(/^(Submit|提交|Check)$/i) ? 'unsupported-questions' : 'no-questions';
                if (result.submission.status === 'unsupported-questions') {
                    result.submission.evidence = 'A grading action is visible but no supported questions were parsed';
                    return result;
                }
            }
            if (!options.submit) return result;
            if (submissionAction()) {
                const assessment = answers.length === 1 && ['et-checking', 'adl-self-assessment'].includes(answers[0].type) ? answers[0] : undefined;
                const remembered = assessment && submittedAssessments.get(assessment.element);
                if (remembered && remembered.page === page && remembered.text === assessment!.text
                    && remembered.evidence && remembered.evidence === submittedEvidence()) {
                    result.submission = { status: 'already-submitted', evidence: remembered.evidence };
                    return result;
                }
                result.submission = await submitExercise(options);
                // ADL's first submission can be confirmed by its attribute before
                // returning a generic message. Cache the actual rendered marker,
                // which is what the next run can compare, not that message.
                const assessmentEvidence = assessment && submittedEvidence();
                if (assessment && result.submission.status === 'submitted' && assessmentEvidence)
                    submittedAssessments.set(assessment.element, { page, text: assessment.text, evidence: assessmentEvidence });
                return result;
            }
            const next = action(/^(Next|Continue|下一页|继续)$/i);
            if (!next) {
                if (result.submission.status !== 'no-questions') result.submission.status = 'no-submit';
                return result;
            }
            if (screen >= 30) {
                result.submission = { status: 'navigation-limit', evidence: 'Reached 30 in-page transitions without a final submit action' };
                return result;
            }
            check(options.signal);
            const prior = document.body.innerText;
            next.click();
            for (let n = 0; n < 30 && document.body.innerText === prior; n++) { check(options.signal); await wait(100); }
            if (document.body.innerText === prior) throw new Error('In-page navigation did not advance');
            if (location.href !== page) throw new Error('Unexpected course navigation before submission');
            // The next iteration waits for loading and parses the new screen before any submit.
        }
    } finally { release(); }
}
