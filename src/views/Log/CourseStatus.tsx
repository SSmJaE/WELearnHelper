import { useEffect, useState } from 'react';
import { store } from '../../store';
import { pageWindow } from '../../projects/welearn/exercise/controls';
import type { CourseAnswerRequest, CoursePanelState } from '../../projects/welearn/exercise/course-runner';
import Button from '../components/Button';
import { classifyIssue, downloadDiagnostic } from '../../projects/welearn/exercise/diagnostics';

function MissingAnswers({ request, busy }: { request: CourseAnswerRequest; busy: boolean }) {
    const [answers, setAnswers] = useState<string[]>(() => request.answers || request.questions.map(() => ''));
    const ready = answers.length === request.questions.length && answers.every(answer => !!answer.trim());
    const formats: Record<string, string> = {
        'et-choice': '填写选项编号，多选用逗号分隔，例如 1,3。',
        'et-tof': '填写 T 或 F。', 'et-select': '填写选项编号。',
        'et-sort': '按目标顺序填写编号，例如 3,1,2。',
        'et-checking': '按行填写 yes 或 no，用逗号分隔。',
        'adl-self-assessment': '按行填写选项编号，用逗号分隔。',
    };
    return <fieldset disabled={busy} style={{ margin: '8px 0', padding: 8, border: '1px solid #bbb' }}>
        <legend>补充当前页答案</legend>
        <div>填完后可重新提交当前页。</div>
        {request.questions.map((question, index) => <label key={index} style={{ display: 'block', marginTop: 8 }}>
            <strong>第 {index + 1} 项</strong>
            <div style={{ whiteSpace: 'pre-wrap', maxHeight: 150, overflow: 'auto', overflowWrap: 'anywhere' }}>{question.context || '请对照课程页面中的题目填写。'}</div>
            {formats[question.type] && <div>{formats[question.type]}</div>}
            <textarea aria-label={`补充答案 ${index + 1}`} value={answers[index] || ''} rows={3} maxLength={20000}
                style={{ width: '100%', boxSizing: 'border-box', resize: 'vertical' }}
                onChange={event => setAnswers(previous => previous.map((value, i) => i === index ? event.target.value : value))} />
        </label>)}
        <Button disabled={busy || !ready} onClick={() => (pageWindow as any).WELearnExercise?.supplyAnswers(request.id, answers)}>补答并提交当前页</Button>
        <div style={{ fontSize: 12, color: '#555' }}>答案仅用于当前课程会话；刷新后清空。</div>
    </fieldset>;
}

