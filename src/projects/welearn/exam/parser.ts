import { WELearnAPI, type IQuestionWithAnswer } from "@api/welearn";
import { CONSTANT } from "@src/store";
import { store } from "@store";
import { sleep } from "@utils";
import logger, { answerNotice, type IDynamicButton, type IQuestionContent } from "@utils/logger";
import { createExamBindings, captureExamQuery, overlays } from './bindings';
import { cause, position, record } from '@api/telemetry';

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
        if (element.closest(overlays)) continue;
        const index = /^question_(\d{1,6})$/.exec(element.id)?.[1];
        if (index) indexOfQuestions.push(index);
    }

    return indexOfQuestions;
}

const inactive = { couldSolve: false, hasSolved: false, solveThis() { throw new Error('本题尚无可靠的控件绑定'); } };
let displayed: ReturnType<typeof watchPage> | undefined;
let activeQuery: AbortSignal | undefined;

function watchPage() {
    const controller = new AbortController();
    const owner = store.logs;
    const page = location.href;
    const part = document.querySelector('#ulParts > li.active');
    const items = Array.from(document.querySelectorAll<HTMLElement>('.itemDiv'));
    let disposed = false;
    const samePage = () => !disposed && location.href === page &&
        document.querySelector('#ulParts > li.active') === part && items.every(item => item.isConnected);
    const current = () => !controller.signal.aborted && owner === store.logs && samePage();
    const check = () => { if (!samePage()) dispose(); };
    function stop() {
        if (!current() || activeQuery !== controller.signal) return;
        controller.abort();
        store.queryControl = undefined;
        // Completed entries stay bound to this page. Do not claim a server job was cancelled.
        store.logs = store.logs.filter(r => r.type !== 'question' ||
            !['querying', 'queued', 'generating'].includes(r.content.phase));
        logger.info({ content: '已停止本次查询。' });
    }
    const observer = new window.MutationObserver(changes => {
        if (changes.some(change => change.type === 'childList' || (change.target as Element).matches('#ulParts > li'))) check();
    });
    function dispose() {
        if (disposed) return;
        disposed = true;
        observer.disconnect();
        window.removeEventListener('pagehide', dispose);
        window.removeEventListener('hashchange', check);
        window.removeEventListener('popstate', check);
        controller.abort();
        if (displayed?.signal === controller.signal) {
            store.queryControl = undefined;
            displayed = undefined;
            logger.clearQuestions?.();
        }
    }
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('pagehide', dispose);
    window.addEventListener('hashchange', check);
    window.addEventListener('popstate', check);
    return { current, samePage, stop, dispose, signal: controller.signal, items, next: 1, retryAfter:0, retrying:false, supplements: Promise.resolve() };
}

function replayButton(item: HTMLElement, current: () => boolean): IDynamicButton[] | undefined {
    if (!item.querySelector('a[href^="javascript:PlaySound"]')) return;
    return [{
        children: '播放音频',
        onClick: () => {
            if (!current()) return;
            const audio = item.querySelector('a[id*="btnPlay"]');
            const id = audio && /btnPlay_(.*)/.exec(audio.id)?.[1];
            if (!audio || !id) return;
            const file = /"(.*?.mp3)"/.exec(audio.getAttribute('href') || '')?.[1] || audio.getAttribute('data-soundsrc');
            PlaySound(file, id);
        },
    }];
}

