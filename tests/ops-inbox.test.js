// tests/ops-inbox.test.js — 처리함(adminInbox)·텔레그램 연결/알림·밀린 건 재알림·신고/클레임 처리 화면.
//  · 텔레그램이 연결돼 있으면 그쪽으로만, 연결 전·실패면 카카오로 간다
//  · 봇에 먼저 말을 건 아무나 운영자로 연결되지 않는다(연결 코드)
//  · 토큰·연결 코드는 화면과 로그로 나가지 않는다
// 실행: node --test tests/ops-inbox.test.js
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');
const path = require('node:path');

const _quiet = { log: console.log, warn: console.warn, error: console.error };
let logged = [];
before(() => { ['log', 'warn', 'error'].forEach((k) => { console[k] = (...a) => logged.push(a.join(' ')); }); });
after(() => Object.assign(console, _quiet));

const SECRET = 'secret';
const TOKEN = '123456789:' + 'A'.repeat(35);
const DAY = 86400000;
const DEL = '<del>';
const pure = require(path.join(process.cwd(), 'functions', 'lib', 'pure.js'));
const ops = require(path.join(process.cwd(), 'functions', 'lib', 'ops.js'));

let docs, sent, tgReply, accounts = {};
const ms = (v) => (v && v.toMillis ? v.toMillis() : v instanceof Date ? v.getTime() : v);
function apply(p, d) {
    const next = Object.assign({}, docs[p], d);
    Object.keys(next).forEach((k) => { if (next[k] === DEL) delete next[k]; });
    docs[p] = next;
}
function ref(p) {
    return {
        path: p, id: p.split('/').pop(),
        get: async () => ({ exists: Object.hasOwn(docs, p), id: p.split('/').pop(), ref: ref(p), data: () => docs[p] }),
        set: async (d, o) => { if (!o) delete docs[p]; apply(p, d); },
        update: async (d) => { if (!Object.hasOwn(docs, p)) throw new Error('NOT_FOUND ' + p); apply(p, d); },
        delete: async () => { delete docs[p]; }
    };
}
function query(name, conds) {
    return {
        where: (f, op, v) => query(name, conds.concat([[f, op, v]])),
        limit: () => query(name, conds), orderBy: () => query(name, conds),
        get: async () => {
            const hit = Object.keys(docs).filter((p) => p.startsWith(name + '/')).filter((p) => conds.every(([f, op, v]) => {
                const x = docs[p][f];
                if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
                return op === '<=' ? x !== undefined && ms(x) <= ms(v) : x === v;
            })).map((p) => ({ id: p.split('/').pop(), ref: ref(p), data: () => docs[p] }));
            return { empty: !hit.length, size: hit.length, docs: hit, forEach: (fn) => hit.forEach(fn) };
        }
    };
}
const adminStub = {
    initializeApp() {},
    firestore: Object.assign(() => ({
        collection: (n) => Object.assign(query(n, []), { doc: (id) => ref(n + '/' + id) }),
        batch: () => { const w = []; return { update: (r, d) => w.push([r, d]), delete() {}, commit: async () => { w.forEach(([r, d]) => apply(r.path, d)); } }; },
        runTransaction: async (fn) => fn({ get: (r) => r.get(), update: (r, d) => apply(r.path, d), set: (r, d) => apply(r.path, d) })
    }), {
        FieldValue: { serverTimestamp: () => '<ts>', delete: () => DEL },
        Timestamp: { fromMillis: (n) => ({ toMillis: () => n }) }
    }),
    storage: () => ({ bucket: () => ({ file: () => ({ delete: async () => {} }) }) }),
    auth: () => ({ getUser: async (uid) => {
        const u = accounts[uid] || { email: 'owner@example.com', emailVerified: true };
        if (u instanceof Error) throw u;
        return u;
    } })
};
const httpStub = {
    KAPI_HOST: 'kapi.kakao.com', KAUTH_HOST: 'kauth.kakao.com',
    isOk: (s) => s >= 200 && s < 300, secretValue: () => SECRET,
    parseJson: (b) => JSON.parse(b || '{}'),
    postForm: async (host, p, form) => {
        const f = Object.fromEntries(new URLSearchParams(form));
        sent.push({ host, path: p, form: f });
        if (host === 'api.telegram.org') {
            const r = tgReply(p.split('/').pop(), f);
            return { status: r.ok ? 200 : 403, body: JSON.stringify(r) };
        }
        if (host === 'kauth.kakao.com') return { status: 200, body: JSON.stringify({ access_token: 'k', expires_in: 999 }) };
        return { status: 200, body: '{}' };
    }
};
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const trig = { onDocumentCreated: (o, h) => h, onDocumentWritten: (o, h) => h, onDocumentUpdated: (o, h) => h, onDocumentDeleted: (o, h) => h };
const stubs = {
    'firebase-functions/v2/https': { onRequest: (o, h) => h || o, onCall: (o, h) => (typeof o === 'function' ? o : h), HttpsError },
    'firebase-functions/v2/firestore': trig,
    'firebase-functions/v2/scheduler': { onSchedule: (o, h) => h },
    'firebase-functions/params': { defineSecret: () => ({ value: () => SECRET }), defineString: () => ({ value: () => '' }) }
};
let pushed;
const orig = Module._load;
Module._load = function (req) {
    if (Object.hasOwn(stubs, req)) return stubs[req];
    if (req === 'firebase-admin') return adminStub;
    if (req === './lib/provider-http') return httpStub;
    if (req === './support-push') return () => ({ handler() {}, notifyClosed: async (r) => { pushed.push([r.path, docs[r.path].status]); } });
    return orig.apply(this, arguments);
};
const fns = require(path.join(process.cwd(), 'functions', 'index.js'));
Module._load = orig;

