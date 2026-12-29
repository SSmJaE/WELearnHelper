import { useEffect, useState } from 'react';
import { useSnapshot } from 'valtio';
import { controlTime } from '../../projects/welearn/time/main';
import { timeStatus } from '../../projects/welearn/time/status';
import Button from '../V9/Action';

export function TimeStatus({ visible }: { visible: boolean }) {
    const { available, state } = useSnapshot(timeStatus);
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        if (!visible || !available || state.status !== 'waiting') return;
        let timer: ReturnType<typeof setInterval> | undefined;
        const refresh = () => {
            clearInterval(timer);
            if (!document.hidden) {
                setNow(Date.now());
                timer = setInterval(() => setNow(Date.now()), 1000);
            }
        };
        refresh();
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [visible, available, state.status, state.nextAt]);
    if (!available) return null;
    const active = state.status === 'waiting' || state.status === 'busy';
    const seconds = Math.max(0, Math.ceil(((state.nextAt ?? now) - now) / 1000));
    const label = {
        stopped: '已停止', waiting: `下次翻页 ${Math.floor(seconds / 60)}分${seconds % 60}秒`,
        busy: state.nextAt ? '正在答题或页面繁忙，等待空闲' : '正在检查并切换页面',
        complete: '已到课程末页', error: '翻页已停止，请检查设置或页面',
    }[state.status];
    return <section className="session" aria-label="定时翻页状态">
        <div className="sessionLine">
            <div><strong>定时翻页</strong>
                <div role="status">{label} · 本次已翻 {state.pages} 页</div>
            </div>
            <Button onClick={() => controlTime(active ? 'stop' : 'start')}>{active ? '停止翻页' : '启动翻页'}</Button>
        </div>
        {state.error && <div role="alert" style={{ color: '#a12622', overflowWrap: 'anywhere' }}>{state.error}</div>}
    </section>;
}
