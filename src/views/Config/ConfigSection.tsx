import { useLayoutEffect, useRef } from 'react';
import { store, useStore, type SettingsSection } from '@store';
import { Icon } from '../V9/Art';
import { BackendAccess } from './BackendAccess';
import { Choice, KeySwitch, NumberField } from './ConfigControl';
import { Preview } from './Preview';
import { WritingPreferences } from './WritingPreferences';
import { QuotaLine } from './Quota';
import { move } from './motion';

function Timing() {
    const { randomRefresh: random, refreshIntervalFixed: fixed, refreshIntervalMin: low,
        refreshIntervalMax: high } = useStore().userSettings;
    const dual = random && low < high;
    const frame = useRef<HTMLDivElement>(null);
    const before = useRef<number>();
    const initial = useRef(true);

    useLayoutEffect(() => {
        const body = frame.current!;
        if (initial.current) { initial.current = false; return; }
        if (before.current !== undefined) {
            move(body, [{ height: before.current + 'px' }, { height: body.scrollHeight + 'px' }], 315);
            body.querySelectorAll('.number-setting').forEach((el, i) => move(el, [
                { opacity: .05, translate: '0 5px' }, { opacity: 1, translate: '0 0' },
            ], 295, i * 55));
            before.current = undefined;
        }
        move(body.querySelector('.track'), [
            { scale: '.2 1' }, { scale: '1.02 1', offset: .7 }, { scale: '1 1' },
        ], 405);
        move(body.querySelector('.intervalText'), [
            { opacity: .5, translate: '0 3px' }, { opacity: 1, translate: '0 0' },
        ], 265);
    }, [random, fixed, low, high]);

    return <>
        <KeySwitch id="autoRefresh" />
        <Choice title="翻页间隔" choices={{ fixed: '固定', random: '随机' }} value={random ? 'random' : 'fixed'}
            select={key => {
                before.current = frame.current!.offsetHeight;
                store.setUserSettings({ randomRefresh: key === 'random' });
            }} />
        <div ref={frame} id="clockOptions9">
            {random ? <>
                <NumberField id="refreshIntervalMin" />
                <NumberField id="refreshIntervalMax" />
            </> : <NumberField id="refreshIntervalFixed" />}
            <div className="intervalDemo" aria-live="polite">
                <div className="intervalPlot9" aria-hidden="true"><span className="meter">
                    <i className="track" style={{ width: dual ? `max(4px, ${(1-low/high)*100}%)` : '3px', transformOrigin: 'right' }} />
                </span></div>
                <div className="intervalText"><Icon name="clock" size={16} />
                    {dual ? <span>每次翻页前，随机等待 <b>{low}～{high}</b> 分钟。</span>
                        : <span>每隔 <b>{random ? high : fixed}</b> 分钟翻到下一页。</span>}
                </div>
            </div>
        </div>
        <KeySwitch id="loopRefresh" />
        <p className="finePrint">学习时长可在个人主页查看。</p>
    </>;
}

export function ConfigSection({ section, opening }: { section: SettingsSection; opening: boolean }) {
    const { autoSolve, autoCourseRun, effects, backendAnswers } = useStore().userSettings;
    switch (section) {
        case 'user': return <>
            <KeySwitch id="backendAnswers" />
            <QuotaLine />
            <KeySwitch id="aiReminders" disabled={!backendAnswers} />
            <button type="button" className="line writeEntry" onClick={() => { store.settingsSection = 'writing'; }}>
                <div><strong>写作偏好</strong><span>英语水平、语气、句式和人称</span></div>
                <b aria-hidden="true">›</b>
            </button>
            <BackendAccess />
        </>;
        case 'writing': return <>
            <button type="button" autoFocus className="writeReturn" onClick={() => { store.settingsSection = 'user'; }}>‹ 返回用户</button>
            <WritingPreferences />
        </>;
        case 'exam': return <KeySwitch id="infiniteListening" />;
        case 'time': return <Timing />;
        case 'practice': return <>
            <KeySwitch id="autoSolve" />
            <div className={'nestedPrefs' + (autoSolve ? '' : ' asleep')}>
                <NumberField id="solveInterval" disabled={!autoSolve} />
            </div>
            <KeySwitch id="autoCourseRun" />
            <div className={'nestedPrefs' + (autoCourseRun ? '' : ' asleep')}>
                <NumberField id="courseRunMaxPages" disabled={!autoCourseRun} />
                <KeySwitch id="courseRunSkipMobile" disabled={!autoCourseRun} />
            </div>
            <KeySwitch id="showReference" />
            {process.env.WELEARN_UNIFIED === '1' && <KeySwitch id="unifiedPractice" />}
        </>;
        case 'ui': return <>
            <Choice title="动效" value={effects} choices={{ system: '跟随系统', full: '完整', simple: '简洁', off: '关闭' }}
                select={effects => store.setUserSettings({ effects })} />
            <KeySwitch id="autoScrollDown" />
            <KeySwitch id="enableTyping" />
            <KeySwitch id="breath" />
            <Preview opening={opening} />
        </>;
    }
}
