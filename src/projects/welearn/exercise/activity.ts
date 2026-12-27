// Shared by panel actions, legacy auto-fill, and whole-page automation.
let owner: symbol | undefined;
let navigation: { id: string; until: number } | undefined;

export function activityBusy() { return !!owner; }
export function navigationPending() {
    if (navigation && Date.now() >= navigation.until) navigation = undefined;
    return !!navigation;
}
export function acquireActivity() {
    if (owner || navigationPending()) throw new Error('An exercise run or course navigation is already active');
    const token = owner = Symbol();
    return () => { if (owner === token) owner = undefined; };
}
export function reserveNavigation(id: string) {
    if (owner || navigationPending()) return false;
    navigation = { id, until: Date.now() + 15000 };
    return true;
}
export function releaseNavigation(id: string) {
    if (navigation?.id === id) navigation = undefined;
}