export function CourseStatus({ visible }: { visible: boolean }) {
    const [state, setState] = useState<CoursePanelState>();
    const [recoveryError, setRecoveryError] = useState('');
    useEffect(() => {
        if (!visible) return;
        const runner = (pageWindow as any).WELearnExercise;
        return runner?.subscribeCourseState?.(setState);
    }, [visible]);
    if (!state) return null;
    const active = state.status === 'running' || state.status === 'navigating';
    const outstanding = state.outstanding || [];
    const recovery = state.recovery;
    const recoveryLabels = {
        'identity-unavailable': '无法确认当前账号或练习，已暂停自动提交。请重新打开课程。',
        'storage-unavailable': '无法检查本页的提交状态，已暂停自动提交。',
        'lock-unavailable': '本页可能正在提交，请稍后再试。',
        'crypto-unavailable': '当前浏览器无法自动提交，请在课程页手动完成。',
        active: '本页正在提交，请稍候。', uncertain: '为避免重复提交，本页已暂停。',
        'accepted-unverified': '为避免重复提交，本页已暂停。',
        'record-invalid': '无法检查本页的提交状态，已暂停自动提交。',
        'context-changed': '账号或练习已更换，请重新打开课程。',
    };
    const recover = (attemptId?: string) => {
        setRecoveryError('');
        const runner = (pageWindow as any).WELearnExercise;
        Promise.resolve(attemptId ? runner?.authorizeSubmissionRetry(attemptId) : runner?.recheckSubmission())
            .catch(() => setRecoveryError('未能检查提交状态，请重新打开课程。'));
    };
    const issue = classifyIssue(state);
    const labels = { idle: '尚未开始', running: '正在处理', navigating: '正在打开待办', stopped: '已停止', pending: state.lastStatus === 'no-submit' || recovery?.state === 'blocked' ? '已暂停' : '本轮已结束，仍有待办', finished: '本轮已结束', error: '运行出错' };
    const reasons: Record<string, string> = {
        'needs-answer': '这页还有题目没答完。',
        'app-required': '手机专用页仍需在手机端完成。',
        'needs-recording': '当前页仍需录音。', 'needs-upload': '当前页仍需上传作品。',
        'start-required': '当前课程测试需要单独开始。', 'unsupported-questions': '当前题型尚未适配。',
        'no-submit': state.evidence?.filled ? '这页已填好，未找到提交按钮。请在课程页检查并手动完成。' : '请在课程页手动完成这页练习。',
        'save-failed': '本页提交失败，请在课程页检查。',
        'save-uncertain': '为避免重复提交，本页已暂停。', unverified: '为避免重复提交，本页已暂停。',
    };
    const pendingLabels: Record<string, string> = {
        'needs-answer': '缺少答案', 'needs-recording': '需录音', 'needs-upload': '需上传作品',
        'app-required': '需手机应用', 'start-required': '待开始', 'unsupported-questions': '题型待适配',
        'save-failed': '提交失败', 'unverified': '待检查', 'incomplete': '尚未答完',
        'save-uncertain': '待检查',
        'confirmation-required': '待确认提交', 'no-submit': '未找到提交入口',
    };
    const control = () => (pageWindow as any).WELearnExercise?.controlCourse(active ? 'stop' : state.canContinue ? 'continue' : 'start', {
        maxPages: store.userSettings.courseRunMaxPages,
        skipMobileOnly: store.userSettings.courseRunSkipMobile === true,
    });
    return <section aria-label="连续练习状态" style={{ padding: 8, borderTop: '1px solid #bbb', fontSize: 14, lineHeight: '22px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <strong>连续练习</strong>
            <Button onClick={control}>{state.status === 'navigating' ? '停止切页' : active ? '停止练习' : state.canContinue ? '继续下一页' : '开始练习'}</Button>
        </div>
        <div role="status">{labels[state.status]} · 已处理 {state.processed} 页 · 已提交 {state.submitted} 页 · 待完成 {state.pending} 页</div>
        {!active && !recovery && state.lastStatus && reasons[state.lastStatus] && <div>{reasons[state.lastStatus]}</div>}
        {recovery && <div aria-label="提交状态" role="status">
            {recovery.state === 'blocked' ? recoveryLabels[recovery.reason || 'uncertain']
                : recovery.state === 'retry-authorized' ? '下次可以手动重试。' : '本页没有待检查的提交。'}
            <Button disabled={active} onClick={() => recover()}>检查提交记录</Button>
            {recovery.state === 'blocked' && recovery.attemptId && <Button disabled={active} onClick={() => recover(recovery.attemptId)}>已确认未提交，允许下次重试</Button>}
        </div>}
        {!recovery && !active && <Button onClick={() => recover()}>检查提交记录</Button>}
        {recoveryError && <div role="alert">{recoveryError}</div>}
        {!active && state.canContinue && <div>可从下一页继续练习。</div>}
        {state.error && !recovery && <div role="alert" style={{ color: '#a12622', overflowWrap: 'anywhere' }}>
            {issue.category === 'session' ? '请重新登录并打开课程。'
                : issue.category === 'page-changed' ? '页面已变化，请重新打开练习。'
                : issue.category === 'network' ? '页面加载失败，请检查网络后重试。'
                : '练习已停止，请检查当前页面。'}
        </div>}
        <Button onClick={() => downloadDiagnostic(state)}>导出排查信息</Button>
        <div style={{fontSize:12,color:'#555'}}>导出助手版本、当前步骤和页面结构，不含题目、作答或账号。</div>
        {state.answerRequest && <MissingAnswers key={state.answerRequest.id} request={state.answerRequest} busy={active} />}
        {outstanding.length > 0 && <details aria-label="课程会话待办" style={{ marginTop: 6 }}>
            <summary>本次课程会话仍有 {outstanding.length} 页待完成</summary>
            <ul style={{ margin: '4px 0', paddingLeft: 20, maxHeight: 150, overflowY: 'auto', overflowWrap: 'anywhere' }}>
                {outstanding.map(page => <li key={page.page}>
                    {page.label}：{pendingLabels[page.status] || '尚未完成'}
                    <Button disabled={active || !page.canVisit} onClick={() => (pageWindow as any).WELearnExercise?.visitPending(page.page)}>打开练习</Button>
                </li>)}
            </ul>
            <div style={{ color: '#555', fontSize: 12 }}>{store.userSettings.autoSolve && '打开练习时会自动答题。'}补做完成后会从待办中移除。刷新或关闭课程页会清空待办。</div>
        </details>}
        <div style={{ color: '#555', fontSize: 12 }}>将从当前页开始答题，答完后自动提交并翻页。答不出的题会跳过，未完成的页面留在待办里。</div>
    </section>;
}
