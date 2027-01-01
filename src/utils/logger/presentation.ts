import type { IQuestionContent } from './index';
import { currentProvenance } from '../../projects/welearn/provenance';

const excluded = [
    'script,style,template,button,input,select,textarea,output,label,[contenteditable],[hidden],[aria-hidden="true"],[style*="display:none"],[style*="display: none"]',
    '[data-solution],[data-itemtype="result"],[data-itemtype="options"],[data-controltype="submitinfo"],.cmdbox',
    '.xm_question_info,.xm_answer,.xm_ai_answer,.answer_errors,[data-welearn-helper],#welearn-helper,#eocs-helper',
    'et-blank,et-choice,et-select,et-sort,et-matching,et-tof,et-reference,et-my-words,[visible-on-key]',
    '.samplePageBox,.my_writing_submited,.writing_evaluation_content,.test_sty_5,[id^="question_"],correctResponse,responseDeclaration',
    '[class*="answer" i],[class*="score" i],[class*="student" i],[class*="user" i],[class*="feedback" i]',
].join(',');

// Never serialize a question subtree or inspect form values for the panel.
function excerpt(root?: Element | null) {
    if (!root || root.closest(excluded)) return;
    let text = '', budget = 120;
    function visit(node: Node) {
        if (node.nodeType === 3) text += ' ' + (node.nodeValue || '').slice(0, 256);
        else if (node.nodeType === 1 && !(node as Element).matches(excluded)) {
            for (const child of node.childNodes) {
                if (--budget < 0 || text.length >= 256) break;
                visit(child);
            }
        }
    }
    visit(root);
    return text;
}

function safePrompt(value?: string, limit = 150) {
    if (typeof value !== 'string') return;
    const text = value.replace(/\s+/g, ' ').trim().replace(/^\d{1,6}[.、)]\s*/, '');
    if (!/\p{L}/u.test(text) || /[<>@]|https?:\/\/|(?:\d[ -]?){10,}|(?:答案|姓名|学号|手机号|账号|password|token|answer|student\s*id)\s*[:：=]/i.test(text)) return;
    return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
}

function stem(order: string, element?: HTMLElement) {
    if (!element) return;
    if (element.matches('.itemDiv')) {
        const marker = /^\d{1,6}$/.test(order) && element.querySelector('[id="question_' + Number(order) + '"]');
        const group = marker && marker.closest('.test_hov,.question');
        if (group && element.contains(group)) element = group as HTMLElement;
        else if (element.querySelectorAll('span[id^="question_"],.test_hov').length > 1) return;
    }
    if (element.matches('[data-controltype="writing"] textarea[data-itemtype="textarea"]')) {
        return excerpt(element.closest('article')?.querySelector(':scope > .common_writing > .direction'));
    }
    const row = element.closest('.test_hov,.itemDiv,et-item,.question,.normal_filling,.normal_choice,.p,p,li,tr');
    const root = row?.closest('[data-itemtype="options"]')?.closest('.normal_choice,.question,.p,et-item') || row;
    const prompt = root?.querySelector('.question_text,.question-text,.stem,et-stem,[data-itemtype="stem"],.prompt');
    return excerpt(prompt || root);
}

function partName(element?: HTMLElement) {
    if (!element) return;
    const label = (heading?: string | null) => {
        if (!heading) return;
        const match = /^\s*Part\s+([A-Z]|\d{1,3}|[IVX]{1,6})\b/i.exec(heading);
        if (match) return 'Part ' + match[1].toUpperCase();
        if (/^[A-Z]$/.test(heading.trim())) return 'Part ' + heading.trim();
    };
    const containers = '[data-part],section,article,et-item,.part';
    let container = element.closest(containers);
    while (container) {
        const part = label(container.getAttribute('data-part')) ||
            label(container.querySelector(':scope > :is(h1,h2,h3,h4,.part-title,.direction)')?.textContent);
        if (part) return part;
        container = container.parentElement?.closest(containers) || null;
    }
    return label(element.ownerDocument.querySelector('#ulParts > li.active')?.textContent);
}

export function courseId() {
    const ids = new Set(currentProvenance().evidence.filter(e => e.field === 'course_id').map(e => e.value));
    const [id] = ids;
    if (ids.size === 1 && /^\d{1,12}$/.test(id)) return id;
}

const key = (v?: string) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v) ? v : undefined;
const label = (v?: string) => typeof v === 'string' && /^[\w:.+-]{1,128}$/.test(v) ? v : undefined;
export function presentation(content: IQuestionContent, course?: string, previous?: IQuestionContent) {
    const element = content.raw.element;
    const { feedback } = content;
    const candidate = safePrompt(content.prompt) || previous?.prompt || safePrompt(stem(content.order, element));
    const prompt = candidate && candidate !== content.answerText?.trim() ? candidate : undefined;
    const part = content.part || previous?.part || partName(element);
    const detail = content.prompt && (content.revision || [7,8,11].includes(content.raw.questionType ?? -1))
        ? safePrompt(content.prompt, 1800) : undefined;
    const raw = detail && detail !== content.answerText?.trim()
        ? { ...content.raw, readingPrompt:detail } : content.raw;
    return { ...content, raw, prompt, part, feedback: {
        key: key(feedback?.key), version: label(feedback?.version), source: label(feedback?.source),
        courseId: course, pageKey: key(feedback?.pageKey),
    } };
}

/** Use fixed display strings only. Upstream messages may contain private details. */
export function answerNotice(message: string, status?: number) {
    // Keep only a known reset hint. Legacy services and configurable quota windows may omit it.
    const resetHint = message.endsWith('。北京时间早上 8 点重置。') ? '北京时间早上 8 点重置。' : '';
    if (message.startsWith('你今天的 AI 补答次数已用完') || message === '今日免费 AI 补答额度已用完')
        return '你今天的 AI 补答次数已用完。' + resetHint;
    if (message.startsWith('全站今天的 AI 补答次数已用完') || message === 'Daily AI request budget reached')
        return '全站今天的 AI 补答次数已用完。' + resetHint;
    if (message === 'AI 补答暂时关闭。' || message === 'AI generation paused') return 'AI 补答暂时关闭。';
    if (status === 429 || message === 'AI queue full' || message === 'Request rate exceeded') return 'AI 补答繁忙，请稍后再试。';
    if (status === 401 || status === 403 || message.includes('题库访问')) return 'AI 补答暂不可用，请检查题库访问设置。';
    if (status === 408 || message === '后端请求超时' || message.startsWith('Answer is still being generated')) return 'AI 补答超时，请稍后再试。';
    return 'AI 补答失败，请稍后再试。';
}
