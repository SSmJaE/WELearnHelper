import { useEffect, useState } from 'react';
import { useStore } from '@store';
import type { IQuestionContent } from '@utils/logger';
import { currentQuota, quotaNote, refreshQuota, watchQuota } from '@src/api/ai-quota';
import { Icon } from './Art';
import { usePauseReason } from './Content';

export type DraftPair = {
    prior: Pick<IQuestionContent, 'answerText' | 'feedback'>;
    latest: string;
    version?: string;
    number: number;
    older: boolean;
};

export function optionText(value: string, kind?: number) {
    if (kind !== undefined && ![0, 1, 4].includes(kind)) return null;
    return /^([A-H]{1,8})[.、:：)）]\s*(.+)$/.exec(value);
}

export function lengthLabel(value: string) {
    const english = value.match(/[a-z0-9]+(?:['’-][a-z0-9]+)*/gi)?.length || 0;
    const han = value.match(/[\u3400-\u9fff]/g)?.length || 0;
    return han > english ? han + ' 字' : english + ' 词';
}

export function DraftTools({ question, pair, pending, locked, change, generate }: {
    question: IQuestionContent; pair?: DraftPair; pending?: string; locked: boolean;
    change: () => void; generate: (origin: HTMLElement) => void;
}) {
    const enabled = useStore().userSettings.backendAnswers;
    const [quota, update] = useState(currentQuota);
    useEffect(() => {
        if (!enabled) return;
        update(currentQuota());
        const stop = watchQuota(q => update(q));
        // One read for a stale snapshot, never one per row on long papers.
        const check = () => {
            const q = currentQuota();
            if (document.visibilityState !== 'hidden' && (!q || Date.now() - q.sampled_at >= 60000)) void refreshQuota();
        };
        check();
        const timer = window.setInterval(check, 60000);
        document.addEventListener('visibilitychange', check);
        return () => { stop(); clearInterval(timer); document.removeEventListener('visibilitychange', check); };
    }, [enabled]);
    useEffect(() => {
        if (!quota || !enabled) return;
        const timer = window.setTimeout(() => {
            update(currentQuota());
            void refreshQuota();
        }, Math.max(0, quota.reset_at - Date.now()) + 100);
        return () => clearTimeout(timer);
    }, [quota?.reset_at, enabled]);
    const label = question.revision?.label === '再写一篇' ? '换一稿' : question.revision?.label;
    const pause = usePauseReason();
    const reason = !enabled ? 'AI 已关闭' : quota && ({personal:'次数已用完', global:'全站次数已用完', disabled:'生成已暂停', available:''})[quota.state];
    const blocked = !!reason || locked;
    return <div className="draftNav">
        {pair && <button type="button" disabled={locked} onClick={change} className="switchDraft">
            {pair.older ? '下一稿 ›' : '‹ 上一稿'}</button>}
        <span>第 {pair ? pair.number - Number(pair.older) : 1} 稿</span>
        {!pair?.older && <button type="button" className="reviseDraft" aria-disabled={blocked}
            data-tip={!enabled ? '可在设置的「用户」中开启 AI 补答。' : reason && quota ? (quota.state==='disabled' && pause || quotaNote(quota)) : undefined}
            onClick={e => { if (!blocked) generate(e.currentTarget); }}>
            <Icon name="loop" size={13}/>{pending || reason || (label + (quota?.limit === null ? '' : ' · 1 次'))}
        </button>}
    </div>;
}