const op = (data) => ({ auth: { uid: 'boss' }, data });
const at = (daysAgo) => { const t = Date.now() - daysAgo * DAY; return { toMillis: () => t }; };
const telegram = () => sent.filter((s) => s.host === 'api.telegram.org');
const memos = () => sent.filter((s) => s.host === 'kapi.kakao.com');
const connected = () => { docs['system/telegram'] = { token: TOKEN, chat_id: 42, bot_username: 'nz_bot' }; };
const created = (p) => ({ data: { id: p.split('/').pop(), ref: ref(p), data: () => docs[p] }, params: {} });
async function review(kind, id, extra) {
    const out = { code: 200 };
    const res = { status(c) { out.code = c; return this; }, json(b) { out.body = b; return this; } };
    await fns.reviewRequest({ method: 'POST', body: Object.assign({ k: kind, id, t: pure.reviewToken(SECRET, kind, id) }, extra) }, res);
    return out;
}
beforeEach(() => { accounts = {}; docs = { 'admins/boss': {} }; sent = []; pushed = []; logged = []; tgReply = () => ({ ok: true, result: {} }); });

describe('권한', () => {
    test('로그인 안 했거나 운영자가 아니면 목록도 설정도 못 연다', async () => {
        for (const fn of [fns.adminInbox, fns.adminTelegram]) {
            await assert.rejects(fn({ data: { op: 'test' } }), { code: 'unauthenticated' });
            await assert.rejects(fn({ auth: { uid: 'someone' }, data: { op: 'test' } }), { code: 'permission-denied' });
        }
    });
});

describe('처리함 목록', () => {
    test('네 갈래의 기다리는 건만, 오래된 순으로, 처리 링크와 함께', async () => {
        docs['verification_requests/v'] = { status: 'pending', club_name: '인증팀', requested_at: at(1), photo_url: 'https://x/p' };
        docs['verification_requests/old'] = { status: 'approved', club_name: '끝난팀', requested_at: at(9) };
        docs['club_admin_requests/a'] = { status: 'pending', club_name: '관리팀', requested_at: at(5) };
        docs['club_claim_requests/c'] = { status: 'pending', club_name: '클레임팀', created_at: at(2), email_masked: 'o***@x.com' };
        docs['reports/r'] = { status: 'open', kind: 'inquiry', detail: '질문 있어요', contact: 'me@x.com', created_at: at(3) };
        const d = await fns.adminInbox(op());
        assert.deepStrictEqual(d.items.map((i) => i.id), ['a', 'r', 'c', 'v']);
        d.items.forEach((i) => assert.ok(i.url.includes('t=' + pure.reviewToken(SECRET, i.kind, i.id))));
        const q = d.items[1];
        assert.strictEqual(q.label, '문의');
        assert.strictEqual(q.wants_reply, true);
        assert.ok(!JSON.stringify(d).includes('me@x.com'), '답장 메일은 처리 화면에서만');
        assert.ok(!JSON.stringify(d).includes('https://x/p'), '증빙 사진도 처리 화면에서만');
    });
});