async function querySingleQuestion(item: HTMLElement, run: ReturnType<typeof watchPage>, group: object) {
    const { signal, current } = run;
    const unchanged = captureExamQuery(item);
    const numbers = getQuestionIndex(item);
    const block = String(Math.random());
    const first = run.next;
    const order = (i: number) => (numbers[i] || String(first + i)).padStart(2, '0');
    const id = (i: number) => block + '-' + i;
    const allowAI = store.userSettings.backendAnswers === true;
    const action = replayButton(item, run.samePage);
    const show = (i: number, row?: IQuestionWithAnswer, phase?: IQuestionContent['phase'],
        solve: IQuestionContent['solve'] = inactive, failure?: string, revision?: IQuestionContent['revision']) => {
        if (!current()) return;
        const answerText = row?.answer_text || row?.answer_text_gpt || '';
        const notice = failure || (row?.ai_error ? answerNotice(row.ai_error, row.ai_status)
            : row?.answer_source === 'conflict' ? '本题参考答案存在冲突，需核对后使用。' : undefined);
        const canRetry = !answerText.trim() && !row?.ai_error && row?.answer_source !== 'conflict' &&
            (!phase || phase === 'missing' || phase === 'error' && !failure?.includes('已变化'));
        const retryLookup: IQuestionContent['retryLookup'] = canRetry && count === 1 && !i && numbers.length <= 1 ? async () => {
            // Never replay the group, start an AI job, write to the page or advance the main queue.
            const valid = () => current() && !activeQuery && store.logs.some(r=>r.id===id(i) &&
                r.type==='question' && r.content.retryLookup===retryLookup);
            if (!valid() || run.retrying) return 'stale';
            if (Date.now() < run.retryAfter) throw new Error('请稍后再试。');
            unchanged();
            run.retrying=true;
            run.retryAfter=Date.now()+CONSTANT.QUERY_INTERVAL;
            try {
                const result=await WELearnAPI.queryByDomString(item.outerHTML,{signal});
                if (!valid()) return 'stale';
                unchanged();
                if (!result.length) return 'missing';
                const [next]=result;
                if (result.length !== 1 || (row?.key && row.key !== next.key) ||
                    (row?.question_id && row.question_id !== next.question_id)) return 'stale';
                if (next.answer_source==='conflict' || !(next.answer_text || next.answer_text_gpt)?.trim()) return 'missing';
                const [binding]=bind(result);
                show(i,next,undefined,binding);
                return 'ready';
            } finally { run.retrying=false; }
        } : undefined;
        logger.question({ id: id(i), action, content: {
            retryLookup,
            order: order(i), prompt: row?.question_text,
            // Access refusal leaves a successful bank lookup with a missing answer. Keep the
            // reason in the detail. Other failures retain their own actionable error state.
            phase: phase || (row?.ai_error && row.ai_status !== 401 && row.ai_status !== 403
                ? 'error' : answerText.trim() ? undefined : 'missing'), notice,
            info: { content: row?.answer_text ? row.answer_source === 'client_reference_corroborated' ? '多人提供'
                : row.answer_source === 'reference_remapped' ? '按选项匹配' : '题库参考'
                : row?.answer_text_gpt ? 'AI 参考' : '无答案' },
            answerText, raw: { element: item, questionType: row?.question_type }, solve, revision,
            feedback: { key: row?.key, version: row?.answer_version, source: row?.answer_source, pageKey: row?.page_key },
        } });
    };
    const bind = (rows: IQuestionWithAnswer[]) => {
        unchanged();
        return createExamBindings(item, rows, group).map((binding, index) => ({
            ...binding,
            async solveThis(text: string) {
                if (!run.samePage() || (store.logs && !store.logs.some(record => record.id === id(index))))
                    throw new Error('题目页面已变化，请重新查询答案');
                return binding.solveThis(text);
            },
        }));
    };
    let count = 1;
    const failed = (error: unknown) => {
        if (!current()) return;
        const changed = error instanceof Error && error.message === '题目或输入已变化，本次查询已取消';
        record(group, 'query', 'error');
        if (changed) record(group, 'bind', 'changed');
        else cause(group, error);
        for (let i = 0; i < count; i++) show(i, undefined, 'error', inactive,
            changed ? '题目或输入已变化，请重新查询。' : '答案查询失败，请稍后再试。');
    };
    show(0, undefined, 'querying');
    try {
        const rows = await WELearnAPI.queryByDomString(item.outerHTML, { signal });
        if (!current()) return;
        unchanged();
        if (!rows.length) {
            record(group, 'parse', 'empty');
            record(group, 'query', 'missing');
            show(0, undefined, 'missing');
            return;
        }
        count = rows.length;
        const supplement = allowAI && rows.some(WELearnAPI.needsSupplement);
        const results = rows.slice();
        const phases: IQuestionContent['phase'][] = rows.map(row => supplement && WELearnAPI.needsSupplement(row) ? 'querying' : undefined);
        let bindings = supplement ? undefined : bind(rows);
        let visible = 0;
        const render = (i: number) => {
            const row = results[i];
            const key = row.key, kind = row.question_type;
            const revision: IQuestionContent['revision'] = bindings && allowAI && key && [7, 8, 11].includes(kind)
                && row.answer_source === 'ai_candidate' && row.answer_text_gpt && !row.answer_text ? {
                label: kind === 7 ? '再写一篇' : '换个译法',
                async run(progress) {
                    const valid = () => current() && results[i] === row && store.logs.some(r => r.id === id(i));
                    if (!valid()) return false;
                    unchanged(false);
                    const intact = captureExamQuery(item);
                    const next = await WELearnAPI.reviseAnswer(key, kind, store.userSettings.backendAnswers, signal, progress);
                    if (!valid()) return false;
                    intact();
                    results[i] = { ...row, answer_text_gpt: next.answer!.trim(), answer_version: next.answer_version,
                        ai_delivery: next.delivery };
                    // Existing bindings validate the original controls and accept the latest text on explicit fill.
                    render(i);
                    return true;
                },
            } : undefined;
            show(i, row, phases[i], bindings?.[i], undefined, revision);
        };
        if (supplement) {
            // One AI lane per click, independent of the paced bank reads. Keep the same
            // signal across blocks so a refusal still suppresses later attempts.
            run.supplements = run.supplements.then(async () => {
                if (!current()) return;
                unchanged();
                const completed = store.userSettings.backendAnswers !== true ? rows :
                    await WELearnAPI.completeBankAnswers(rows, signal, (i, row, phase) => {
                    if (!current()) return;
                    results[i] = row;
                    phases[i] = phase;
                    if (i < visible) render(i);
                });
                if (!current()) return;
                completed.forEach((row, i) => { results[i] = row; });
                phases.fill(undefined);
                bindings = bind(completed);
                for (let i = 0; i < visible; i++) render(i);
            }).catch(failed);
        }
        for (let i = 0; i < count && current(); i++) {
            unchanged();
            visible++;
            render(i);
            await sleep(CONSTANT.QUERY_INTERVAL);
        }
    } catch (error) {
        failed(error);
    } finally {
        run.next += count;
    }
}

