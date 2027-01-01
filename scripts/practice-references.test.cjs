const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { samples, capture, modules, et, data, manifest, page } = require('./export-practice-references.cjs');

test('ordinary native keys survive the real parsers, frame bridge and provider in display order', async () => {
    const bodies = await samples();
    assert.doesNotMatch(JSON.stringify(bodies), /PRIVATE|uid=|token=|provenance|allow_ai|learner|checked|selected|<|>/);
    for (const body of bodies) {
        assert.deepEqual(Object.keys(body), ['course_references']);
        for (const r of body.course_references) {
            assert.deepEqual(Object.keys(r).sort(), ['answer', 'kind', 'question']);
            assert.ok(Object.keys(r.question).every(k => ['context', 'context_text', 'id', 'options', 'type', 'courseUrl'].includes(k)));
        }
    }
    const [angular, native, xml] = bodies.map(b => b.course_references);
    assert.deepEqual(angular.map(r => [r.question.type, r.question.options, r.answer]), [
        ['et-choice', ['Blue', 'Red'], '2'], ['et-choice', ['Red', 'Round', 'Blue'], '1,3'],
        ['et-select', ['Grey', 'Green', 'Pink'], '2'], ['et-tof', undefined, 'T'], ['et-blank', undefined, 'live'],
    ]);
    assert.equal(angular[0].question.context, 'Which color is first?');
    assert.equal(angular[0].question.context_text, 'The garden has red and blue flowers.');
    assert.equal(angular[1].question.context_text, undefined);
    assert.equal(angular[4].question.context, 'They ___ here.');
    assert.deepEqual(native.map(r => [r.question.context, r.question.options, r.answer]), [
        ['When does the train leave?', ['Evening', 'Early morning', 'Night'], 'Early morning'],
        ['It ___ soon.', undefined, 'leaves'],
    ]);
    assert.ok(native.every(r => r.question.context_text === 'The train leaves before noon.'));
    assert.deepEqual(xml.map(r => [r.question.type, r.question.context, r.question.options, r.answer]), [
        ['manifest-choice', 'Where does the sun rise?', ['West', 'East'], 'East'],
        ['manifest-multiple', 'Which are fruit?', ['Pear', 'Stone', 'Apple'], 'Pear、Apple'],
        ['blank', 'The sun ___ daily.', undefined, 'rises'],
    ]);
    assert.ok(xml.every(r => r.question.context_text === 'The sun rises in the east.'));
});

test('source-only ET uses explicit keys, never the first child fallback or a changed option order', async () => {
    const html = '<et-item>Pick a letter.<et-choice id="letters" key="B"><ul><li>Alpha</li><li>Beta</li></ul></et-choice></et-item>'
        + '<et-item>Pick another.<et-select id="numbers" key="1"><select><option value="choice1">One</option><option value="choice2">Two</option></select></et-select></et-item>';
    const good = await capture({ html, source: html });
    assert.deepEqual(good.reads, ['/synthetic/data/lesson.html']);
    assert.deepEqual(Object.fromEntries(good.bodies[0].course_references.map(r => [r.question.id, r.answer])),
        { letters: '2', numbers: '1' });
    const bad = await capture({ html, source: html.replace('Alpha', 'Gamma').replace('key="1"', 'key=""') });
    assert.deepEqual(bad.bodies, []);
    const swapped = await capture({ html, source: html.replace('>One<', '>Three<') });
    assert.deepEqual(swapped.bodies[0].course_references.map(r => r.question.id), ['letters']);
});

test('a nested manifest prompt and separate question rows retain their own static text', async () => {
    const xml = manifest.xml.replace('Where does the sun rise?', '').replace('responseIdentifier="r">',
        'responseIdentifier="r"><prompt>Choose the direction.</prompt>');
    const nested = await capture({ ...manifest, xml });
    assert.equal(nested.bodies[0].course_references[0].question.context, 'Choose the direction.');
    const html = '<et-item><p class="material">Read this passage.</p><ol>'
        + '<li>First question?<span class="learner-response">PRIVATE</span><et-choice id="q1"><ul>'
        + '<li>North<input value="PRIVATE"></li><li>South</li></ul></et-choice></li>'
        + '<li>Second question?<span ng-bind="student.name">PRIVATE</span><et-choice id="q2"><ul>'
        + '<li>East</li><li>West</li></ul></et-choice></li></ol></et-item>';
    const { bodies } = await capture({ html, controllers: { q1: { key: [0] }, q2: { key: [1] } } });
    assert.doesNotMatch(JSON.stringify(bodies), /PRIVATE/);
    assert.deepEqual(bodies[0].course_references.map(r => [r.question.context, r.question.context_text, r.answer]),
        [['First question?', 'Read this passage.', '1'], ['Second question?', 'Read this passage.', '2']]);
});