describe('텔레그램 연결', () => {
    test('토큰 확인 → 시작 → 연결. 토큰은 돌려주지도 로그에 남기지도 않는다', async () => {
        let code = '';
        tgReply = (m) => m === 'getMe' ? { ok: true, result: { username: 'nz_bot' } }
            : m === 'getUpdates' ? { ok: true, result: [
                { message: { chat: { id: 1, type: 'private' }, text: '/start' } },
                { message: { chat: { id: 2, type: 'group' }, text: '/start ' + code } },
                { message: { chat: { id: 42, type: 'private' }, text: '/start ' + code } },
                { message: { chat: { id: 3, type: 'private' }, text: '/start wrong' } }] } : { ok: true };
        const a = await fns.adminTelegram(op({ op: 'connect', token: TOKEN }));
        code = docs['system/telegram'].link_code;
        assert.strictEqual(a.link_url, 'https://t.me/nz_bot?start=' + code);
        assert.strictEqual(a.connected, false);
        const b = await fns.adminTelegram(op({ op: 'link' }));
        assert.strictEqual(b.connected, true);
        assert.strictEqual(docs['system/telegram'].chat_id, 42);
        assert.ok(!JSON.stringify([a, b, logged]).includes(TOKEN));
    });
    test('코드 없이 말을 건 사람만 있으면 연결하지 않는다', async () => {
        docs['system/telegram'] = { token: TOKEN, bot_username: 'nz_bot', link_code: 'abc' };
        tgReply = () => ({ ok: true, result: [{ message: { chat: { id: 9, type: 'private' }, text: '/start' } }] });
        await assert.rejects(fns.adminTelegram(op({ op: 'link' })), { code: 'not-found' });
        assert.strictEqual(docs['system/telegram'].chat_id, undefined);
    });
    test('모양이 다른 토큰은 밖으로 보내지 않는다. 틀린 토큰은 지금 연결을 건드리지 않는다', async () => {
        connected();
        await assert.rejects(fns.adminTelegram(op({ op: 'connect', token: '1:x/../y' })), { code: 'invalid-argument' });
        assert.strictEqual(sent.length, 0);
        tgReply = () => ({ ok: false, description: 'Unauthorized' });
        await assert.rejects(fns.adminTelegram(op({ op: 'connect', token: '999999999:' + 'B'.repeat(35) })), { code: 'invalid-argument' });
        assert.strictEqual(docs['system/telegram'].chat_id, 42);
    });
});

describe('새 건 알림', () => {
    const CASES = [
        ['verification_requests/v', 'verify', { status: 'pending', club_name: '팀', club_id: 'c' }, () => fns.onVerificationCreated],
        ['club_admin_requests/a', 'admin', { status: 'pending', club_name: '팀', club_id: 'c', requested_by: 'u' }, () => fns.onClubAdminRequestCreated],
        ['reports/r', 'report', { status: 'open', kind: 'inquiry', detail: '질문', contact: 'me@x.com' }, () => fns.onReportCreated]
    ];
    CASES.forEach(([p, kind, d, fn]) => {
        test(kind + ': 연결돼 있으면 텔레그램으로만, 처리 링크를 단다', async () => {
            connected(); docs[p] = d;
            await fn()(created(p));
            assert.strictEqual(telegram().length, 1);
            assert.strictEqual(memos().length, 0);
            const f = telegram()[0].form;
            assert.strictEqual(f.chat_id, '42');
            assert.strictEqual(JSON.parse(f.reply_markup).inline_keyboard[0][0].url,
                pure.reviewUrl(kind, p.split('/')[1], pure.reviewToken(SECRET, kind, p.split('/')[1])));
            assert.ok(!f.text.includes('me@x.com'), '답장 메일은 알림에 싣지 않는다');
            assert.strictEqual(docs[p].notify_failed, false);
        });
        test(kind + ': 연결 전이거나 텔레그램이 실패하면 카카오로', async () => {
            docs[p] = Object.assign({}, d);
            await fn()(created(p));
            assert.strictEqual(memos().length, 1);
            connected(); sent = [];
            tgReply = () => ({ ok: false, description: 'Forbidden: bot was blocked' });
            await fn()(created(p));
            assert.strictEqual(memos().length, 1);
            assert.match(docs['system/telegram'].last_error, /blocked/);
        });
    });
    test('claim: 팀마다 한 통, 결과가 요청 문서에 남는다', async () => {
        connected();
        docs['club_claims/c1'] = { email: 'owner@example.com' };
        docs['clubs/c1'] = { name: '가나배구' };
        await fns.claimMyClubs({ auth: { uid: 'u1' }, data: {} });
        assert.strictEqual(telegram().length, 1);
        assert.strictEqual(memos().length, 0);
        assert.strictEqual(docs['club_claim_requests/c1__u1'].notify_failed, false);
    });
});

