import dotenv from 'dotenv';
import { resolve } from 'node:path';
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import metadata from '../metadata.json';
dotenv.config();
export const apiServer = (process.env.WELEARN_API_SERVER || metadata.apiServer).replace(/\/$/, '');
const parsed = new URL(apiServer);
const local = ['127.0.0.1', 'localhost'].includes(parsed.hostname);
if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('Invalid API URL');
if (process.env.WELEARN_DEV_TOKEN && !local) throw new Error('Local development token cannot be sent to a remote API');
export const backendDefines = {
    'process.env.WELEARN_TELEMETRY': JSON.stringify(process.env.WELEARN_TELEMETRY === '1' ? '1' : ''),
    'process.env.WELEARN_TELEMETRY_MODULE': JSON.stringify(process.env.WELEARN_TELEMETRY_MODULE === '1' ? '1' : ''),
    'process.env.WELEARN_UNIFIED': JSON.stringify(process.env.WELEARN_UNIFIED === '0' ? '' : '1'),
    'process.env.WELEARN_BUILD_ID': JSON.stringify(sourceFingerprint()),
    'process.env.WELEARN_API_SERVER': JSON.stringify(apiServer),
    'process.env.WELEARN_DEV_TOKEN': JSON.stringify(local ? process.env.WELEARN_DEV_TOKEN || '' : ''),
};
function sourceFingerprint() {
    const hash=createHash('sha256'),root=resolve(__dirname,'..');
    const visit=(relative:string)=>{for(const entry of readdirSync(resolve(root,relative),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
        const file=relative+'/'+entry.name;if(entry.isDirectory())visit(file);else if(/\.(?:tsx?|json|css|txt)$/.test(file))hash.update(file).update('\0').update(readFileSync(resolve(root,file))).update('\0');
    }};
    visit('src');visit('build');for(const file of ['metadata.json','package.json','pnpm-lock.yaml'])hash.update(file).update('\0').update(readFileSync(resolve(root,file))).update('\0');
    return hash.digest('hex');
}
export const apiHostname = parsed.hostname;

export function backendMetadataPlugin(): Plugin {
    const file = resolve(__dirname, '../metadata.json').replace(/\\/g, '/');
    return {
        name: 'welearn-backend-metadata', enforce: 'pre',
        // Keep redistribution notices in both downloadable files, out of the UI.
        writeBundle(options, bundle) {
            if (!options.dir || process.env.COMPILE_PLATFORM !== 'welearn') return;
            for (const fileName of Object.keys(bundle)) {
                if (fileName !== 'index.js' && !fileName.endsWith('.user.js')) continue;
                const notice = readFileSync(resolve(__dirname, '../src/views/V9/THIRD-PARTY.txt'), 'utf8');
                if (notice.includes('*/')) throw Error('Unexpected end of license comment');
                appendFileSync(resolve(options.dir, fileName), '\n/*!\n' + notice.trimEnd() + '\n*/\n');
            }
        },
        transform(source, id) {
            if (id.split('?')[0].replace(/\\/g, '/') !== file) return null;
            const configured = JSON.parse(source);
            configured.apiServer = apiServer;
            for (const project of Object.values(configured.projects) as { connect: string[] }[]) project.connect = [apiHostname];
            return JSON.stringify(configured);
        },
    };
}