test('learner values, missing or ambiguous publisher keys and stale bindings never become references', async () => {
    const controllers = {
        single: { value: [0] }, multi: { multiple: true, key: [0, 0] },
        select: { key: 'choice10', value: 'choice2' }, truth: { value: ['T'] }, gap: { value: ['PRIVATE'] },
    };
    assert.deepEqual((await capture({ ...et, controllers })).bodies, []);
    const duplicate = data.html.replace('Evening', 'Early  morning').replace('data-solution="leaves"', 'data-solution=""');
    assert.deepEqual((await capture({ html: duplicate })).bodies, []);
    const ambiguous = duplicate.replace('data-choiced', 'data-choiced data-solution').replace('Early  morning', 'Evening');
    assert.deepEqual((await capture({ html: ambiguous })).bodies, []);
    const mismatched = manifest.html.replace('>West<', '>PRIVATE<').replace('>Apple<', '>PRIVATE<').replace('txtF', 'missing');
    assert.deepEqual((await capture({ ...manifest, html: mismatched })).bodies, []);
});

test('ordinary references exclude sensitive context, non-practice routes and test mode without extra reads', async () => {
    for (const url of [page.replace('unit', 'exam'), page.replace('lesson', '%71uiz'), page + '&testId=123',
        page.replace('lesson', 'assessment'), page.replace('lesson', 'paper'), page.replace('lesson', 'profile')]) {
        assert.deepEqual(await capture({ ...data, page: url }), { bodies: [], reads: [], questions: [] });
    }
    for (const value of ['student_id:PRIVATE', 'PRIVATE@example.invalid', 'token=PRIVATE', 'x'.repeat(24001)]) {
        assert.deepEqual((await capture({ html: data.html.replace('The train leaves before noon.', value) })).bodies, []);
    }
    assert.deepEqual((await capture(data, { testAnswers: true })).bodies, []);
    assert.deepEqual((await capture(data, { startCourseTest: true })).bodies, []);
});

test('wire allowlist enforces UTF-16 limits, unique labels, positive positions and source/type pairs', async () => {
    const { window } = new JSDOM('');
    const calls = [];
    const mocks = { '../projects/welearn/provenance': {}, '@utils/polyfill/request': { default: {
        post: async (_, { body }) => { calls.push(JSON.parse(JSON.stringify(body))); return { json: async () => ({ status: true }) }; },
    } } };
    const { collect } = modules(window, mocks)('../../../api/exercise-answers').backendAnswerProvider;
    const question = { id: 'q', type: 'et-choice', context: 'Choose a color.', courseUrl: page, options: ['Blue', 'Red'] };
    const ref = { kind: 'ET', answer: '2', question };
    try {
        const invalid = [
            { options: undefined }, { options: ['Blue'] }, { options: ['Blue', 'Blue'] }, { options: ['A B', 'A  B'] },
            { options: ['Blue', ''] }, { options: ['Blue', 'a'.repeat(2001)] }, { options: ['Blue', 'email@invalid'] },
            { options: Array.from({ length: 101 }, (_, i) => 'opt' + i) }, { context: 'x'.repeat(24000) },
            { context_text: '𠀀'.repeat(12001) }, { context: '123' }, { context: 'Authorization: PRIVATE' },
            { id: 'a'.repeat(1001) }, { id: 'student_id:PRIVATE' }, { type: 'et-checking' }, { type: 'open' },
        ].map(change => ({ ...ref, question: { ...question, ...change } }));
        await collect([...invalid, ...['0', '2,2', '01', '3', 'PRIVATE', '1'.repeat(20001)].map(answer => ({ ...ref, answer })),
            { ...ref, kind: 'MANIFEST' }, { ...ref, question: { ...question, type: 'et-select' }, answer: '1,2' }]);
        assert.equal(calls.length, 0);
        await assert.rejects(collect(Array(101).fill(ref)));
        await collect([{ ...ref, learnerAnswer: 'PRIVATE', question: {
            ...question, id: 'a'.repeat(1000), context: 'x'.repeat(23999), context_text: '𠀀'.repeat(12000),
            options: ['Blue', 'y'.repeat(2000)], provenance: 'PRIVATE', options_mapping: 'PRIVATE',
        } }]);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].course_references[0].question.context_text.length, 24000);
        assert.doesNotMatch(JSON.stringify(calls), /PRIVATE/);
    } finally { window.close(); }
});