describe('아침 재알림', () => {
    test('3일 넘은 건만 알리고, 없으면 조용하다', async () => {
        connected();
        docs['reports/new'] = { status: 'open', kind: 'club', target_name: '새것', created_at: at(2) };
        await fns.opsDailyDigest();
        assert.strictEqual(sent.length, 0);
        docs['reports/late'] = { status: 'open', kind: 'club', target_name: '밀린것', created_at: at(4) };
        await fns.opsDailyDigest();
        assert.match(telegram()[0].form.text, /밀린것 — 4일째/);
        assert.ok(!telegram()[0].form.text.includes('새것'));
    });
    test('답장 메일은 지울 날짜가 지나면 지운다', async () => {
        docs['reports/a'] = { status: 'resolved', contact: 'a@x.com', contact_purge_at: new Date(Date.now() - 1000) };
        docs['reports/b'] = { status: 'resolved', contact: 'b@x.com', contact_purge_at: new Date(Date.now() + DAY) };
        await fns.opsDailyDigest();
        assert.strictEqual(docs['reports/a'].contact, undefined);
        assert.strictEqual(docs['reports/b'].contact, 'b@x.com');
    });
});

describe('고객센터 — 내가 보낸 글과 답글', () => {
    const anon = 'anonUid1';
    beforeEach(() => {
        docs['reports/mine'] = { status: 'open', kind: 'inquiry', target_name: '', detail: '질문', reporter_uid: 'u1', contact: 'me@x.com', created_at: at(1) };
        docs['reports/anon'] = { status: 'open', kind: 'club', target_name: '가나배구', reason: 'closed', reporter_uid: anon, created_at: at(2) };
        docs['reports/other'] = { status: 'open', kind: 'inquiry', detail: '남의 글', reporter_uid: 'u2', created_at: at(1) };
        docs['reports/gone'] = { status: 'open', kind: 'inquiry', detail: '탈퇴한 사람 글', created_at: at(1) };
    });
    const mine = async (uid, receipts) => (await fns.mySupport({ auth: uid ? { uid } : null, data: { receipts } })).items;

    test('내 계정 글과 접수증이 맞는 글만, 최근 것부터', async () => {
        assert.deepStrictEqual((await mine('u1', [{ id: 'anon', uid: anon }])).map((i) => i.id), ['mine', 'anon']);
        assert.deepStrictEqual((await mine(null, [{ id: 'anon', uid: anon }])).map((i) => i.id), ['anon']);
        assert.deepStrictEqual(await mine(null), []);
    });
    test('id 만 알거나 uid 가 틀리거나 신고자가 지워진 글은 열리지 않는다', async () => {
        const got = await mine('u1', [
            { id: 'other' }, { id: 'other', uid: 'u1' }, { id: 'gone', uid: 'undefined' }, { id: 'gone', uid: '' },
            { id: 'gone' }, { id: 'none', uid: 'u2' }, { id: '../admins/boss', uid: 'u1' }, null, 'x']);
        assert.deepStrictEqual(got.map((i) => i.id), ['mine']);
        assert.deepStrictEqual((await mine('u1', 'x')).map((i) => i.id), ['mine']);
    });
    test('답글은 처리한 뒤 보이고, 메일·uid·처리한 사람은 나가지 않는다', async () => {
        assert.strictEqual((await review('report', 'mine', { op: 'info' })).body.can_reply, true);
        const r = await review('report', 'mine', { op: 'resolve', reason: 'answered', reply: '  이렇게 하시면 돼요  ' });
        assert.match(r.body.message, /답글을 남기고/);
        const [it] = await mine('u1');
        assert.strictEqual(it.status, 'resolved');
        assert.strictEqual(it.reply, '이렇게 하시면 돼요');
        assert.ok(!/me@x\.com|review_link|"u1"/.test(JSON.stringify(it)));
        // 이미 처리된 글의 답글은 덮어쓰지 못한다
        assert.strictEqual((await review('report', 'mine', { op: 'resolve', reason: 'fixed', reply: '바꿈' })).body.outcome, 'done');
        assert.strictEqual(docs['reports/mine'].reply, '이렇게 하시면 돼요');
    });
    test('못 본 답은 본 뒤로 알리지 않는다. 오래전에 처리한 글과 기다리는 글은 새 답이 아니다', async () => {
        const unseen = async (data) => (await fns.mySupport({ auth: { uid: 'u1' }, data })).items.filter((i) => i.unseen).map((i) => i.id);
        assert.deepStrictEqual(await unseen({}), []);
        docs['reports/mine'].status = 'resolved';
        docs['reports/mine'].resolved_at = at(31);
        assert.deepStrictEqual(await unseen({}), []);
        docs['reports/mine'].resolved_at = at(1);
        assert.deepStrictEqual(await unseen({}), ['mine']);
        assert.deepStrictEqual(await unseen({}), ['mine'], '보기만 해서는 본 것이 되지 않는다');
        await unseen({ seen: true });
        assert.deepStrictEqual(await unseen({}), []);
        assert.strictEqual(docs['reports/other'].reply_seen_at, undefined);
    });
    test('릴스 숨김에도 답글이 남는다. 답글은 1000자까지, 카톡 제보엔 답글 칸이 없다', async () => {
        docs['reports/anon'].target_id = 'c1';
        docs['clubs/c1'] = { name: '가나배구' };
        await review('report', 'anon', { op: 'hide_reels', reply: '가'.repeat(1500) });
        assert.strictEqual(docs['reports/anon'].reply.length, ops.REPLY_MAX);
        docs['reports/k'] = { status: 'open', kind: 'chatbot', detail: '제보' };
        assert.strictEqual((await review('report', 'k', { op: 'info' })).body.can_reply, false);
    });
});

