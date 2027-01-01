const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const source = fs.readFileSync(path.resolve(__dirname, '../src/projects/welearn/pages.ts'), 'utf8');
const pages = {};
Function('exports', ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020,
} }).outputText)(pages);
const { isDesktopTest, isAssistantPage, weTestPage, watchWeTest } = pages;
const wetest = path => new URL(path, 'https://wetest.sflep.com');
const classPage = '/student/welearnClassTest/test';
const review = classPage + '?action=markOrViewTest';

test('the existing desktop tests and course pages still mount', () => {
    for (const url of [new URL('https://welearn.sflep.com/test/testview.aspx'), wetest('/Test/welearnTestResult.html')]) {
        assert.ok(isDesktopTest(url));
        assert.ok(isAssistantPage(url));
        assert.equal(weTestPage(url), undefined);
    }
    for (const url of ['https://welearn.sflep.com/student/course_info.aspx?course=example',
        'https://centercourseware.sflep.com/', 'https://appcourse.sflep.com/']) {
        assert.ok(isAssistantPage(new URL(url)));
        assert.ok(!isDesktopTest(new URL(url)));
    }
});

test('only explicit WeTest views have a passive panel', () => {
    for (const [path, kind] of [
        ['/teacher/studentClassTest/testIndex', 'classList'],
        ['/student/onlinetest/testlist/', 'onlineList'],
        ['/student/onlinetest/testinfo?example=1', 'info'],
        [review, 'review'],
    ]) {
        const url = wetest(path);
        assert.equal(weTestPage(url), kind);
        assert.ok(!isAssistantPage(url));
        assert.ok(!isDesktopTest(url));
    }
});

test('login, redirect targets, active and ambiguous tests never start the panel', () => {
    for (const url of [
        wetest('/student/transfer/logged?next=https://wetest.sflep.com/Test/view'),
        wetest('/login?next=https://welearn.sflep.com/test/testview.aspx'),
        wetest('/student/transfer/logged?next=https://centercourseware.sflep.com/'),
        wetest('/teacher/transfer/logged#' + review), wetest('/Testing'),
        wetest(classPage), wetest(classPage + '?action=joinTest'), wetest(review + '&action=joinTest'),
        wetest('/student/onlinetest/test'), wetest('/student/onlinetest/test?action=markOrViewTest'),
        new URL('https://other.invalid' + review), new URL('https://other.invalid/test/testview.aspx'),
    ]) {
        assert.equal(weTestPage(url), undefined);
        assert.ok(!isAssistantPage(url));
        assert.ok(!isDesktopTest(url));
    }
});

for (const native of [true, false]) {
    test('same-document transitions and page restore, Navigation API = ' + native, () => {
        const win = new EventTarget();
        if (native) win.navigation = new EventTarget();
        let poll;
        win.setInterval = fn => { assert.equal(poll, undefined); poll = fn; return 1; };
        win.clearInterval = () => { poll = undefined; };
        win.location = wetest('/student/transfer/logged');
        const seen = [];
        watchWeTest(win, view => seen.push(view));
        const go = path => {
            win.location = wetest(path);
            if (native) win.navigation.dispatchEvent(new Event('currententrychange'));
            else poll();
            win.dispatchEvent(new Event('popstate'));
        };
        go('/student/onlinetest/testlist');
        go('/student/onlinetest/testinfo');
        go('/student/onlinetest/testinfo?example=1');
        go('/student/onlinetest/test');
        go(review);
        win.dispatchEvent(new Event('pagehide'));
        assert.equal(poll, undefined);
        win.location = wetest(classPage + '?action=joinTest');
        win.dispatchEvent(new Event('pageshow'));
        go('/student/onlinetest/testlist');
        assert.deepEqual(seen, ['onlineList', 'info', undefined, 'review', undefined, 'onlineList']);
    });
}