export async function getAnswers() {
    if (activeQuery && displayed?.current()) return;
    displayed?.dispose();
    const entry = store.logs?.find(row => row.type === 'info' && row.action?.length);
    if (entry) store.logs = [entry];
    else store.clearLogs();
    const run = displayed = watchPage();
    activeQuery = run.signal;
    try { await getCurrentAnswers(run); }
    finally {
        if (!run.samePage()) run.dispose();
        if (activeQuery === run.signal) {
            store.queryControl = undefined;
            activeQuery = undefined;
        }
    }
}

async function getCurrentAnswers(run: ReturnType<typeof watchPage>) {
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
        const part = document.querySelector('#ulParts > li.active') || document;
        const { items } = run;
        store.queryControl = { stop: run.stop, expected: items.reduce((n, item) =>
            n + Math.max(1, getQuestionIndex(item).length), 0) };
        record(part, 'view', 'open');
        record(part, 'page', items.length ? 'ready' : 'unsupported');
        if (!items.length) record(part, 'parse', 'empty');
        for (const [index, questionItemDiv] of items.entries()) {
            if (!run.current()) break;
            await querySingleQuestion(questionItemDiv, run, position(part, index));
        }

        await run.supplements;
        if (run.current() && document.querySelectorAll('#ulParts > li').length > 1)
            logger.info({ content: '换到下一部分后，请再点一次「查询答案」。' });
    }
}