describe('처리 화면 — 보낸 사람', () => {
    const anon = { providerData: [] };
    const info = async (d) => {
        docs['reports/r'] = Object.assign({ status: 'open', kind: 'club', target_id: 'c1', target_name: '팀' }, d);
        return (await review('report', 'r', { op: 'info' })).body;
    };
    beforeEach(() => {
        docs['clubs/c1'] = { name: '가나배구', admins: ['boss1'] };
        docs['users/kakao:1'] = { full_nickname: '햇반-wv2' };
        accounts = { 'kakao:1': anon, anon1: anon };
        accounts.gone = Object.assign(new Error('x'), { code: 'auth/user-not-found' });
        accounts.broken = new Error('network');
    });
    test('관리자 · 가입한 사용자 · 비로그인 · 지워진 계정을 가른다', async () => {
        assert.strictEqual((await info({ reporter_uid: 'boss1' })).sender, '올린 사람·관리자');
        assert.strictEqual((await info({ reporter_uid: 'boss1', kind: 'inquiry' })).sender, '팀 관리자 · 가나배구');
        assert.strictEqual((await info({ reporter_uid: 'kakao:1' })).sender, '가입한 사용자 (햇반-wv2)');
        assert.strictEqual((await info({ reporter_uid: 'anon1' })).sender, '로그인하지 않고 보냄');
        assert.strictEqual((await info({ reporter_uid: 'gone' })).sender, '지워진 계정');
        assert.strictEqual((await info({})).sender, '');
    });
    test('조회가 실패해도 처리 화면은 뜬다. 대상이 지워졌으면 알린다', async () => {
        const b = await info({ reporter_uid: 'broken' });
        assert.strictEqual(b.sender, '');
        assert.strictEqual(b.found, true);
        assert.strictEqual(b.target_gone, false);
        assert.strictEqual((await info({ target_id: 'none' })).target_gone, true);
        assert.strictEqual((await info({ kind: 'inquiry', target_id: 'inquiry' })).target_gone, false);
        assert.ok(!JSON.stringify(await info({ reporter_uid: 'kakao:1' })).includes('kakao:1'), '내부 ID 는 싣지 않는다');
    });
});

