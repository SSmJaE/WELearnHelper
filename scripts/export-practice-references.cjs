// Offline fixtures only. Capture the real provider's JSON before transport.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { JSDOM } = require('jsdom');
const base = path.resolve(__dirname, '../src/projects/welearn/exercise');
const compiled = new Map();
const origin = 'https://centercourseware.sflep.com';
const page = origin + '/synthetic/unit.html?uid=PRIVATE&cid=42#/lesson?token=PRIVATE&page=3';

const et = {
    html: '<et-item><div class="passage">The garden has red and blue flowers.</div>'
        + '<p>Which color is first?</p><et-choice id="single"><ol><li>Blue</li><li>Red</li></ol></et-choice></et-item>'
        + '<et-item>Which are colors?<et-choice id="multi"><div class="wrapper"><span>Red</span><span>Round</span><span>Blue</span></div></et-choice></et-item>'
        + '<et-item>Leaves are <et-select id="select"><select><option value="">Choose</option><option value="choice2" selected>Grey</option>'
        + '<option value="choice0">Green</option><option value="choice1">Pink</option></select></et-select>.</et-item>'
        + '<et-item>Water is wet.<et-tof id="truth">PRIVATE</et-tof></et-item>'
        + '<et-item>They <et-blank id="gap"><span ng-bind="blank.value">PRIVATE</span></et-blank> here.</et-item>',
    controllers: { single: { key: [1], value: [0] }, multi: { key: [2, 0], multiple: true, value: [1] },
        select: { key: 'choice0', value: 'choice2' }, truth: { key: ['T'] }, gap: { key: ['live'] } },
};
const data = {
    html: '<article><div class="material">The train leaves before noon.</div><div class="normal_choice">'
        + '<p>When does the train leave?</p><div data-controltype="choice"><ul data-itemtype="options">'
        + '<li data-choiced>Evening</li><li data-solution><b>Early</b> morning<span data-itemtype="result">PRIVATE</span></li>'
        + '<li>Night</li></ul></div></div><div class="question">It <input data-solution="leaves" value="PRIVATE"> soon.</div></article>',
};
const manifest = {
    page: origin + '/synthetic/unit.html#sheetA',
    html: '<div id="divTest"><div class="pattern">'
        + '<input type="radio" name="rdQ" id="rdQ_y" checked><label for="rdQ_y">West</label>'
        + '<input type="radio" name="rdQ" id="rdQ_x"><label for="rdQ_x">East</label>'
        + '<input type="checkbox" name="cbM" id="cbc"><label for="cbc">Pear</label>'
        + '<input type="checkbox" name="cbM" id="cbb" checked><label for="cbb">Stone</label>'
        + '<input type="checkbox" name="cbM" id="cba"><label for="cba">Apple</label>'
        + '<input type="text" id="txtF" value="PRIVATE"></div></div>',
    xml: '<item><responseDeclaration identifier="r"><correctResponse><value>x</value></correctResponse></responseDeclaration>'
        + '<responseDeclaration identifier="m"><correctResponse><value>a,c</value></correctResponse></responseDeclaration>'
        + '<responseDeclaration identifier="f"><correctResponse><value>rises</value></correctResponse></responseDeclaration>'
        + '<itemBody><p class="material">The sun rises in the east.</p>'
        + '<div class="question">Where does the sun rise?<choiceInteraction identifier="Q" responseIdentifier="r">'
        + '<simpleChoice identifier="x">East</simpleChoice><simpleChoice identifier="y">West</simpleChoice></choiceInteraction></div>'
        + '<div class="question">Which are fruit?<inlineChoiceInteraction identifier="M" responseIdentifier="m">'
        + '<inlineChoice identifier="a">Apple</inlineChoice><inlineChoice identifier="b">Stone</inlineChoice><inlineChoice identifier="c">Pear</inlineChoice>'
        + '</inlineChoiceInteraction></div><div class="question">The sun <textEntryInteraction identifier="F" responseIdentifier="f"/> daily.</div></itemBody></item>',
};

function modules(window, mocks, globals = {}) {
    // The offline reference exporter must never initialize an analytics transport.
    mocks = { './telemetry': { record() {} }, '@utils/setting/writing': { writingBody: async () => ({}) },
        '@utils/setting/answer-permissions': {}, ...mocks };
    const cache = new Map();
    const load = (name, dir = base) => {
        if (Object.hasOwn(mocks, name)) return mocks[name];
        assert.ok(name.startsWith('.'), 'Unexpected dependency ' + name);
        const file = path.resolve(dir, name + '.ts');
        if (cache.has(file)) return cache.get(file);
        if (!compiled.has(file)) compiled.set(file, ts.transpileModule(fs.readFileSync(file, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
        }).outputText);
        const exports = {};
        cache.set(file, exports);
        vm.runInNewContext(compiled.get(file), {
            exports, require: id => load(id, path.dirname(file)), window, document: window.document, location: window.location,
            DOMParser: window.DOMParser, MutationObserver: window.MutationObserver, getComputedStyle: window.getComputedStyle,
            HTMLInputElement: window.HTMLInputElement, URL, URLSearchParams, AbortController, crypto: require('node:crypto').webcrypto, TextEncoder,
            setTimeout, clearTimeout, ...globals,
        }, { filename: file });
        return exports;
    };
    return load;
}

