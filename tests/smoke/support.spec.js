// tests/smoke/support.spec.js — 고객센터(support.html)와 답글 쓰기. 서버는 가짜로 대신한다.
'use strict';
/* global window, document, localStorage */
const { test, expect } = require('@playwright/test');

test.use({ locale: 'ko-KR' });

const NOW = Date.now();
const ITEMS = [
    { id: 'a', kind: 'inquiry', target_name: '', reason: '', detail: '<img src=x onerror=alert(1)>', at: NOW, status: 'open', resolution: '', reply: '' },
    { id: 'b', kind: 'inquiry', target_name: '', reason: '', detail: '관리자를 바꾸고 싶어요', at: NOW - 864e5, status: 'resolved', resolution: 'answered', reply: '새 관리자 분이 팀 화면에서\n관리자 신청을 누르면 돼요.', resolved_at: NOW },
    { id: 'c', kind: 'report', target_name: '가나배구', reason: 'closed', detail: '', at: NOW - 2 * 864e5, status: 'resolved', resolution: 'fixed', reply: '', resolved_at: NOW }
];

async function openSupport(page, user, answer, receipts) {
    await page.route('https://www.gstatic.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.route('**/js/firebase-init.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `
        window.calls = [];
        window.answer = ${JSON.stringify(answer)};
        window.firebaseAuth = { onAuthStateChanged: function (cb) { cb(${JSON.stringify(user)}); return function () {}; } };
        window.firebaseCallable = function (n) { return function (d) {
            window.calls.push([n, d]);
            return window.answer ? Promise.resolve({ data: window.answer }) : Promise.reject(new Error('x'));
        }; };` }));
    if (receipts) await page.addInitScript((r) => { if (!localStorage.getItem('nz_support_receipts')) localStorage.setItem('nz_support_receipts', JSON.stringify(r)); }, receipts);
    await page.goto('/support.html');
}

test('고객센터: 상태와 답글이 보이고, 접수증을 서버에 보낸다', async ({ page }) => {
    await openSupport(page, null, { items: ITEMS }, [{ id: 'b', uid: 'anon' }, { id: 'z' }]);
    const t = page.locator('.ticket');
    await expect(t).toHaveCount(3);
    await expect(t.nth(0)).toContainText('확인 중');
    await expect(page.locator('#supportList img')).toHaveCount(0); // 보낸 글은 글자로만
    await expect(t.nth(1)).toContainText('답글이 왔어요');
    await expect(t.nth(1)).toContainText('관리자 신청을 누르면 돼요.');
    await expect(t.nth(2)).toContainText('가나배구');
    await expect(t.nth(2)).toContainText('확인하고 고쳤어요');
    await expect(page.locator('#guestNote')).toBeVisible();
    // uid 없는 접수증(로그인하고 보낸 글)은 계정으로만 찾는다
    expect(await page.evaluate(() => window.calls[0])).toEqual(['mySupport', { receipts: [{ id: 'b', uid: 'anon' }] }]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nz_support_receipts'))[0].done)).toBe(true);

    await page.locator('#langToggle').click();
    await expect(t.nth(1)).toContainText('Replied');
    await expect(page.locator('h1')).toHaveText('Help center');
});

test('고객센터: 보낸 글이 없을 때, 못 불러왔을 때', async ({ page }) => {
    await openSupport(page, { uid: 'u1' }, null);
    await expect(page.locator('#msg')).toContainText('불러오지 못했어요');
    await expect(page.locator('#guestNote')).toBeHidden();
    await page.evaluate(() => { window.answer = { items: [] }; });
    await page.locator('#retry').click();
    await expect(page.locator('#msg')).toHaveText('아직 보낸 글이 없어요.');
    await expect(page.locator('#retry')).toBeHidden();
    await expect(page.locator('.main')).toHaveAttribute('href', './?inquiry=1');
});

test('지도: 답을 기다리는 글이 처리되면 한 번만 알린다', async ({ page }) => {
    await page.goto('/');
    const run = () => page.evaluate(async () => {
        window.toasts = [];
        window.calls = 0;
        window.showToast = (m) => window.toasts.push(m);
        window.firebaseCallable = () => () => { window.calls += 1; return Promise.resolve({ data: { items: [{ id: 'b', status: 'resolved' }] } }); };
        localStorage.removeItem('nz_support_checked');
        window.supportReceipts.check();
        await new Promise((r) => setTimeout(r, 50));
        return [window.calls, window.toasts.length];
    });
    expect(await run()).toEqual([0, 0]); // 보낸 글이 없으면 서버를 부르지 않는다
    await page.evaluate(() => window.supportReceipts.add('b', 'anon'));
    expect(await run()).toEqual([1, 1]);
    expect(await run()).toEqual([0, 0]);
    await expect(page.locator('.fs-policy a[href="support.html"]')).toHaveCount(1);
});

test('문의 처리: 메일이 없는데 답했다고만 하면 답글을 먼저 받는다', async ({ page }) => {
    const calls = [];
    await page.route('https://us-central1-nulloongzi-do.cloudfunctions.net/reviewRequest', async (route) => {
        const b = JSON.parse(route.request().postData());
        calls.push(b);
        await route.fulfill({
            contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify(b.op === 'info' ? {
                found: true, kind: 'report', status: 'pending', label: '문의', detail: '질문', can_reply: true,
                reasons: [{ code: 'fixed', label: '고쳤어요' }, { code: 'answered', label: '답했어요' }]
            } : { outcome: 'resolved', message: '✅ 답글을 남기고 처리 완료로 표시했어요.' })
        });
    });
    await page.goto('/review.html?k=report&id=x&t=' + 'a'.repeat(32));
    await page.getByRole('button', { name: '답했어요' }).click();
    await page.locator('#resolveBtn').click();
    await expect(page.locator('#msg')).toContainText('답글을 적어 주세요');
    expect(calls.length).toBe(1);
    await page.locator('#reply').fill('이렇게 하시면 돼요');
    await page.locator('#resolveBtn').click();
    await expect(page.locator('#msg')).toContainText('답글을 남기고');
    expect(calls[1]).toMatchObject({ op: 'resolve', reason: 'answered', reply: '이렇게 하시면 돼요' });
});
