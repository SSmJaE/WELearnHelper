import { drawTick, play, shake } from './Motion';
import { useLayoutEffect, useRef, useState } from 'react';
import metadata from '@/metadata.json';
import { appKinds, feedbackBody, questionKinds, submitFeedback, type Feedback } from '@api/feedback';
import type { IQuestionContent } from '@utils/logger';
import { currentProvenance } from '../../projects/welearn/provenance';
import { Icon } from './Art';
import { mailbox } from './Mailbox';

export type Target = {
    order?: string; prompt?: string; answer?: string; key?: string; source?: string; version?: string;
    course?: string; pageKey?: string; failure?: boolean;
};

// Freeze the context at the time of the click. Changes of page or AI result never retarget an open form.
export function targetOf(q?: IQuestionContent, failure?: boolean): Target {
    const ids = new Set(currentProvenance().evidence.filter(e => e.field === 'course_id').map(e => e.value));
    const course = q?.feedback?.courseId || (ids.size === 1 ? [...ids][0] : undefined);
    if (!q) return { course };
    return {
        order: String(q.order), course, prompt: q.prompt?.slice(0, 280), failure,
        key: q.feedback?.key, source: q.feedback?.source, version: q.feedback?.version,
        pageKey: q.feedback?.pageKey,
        answer: (!q.phase || q.phase === 'ready') && q.info.content !== '无答案' ? q.answerText : undefined,
    };
}

export function FeedbackForm({ target, close }: { target: Target; close: () => void }) {
    const single = target.order !== undefined;
    const kinds = single ? questionKinds : appKinds;
    const [kind, choose] = useState(single ?
        (target.failure ? 'fill-failure' : target.answer ? 'wrong-answer' : 'missing-answer') : 'course-unrecognized');
    const [note, edit] = useState('');
    const [review, preview] = useState<Feedback>();
    const [state, setState] = useState<'draft'|'busy'|'sent'>('draft');
    const [warning, warn] = useState('');
    const [follow, setFollow] = useState('');
    const busy = useRef(false);
    const panel = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const el = panel.current;
        if (!el) return;
        if (warning) { shake(el.querySelector('.attention')); return; }
        if (state === 'sent') drawTick(el, 80);
        if (state === 'busy') return;
        play(el, [{opacity:.23, translate:review ? '12px 0' : '-9px 0'}, {opacity:1, translate:'0 0'}],240);
    }, [review,state,warning]);
    const prior = useRef<{ id: string; text: string }>();
    const label = Object.entries(kinds).find(([k]) => k === kind)?.[1];
    function prepare() {
        const text = JSON.stringify([kind, note.trim()]);
        if (prior.current?.text !== text) prior.current = { text, id: crypto.randomUUID() };
        const common = {
            note: note.trim(), request_id: prior.current.id, course_id: target.course,
            client_version: metadata.projects.welearn.version,
            client_type: process.env.CRX ? 'extension' as const : 'userscript' as const,
        };
        const input: Feedback = single ? {
            ...common, scope: 'question', kind: kind as keyof typeof questionKinds, question_key: target.key,
            question_number: target.order, displayed_source: target.source, answer_version: target.version,
            page_key: target.pageKey, displayed_answer: target.answer,
        } : { ...common, scope: 'app', kind: kind as keyof typeof appKinds };
        try { feedbackBody(input); warn(''); preview(input); }
        catch (err) { warn((err as Error).message); }
    }
    async function submit() {
        if (busy.current || !review || state === 'sent') return;
        busy.current = true;
        setState('busy'); warn('');
        try {
            const result = await submitFeedback(review, mailbox?.submit);
            setFollow(!mailbox ? '当前安装暂不支持追问。' : result.localFailure ?
                '未能在本机保存跟进信息，请勿重复提交。' : result.thread ?
                '可在「关于与通知」的「我的反馈」中查看回复。' : '这条反馈已提交，当前服务不支持追问。');
            setState('sent');
        } catch (err) {
            const status = (err as { status?: number }).status;
            setState('draft');
            warn(status === 429 ? '提交得太频繁了，请稍后再试。' :
                status === 401 || status === 403 ? '暂时无法提交反馈，请稍后重试。' :
                status === 409 ? '反馈内容有变化，请返回修改后再提交。' :
                status === 422 || status === 400 ? '请检查问题说明，移除链接和个人信息后再提交。' :
                '未收到回执。请保留当前页面，稍后直接重试，无需重新填写。');
        } finally { busy.current = false; }
    }
    if (state === 'sent') return <div ref={panel} role="status">
        <div className="receipt"><Icon name="tick" size={28}/><strong>已收到反馈，谢谢。</strong>
            <button className="btn" onClick={close}>完成</button></div>
        <p className="small">{follow}</p>
    </div>;
    const check = review && feedbackBody(review);
    return <>
        {single && <div className="sample-note feedbackTarget"><b>第 {target.order} 题</b>　{target.prompt}
            {target.answer && <div>当前答案　{target.answer}</div>}</div>}
        {review ? <div ref={panel} id="feedbackResult">
            <div className="tagline">{label}</div>
            <div className="sample-note feedbackText">{review.note}</div>
            <p className="small">随反馈附上助手版本和安装方式{check?.course_id ? '、课程编号' : ''}
                {single ? '、题目信息' : ''}{check?.displayed_answer ? '和当前答案' : ''}。</p>
            {warning && <p className="attention" role="alert">{warning}</p>}
            <div className="actions">
                <button className="btn move" disabled={state === 'busy'} onClick={() => {
                    preview(undefined); setState('draft'); warn('');
                }}>返回修改</button>
                <button className="primary" onClick={submit} disabled={state === 'busy'}>{state === 'busy' ? '正在提交…' : '提交反馈'}</button>
            </div>
        </div> : <div ref={panel} id="form9">
            <label>问题类型<select value={kind} onChange={e => choose(e.target.value)}>
                {Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select></label>
            <label>问题说明<textarea rows={4} value={note} maxLength={2000} autoFocus
                placeholder={single ? '请说明这道题哪里有误' : '请描述遇到的问题或你的建议'}
                onChange={e => { edit(e.target.value); warn(''); }}/></label>
            {warning && <p className="attention" role="alert">{warning}</p>}
            <div className="actions"><span className="small">请勿填写账号密码</span>
                <button className="primary move" onClick={prepare} disabled={!note.trim()}>预览反馈</button></div>
        </div>}
    </>;
}
