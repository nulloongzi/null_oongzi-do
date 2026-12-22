// tests/support-push.test.js — 답글 푸시: 내 글에만 기기를 붙이고, 닫을 때 한 번 보내고 지운다.
// 실행: node --test tests/support-push.test.js
const { test, describe, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const path = require('node:path');
const F = path.join(process.cwd(), 'functions');
const webpush = require(path.join(F, 'node_modules', 'web-push'));
const ops = require(path.join(F, 'lib', 'ops.js'));
const makePush = require(path.join(F, 'support-push.js'));

const DEL = '<del>';
let docs, sent, fcm, fail, logged;
const quiet = { log: console.log, warn: console.warn, error: console.error };
const realSend = webpush.sendNotification;
before(() => {
    ['log', 'warn', 'error'].forEach((k) => { console[k] = (...a) => logged.push(a.join(' ')); });
    webpush.sendNotification = async (sub, body, opt) => {
        if (fail) throw Object.assign(new Error('gone ' + sub.endpoint), { statusCode: 410 });
        // 진짜 암호화·서명까지 해 본다(네트워크만 빼고)
        const req = webpush.generateRequestDetails(sub, body, opt);
        assert.ok(req.body.length > 0 && req.headers.Authorization);
        sent.push({ endpoint: sub.endpoint, body: JSON.parse(body) });
    };
});
after(() => { Object.assign(console, quiet); webpush.sendNotification = realSend; });

function apply(p, d) {
    docs[p] = Object.assign({}, docs[p], d);
    Object.keys(docs[p]).forEach((k) => { if (docs[p][k] === DEL) delete docs[p][k]; });
}
const ref = (p) => ({
    path: p,
    get: async () => ({ exists: Object.hasOwn(docs, p), id: p.split('/').pop(), data: () => docs[p] }),
    update: async (d) => apply(p, d)
});
const db = {
    collection: (c) => ({ doc: (id) => ref(c + '/' + id) }),
    runTransaction: async (fn) => fn({ get: (r) => r.get(), set: (r, d) => { docs[r.path] = d; }, update: (r, d) => apply(r.path, d) })
};
const admin = {
    firestore: { FieldValue: { delete: () => DEL } },
    messaging: () => ({ send: async (m) => { fcm.push(m); } })
};
class HttpsError extends Error { constructor(code, m) { super(m); this.code = code; } }
const push = makePush({ admin, db, HttpsError, origin: 'https://do.nulloongzi.com' });

const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
const device = (n) => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/' + (n || 'x'),
    p256dh: ecdh.getPublicKey('base64url'), auth: crypto.randomBytes(16).toString('base64url')
});
const add = (uid, data) => push.handler({ auth: uid ? { uid } : null, data: Object.assign({ op: 'add', device: device() }, data) });

beforeEach(() => {
    sent = []; fcm = []; logged = []; fail = false;
    docs = { 'reports/a': { status: 'open', reporter_uid: 'u1', detail: '비밀 내용', target_name: '가나배구' }, 'reports/k': { status: 'open' } };
});

describe('기기 붙이기', () => {
    test('내 계정 글, 또는 접수증이 맞는 글에만', async () => {
        assert.deepStrictEqual(await add('u1', { id: 'a' }), { status: 'ok' });
        assert.deepStrictEqual(await add(null, { id: 'a', uid: 'u1', device: device('y') }), { status: 'ok' });
        assert.strictEqual(docs['reports/a'].push.length, 2);
        await assert.rejects(add('u2', { id: 'a' }), { code: 'not-found' });
        await assert.rejects(add('u2', { id: 'a', uid: 'u2' }), { code: 'not-found' });
        await assert.rejects(add(null, { id: 'k', uid: 'undefined' }), { code: 'not-found' }); // 신고자 없는 글
        await assert.rejects(add('u1', { id: '../admins/x' }), { code: 'invalid-argument' });
    });
    test('같은 기기는 한 번만, 다섯 대까지. 닫힌 글엔 붙이지 않는다', async () => {
        for (const n of ['1', '1', '2', '3', '4', '5', '6']) await add('u1', { id: 'a', device: device(n) });
        assert.deepStrictEqual(docs['reports/a'].push.map((x) => x.endpoint.slice(-1)), ['2', '3', '4', '5', '6']);
        docs['reports/a'] = { status: 'resolved', reporter_uid: 'u1' };
        assert.deepStrictEqual(await add('u1', { id: 'a' }), { status: 'closed' });
        assert.strictEqual(docs['reports/a'].push, undefined);
    });
    test('푸시 서버가 아닌 주소는 받지 않는다', () => {
        const ok = (endpoint) => !!ops.cleanPushDevice(Object.assign(device(), { endpoint }));
        assert.ok(ok('https://web.push.apple.com/abc') && ok('https://updates.push.services.mozilla.com/wpush/v2/x') && ok('https://wns2-pn1p.notify.windows.com/w/?token=x'));
        ['http://fcm.googleapis.com/x', 'https://evil.com/fcm.googleapis.com', 'https://fcm.googleapis.com.evil.com/', 'https://evilpush.apple.com/',
            'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'https://169.254.169.254/', 'x', null]
            .forEach((u) => assert.ok(!ok(u), String(u)));
        assert.strictEqual(ops.cleanPushDevice(Object.assign(device(), { auth: 'x' })), null);
        assert.strictEqual(ops.cleanPushDevice(null), null);
    });
});

describe('보내기', () => {
    test('웹 발송 키는 한 번만 만들고 비밀키는 내보내지 않는다', async () => {
        const a = await push.handler({ data: { op: 'key' } });
        assert.deepStrictEqual(await push.handler({ data: { op: 'key' } }), a);
        assert.deepStrictEqual(a, { key: docs['system/webpush'].public_key });
    });
    test('웹·앱 모두 한 번 보내고 기기를 지운다. 신고 내용은 싣지 않는다', async () => {
        await add('u1', { id: 'a', lang: 'en' });
        await add('u1', { id: 'a', device: { fcm: 'f'.repeat(140) } });
        assert.strictEqual(await push.notifyClosed(ref('reports/a')), 2);
        assert.strictEqual(sent[0].body.url, 'https://do.nulloongzi.com/support.html#t-a');
        assert.match(sent[0].body.title, /replied/);
        assert.match(fcm[0].notification.title, /답이 왔어요/);
        assert.ok(!/비밀|가나/.test(JSON.stringify([sent, fcm])));
        assert.strictEqual(docs['reports/a'].push, undefined);
        assert.strictEqual(await push.notifyClosed(ref('reports/a')), 0);
        assert.strictEqual(sent.length, 1);
    });
    test('실패해도 던지지 않고, 기기 주소를 로그에 남기지 않는다', async () => {
        await add('u1', { id: 'a' });
        fail = true;
        assert.strictEqual(await push.notifyClosed(ref('reports/a')), 0);
        assert.ok(logged.some((l) => l.includes('410')));
        assert.ok(!logged.join().includes('googleapis'));
        assert.strictEqual(await push.notifyClosed(ref('reports/none')), 0);
    });
});
