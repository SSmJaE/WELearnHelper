import { useLayoutEffect, useRef } from 'react';
import { store, type SettingsSection } from '@store';
import { Icon } from '../V9/Art';
import { ConfigSection } from './ConfigSection';
import { move } from './motion';

const tabs = [
    ['user', '用户', 'user'], ['practice', '练习', 'edit'], ['exam', '测试', 'file'],
    ['time', '翻页', 'clock'], ['ui', '界面', 'ui'],
] as const;
const available = tabs.filter(([id]) => id !== 'exam' || !process.env.CRX);

export function TabContainer({ section }: { section: SettingsSection }) {
    const top = section === 'writing' ? 'user' : section;
    const nav = useRef<HTMLElement>(null);
    const previous = useRef<SettingsSection>();
    const opening = previous.current === undefined;

    useLayoutEffect(() => {
        const container = nav.current!;
        const next = container.querySelector<HTMLButtonElement>('[aria-pressed=true]')!;
        const last = container.querySelector<HTMLButtonElement>(`[data-section="${previous.current}"]`);
        const y = last?.getBoundingClientRect().top;
        previous.current = top;
        const item = next.getBoundingClientRect(), bounds = container.getBoundingClientRect();
        if (item.top < bounds.top) container.scrollTop += item.top - bounds.top - 5;
        if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom + 5;
        next.focus({ preventScroll: true });
        if (y === undefined) return;
        const dy = y - next.getBoundingClientRect().top, dir = dy < 0 ? 1 : -1;
        move(next.querySelector('.railSeat'), [
            { translate: '0 ' + dy + 'px', scale: '1 1' }, { scale: '.98 1.2', offset: .34 },
            { translate: '0 ' + dir * 2 + 'px', scale: '1 .98', offset: .81 }, { translate: '0 0', scale: '1' },
        ], 380);
        move(next.querySelector('svg'), [
            { scale: '.74', rotate: dir * -18 + 'deg' }, { scale: '1.16', rotate: dir * 6 + 'deg', offset: .59 },
            { scale: '1', rotate: '0deg' },
        ], 368, 28);
        container.nextElementSibling!.querySelectorAll('.line,.finePrint,.tryArea,.intervalDemo')
            .forEach((el, i) => move(el, [
                { opacity: .22, translate: '0 ' + dir * 11 + 'px' }, { opacity: 1, translate: '0 0' },
            ], 284, Math.min(i * 24, 96)));
    }, [top]);

    return <div className="winbody">
        <nav ref={nav} className="tabs" aria-label="设置分组">
            {available.map(([id, title, icon], index) => <button key={id} type="button" data-section={id}
                aria-pressed={id === top} onClick={() => { store.settingsSection = id; }}
                onKeyDown={event => {
                    const last = available.length - 1;
                    const target = { Home: 0, End: last, ArrowDown: Math.min(index + 1, last),
                        ArrowUp: Math.max(index - 1, 0) }[event.key];
                    if (target === undefined) return;
                    event.preventDefault();
                    store.settingsSection = available[target][0];
                }}>
                <Icon name={icon} size={18} />{title}
                {top === id && <i className="railSeat" aria-hidden="true" />}
            </button>)}
        </nav>
        <div key={section} className="setting">
            <ConfigSection section={section} opening={opening} />
        </div>
    </div>;
}
