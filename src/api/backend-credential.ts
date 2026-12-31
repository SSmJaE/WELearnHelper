import metadata from '@/metadata.json';
import { getValue, setValue } from '@utils/polyfill';
import { credentialHeaders, isFeedbackPost, isPracticePost, quotaHeaders } from './backend-policy';

export const backendAddress = (process.env.WELEARN_API_SERVER || metadata.apiServer).replace(/\/$/, '');
export const credentialKey = `backendToken:${backendAddress}`;
export async function saveBackendCredential(token: string) {
    if (process.env.CRX) throw new Error('请在扩展选项页设置访问令牌');
    if (token) credentialHeaders('/catalog/', token.trim(), backendAddress);
    await setValue(credentialKey, token.trim());
}
export async function hasBackendCredential() {
    if (process.env.CRX) return false;
    return !!await getValue<string>(credentialKey, '');
}
export async function backendCredentialHeaders(route: string, method = 'GET') {
    if (process.env.CRX) return {}; // Extension attaches its secret only in its isolated background context.
    if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return {};
    if (isFeedbackPost(route, method) || isPracticePost(route, method)) return quotaHeaders(route, method, backendAddress, getValue, setValue);
    const saved = await getValue<string>(credentialKey, '').catch(() => '');
    if (saved) return credentialHeaders(route, saved, backendAddress);
    if (process.env.WELEARN_DEV_TOKEN) return { Authorization: `Bearer ${process.env.WELEARN_DEV_TOKEN}` };
    return quotaHeaders(route, method, backendAddress, getValue, setValue);
}
