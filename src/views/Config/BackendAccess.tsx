import { useEffect, useState } from 'react';
import { hasBackendCredential, saveBackendCredential } from '@src/api/backend-credential';
import { injectToContent } from '@utils/polyfill/extension/inject';

export function BackendAccess() {
    const [token, setToken] = useState(''), [message, setMessage] = useState(''), [configured, setConfigured] = useState(false);
    useEffect(() => { void hasBackendCredential().then(setConfigured).catch(() => setMessage('无法读取访问配置')); }, []);
    const save = async (value: string) => {
        try { await saveBackendCredential(value); setToken(''); setConfigured(!!value); setMessage(value ? '已保存。' : '已清除访问令牌。'); }
        catch (e) { setMessage(e instanceof Error ? e.message : '保存失败'); }
    };
    return <div style={{ padding: 16, lineHeight: 1.7 }}>
        <p>{process.env.CRX
            ? '查题无需令牌。要用 AI 补答，请打开扩展设置，填入助手访问令牌，再到「练习」中开启。'
            : '查题无需令牌。要用 AI 补答，请填入维护者发放的助手访问令牌，再到「练习」中开启。'}</p>
        <p>每天每个账号可发起 5 次 AI 补答，全站共 200 次。北京时间早上 8 点重置。查已有答案不占次数。</p>
        {process.env.CRX ? <button onClick={() => void injectToContent('openOptions', {})}>打开扩展访问设置</button> : <>
            {configured && <p>已配置助手访问令牌。</p>}
            <input type="password" autoComplete="off" aria-label="助手访问令牌" placeholder="助手访问令牌（请勿填写 WE Learn 密码）" value={token} onChange={e => setToken(e.target.value)} style={{ width: '95%' }} />
            <div><button onClick={() => void save(token.trim())} disabled={!token.trim()}>保存令牌</button><button onClick={() => void save('')}>清除令牌</button></div>
        </>}
        <p role="status">{message}</p>
    </div>;
}
