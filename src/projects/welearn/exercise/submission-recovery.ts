const SAVE_STATUSES = ['unverified', 'trial-no-save', 'commit-failed', 'save-rejected', 'save-uncertain', 'save-accepted-unverified', 'commit-accepted-unverified'] as const;
type SaveStatus = typeof SAVE_STATUSES[number];
export interface SubmissionRecoveryState {
    state: 'clear' | 'blocked' | 'retry-authorized';
    reason?: 'identity-unavailable' | 'storage-unavailable' | 'lock-unavailable' | 'crypto-unavailable' | 'active' | 'uncertain' | 'accepted-unverified' | 'record-invalid' | 'context-changed';
    attemptId?: string;
    updatedAt?: number;
    nativeRestored?: boolean;
    sameDocument?: boolean;
    saveStatus?: SaveStatus;
}
interface Journal {
    version: 1;
    attemptId: string;
    phase: 'active' | 'uncertain' | 'accepted-unverified' | 'retry-authorized';
    updatedAt: number;
    activeUntil: number;
    operation: 'submit' | 'check' | 'vocabulary';
    saveStatus?: SaveStatus;
}
interface Scope { key: string; current(): boolean; validate?(): Promise<boolean> }
interface SubmissionResult { status?: string; persistence?: { status: string }; submission?: { status: string; persistence?: { status: string } } }
class JournalError extends Error {}
interface LockManager {
    request<T>(key: string, options: { ifAvailable: true }, callback: (lock: unknown) => Promise<T>): Promise<T>;
}
export interface RecoveryRuntime {
    scope(): Promise<Scope | undefined>;
    storage(): Pick<Storage, 'getItem' | 'setItem'>;
    locks(): LockManager | undefined;
    now(): number;
    id(): string;
}
const PREFIX = 'welearn-helper:submission:v1:';
const validId = (value: unknown): value is string => typeof value === 'string'
    && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/.test(value)
    && !/^(?:undefined|null|unknown|guest|anonymous|0)$/i.test(value);

export const recoveryOutcome = (recovery: SubmissionRecoveryState) => ({
    status: recovery.saveStatus === 'commit-failed' || recovery.saveStatus === 'save-rejected' ? 'save-failed' : 'save-uncertain',
    operation: 'recovery', recovery, ...(recovery.saveStatus && { persistence: { status: recovery.saveStatus } }),
    evidence: '自动提交保护仍有效；重新核查不会重发。只有明确核实未保存且无待上传记录后，才能手动授权重试。',
});

const identityId = (value: unknown): string | undefined => validId(value) ? value
    : typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;

/** The mobile host initializes userid in GetStudyInfo_Success, not LMS.curUserID. */
function localIdentity(root: any): { value: string; current(): boolean } | undefined {
    try {
        let host = root;
        for (let depth = 0; host && depth < 10; depth++) {
            const url = new URL(host.location.href);
            if (url.origin === 'https://welearn.sflep.com' && !url.username && !url.password
                && /^\/(?:student\/StudyCourse|app\/onlineCourse|Course\/TryCourse|app\/TryCourse)\.aspx$/i.test(url.pathname)) {
                const api = host.API_1484_11;
                if (!api || api.comState !== 'Running') return;
                const cachedAccount = identityId(api.curUserID), sco = identityId(api.scoid);
                const mobileStudy = /^\/app\/onlineCourse\.aspx$/i.test(url.pathname);
                const initializedAccount = mobileStudy && host.isReadyStudyInfo === 'true' ? identityId(host.userid) : undefined;
                if (mobileStudy && host.isReadyStudyInfo === 'false'
                    || mobileStudy && host.isReadyStudyInfo === 'true' && host.userid !== undefined && !initializedAccount
                    || cachedAccount && initializedAccount && cachedAccount !== initializedAccount) return;
                const account = initializedAccount || cachedAccount;
                if (!account || !sco) return;
                const courses = Array.from(url.searchParams).filter(([key]) => /^(?:cid|courseid)$/i.test(key)).map(([, value]) => value);
                if (courses.some(value => !validId(value)) || new Set(courses).size > 1) return;
                const hostCourse = host.courseid === undefined ? undefined : identityId(host.courseid);
                const hostSco = host.scoid === undefined ? undefined : identityId(host.scoid);
                if (host.courseid !== undefined && !hostCourse || host.scoid !== undefined && hostSco !== sco
                    || hostCourse && courses.length && hostCourse !== courses[0]) return;
                // Only the authenticated course host URL is a fallback, never the content query or DOM.
                const course = hostCourse || courses[0];
                if (!course) return;
                const document = host.document, href = url.href, selectedHost = host;
                return { value: JSON.stringify([/trycourse/i.test(url.pathname) ? 'trial' : 'study', account, course, sco]),
                    current: () => selectedHost.document === document && selectedHost.location.href === href && selectedHost.API_1484_11 === api };
            }
            if (!host.parent || host.parent === host) break;
            host = host.parent;
        }
    } catch { /* Cross-origin or uninitialized identity must not become a guessed scope. */ }
}

