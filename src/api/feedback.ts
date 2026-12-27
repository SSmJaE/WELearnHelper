import request from '@utils/polyfill/request';
export interface QuestionFeedback { request_id:string;question_key:string;kind:'wrong-answer'|'missing-material'|'wrong-binding'|'save-failure'|'other';note:string;displayed_answer?:string;answer_version?:string;displayed_source?:string }
export async function submitQuestionFeedback(input: QuestionFeedback) {
    if(!/^[a-f0-9]{64}$/.test(input.question_key)||!input.note.trim()||input.note.length>2000)throw Error('请提供有效题目标识和 1～2000 字的问题说明');
    const response=await request.post('/v2/feedback/',{body:{request_id:input.request_id,question_key:input.question_key,kind:input.kind,note:input.note,displayed_answer:input.displayed_answer,answer_version:input.answer_version,displayed_source:input.displayed_source}});
    const envelope=await response.json() as {status:boolean;data?:{id:string;state:string;replayed:boolean};error?:{message:string}};
    if(!envelope.status||!envelope.data?.id)throw Error(envelope.error?.message||'反馈尚未确认保存，请保留内容后重试');
    return envelope.data;
}
