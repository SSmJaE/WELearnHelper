// Use the existing Node build dependencies; local extension builds need no Python packages.
const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config();
const metadata = JSON.parse(fs.readFileSync('metadata.json', 'utf8'));
const platform = process.env.COMPILE_PLATFORM || 'welearn', project = metadata.projects[platform];
const api = new URL(process.env.WELEARN_API_SERVER || metadata.apiServer);
if (!['http:', 'https:'].includes(api.protocol) || api.username || api.password || api.hash || api.search) throw Error('Invalid API URL');
const manifest = JSON.parse(fs.readFileSync('scripts/manifest.template.json', 'utf8'));
Object.assign(manifest, { version: project.version, name: project.name, description: project.description, homepage_url: metadata.homepage });
// Chrome requires a numeric version. Keep the full prerelease in the displayed name.
if (/^\d+\.\d+\.\d+-beta\.\d+$/.test(project.version)) {
    manifest.version = project.version.replace('-beta.', '.');
    manifest.version_name = project.version;
}
// 1.2.0 must sort after the installed beta 1.2.0.5.
if (project.extensionVersion) {
    if (!project.extensionVersion.startsWith(project.version + '.') ||
        !/^\d+\.\d+\.\d+\.\d+$/.test(project.extensionVersion)) throw Error('Invalid release version');
    manifest.version = project.extensionVersion;
}
manifest.version_name = project.version;
// Preserve the extension ID across directories. Only use the public key.
if (process.env.WELEARN_EXTENSION_PUBLIC_KEY) {
    const key = process.env.WELEARN_EXTENSION_PUBLIC_KEY;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(key)) throw Error('Expected a base64 SPKI public key');
    require('node:crypto').createPublicKey({key:Buffer.from(key,'base64'),type:'spki',format:'der'});
    manifest.key = key;
}
manifest.action.default_title = project.name;
manifest.options_page = 'backend-options.html';
manifest.content_scripts[0].matches = project.matches;
manifest.host_permissions = [...new Set([api.origin + '/*', ...project.matches])];
manifest.content_security_policy.extension_pages = `default-src 'self'; script-src 'self'; connect-src ${api.origin};`;
const output = process.env.WELEARN_OUT_DIR || 'dist';
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.copyFileSync(`static/${platform}.png`, path.join(output, 'icon.png'));
for (const name of ['backend-options.html', 'backend-options.js', 'backend-options.css']) fs.copyFileSync(path.join('static', name), path.join(output, name));
console.log(`Manifest generated in ${output}`);
