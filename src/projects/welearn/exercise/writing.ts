import type { Answer } from './main';
import { visible, ANSWER_OVERLAYS } from './controls';

const selector = '[data-controltype="writing"] textarea[data-itemtype="textarea"]';

function singleEditorArticle(element: HTMLElement): Element | undefined {
    const article = element.closest?.('article');
    const fields = article?.querySelectorAll(selector);
    return fields?.length === 1 && fields[0] === element ? article! : undefined;
}

/** Keep learner drafts, scores and classmates' shared writing out of model requests. */
export function writingContext(element: HTMLElement): string | undefined {
    if (!element?.matches?.(selector)) return undefined;
    const article = singleEditorArticle(element);
    if (!article) return element.closest('article')?.querySelector(':scope > .common_writing') ? '' : undefined;
    const blocks = article.querySelectorAll(':scope > .common_writing');
    if (!blocks.length) return undefined; // The separate-article template has its own binding.
    if (blocks.length !== 1) return '';
    const directions = blocks[0].querySelectorAll(':scope > .direction');
    const criteria = blocks[0].querySelectorAll('.writing_evaluation_content');
    if (directions.length !== 1 || criteria.length !== 1) return '';
    return [directions[0], criteria[0]].map(part => {
        const copy = part.cloneNode(true) as Element;
        copy.querySelectorAll('script,style,output,input,textarea,select,[contenteditable],'+ANSWER_OVERLAYS).forEach(node => node.remove());
        copy.querySelectorAll('div,li,p,br').forEach(node => node.append(copy.ownerDocument.createTextNode(' ')));
        return (copy.textContent || '').replace(/\s+/g, ' ').trim();
    }).filter(Boolean).join('\nEvaluation criteria: ');
}

function publisherWritingExample(element: HTMLElement): string {
    const article = singleEditorArticle(element);
    if (!article || !writingContext(element)) return '';
    const samples = article.querySelectorAll(':scope > .samplePageBox > .samplePage > .samplecon');
    if (samples.length !== 1) return '';
    const sample = samples[0].cloneNode(true) as Element;
    sample.querySelectorAll(':scope > h4').forEach(node => node.remove());
    const inline = new Set(['DIV', 'P', 'SPAN', 'B', 'I', 'U', 'EM', 'STRONG', 'BR', 'SUB', 'SUP']);
    if (Array.from(sample.querySelectorAll('*')).some(node => !inline.has(node.tagName))) return '';
    sample.querySelectorAll('div,p,br').forEach(node => node.append(sample.ownerDocument.createTextNode(' ')));
    const text = (sample.textContent || '').replace(/\s+/g, ' ').trim();
    if (/^\(?Answers (?:may|will) vary\.?\)?$|\[(?:CONTENT|USERNAME|SCORE)\]/i.test(text)) return '';
    return text;
}

export function writingSubmissionEvidence(): string {
    const info = document.querySelector('#divSubmitInfoShow')?.textContent || '';
    return /您已提交[1-9]\d*次|最新答题时间|提交时间|上次在/.test(info) ? info.trim() : '';
}

export function parseWriting(): Answer[] {
    return Array.from(document.querySelectorAll<HTMLTextAreaElement>(selector))
        .filter(element => visible(element) && !element.hasAttribute('data-solution'))
        .map((element, index) => {
            const example = publisherWritingExample(element);
            return { index: index + 1, element, type: 'open', text: example, needsAnswer: !example,
                answerSource: example ? 'publisher-example' : undefined };
        });
}

/** Open the course's editor through its own handler; never expose hidden fields by CSS. */
export async function prepareWriting(signal?: AbortSignal): Promise<'absent' | 'ready' | 'completed'> {
    const fields = Array.from(document.querySelectorAll<HTMLTextAreaElement>(selector));
    if (!fields.length) return 'absent';
    const check = () => { if (signal?.aborted) throw new Error('Exercise run cancelled'); };
    check();
    if (fields.some(visible)) return 'ready';
    const submitted = document.querySelector('.my_writing_submited .my_writing_content');
    if (submitted && visible(submitted) && submitted.textContent?.trim() && writingSubmissionEvidence()) return 'completed';
    const entries = Array.from(document.querySelectorAll<HTMLElement>('.common_writing .writing_create,.common_writing .writing_edit')).filter(visible);
    if (entries.length !== 1) throw new Error('Writing editor entry unavailable or ambiguous');
    entries[0].click();
    for (let n = 0; n < 50; n++) {
        check();
        if (fields.some(field => !field.isConnected)) throw new Error('Writing editor left the page');
        if (fields.some(visible)) return 'ready';
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Writing editor did not open');
}