async function capture(fixture, options = {}) {
    const { window } = new JSDOM(fixture.html, { url: fixture.page || page });
    const { window: host } = new JSDOM('<iframe id="contentFrame"></iframe>', { url: 'https://welearn.sflep.com/Course/TryCourse.aspx' });
    const bodies = [], messages = [], reads = [], questions = [];
    const clone = value => JSON.parse(JSON.stringify(value));
    const request = { post: async (url, { body }) => {
        if (url === '/v2/answer/') {
            const {provenance, ...question} = clone(body.question);
            questions.push(question);
            return { json: async () => ({ status: true, data: { status: 'missing' } }) };
        }
        assert.equal(url, '/collect/');
        bodies.push(clone(body));
        return { json: async () => ({ status: true }) };
    } };
    const solve = async () => ({ filled: 0, unresolved: [] });
    const mocks = {
        './ai-quota': {},
        '@api/telemetry': { record() {}, position: () => ({}) },
        '@api/unified-practice': { readUnifiedExercise: async () => undefined },
        '@utils/polyfill/request': { default: request }, '@src/store': { store: { userSettings: {} } },
        '@/src/utils/logger': { default: { debug() {} } }, '@src/utils': {},
        './activity': { acquireActivity: () => () => {}, activityBusy: () => false, navigationPending: () => false },
        './submission-recovery': { registerSubmissionIdentityBridge() {} },
        '../provenance': { captureProvenance: () => ({ version: 1, evidence: [], private: 'PRIVATE' }), receiveHostProvenance() {} },
        '../projects/welearn/provenance': {}, './wordTest/automation': { vocabularyPracticeAvailable: () => false },
        './writing': { parseWriting: () => [], prepareWriting() {}, writingContext() {} },
        './manifest/resource': { isManifestCourse: () => !!fixture.xml,
            readManifestResource: async () => new window.DOMParser().parseFromString(fixture.xml, 'application/xml') },
        './manifest/solver': { solveManifest: solve }, './dataSolution/solver': { solveDataSolution: solve },
    };
    let tick = 0;
    const load = modules(window, mocks, {
        Date: { now: () => tick += 350 },
        fetch: async url => {
            reads.push(url.pathname);
            return { ok: true, text: async () => fixture.source || '<section/>' };
        },
    });
    try {
        Object.defineProperty(window.document.body, 'innerText', { get() { return this.textContent; } });
        if (fixture.controllers) window.angular = { element: node => ({
            controller: () => fixture.controllers[node.id], injector: () => undefined,
        }) };
        const solver = load('./et/solver');
        solver.solveEt = solve;
        const provider = load('../../../api/exercise-answers').backendAnswerProvider;
        const parent = modules(host, { ...mocks, './automation': load('./automation') });
        Object.defineProperty(window, 'parent', { value: host });
        Object.defineProperties(host.document.querySelector('iframe'), {
            src: { value: window.location.href }, contentWindow: { value: window },
        });
        for (const [to, from] of [[window, host], [host, window]]) {
            to.postMessage = (data, target) => {
                assert.equal(target, to.location.origin);
                if (data.command === 'collect-references') messages.push(clone(data.references));
                queueMicrotask(() => to.dispatchEvent(new to.MessageEvent('message', {
                    data: clone(data), source: from, origin: from.location.origin,
                })));
            };
        }
        parent('./course-runner').installCourseRunner();
        load('./course-runner').installCourseRunner();
        const runner = host.WELearnExercise;
        runner.setAnswerProvider(provider);
        await runner.start({ maxPages: 1, ...options });
        assert.deepEqual(messages, bodies.map(body => body.course_references));
        return { bodies, reads, questions };
    } finally {
        window.close();
        host.close();
    }
}

async function samples() {
    const bodies = [];
    for (const fixture of [et, data, manifest]) {
        const result = await capture(fixture);
        assert.equal(result.bodies.length, 1);
        bodies.push(...result.bodies);
    }
    return bodies;
}
module.exports = { samples, capture, modules, et, data, manifest, page };
if (require.main === module) samples().then(bodies => process.stdout.write(JSON.stringify(bodies) + '\n'))
    .catch(error => { console.error(error); process.exitCode = 1; });
