// Offline ESM packager. Only the public verification key goes into a userscript.
const { createHash, createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve } = require('node:path');
const ts = require('typescript');

function source() {
    const code = readFileSync(resolve(__dirname, '../src/api/telemetry-events.ts'), 'utf8').replace(/\r\n/g, '\n');
    const out = ts.transpileModule(code, {
        reportDiagnostics: true,
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020,
            newLine: ts.NewLineKind.LineFeed, removeComments: true },
    });
    if (out.diagnostics.length || /\bimport\b\s*[(\s{*]/.test(out.outputText)) throw Error('Expected standalone ESM');
    return out.outputText + '\nexport const api = 1;\nexport function create(send) { return observations(queueEvents(send)); }\n';
}

function payload(revision, text) {
    return Buffer.from('WELearn/telemetry/1\n' + revision + '\n' + text);
}

function pack(revision, key, text = source()) {
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > 2147483647 ||
        !text || Buffer.byteLength(text) > 65536 || (key ? key.asymmetricKeyType !== 'ed25519' : revision !== 1))
        throw Error('Expected Ed25519 key and valid module, or fixed revision 1');
    const signature = key ? sign(null, payload(revision, text), key).toString('base64') : '';
    const doc = { api: 1, revision, source: text, signature };
    if (Buffer.byteLength(JSON.stringify(doc)) > 98304) throw Error('Module too large');
    return doc;
}

function trust(publicKey) {
    if (!publicKey) return 'sha256:' + createHash('sha256').update(payload(1, source())).digest('base64');
    const key = createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ed25519' || key.export({ format: 'der', type: 'spki' }).toString('base64') !== publicKey)
        throw Error('Expected a base64 Ed25519 SPKI public key');
    return 'ed25519:' + publicKey;
}

function buildTrust(api, configured) {
    // Local tests and independently hosted gateways can supply their own key.
    if (new URL(api).origin !== new URL(require('../metadata.json').apiServer).origin) return trust(configured);
    const pin = readFileSync(resolve(__dirname, 'telemetry-public-key.txt'), 'ascii').trim();
    if (!pin || (configured && configured !== pin)) throw Error('Telemetry public key missing or mismatch');
    return trust(pin);
}

module.exports = { pack, source, trust, buildTrust };
if (require.main === module) {
    const [, , mode, revision, file] = process.argv;
    if (!file || !['--fixed', '--sign'].includes(mode) || (mode === '--sign' && process.stdin.isTTY))
        throw Error('Usage: node scripts/telemetry-module.cjs --fixed|--sign REV FILE (signing PEM via stdin only)');
    const key = mode === '--sign' ? createPrivateKey(readFileSync(0)) : null;
    const doc = pack(Number(revision), key);
    writeFileSync(file, JSON.stringify(doc), { flag: 'wx' });
    if (key) console.log('WELEARN_TELEMETRY_PUBLIC_KEY=' + createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64'));
}
