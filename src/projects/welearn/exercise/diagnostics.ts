import type { CoursePanelState } from './course-runner';

// Diagnostics deliberately contain no page text, input values, URLs, headers,
// raw exception messages or account identifiers. Full replay archives are separate.
export function classifyIssue(state: Pick<CoursePanelState, 'lastStatus' | 'error'>) {
    const status = state.lastStatus || '', error = state.error || '';
    if (['save-failed','save-uncertain','unverified'].includes(status)) return { category: 'save-uncertain', label: '保存结果需要核实', retry: '先检查平台记录与待上传状态；重新核查不会重发，刷新或等待不会解除提交保护。' };
    if (status === 'needs-answer') return { category: 'missing-answer', label: '缺少答案', retry: '补充答案后重试当前页。' };
    if (/401|403|session|login|登录|会话|need userinfo/i.test(error)) return { category: 'session', label: '会话失效或访问受限', retry: '恢复登录后重新读取当前页。' };
    if (/changed|switch|navigation|切换/i.test(error)) return { category: 'page-changed', label: '页面已经变化', retry: '重新读取当前页，旧页面的答案不会继续写入。' };
    if (/timed? ?out|timeout|fetch|network|HTTP 5|加载|loading/i.test(error)) return { category: 'network', label: '请求或加载失败', retry: '先核实当前页的提交状态；结果不明时不要重复提交。' };
    if (['unsupported-questions','no-submit'].includes(status) || /control|binding|ngModel|ambiguous/i.test(error)) return { category: 'control', label: '控件或题型待适配', retry: '导出结构诊断，保留当前页供本地排查。' };
    if (['needs-recording','needs-upload','app-required','start-required','confirmation-required'].includes(status)) return { category: 'manual-action', label: '需要手动操作', retry: '按页面要求完成后，再重新读取当前页。' };
    return { category: error ? 'unknown' : 'none', label: error ? '尚未分类的错误' : '暂无已识别故障', retry: error ? '导出诊断后检查当前页，不自动重复提交。' : '' };
}
const safeTag = /^(?:input|textarea|select|button|div|span|p|et-(?:blank|choice|tof|select|matching|sort|checking|talk|recorder))$/;
export function diagnosticStructure(doc: Document) {
    const controls = [];
    const nodes = doc.querySelectorAll('input,textarea,select,button,[ng-model],[contenteditable],[data-controltype],et-blank,et-choice,et-tof,et-select,et-matching,et-sort,et-checking');
    for (let i=0;i<Math.min(nodes.length,200);i++) {
        const el=nodes[i];if(el.closest('#welearn-helper,#eocs-helper,[data-welearn-helper]'))continue;
        const tag=el.tagName.toLowerCase(),type=el.getAttribute('type')||'';
        if(type==='password'||type==='hidden')continue;
        controls.push({tag:safeTag.test(tag)?tag:'other',type:['text','radio','checkbox','submit','button','number','file'].includes(type)?type:'',
            angular:el.hasAttribute('ng-model'),editable:el.getAttribute('contenteditable')==='true',disabled:el.hasAttribute('disabled')});
    }
    return {controls,truncated:nodes.length>200};
}
export function createDiagnostic(state: CoursePanelState, doc: Document, build = process.env.WELEARN_BUILD_ID || 'development') {
    const issue=classifyIssue(state), structure=diagnosticStructure(doc);
    const evidence=state.evidence;
    const bundle={schema:'welearn-diagnostic/v1',createdAt:new Date().toISOString(),sourceBuild:/^[a-f0-9]{64}$/.test(build)?build:'development',
        category:issue.category,status:['idle','running','navigating','stopped','pending','finished','error'].includes(state.status)?state.status:'error',
        counts:{processed:Math.max(0,Math.min(200,Number(state.processed)||0)),submitted:Math.max(0,Math.min(200,Number(state.submitted)||0)),pending:Math.max(0,Math.min(200,Number(state.pending)||0))},
        stages:{filled:Math.max(0,Math.min(10000,Number(evidence?.filled)||0)),native:['accepted','restored'].includes(evidence?.native||'')?evidence!.native:'unverified',
            save:['trial-no-save','commit-failed','save-rejected','save-uncertain','save-accepted-unverified','commit-accepted-unverified'].includes(evidence?.save||'')?evidence!.save:'unverified',
            readback:evidence?.readback==='native-restored'?'native-restored':'unverified'},structure};
    while(new TextEncoder().encode(JSON.stringify(bundle,null,2)).byteLength>32768&&bundle.structure.controls.length){bundle.structure.controls.splice(Math.floor(bundle.structure.controls.length/2));bundle.structure.truncated=true;}
    return bundle;
}
export function downloadDiagnostic(state: CoursePanelState) {
    const bundle=createDiagnostic(state,document),url=URL.createObjectURL(new Blob([JSON.stringify(bundle,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download=`course-diagnostic-${Date.now()}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