async function digest(value: string): Promise<string> {
    if (!globalThis.crypto?.subtle || typeof globalThis.crypto.randomUUID !== 'function') throw new JournalError('crypto-unavailable');
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** The authenticated course host can supply a digest without exposing learner IDs to its iframe. */
export async function submissionIdentityKey(root: any): Promise<string | undefined> {
    const identity = localIdentity(root);
    if (!identity) return;
    const key = await digest(identity.value);
    try { return identity.current() && localIdentity(root)?.value === identity.value ? key : undefined; }
    catch { return; }
}
const identityBridges = new WeakMap<object, () => Promise<string | undefined>>();
export function registerSubmissionIdentityBridge(root: object, read: () => Promise<string | undefined>) {
    identityBridges.set(root, read);
}

function localActivity(root: any, operation: 'page' | 'vocabulary'): string | undefined {
    try {
        const url = new URL(root.location.href);
        if (!['https://centercourseware.sflep.com', 'https://appcourse.sflep.com'].includes(url.origin) || url.username || url.password) return;
        // Publisher hash routes identify content; query strings contain reload nonces.
        const route = url.pathname + url.hash.split('?')[0];
        if (operation === 'vocabulary') return JSON.stringify([route, 'vocabulary']);
        const controller = root._adlControls?.pagecontrol;
        const page = controller?.getCurrentPage?.()?.get?.(0);
        const pageId = page?.getAttribute('data-id');
        if (controller && !validId(pageId)) return;
        return JSON.stringify([route, 'page', pageId || null]);
    } catch { return; }
}

export function createSubmissionRecovery(runtime: RecoveryRuntime) {
    const retryGrants = new Set<string>();
    const acceptedHere = new Set<string>();
    const blocked = (reason: SubmissionRecoveryState['reason'], record?: Journal): SubmissionRecoveryState => ({
        state: 'blocked', reason, ...(record && { attemptId: record.attemptId, updatedAt: record.updatedAt, saveStatus: record.saveStatus,
            sameDocument: acceptedHere.has(record.attemptId) }),
    });
    const read = (scope: Scope): Journal | undefined => {
        const raw = runtime.storage().getItem(scope.key);
        if (raw === null) return;
        const record = JSON.parse(raw);
        if (!record || record.version !== 1 || !validId(record.attemptId)
            || !['active', 'uncertain', 'accepted-unverified', 'retry-authorized'].includes(record.phase)
            || !['submit', 'check', 'vocabulary'].includes(record.operation)
            || !Number.isSafeInteger(record.updatedAt) || record.updatedAt < 0
            || !Number.isSafeInteger(record.activeUntil) || record.activeUntil < 0
            || (record.saveStatus !== undefined && !SAVE_STATUSES.includes(record.saveStatus))
            || Object.keys(record).some(key => !['version', 'attemptId', 'phase', 'updatedAt', 'activeUntil', 'operation', 'saveStatus'].includes(key)))
            throw new Error('record-invalid');
        return record;
    };
    const write = (scope: Scope, record: Journal) => {
        const raw = JSON.stringify(record), storage = runtime.storage();
        storage.setItem(scope.key, raw);
        if (storage.getItem(scope.key) !== raw) throw new Error('storage-unavailable');
    };
    const describe = (record?: Journal): SubmissionRecoveryState => !record ? { state: 'clear' }
        : record.phase === 'retry-authorized' && retryGrants.has(record.attemptId) ? { state: 'retry-authorized', attemptId: record.attemptId, updatedAt: record.updatedAt }
        : record.phase === 'retry-authorized' ? blocked('uncertain', record)
        : blocked(record.phase === 'active' ? runtime.now() < record.activeUntil ? 'active' : 'uncertain' : record.phase, record);
    const errorState = (error: unknown) => blocked((error as Error)?.message === 'crypto-unavailable' ? 'crypto-unavailable'
        : error instanceof SyntaxError || (error as Error)?.message === 'record-invalid' ? 'record-invalid' : 'storage-unavailable');
    const inspect = async (): Promise<SubmissionRecoveryState> => {
        try {
            const scope = await runtime.scope();
            if (!scope) return blocked('identity-unavailable');
            if (!scope.current() || scope.validate && !await scope.validate() || !scope.current()) return blocked('context-changed');
            if (!runtime.locks()) return blocked('lock-unavailable');
            return describe(read(scope));
        } catch (error) { return errorState(error); }
    };
    const outcome = recoveryOutcome;
    const locked = async <T>(scope: Scope, callback: () => Promise<T>, unavailable: () => T): Promise<T> => {
        const locks = runtime.locks();
        if (!locks) return unavailable();
        return locks.request(scope.key, { ifAvailable: true }, async lock => lock ? callback() : unavailable());
    };
    return {
        inspect,
        async run<T extends SubmissionResult>(operation: Journal['operation'], dispatch: (beforeDispatch: () => Promise<void>) => Promise<T>, observedSave?: () => string | undefined): Promise<T | ReturnType<typeof outcome>> {
            let scope: Scope | undefined;
            try { scope = await runtime.scope(); } catch (error) { return outcome(errorState(error)); }
            if (!scope) return outcome(blocked('identity-unavailable'));
            const current = scope;
            try {
                return await locked<T | ReturnType<typeof outcome>>(current, async () => {
                    if (!current.current()) return outcome(blocked('context-changed'));
                    let record: Journal | undefined;
                    try { record = read(current); } catch (error) { return outcome(errorState(error)); }
                    if (record && (record.phase !== 'retry-authorized' || !retryGrants.delete(record.attemptId))) return outcome(describe(record));
                    let attempted: Journal | undefined;
                    const saveStatus = (status = observedSave?.()): SaveStatus | undefined => SAVE_STATUSES.includes(status as SaveStatus) ? status as SaveStatus : undefined;
                    const beforeDispatch = async () => {
                        if (!current.current() || current.validate && !await current.validate() || !current.current()) throw new JournalError('context-changed');
                        if (attempted) {
                            if (read(current)?.attemptId !== attempted.attemptId) throw new JournalError('context-changed');
                            return;
                        }
                        attempted = { version: 1, attemptId: runtime.id(), phase: 'active', updatedAt: runtime.now(),
                            activeUntil: runtime.now() + 30000, operation };
                        try { write(current, attempted); } catch { throw new JournalError('storage-unavailable'); }
                    };
                    let result: T;
                    try { result = await dispatch(beforeDispatch); }
                    catch (error) {
                        if (attempted) {
                            try { write(current, { ...attempted, phase: 'uncertain', updatedAt: runtime.now(), saveStatus: saveStatus() }); } catch {}
                        }
                        throw error;
                    }
                    if (attempted) {
                        const accepted = ['submitted', 'already-submitted'].includes(result.status || result.submission?.status || '')
                            && !['commit-failed', 'save-rejected', 'save-uncertain'].includes((result.persistence || result.submission?.persistence)?.status || '');
                        try { write(current, { ...attempted, phase: accepted ? 'accepted-unverified' : 'uncertain', updatedAt: runtime.now(),
                            saveStatus: saveStatus((result.persistence || result.submission?.persistence)?.status) }); }
                        catch { return { ...result, ...outcome(blocked('storage-unavailable', attempted)) }; }
                        if (accepted) acceptedHere.add(attempted.attemptId);
                    }
                    return result;
                }, () => outcome(blocked('lock-unavailable')));
            } catch (error) {
                if (error instanceof JournalError) return outcome(blocked(error.message === 'context-changed' ? 'context-changed' : 'storage-unavailable'));
                // A dispatch exception is not evidence that the platform received nothing.
                throw error;
            }
        },
        async authorizeRetry(attemptId: string, confirm: () => boolean): Promise<SubmissionRecoveryState> {
            try {
                const scope = await runtime.scope();
                if (!scope) return blocked('identity-unavailable');
                return await locked(scope, async () => {
                    const record = read(scope);
                    if (!scope.current() || scope.validate && !await scope.validate() || !record || record.attemptId !== attemptId) return blocked('context-changed');
                    if (!confirm()) return describe(record);
                    if (!scope.current() || scope.validate && !await scope.validate() || !scope.current() || read(scope)?.attemptId !== attemptId) return blocked('context-changed');
                    write(scope, { ...record, phase: 'retry-authorized', updatedAt: runtime.now() });
                    retryGrants.add(record.attemptId);
                    return describe(read(scope));
                }, () => blocked('lock-unavailable'));
            } catch (error) { return errorState(error); }
        },
    };
}

const instances = new WeakMap<object, Map<string, ReturnType<typeof createSubmissionRecovery>>>();
export function submissionRecovery(root: any, operation: 'page' | 'vocabulary' = 'page') {
    let entries = instances.get(root);
    if (!entries) { entries = new Map(); instances.set(root, entries); }
    let instance = entries.get(operation);
    if (!instance) {
        const identity = async () => {
            const bridge = identityBridges.get(root);
            const key = bridge ? await bridge() : await submissionIdentityKey(root);
            return key && /^[a-f0-9]{64}$/.test(key) ? key : undefined;
        };
        instance = createSubmissionRecovery({
            async scope() {
                const page = root.location?.href, document = root.document;
                const activity = localActivity(root, operation), account = await identity();
                if (!account || !activity) return;
                const key = PREFIX + await digest(JSON.stringify([account, activity]));
                const current = () => root.location?.href === page && root.document === document && localActivity(root, operation) === activity;
                return { key, current, validate: async () => current() && await identity() === account && current() };
            },
            storage: () => root.localStorage,
            locks: () => root.navigator?.locks,
            now: () => Date.now(), id: () => crypto.randomUUID(),
        });
        entries.set(operation, instance);
    }
    return instance;
}
