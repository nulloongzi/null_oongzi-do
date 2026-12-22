// tests/smoke/inbox.spec.js — 처리함(inbox.html) · 신고/문의 처리 화면 · 문의하기 창. 서버는 가짜로 대신한다.
'use strict';
/* global window, document, localStorage */
const { test, expect } = require('@playwright/test');

const NOW = Date.now();
const ITEMS = [
    { kind: 'claim', id: 'c', label: '소유권 클레임', title: '가나배구', sub: 'o***@x.com', at: NOW - 5 * 864e5, url: '/review.html?k=claim' },
    { kind: 'report', id: 'r', label: '문의', title: '<img src=x onerror=alert(1)>', sub: '', at: NOW, url: '/review.html?k=report', wants_reply: true }
];

async function openInbox(page, user, answers) {
    await page.route('https://www.gstatic.com/**', (r) => r.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.route('**/js/firebase-init.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: `
        window.calls = [];
        window.firebaseAuth = { onAuthStateChanged: function (cb) { cb(${JSON.stringify(user)}); } };
        var A = ${JSON.stringify(answers || {})};
        window.firebaseCallable = function (n) { return function (d) {
            window.calls.push([n, d]);
            var a = A[n + (d.op ? ':' + d.op : '')];
            return a.error ? Promise.reject(a.error) : Promise.resolve({ data: a });
        }; };` }));
    await page.goto('/inbox.html');
}

test('지도: 운영자에게만 팝업 셋째 장에 처리함이 뜬다', async ({ page }) => {
    await page.goto('/');
    await page.evaluate((items) => {
        window.inboxCalls = 0;
        window.firebaseCallable = () => () => { window.inboxCalls += 1; return Promise.resolve({ data: { items } }); };
        window.friendState.uid = 'me'; window.friendState.loaded = true;
        window.renderFriendsPage();
        window.isAdmin = false;
        window.updateProfileUI(true);
        window.toggleProfileCard();
    }, ITEMS);
    const dots = page.locator('#pcDots .pc-dot');
    await expect(dots.nth(1)).toBeVisible();
    await expect(dots.nth(2)).toBeHidden();
    await expect(page.locator('#inboxCard')).toBeHidden();
    expect(await page.evaluate(() => window.inboxCalls)).toBe(0); // 운영자가 아니면 부르지 않는다

    await page.evaluate(() => { window.toggleProfileCard(); window.isAdmin = true; window.updateProfileUI(true); window.toggleProfileCard(); });
    await expect(dots.nth(2)).toHaveClass(/sig/);
    await dots.nth(2).click();
    await expect(dots.nth(2)).toHaveClass(/on/);
    const card = page.locator('#inboxCard');
    await expect(card).toBeInViewport({ ratio: 0.9 });
    await expect(card.locator('.fr-row')).toHaveCount(2);
    await expect(card.locator('.fr-row').first()).toHaveAttribute('href', '/review.html?k=claim');
    await expect(card.locator('img')).toHaveCount(0); // 사용자가 쓴 글은 글자로만
    await expect(card.locator('.ib-open')).toHaveAttribute('href', 'inbox.html');

    // 로그아웃하면 사라지고 받아 둔 목록도 지운다
    await page.evaluate(() => { window.isAdmin = false; window.updateProfileUI(false); });
    await expect(card).toBeHidden();
    await expect(card.locator('.fr-row')).toHaveCount(0);
});

test('처리함: 최근 등록된 팀에서 지도의 그 팀으로 간다', async ({ page }) => {
    await page.addInitScript(() => {
        const at = { toDate: () => new Date('2026-11-30T12:00:00Z') };
        const docs = [
            { id: 'a/b', data: () => ({ name: '<img src=x>새 팀', address: '서울 성북구', metadata: { created_at: at } }) },
            { id: 'c2', data: () => ({ name: '둘째 팀', is_verified: true }) }
        ];
        const q = { orderBy: () => q, limit: () => q, get: () => Promise.resolve(docs) };
        window.firebaseDB = { collection: () => q };
    });
    await openInbox(page, { uid: 'boss' }, { adminInbox: { items: [], telegram: {} } });
    const rows = page.locator('#recentList a');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).toHaveAttribute('href', './?club=a%2Fb');
    await expect(rows.first()).toContainText('미인증 · 서울 성북구');
    await expect(rows.nth(1)).toContainText('인증됨 · 주소 없음');
    await expect(page.locator('#recentList img')).toHaveCount(0);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});

test('처리함: 로그인 전에는 목록 대신 로그인 안내', async ({ page }) => {
    await openInbox(page, null);
    await expect(page.locator('#login')).toBeVisible();
    await expect(page.locator('#main')).toBeHidden();
    expect(await page.evaluate(() => window.calls.length)).toBe(0);
});

test('처리함: 운영자가 아니면 그렇다고 말한다', async ({ page }) => {
    await openInbox(page, { uid: 'u' }, { adminInbox: { error: { code: 'functions/permission-denied' } } });
    await expect(page.locator('#msg')).toContainText('운영자 계정이 아니에요');
    await expect(page.locator('#main')).toBeHidden();
});

test('처리함: 목록 · 종류 거르기 · 텔레그램 연결 순서', async ({ page }) => {
    await openInbox(page, { uid: 'boss' }, {
        adminInbox: { items: ITEMS, telegram: { connected: false } },
        'adminTelegram:connect': { waiting: true, bot: 'nz_bot', link_url: 'https://t.me/nz_bot?start=abc' },
        'adminTelegram:link': { connected: true, bot: 'nz_bot' }
    });
    await expect(page.locator('.item')).toHaveCount(2);
    await expect(page.locator('.item').first()).toContainText('5일째');
    await expect(page.locator('#list img')).toHaveCount(0); // 사용자가 쓴 글은 글자로만
    await page.getByRole('button', { name: '신고·문의 1' }).click();
    await expect(page.locator('.item')).toHaveCount(1);

    await page.locator('#token').fill('123:abc');
    await page.locator('#tgConnect').click();
    await expect(page.locator('#tgOpen')).toHaveAttribute('href', 'https://t.me/nz_bot?start=abc');
    await expect(page.locator('#token')).toHaveValue('');
    await page.locator('#tgDone').click();
    await expect(page.locator('#tgState')).toContainText('@nz_bot로 알림을 보내고 있어요');
    await expect(page.locator('#tgTest')).toBeVisible();
});

const REVIEW = 'https://us-central1-nulloongzi-do.cloudfunctions.net/reviewRequest';
async function openReview(page, kind, info) {
    const calls = [];
    await page.route(REVIEW, async (route) => {
        const b = JSON.parse(route.request().postData());
        calls.push(b);
        await route.fulfill({
            contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' },
            body: JSON.stringify(b.op === 'info' ? Object.assign({ found: true, kind, status: 'pending' }, info) : { outcome: 'resolved', message: '✅ 처리 완료로 표시했어요.' })
        });
    });
    await page.goto('/review.html?k=' + kind + '&id=x&t=' + 'a'.repeat(32));
    return calls;
}

test('문의 처리: 답장 버튼이 있고, 결과를 골라야 닫힌다', async ({ page }) => {
    const calls = await openReview(page, 'report', {
        label: '문의', detail: '관리자를 바꾸고 싶어요', contact: 'me@example.com', can_reply: true, sender: '팀 관리자 · 가나배구',
        reasons: [{ code: 'fixed', label: '고쳤어요' }, { code: 'answered', label: '답장했어요' }]
    });
    await expect(page.locator('#title')).toHaveText('문의');
    await expect(page.locator('#detail')).toHaveText('관리자를 바꾸고 싶어요');
    await expect(page.locator('#sender')).toHaveText('보낸 사람: 팀 관리자 · 가나배구');
    await expect(page.locator('#targetGone')).toBeHidden();
    await expect(page.locator('#mailLink')).toHaveAttribute('href', /^mailto:me@example\.com\?subject=/);
    await expect(page.locator('#approveCard')).toBeHidden();
    await expect(page.locator('#hideReelsBtn')).toBeHidden();
    await expect(page.locator('#resolveBtn')).toBeDisabled();
    await page.locator('#reply').fill('이렇게 하시면 돼요');
    await expect(page.locator('#mailLink')).toHaveAttribute('href', new RegExp(encodeURIComponent('이렇게 하시면 돼요')));
    await page.getByRole('button', { name: '답장했어요' }).click();
    await page.locator('#resolveBtn').click();
    await expect(page.locator('#msg')).toContainText('처리 완료');
    expect(calls[1]).toMatchObject({ op: 'resolve', reason: 'answered', reply: '이렇게 하시면 돼요' });
});

test('클레임 처리: 사유 없이 바로 거절할 수 있다', async ({ page }) => {
    const calls = await openReview(page, 'claim', { club_name: '가나배구', email_masked: 'o***@x.com', reasons: [] });
    await expect(page.locator('#info')).toContainText('o***@x.com');
    await expect(page.locator('#noPhoto')).toBeHidden();
    await page.locator('#rejectBtn').click();
    await expect(page.locator('#msg')).toContainText('처리 완료');
    expect(calls[1].op).toBe('reject');
});

test('문의하기: ?inquiry=1 로 열리고, 내용·메일을 확인한 뒤 reports 에 쓴다', async ({ page }) => {
    await page.goto('/?inquiry=1');
    await expect(page.locator('#reportModalOverlay')).toBeVisible();
    await expect(page.locator('#reportReasonGroup')).toBeHidden();
    await page.evaluate(() => {
        window.saved = [];
        window.currentUser = { uid: 'u1', isAnonymous: true };
        window.firebaseDB = { collection: (n) => ({ add: (d) => { window.saved.push([n, d]); return Promise.resolve({ id: 'doc1' }); } }) };
    });
    await page.locator('#reportSubmitBtn').click();
    await expect(page.locator('#reportError')).toBeVisible();
    await page.locator('#reportDetail').fill('관리자를 바꾸고 싶어요');
    await page.locator('#reportContact').fill('010-1234');
    await page.locator('#reportSubmitBtn').click();
    expect(await page.evaluate(() => window.saved.length)).toBe(0);
    await page.locator('#reportContact').fill('me@example.com');
    await page.locator('#reportSubmitBtn').click();
    await expect(page.locator('#reportModalOverlay')).toBeHidden();
    const [name, doc] = await page.evaluate(() => window.saved[0]);
    expect(name).toBe('reports');
    expect(doc).toMatchObject({ kind: 'inquiry', target_id: 'inquiry', reason: 'other', detail: '관리자를 바꾸고 싶어요', contact: 'me@example.com', status: 'open' });

    // 로그인 없이 보냈으니 접수증이 남는다
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('nz_support_receipts')))).toEqual([{ id: 'doc1', uid: 'u1' }]);

    // 신고로 다시 열면 사유 칸이 돌아오고 메일 칸은 비어 있다
    await page.evaluate(() => window.openReportModal('club', 'c1', '가나배구'));
    await expect(page.locator('#reportReasonGroup')).toBeVisible();
    await expect(page.locator('#reportContact')).toHaveValue('');
    await expect(page.locator('#reportTarget')).toHaveText('가나배구');
});
