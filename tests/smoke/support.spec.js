// tests/smoke/support.spec.js — 고객센터(support.html)와 답글 쓰기. 서버는 가짜로 대신한다.
'use strict';
/* global window, document, localStorage, navigator */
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
    expect(await page.evaluate(() => window.calls[0])).toEqual(['mySupport', { receipts: [{ id: 'b', uid: 'anon' }], seen: true }]);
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

// 지도에서 로그인 상태를 바꿔 가며 본다. 서버는 seen 을 받기 전까지 못 본 답이 있다고 답한다.
async function openMap(page, user) {
    await page.clock.install();
    await page.addInitScript((u) => {
        let auth;
        window.calls = [];
        window.replied = { u1: [], u2: [] };
        window.me = u;
        Object.defineProperty(window, 'firebaseAuth', { configurable: true, get: () => auth && {
            onAuthStateChanged: (cb) => { (window.subs = window.subs || []).push(cb); setTimeout(() => cb(window.me), 0); return () => {}; }
        }, set: (v) => { auth = v; } });
        Object.defineProperty(window, 'firebaseCallable', { configurable: true, set() {}, get: () => (name) => (d) => {
            if (name !== 'mySupport') return Promise.reject(new Error('x'));
            window.calls.push(d.seen);
            const list = window.replied[window.me ? window.me.uid : 'u2'];
            const items = list.map((id) => ({ id, status: 'resolved', unseen: true }));
            if (d.seen) list.length = 0;
            return Promise.resolve({ data: { items } });
        } });
        window.login = (user) => { window.me = user; window.subs.forEach((f) => f(user)); };
    }, user);
    await page.goto('/');
    await page.waitForFunction(() => window.supportReceipts && window.nzConfirm);
}

test('지도: 신고 → 다른 계정으로 처리 → 다시 로그인하면 답을 알린다', async ({ page }) => {
    const dlg = page.locator('.nz-dialog');
    await openMap(page, { uid: 'u1' });
    await page.clock.runFor(4000);                                    // 답이 오기 전에 이미 한 번 확인했다
    await page.evaluate(() => { window.login({ uid: 'u2' }); window.replied.u1.push('r1'); });
    await page.clock.runFor(4000);
    await expect(dlg).toHaveCount(0);                                 // 운영자 계정에는 남의 답을 알리지 않는다
    await page.evaluate(() => window.login({ uid: 'u1' }));
    await page.clock.runFor(4000);
    await expect(dlg).toContainText('보낸 글에 답이 왔어요');
    await dlg.getByRole('button', { name: '닫기' }).click();
    await expect.poll(() => page.evaluate(() => window.calls)).toEqual([false, false, false, true]);
    await page.evaluate(() => window.login({ uid: 'u2' }));
    await page.evaluate(() => window.login({ uid: 'u1' }));
    await page.clock.runFor(4000);
    await expect(dlg).toHaveCount(0);                                 // 본 답은 다시 알리지 않는다
});

test('지도: 답글 보기를 누르면 고객센터의 그 글로 간다. 글을 쓰는 중에는 기다린다', async ({ page }) => {
    const dlg = page.locator('.nz-dialog');
    await openMap(page, { uid: 'u1' });
    await page.evaluate(() => { window.replied.u1.push('r1'); document.body.appendChild(document.createElement('textarea')).focus(); });
    await page.clock.runFor(4000);
    await expect(dlg).toHaveCount(0);
    await page.evaluate(() => document.activeElement.blur());
    await page.clock.runFor(3000);
    await dlg.getByRole('button', { name: '답글 보기' }).click();
    await expect(page).toHaveURL(/support\.html#t-r1$/);
});

test('지도: 로그인하지 않았으면 답을 기다리는 접수증이 있을 때만 확인한다', async ({ page }) => {
    await openMap(page, null);
    await page.clock.runFor(4000);
    expect(await page.evaluate(() => window.calls)).toEqual([]);
    await page.evaluate(() => { window.supportReceipts.add('b', 'anon'); window.replied.u2.push('b'); window.login({ uid: 'anon2', isAnonymous: true }); });
    await page.evaluate(() => { window.replied.anon2 = ['b']; });
    await page.clock.runFor(4000);
    await expect(page.locator('.nz-dialog')).toContainText('보낸 글에 답이 왔어요');
    await expect(page.locator('#helpPanel a[href="support.html"]')).toHaveCount(1);
    // 입구는 지도 맨 위 하나 — 네임카드에는 두지 않는다
    await expect(page.locator('#profileContent a[href="support.html"]')).toHaveCount(0);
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

// ── 답글 푸시 ── 진짜 푸시 서버 대신 구독만 가짜로 준다.
async function fakePush(page, permission) {
    await page.addInitScript((p) => {
        window.asked = 0;
        const N = function () {};
        N.permission = 'default';
        N.requestPermission = () => { window.asked += 1; N.permission = p; return Promise.resolve(p); };
        window.Notification = N;
        window.PushManager = window.PushManager || function () {};
        const reg = { pushManager: { subscribe: () => Promise.resolve({ toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'P', auth: 'A' } }) }) } };
        Object.defineProperty(navigator, 'serviceWorker', { value: { register: () => Promise.resolve(reg), ready: Promise.resolve(reg) } });
    }, permission);
}

