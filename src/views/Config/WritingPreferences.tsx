import { useEffect, useRef, useState } from 'react';
import { levels, tones, voices, sentences, inferStyle, readStyle, validNote, writeStyle, type Style } from '@utils/setting/writing';
import { Choice } from './ConfigControl';

export function WritingPreferences() {
    const [style, setStyle] = useState<Style>();
    const [message, setMessage] = useState('');
    const [note, setNote] = useState('');
    const [sample, showSample] = useState(false);
    const input = useRef<HTMLTextAreaElement>(null);
    const seq = useRef(0);
    useEffect(() => {
        let mounted = true;
        readStyle().then(value => {
            if (mounted) { setStyle(value); setNote(value.note || ''); }
        }).catch(() => { if (mounted) setMessage('暂时无法读取写作偏好，请重新打开设置。'); });
        return () => { mounted = false; };
    }, []);
    if (!style) return <p className="finePrint">{message}</p>;

    function save(changes: Style, reset = false) {
        const next = reset ? {} : { ...style, ...changes };
        const id = ++seq.current;
        setStyle(next);
        setMessage('');
        writeStyle(next).catch(() => { if (seq.current === id) setMessage('写作偏好未保存，请重试。'); });
    }
    function apply() {
        const detected = inferStyle(input.current?.value || '');
        if (!detected) return setMessage('请粘贴至少 3 句英文，共 30 词以上。');
        if (input.current) input.current.value = '';
        showSample(false);
        save(detected);
    }
    const invalid = !validNote(note);
    return <div className="writingPrefs">
        <Choice title="英语水平" value={style.level || 'auto'} choices={levels} select={level => save({level})}/>
        <Choice title="语气" value={style.tone || 'auto'} choices={tones} select={tone => save({tone})}/>
        <Choice title="句式" value={style.sentences || 'auto'} choices={sentences} select={sentences => save({sentences})}/>
        <Choice title="人称" value={style.voice || 'auto'} choices={voices} select={voice => save({voice})}/>
        <label className="writingNote"><strong>其他偏好</strong>
            <input value={note} maxLength={120} spellCheck={false} autoComplete="off" aria-invalid={invalid}
                placeholder="例如，多用生活中的例子，少用长词"
                onChange={event => setNote(event.target.value)}
                onBlur={() => { if (!invalid && (style.note || '') !== note.trim()) save({note:note.trim()}); }}/>
        </label>
        <div className="finePrint">{invalid ? '请去掉链接、联系方式或特殊符号。' :
            '生成新稿时，AI 会参考这些偏好，优先满足题目要求。'}</div>
        <div className="styleActions">
            <button aria-expanded={sample} onClick={() => { showSample(!sample); setMessage(''); }}>
                {sample ? '取消' : '参考我的英文片段'}</button>
            <button onClick={() => { setNote(''); showSample(false); save({}, true); }}>恢复默认</button>
        </div>
        {sample ? <div className="writingSample">
            <textarea ref={input} autoFocus maxLength={6000} spellCheck={false} autoComplete="off"
                aria-label="英文片段" placeholder="粘贴自己写过的一小段英文，至少 3 句、30 词。"/>
            <div className="styleActions"><span className="finePrint">只在本机分析，不保存原文。</span>
                <button className="primary" onClick={apply}>应用写作习惯</button></div>
        </div> : style.contractions && <div className="finePrint">
            已参考片段设置句式和人称，{style.contractions === 'prefer' ? '常用缩写' : '少用缩写'}，
            {style.connectors === 'frequent' ? '常用连接词' : '少用连接词'}。
        </div>}
        {message && <div className="finePrint" role="alert">{message}</div>}
    </div>;
}
