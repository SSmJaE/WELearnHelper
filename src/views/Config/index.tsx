import { useLayoutEffect, useRef } from 'react';
import { store, useStore, type SettingsSection } from '@store';
import { Icon } from '../V9/Art';
import { usePlayback } from '../V9/Motion';
import { TabContainer } from './TabContainer';
import { move, unfold } from './motion';
import styles from './prefs.css?raw';

function available(section: SettingsSection) {
    return section === 'exam' && process.env.CRX ? 'practice' : section;
}

export function openSettings(section?: SettingsSection) {
    store.settingsSection = available(section ?? store.settingsSection);
    store.setVisibility('config', true);
}

function place(node: HTMLElement, x: number, y: number) {
    node.style.left = Math.max(8, Math.min(x, innerWidth - node.offsetWidth - 8)) + 'px';
    node.style.top = Math.max(8, Math.min(y, innerHeight - node.offsetHeight - 8)) + 'px';
}

function SettingsWindow() {
    const { settingsSection, settingsSaveFailed, userSettings } = useStore();
    const effects = usePlayback(userSettings.effects);
    const panel = useRef<HTMLElement>(null);
    const trigger = useRef(document.activeElement);
    const drag = useRef<{ id: number; dx: number; dy: number; moved?: boolean }>();
    const close = () => store.setVisibility('config', false);

    useLayoutEffect(() => {
        const node = panel.current!;
        const previous = trigger.current;
        place(node, (innerWidth - node.offsetWidth) * .5, (innerHeight - node.offsetHeight) * .46);
        unfold(node, previous === document.body ? null : previous);
        const fit = () => place(node, node.offsetLeft, node.offsetTop);
        window.addEventListener('resize', fit);
        return () => {
            window.removeEventListener('resize', fit);
            if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
        };
    }, []);

    useLayoutEffect(() => {
        if (effects !== 'full') {
            panel.current?.getAnimations?.({ subtree: true }).forEach(animation => {
                if (animation.effect instanceof KeyframeEffect &&
                    !animation.effect.target?.closest('.demoPage') && !(animation instanceof CSSAnimation))
                    animation.cancel();
            });
        }
    }, [effects]);

    return <section ref={panel} id="prefs" className="surface settings" role="dialog" aria-label="设置"
        onKeyDown={event => {
            event.stopPropagation();
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (event.target instanceof HTMLInputElement) event.target.blur();
                close();
            }
        }}>
        <style>{styles}</style>
        <div className="winhead" data-handle="prefs"
            onPointerDown={event => {
                if (event.button !== 0 || (event.target as Element).closest('button')) return;
                const box = panel.current!.getBoundingClientRect();
                drag.current = { id: event.pointerId, dx: event.clientX - box.left, dy: event.clientY - box.top };
                event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
                const point = drag.current;
                if (point?.id === event.pointerId) {
                    point.moved = true;
                    place(panel.current!, event.clientX - point.dx, event.clientY - point.dy);
                }
            }}
            onLostPointerCapture={() => {
                if (drag.current?.moved) move(panel.current,[{translate:'0 -3px'},{translate:'0 1.5px',offset:.55},{translate:'0 0'}],
                    224,0,'cubic-bezier(.2,.75,.28,1)');
                drag.current = undefined;
            }}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
                strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
                <path d="M2 4h16M2 10h16M2 16h16" />
                <g fill="white"><circle cx="13" cy="4" r="2.3" /><circle cx="6.5" cy="10" r="2.3" /><circle cx="12" cy="16" r="2.3" /></g>
            </svg>
            <h2>设置</h2>
            {settingsSaveFailed && <span className="saveError" role="alert">设置未能保存</span>}
            <button type="button" className="icon" data-tip="关闭" aria-label="关闭" onClick={close}>
                <Icon name="close" size={18} />
            </button>
        </div>
        <TabContainer section={available(settingsSection)} />
    </section>;
}

export function ConfigPanel() {
    const { visibility, sectionSettings } = useStore();
    return visibility.config && sectionSettings.length ? <SettingsWindow /> : null;
}