test('고객센터: 기다리는 글에서 답글 푸시를 켠다', async ({ page }) => {
    await fakePush(page, 'granted');
    await openSupport(page, null, { items: ITEMS, key: 'QUJD', status: 'ok' }, [{ id: 'a', uid: 'anon' }]);
    await expect(page.locator('.push button')).toHaveCount(1); // 처리된 글에는 없다
    await page.locator('.push button').click();
    await expect(page.locator('.push')).toContainText('이 기기로 알려 드릴게요');
    await expect(page.locator('.push button')).toBeHidden();
    expect(await page.evaluate(() => window.calls.filter((c) => c[0] === 'supportPush' && c[1].op === 'add')[0][1]))
        .toEqual({ op: 'add', id: 'a', uid: 'anon', lang: 'ko', device: { endpoint: 'https://fcm.googleapis.com/x', p256dh: 'P', auth: 'A' } });
    await page.reload();
    await expect(page.locator('.push button')).toHaveCount(1); // 권한이 없던 새 화면에서는 다시 켤 수 있다
});

test('고객센터: 권한을 거절하면 켜는 법을 알려 주고 서버를 부르지 않는다', async ({ page }) => {
    await fakePush(page, 'denied');
    await openSupport(page, null, { items: ITEMS }, [{ id: 'a', uid: 'anon' }]);
    await page.locator('.push button').click();
    await expect(page.locator('.push')).toContainText('브라우저 설정에서');
    expect(await page.evaluate(() => window.calls.map((c) => c[0]))).toEqual(['mySupport']);
});

test('지도: 문의를 보내면 답글 푸시를 물어보고, 못 받는 기기면 접수 안내만 한다', async ({ page }) => {
    await fakePush(page, 'granted');
    const send = () => page.evaluate(() => {
        window.toasts = []; window.calls = [];
        window.showToast = (m) => window.toasts.push(m);
        window.currentUser = { uid: 'u1', isAnonymous: true };
        window.firebaseDB = { collection: () => ({ add: () => Promise.resolve({ id: 'doc1' }) }) };
        window.firebaseCallable = (n) => (d) => { window.calls.push(d.op); return Promise.resolve({ data: { key: 'QUJD', status: 'ok' } }); };
        window.openInquiry();
        document.getElementById('reportDetail').value = '질문 있어요';
        window.submitReport();
    });
    await page.goto('/');
    await send();
    const dlg = page.locator('.nz-dialog');
    await expect(dlg).toContainText('답이 오면 알려 드릴까요?');
    await expect(dlg).toContainText('문의를 받았어요');
    expect(await page.evaluate(() => window.asked)).toBe(0); // 버튼을 누르기 전에는 권한 창을 띄우지 않는다
    await dlg.getByRole('button', { name: '답 오면 알림 받기' }).click();
    await expect.poll(() => page.evaluate(() => window.toasts.join())).toContain('이 기기로 알려 드릴게요');
    expect(await page.evaluate(() => window.calls)).toEqual(['key', 'add']);

    await page.evaluate(() => { window.Notification.permission = 'denied'; });
    await send();
    await expect.poll(() => page.evaluate(() => window.toasts.join())).toContain('문의를 받았어요');
    await expect(page.locator('.nz-dialog')).toHaveCount(0);
});

// CI 의 헤드리스 셸은 권한을 줘도 알림을 늘 막는다. 그래서 실제 푸시를 워커에 넣고, 워커가 띄우려 한 알림을 적어 둔다.
test('서비스 워커: 푸시를 알림으로 보여 준다', async ({ page, context }) => {
    await page.goto('/support.html');
    await page.evaluate(() => navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready));
    const worker = context.serviceWorkers()[0];
    await worker.evaluate(() => {
        globalThis.shown = [];
        globalThis.registration.showNotification = async (title, o) => { globalThis.shown.push([title, o.body, o.tag, o.data.url]); };
    });
    const cdp = await context.newCDPSession(page);
    const regId = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { if (e.registrations[0]) r(e.registrations[0].registrationId); }));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', {
        origin: new URL(page.url()).origin, registrationId: await regId,
        data: JSON.stringify({ title: '보낸 글에 답이 왔어요', body: 'b', url: 'https://do.nulloongzi.com/support.html#t-a', tag: 't' })
    });
    await expect.poll(() => worker.evaluate(() => globalThis.shown))
        .toEqual([['보낸 글에 답이 왔어요', 'b', 't', 'https://do.nulloongzi.com/support.html#t-a']]);
});
