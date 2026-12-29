import { subscribe } from 'valtio';
import { store } from '@src/store';
import { pageWindow } from '../exercise/controls';
import { RefreshScheduler, type RefreshSettings, type RefreshState } from './scheduler';
import { receiveTimeState } from './status';

const CHANNEL = 'WELearnHelper.time.v1';
const HOST = 'https://welearn.sflep.com';
const COURSE = 'https://centercourseware.sflep.com';
const keys = ['autoRefresh', 'loopRefresh', 'randomRefresh', 'refreshIntervalMin', 'refreshIntervalMax', 'refreshIntervalFixed'] as const;
function readSettings(): RefreshSettings {
    return Object.fromEntries(keys.map(key => [key, store.userSettings[key]])) as unknown as RefreshSettings;
}
function validSettings(value: any): value is RefreshSettings {
    return value && keys.every(key => typeof value[key] === (key.includes('Interval') ? 'number' : 'boolean'));
}
let initialized = false;
export function controlTime(command: 'start' | 'stop') {
    if (location.origin === HOST) (pageWindow as any).WELearnTime?.[command]();
    else if (location.origin === COURSE && window.parent !== window)
        window.parent.postMessage({ channel: CHANNEL, command }, HOST);
}
/** Settings are loaded before this is called, in both host and course iframe. */
export function initializeTime() {
    if (initialized) return;
    initialized = true;
    const hostPage = location.origin === HOST && /^\/(Course\/TryCourse|student\/StudyCourse)\.aspx$/i.test(location.pathname);
    if (hostPage) {
        const sendState = (state: RefreshState) => {
            receiveTimeState(state);
            document.querySelector<HTMLIFrameElement>('#contentFrame')?.contentWindow?.postMessage({
                channel: CHANNEL, command: 'state', state,
            }, COURSE);
        };
        const scheduler = new RefreshScheduler(async (loop, signal) => {
            const runner = (pageWindow as any).WELearnExercise;
            if (!runner?.navigateNext) throw new Error('课程翻页组件未就绪');
            return runner.navigateNext({ loop, signal });
        }, sendState);
        let previous = '';
        const sendSettings = () => document.querySelector<HTMLIFrameElement>('#contentFrame')?.contentWindow?.postMessage({
            channel: CHANNEL, command: 'settings', settings: readSettings(),
        }, COURSE);
        const apply = () => {
            const settings = readSettings();
            const signature = JSON.stringify(settings);
            if (signature === previous) return;
            previous = signature;
            scheduler.configure(settings);
            sendSettings();
        };
        const unsubscribe = subscribe(store.userSettings, apply);
        window.addEventListener('message', event => {
            const source = document.querySelector<HTMLIFrameElement>('#contentFrame')?.contentWindow;
            if (event.origin !== COURSE || event.source !== source || event.data?.channel !== CHANNEL) return;
            if (event.data.command === 'ready') { sendSettings(); sendState(scheduler.snapshot); return; }
            if (event.data.command === 'start' || event.data.command === 'stop') {
                controlTime(event.data.command); return;
            }
            if (event.data.command === 'settings' && validSettings(event.data.settings)) {
                store.setUserSettings(Object.fromEntries(keys.map(key => [key, event.data.settings[key]])));
                apply();
            }
        });
        (pageWindow as any).WELearnTime = {
            get status() { return scheduler.snapshot; },
            stop() { store.userSettings.autoRefresh = false; scheduler.stop(); },
            start() { store.userSettings.autoRefresh = true; previous = ''; apply(); },
        };
        window.addEventListener('pagehide', () => { unsubscribe(); scheduler.stop(); });
        apply();
    } else if (location.origin === COURSE && window.parent !== window) {
        // Settings UI lives inside the iframe; only edits after initialization are forwarded.
        let previous = JSON.stringify(readSettings());
        const unsubscribe = subscribe(store.userSettings, () => {
            const settings = readSettings();
            const signature = JSON.stringify(settings);
            if (signature === previous) return;
            previous = signature;
            window.parent.postMessage({ channel: CHANNEL, command: 'settings', settings }, HOST);
        });
        window.addEventListener('message', event => {
            if (event.origin !== HOST || event.source !== window.parent || event.data?.channel !== CHANNEL) return;
            if (event.data.command === 'state') { receiveTimeState(event.data.state); return; }
            if (event.data.command !== 'settings' || !validSettings(event.data.settings)) return;
            const settings = Object.fromEntries(keys.map(key => [key, event.data.settings[key]]));
            previous = JSON.stringify(settings);
            store.setUserSettings(settings);
        });
        window.parent.postMessage({ channel: CHANNEL, command: 'ready' }, HOST);
        window.addEventListener('pagehide', unsubscribe);
    }
}