describe('처리 화면 — 신고·문의·클레임', () => {
    test('답글 푸시는 닫은 뒤에 한 번만 — 이미 닫힌 글은 다시 울리지 않는다', async () => {
        docs['reports/r'] = { status: 'open', kind: 'inquiry', detail: '질문', reporter_uid: 'u1' };
        await review('report', 'r', { op: 'resolve' });
        assert.deepStrictEqual(pushed, []);
        await review('report', 'r', { op: 'resolve', reason: 'answered', reply: '답' });
        await review('report', 'r', { op: 'resolve', reason: 'answered', reply: '답' });
        docs['clubs/c1'] = { name: '팀' };
        docs['reports/h'] = { status: 'open', kind: 'club', target_id: 'c1' };
        await review('report', 'h', { op: 'hide_reels' });
        await review('report', 'h', { op: 'hide_reels' });
        assert.deepStrictEqual(pushed, [['reports/r', 'resolved'], ['reports/h', 'resolved']]);
    });
    test('문의: 결과를 골라야 닫히고, 메일은 90일 뒤 지울 날짜가 붙는다', async () => {
        docs['reports/r'] = { status: 'open', kind: 'inquiry', detail: '질문', contact: 'me@x.com', created_at: at(1) };
        const info = (await review('report', 'r', { op: 'info' })).body;
        assert.strictEqual(info.contact, 'me@x.com');
        assert.strictEqual(info.can_hide_reels, false);
        assert.strictEqual((await review('report', 'r', { op: 'resolve' })).body.outcome, 'need_reason');
        assert.strictEqual((await review('report', 'r', { op: 'approve' })).code, 400);
        assert.strictEqual(docs['reports/r'].status, 'open');
        assert.strictEqual((await review('report', 'r', { op: 'resolve', reason: 'answered' })).body.outcome, 'resolved');
        assert.strictEqual(docs['reports/r'].resolution, 'answered');
        assert.ok(Math.abs(docs['reports/r'].contact_purge_at - Date.now() - ops.CONTACT_KEEP_MS) < 5000);
        assert.strictEqual((await review('report', 'r', { op: 'info' })).body.contact, '');
        assert.strictEqual((await review('report', 'r', { op: 'resolve', reason: 'fixed' })).body.outcome, 'done');
    });
    test('신고: 릴스만 숨기고 닫는다', async () => {
        docs['reports/r'] = { status: 'open', kind: 'club', target_id: 'c1', target_name: '팀', reason: 'inappropriate' };
        docs['clubs/c1'] = { name: '팀' };
        assert.strictEqual((await review('report', 'r', { op: 'hide_reels' })).body.outcome, 'resolved');
        assert.strictEqual(docs['clubs/c1'].reels_hidden, true);
        assert.strictEqual(docs['reports/r'].resolution, 'reels_hidden');
    });
    test('클레임: 승인하면 관리자가 되고, 이미 관리자가 있으면 덮지 않는다', async () => {
        docs['clubs/c1'] = { name: '팀' };
        docs['club_claim_requests/x'] = { status: 'pending', club_id: 'c1', uid: 'u1', club_name: '팀' };
        docs['club_claim_requests/y'] = { status: 'pending', club_id: 'c1', uid: 'u2', club_name: '팀' };
        assert.strictEqual((await review('claim', 'x', { op: 'approve' })).body.outcome, 'approved');
        assert.deepStrictEqual(docs['clubs/c1'].admins, ['u1']);
        assert.strictEqual((await review('claim', 'y', { op: 'approve' })).body.outcome, 'blocked');
        assert.deepStrictEqual(docs['clubs/c1'].admins, ['u1']);
    });
});
