import { useRef, useState } from 'react';
import type { IQuestionContent } from '../../../utils/logger';
import { submitQuestionFeedback, type QuestionFeedback as FeedbackInput } from '../../../api/feedback';
import Button from '../../components/Button';

export function QuestionFeedback({content}:{content:IQuestionContent}) {
    const [open,setOpen]=useState(false),[note,setNote]=useState(''),[kind,setKind]=useState<FeedbackInput['kind']>('wrong-answer'),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
    const pending=useRef(false),request=useRef<{snapshot:string;id:string}>();
    const question_key = content.feedback?.key;
    if(!question_key)return null;
    return <div style={{fontSize:12,marginTop:4}}><Button onClick={()=>setOpen(!open)}>问题反馈</Button>{open&&<div>
        <label>问题类型<select aria-label="反馈问题类型" value={kind} disabled={busy} onChange={e=>setKind(e.target.value as FeedbackInput['kind'])}>
            <option value="wrong-answer">答案有误</option><option value="missing-material">材料缺失</option><option value="wrong-binding">填写位置有误</option><option value="save-failure">保存失败</option><option value="other">其他</option>
        </select></label>
        <textarea aria-label="问题说明" placeholder="请说明哪里有误。提交时会附上题目标识和当前答案，请勿填写账号密码。" maxLength={2000} value={note} disabled={busy} onChange={e=>setNote(e.target.value)} style={{width:'100%',boxSizing:'border-box'}}/>
        <Button disabled={busy||!note.trim()} onClick={async()=>{
            if(pending.current)return;pending.current=true;setBusy(true);setMessage('');
            const fields={question_key,answer_version:content.feedback?.version,displayed_source:content.feedback?.source,kind,note,displayed_answer:content.answerText};const snapshot=JSON.stringify(fields);
            if(request.current?.snapshot!==snapshot)request.current={snapshot,id:crypto.randomUUID()};
            try{await submitQuestionFeedback({...fields,request_id:request.current.id});setMessage('已收到反馈，谢谢。');}
            catch(e){setMessage(String(e));}finally{pending.current=false;setBusy(false);}
        }}>{busy?'正在保存…':'提交反馈'}</Button><div role="status">{message}</div>
    </div>}</div>;
}
