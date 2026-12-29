import { useEffect, useState } from 'react';
import { getValue, setValue } from '@utils/polyfill';
import { currentQuota, quotaNote, quotaPercent, refreshQuota, resetTime, watchQuota } from '@src/api/ai-quota';
import type { Notify } from '../V9/Viewport';
import { usePauseReason } from '../V9/Content';

export function QuotaLine() {
    const pause = usePauseReason();
    const [quota, setQuota] = useState(currentQuota);
    const [loading, setLoading] = useState(true);
    useEffect(() => {
        let active = true;
        function reload() {
            if (document.visibilityState === 'hidden') return;
            void refreshQuota().finally(() => { if (active) setLoading(false); });
        }
        const off = watchQuota(q => { setQuota(q); setLoading(false); });
        reload();
        document.addEventListener('visibilitychange', reload);
        window.addEventListener('focus', reload);
        const interval = window.setInterval(reload, 60000);
        return () => {
            active = false; off();
            document.removeEventListener('visibilitychange', reload);
            window.removeEventListener('focus', reload);
            clearInterval(interval);
        };
    }, []);
    useEffect(() => {
        if (!quota) return;
        const id = window.setTimeout(() => {
            setQuota(undefined);
            setLoading(true);
            void refreshQuota();
        }, Math.max(0, quota.reset_at - Date.now()) + 100);
        return () => clearTimeout(id);
    }, [quota?.reset_at]);
    const percent = quota && quotaPercent(quota);
    const tip = quota && quota.remaining !== null
        ? '剩余 ' + quota.remaining + ' 次，共 ' + quota.limit + ' 次。' + resetTime(quota) + '。'
        : undefined;
    const low = quota?.remaining !== null && quota?.remaining !== undefined && quota.remaining <= 1;
    return <div className="line quotaLine">
        <div><strong>今日个人剩余</strong><span role="status">{quota ? (quota.state==='disabled' && pause || quotaNote(quota)) :
            loading ? '正在读取…' : '暂时无法读取次数。'}</span></div>
        {quota && typeof percent === 'number' ?
            <button type="button" className={'quotaRing' + (low ? ' last' : '')}
                aria-label={'今日剩余 ' + percent + '%。' + tip} data-tip={tip}
                onClick={() => void refreshQuota()}>
                <svg width="29" height="29" viewBox="0 0 32 32" aria-hidden="true">
                    <circle cx="16" cy="16" r="13" stroke="#dfeaf1"/>
                    <circle cx="16" cy="16" r="13" pathLength="100" stroke="currentColor"
                        strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 - percent}
                        visibility={percent ? 'visible' : 'hidden'} transform="rotate(-90 16 16)"/>
                </svg>{percent}%</button>
            : quota ? <span>不限</span> : loading ? <span>—</span> :
                <button type="button" className="btn" onClick={() => {
                    setLoading(true);
                    void refreshQuota().finally(() => setLoading(false));
                }}>重试</button>}
    </div>;
}

// Alert only for charged operations. Opening settings or replaying an existing
// answer has no side effects. Store only the window and two notification bits.
export function useQuotaReminders(enabled: boolean, notify: Notify) {
    useEffect(() => {
        if (!enabled) return;
        let active = true;
        const off = watchQuota((q, charged) => {
            if (!charged || !q || q.remaining === null || q.remaining > 1) return;
            const key = 'welearn.ai.notified';
            const flag = q.remaining === 0 ? 2 : 1;
            void (async () => {
                const old = await getValue<{ start: number; flags: number }>(key).catch(() => undefined);
                if (!active || q !== currentQuota()) return;
                const flags = old?.start === q.window_start ? old.flags : 0;
                if (flags & flag) return;
                notify({ text: q.remaining === 0 ? '今天的 AI 次数已用完' : 'AI 还可用 1 次',
                    detail: resetTime(q) + '。', tone: 'warn' });
                await setValue(key, {start:q.window_start,flags:flags | flag}).catch(() => {});
            })();
        });
        return () => { active = false; off(); };
    }, [enabled, notify]);
}
