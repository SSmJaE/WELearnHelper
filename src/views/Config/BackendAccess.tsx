import { useEffect, useRef, useState } from 'react';
import { hasBackendCredential, saveBackendCredential } from '@src/api/backend-credential';
import { injectToContent } from '@utils/polyfill/extension/inject';
import { clearQuota, refreshQuota } from '@src/api/ai-quota';

export function BackendAccess() {
    const [configured, setConfigured] = useState<boolean>();
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const input = useRef<HTMLInputElement>(null);
    const manage = useRef<HTMLButtonElement>(null);
    const restore = useRef(false);

    useEffect(() => {
        if (!busy && restore.current) {
            restore.current = false;
            if (document.activeElement === document.body)
                (input.current ?? manage.current)?.focus({ preventScroll: true });
        }
    }, [busy]);

    useEffect(() => {
        if (process.env.CRX) return;
        let active = true;
        void hasBackendCredential().then(value => { if (active) setConfigured(value); })
            .catch(() => { if (active) setError('无法读取助手访问设置。'); });
        return () => { active = false; };
    }, []);

    async function save(value: string) {
        if (busy) return;
        restore.current = true;
        setBusy(true);
        setError('');
        try {
            await saveBackendCredential(value);
            clearQuota();
            void refreshQuota();
            setConfigured(!!value);
            setEditing(false);
        } catch {
            setError('未能保存，请检查助手访问令牌后重试。');
        } finally {
            setBusy(false);
        }
    }

    return <>
        <div className="line userLink">
            <div><strong>助手访问</strong><span role="status">{process.env.CRX ? '在扩展选项中管理'
                : configured === undefined ? (error ? '状态未知' : '正在读取…')
                : configured ? '已配置助手访问令牌' : '无需登录即可查询答案、提交反馈'}</span></div>
            {process.env.CRX
                ? <button type="button" className="btn" onClick={() => void injectToContent('openOptions', {})}>打开扩展设置</button>
                : <button ref={manage} type="button" className="btn" disabled={busy || configured === undefined}
                    aria-expanded={editing} onClick={() => { setEditing(!editing); setError(''); }}>
                    {editing ? '取消' : configured ? '管理令牌' : '高级设置'}
                </button>}
        </div>
        {editing && <div className="accessEditor">
            <input ref={input} autoFocus type="password" autoComplete="off" aria-label="助手访问令牌"
                placeholder="助手访问令牌（请勿填写 WE Learn 密码）" disabled={busy}
                onKeyDown={event => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        const value = event.currentTarget.value.trim();
                        if (value) void save(value);
                    }
                }} />
            <button type="button" className="primary" disabled={busy} onClick={() => {
                const value = input.current?.value.trim();
                if (value) void save(value);
                else input.current?.focus();
            }}>保存令牌</button>
            {configured && <button type="button" className="btn" disabled={busy}
                onClick={() => void save('')}>移除令牌</button>}
        </div>}
        {error && <p className="saveError" role="alert">{error}</p>}
    </>;
}
