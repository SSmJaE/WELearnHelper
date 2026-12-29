import { getValue, setValue } from '@utils/polyfill';

export const levels = { auto: '随题目', basic: '基础', CET4: '四级', CET6: '六级', graduate: '研究生' };
export const tones = { auto: '随题目', natural: '自然', concise: '简洁', formal: '正式', academic: '学术' };
export const sentences = { auto: '随题目', short: '短句为主', mixed: '长短结合', complex: '多用复句' };
export const voices = { auto: '随题目', first: '第一人称', neutral: '客观叙述' };
const choices = { level: levels, tone: tones, sentences, voice: voices,
    contractions: { prefer: '常用缩写', avoid: '少用缩写' }, connectors: { frequent: '常用连接词', few: '少用连接词' } };
export type Style = { [K in keyof typeof choices]?: keyof typeof choices[K] } & { note?: string };
const storageKey = 'welearn.writing.v1';
export const validNote = (text: string) => text.length <= 120 &&
    !/[\x00-\x1f\x7f<>@]|https?:\/\/|www\.|\d{7}|(?:token|password|密码|账号)\s*[:=：]/i.test(text);

function clean(value: Style) {
    const style: Style = {};
    for (const k of Object.keys(choices) as (keyof typeof choices)[]) {
        const v = value?.[k];
        if (typeof v === 'string' && v !== 'auto' && Object.prototype.hasOwnProperty.call(choices[k], v))
            Object.assign(style, { [k]: v });
    }
    if (typeof value?.note === 'string' && validNote(value.note) && value.note.trim()) style.note = value.note.trim();
    return style;
}

let pending = Promise.resolve();
export async function readStyle() {
    await pending;
    return clean(await getValue<Style>(storageKey, {}));
}
export function writeStyle(style: Style) {
    const safe = clean(style);
    const work = pending.then(async () => {
        await setValue(storageKey, safe);
        for (let i = 0; i < 4; i++) {
            if (JSON.stringify(clean(await getValue<Style>(storageKey, {}))) === JSON.stringify(safe)) return;
            await new Promise(resolve => setTimeout(resolve, 50 * (i + 1)));
        }
        throw new Error('Style unavailable');
    });
    pending = work.catch(() => {});
    return work;
}

// Input never goes into settings, the DOM of a question, telemetry or an API body.
export function inferStyle(sample: string): Style | undefined {
    const text = sample.slice(0, 6000).replace(/’/g, "'").toLowerCase();
    const words = text.match(/[a-z]+(?:'[a-z]+)*/g) || [];
    const count = text.split(/[.!?]+/).filter(s => /[a-z]/.test(s)).length;
    if (count < 3 || words.length < 30) return;
    const mean = words.length / count;
    const personal = words.filter(w => /^(?:i|we|our|my|us|me)(?:'.+)?$/.test(w)).length;
    const links = words.filter(w => /^(?:although|however|therefore|because|instead|while|since|but|moreover|so)$/.test(w)).length;
    return {
        sentences: mean < 13 ? 'short' : mean < 22 ? 'mixed' : 'complex',
        voice: personal >= 2 ? 'first' : 'neutral',
        contractions: words.some(w => /'(?:t|m|re|ve|ll|d)$|^(?:it|he|she|that|there|what|who|let)'s$/.test(w)) ? 'prefer' : 'avoid',
        connectors: links >= count / 2 ? 'frequent' : 'few',
    };
}

export async function writingBody(kind: number | string | undefined, revision?: string) {
    const essay = kind === 7 || kind === 'open' || kind === 'adl-fillinglong' || kind === 'et-textarea';
    if (!essay && kind !== 8 && kind !== 11) return {};
    const style = essay ? await readStyle() : {};
    return { ...(Object.keys(style).length && { writing: style }), ...(revision && { revision }) };
}

