import { assessment, exerciseRoute, hostCourse, plain, structureId } from './policy';

export interface CatalogNode { id: string; title: string; position: number }
export interface Question { id: string; type: 'choice' | 'true_false'; context: string; options?: string[] }
export interface Catalog {
    course_id: string;
    title?: string;
    nodes?: CatalogNode[];
    page?: { id: string; node: string; template: 'et' | 'adl'; questions: Question[] };
}

const excluded = '[hidden],[aria-hidden="true"],[inert],[contenteditable],input,textarea,select,output,script,style,' +
    '[data-welearn-helper],#eocs-helper,#welearn-helper,.xm_question_info,.xm_answer,.xm_ai_answer,.answer_errors,' +
    '.key,.result,.feedback,.answer,.solution,[visible-on-key],[data-itemtype="result"],.self_assessment,' +
    '[data-controltype="writing"],[data-controltype="submitinfo"],et-my-words,et-tab[noprogress]';

function rendered(el: Element) {
    return !el.closest(excluded) && el.getClientRects().length > 0
        && el.ownerDocument.defaultView?.getComputedStyle(el).visibility === 'visible';
}

function ordinary(doc: Document) {
    return doc.visibilityState === 'visible' && !assessment.test(doc.title)
        && !doc.querySelector('#aSubmit,.exam,.quiz,.test,[data-testid-exam],[data-exam],[data-test],[data-quiz],' +
            '[data-test-id],[data-exam-id],[data-testid],[data-quiz-id],.test-paper,.exam-paper,.test_question,' +
            'input[name="testid" i],input[name="sttid" i],input[name="schooltestid" i],input[name="ttid" i]');
}

// Read only literal publisher text. Unknown descendants invalidate the whole
// label. Never clone, serialize or look at form state, keys or result markup.
function label(el: Element, limit: number, skip?: Element) {
    if (!rendered(el)) return;
    let text = '', count = 0;
    function visit(parent: Element): boolean {
        for (const child of parent.childNodes) {
            if (++count > 80 || text.length > limit * 2) return false;
            if (child === skip || child.nodeType === 8) continue;
            if (child.nodeType === 3) {
                if ((child.nodeValue?.length || 0) > limit * 2) return false;
                text += child.nodeValue;
                continue;
            }
            const part = child as Element;
            if (part.tagName === 'BR') { text += ' '; continue; }
            if (!part.matches('b,i,u,em,strong,sub,sup,span') || !rendered(part)
                || !Array.from(part.attributes).every(attr => attr.name === 'class' && /^(ng-binding|ng-scope)$/.test(attr.value))
                || !visit(part)) return false;
        }
        return true;
    }
    if (visit(el)) return plain(text, limit);
}

function linkId(link: Element) {
    const action = link.getAttribute('onclick') || '';
    const match = /^SelectSCO\(\s*(?:(\d+)|(['"])([\w.-]+)\2)\s*\)\s*;?\s*$/.exec(action);
    const ids = [link.getAttribute('data-scoid'), link.closest('li')?.getAttribute('data-scoid'), match?.[1] || match?.[3]]
        .filter((id): id is string => id != null);
    if (new Set(ids).size === 1 && structureId(ids[0])) return ids[0];
}

export function directory(doc: Document, url: URL) {
    const course_id = hostCourse(url);
    if (!course_id || !ordinary(doc)) return;
    const links = doc.querySelectorAll('li a[onclick^="SelectSCO("]');
    if (!links.length || links.length > 1000) return;
    const nodes: CatalogNode[] = [];
    const seen = new Set<string>();
    let current: string | undefined;
    for (const [index, link] of links.entries()) {
        const id = linkId(link);
        if (!id) continue;
        if (seen.has(id)) return;
        seen.add(id);
        const title = label(link, 120);
        if (!title || assessment.test(title) || /\d+\s*%|已完成|未完成|得分|进度/.test(title)) continue;
        nodes.push({ id, title, position: index + 1 });
        if (link.closest('li')?.matches('.courseware_current')) current = id;
    }
    if (!nodes.length) return;
    const headings = doc.querySelectorAll('h1.course_name,h1.course-title,[data-course-title]');
    const title = headings.length === 1 ? label(headings[0], 120) : undefined;
    if (title && assessment.test(title)) return;
    const active = doc.querySelectorAll('li.courseware_current');
    if (active.length && (active.length !== 1 || !current || active[0].querySelectorAll('a[onclick^="SelectSCO("]').length !== 1)) return;
    return { course_id, ...(title ? { title } : {}), nodes, current };
}

export function activeFrame(doc: Document, url: URL) {
    if (!/^\/(?:student\/StudyCourse|Course\/TryCourse)\.aspx$/i.test(url.pathname)) return;
    const host = directory(doc, url);
    const frames = doc.querySelectorAll<HTMLIFrameElement>('iframe#contentFrame');
    if (!host?.current || frames.length !== 1 || !rendered(frames[0]) || frames[0].hasAttribute('srcdoc')) return;
    const frame = new URL(frames[0].src);
    const candidates = Array.from(doc.querySelectorAll('iframe')).filter(item => {
        try { return new URL(item.src).origin === frame.origin; } catch { return false; }
    });
    if (candidates.length === 1 && exerciseRoute(frame)) return { course_id: host.course_id, node: host.current, frame };
}

const controls = 'et-choice,et-tof,[data-controltype="choice"]';
function readQuestion(control: Element, template: 'et' | 'adl'): Question | undefined {
    if (!rendered(control) || control.matches('[noinput],[notscored],[noprogress]')) return;
    const row = template === 'et' ? control.closest('li,p,et-item') : control.closest('.normal_choice') || control;
    if (!row || template === 'et' && !control.closest('et-item')
        || row.querySelectorAll(controls).length > 1) return;
    const id = control.id || row.id;
    if (!structureId(id)) return;
    const prompts = row.querySelectorAll(':scope > .question,:scope > .stem,:scope > [data-itemtype="question"],:scope > p');
    const context = prompts.length === 1 ? label(prompts[0], 2000, control)
        : !prompts.length && row !== control && control.parentElement === row ? label(row, 2000, control) : undefined;
    if (!context || !/[\p{L}]/u.test(context) || assessment.test(context)) return;
    if (control.matches('et-tof')) return { id, type: 'true_false', context };
    const choices = control.querySelectorAll(template === 'et' ? 'li,.wrapper > span' : '[data-itemtype="options"] > li');
    if (choices.length < 2 || choices.length > 20) return;
    const options: string[] = [];
    for (const item of choices) {
        if (item.parentElement !== choices[0].parentElement || item.closest(controls) !== control) return;
        const option = label(item, 500);
        if (!option || options.includes(option)) return;
        options.push(option);
    }
    return { id, type: 'choice', context, options };
}

export function exercise(doc: Document, url: URL) {
    const template = exerciseRoute(url);
    if (!template || !ordinary(doc)) return;
    const items = doc.querySelectorAll(controls);
    if (!items.length || items.length > 300) return;
    const questions: Question[] = [];
    for (const control of items) {
        if (control.matches('et-choice,et-tof') !== (template === 'et')) return;
        const question = readQuestion(control, template);
        if (!question) continue;
        if (questions.some(other => other.id === question.id)) return;
        questions.push(question);
    }
    if (questions.length) return { template, questions };
}
