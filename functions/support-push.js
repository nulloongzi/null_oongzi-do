// support-push.js — 신고·문의에 답이 달리면 보낸 사람의 기기로 푸시를 보낸다. 문서: docs/ops-inbox.md
//
// 기기 정보는 그 글(reports/{id}.push)에만 두고, 답을 보낸 뒤 바로 지운다. 계정에 쌓아 두지
// 않으므로 '답이 오면 한 번'이라는 약속보다 더 쓸 수 없다.
//   웹: 표준 Web Push({endpoint, p256dh, auth}). 앱: FCM 토큰({fcm}).
// 웹 발송 키(VAPID)는 처음 쓸 때 만들어 system/webpush 에 둔다(규칙상 Functions 만 읽는다).
// 키를 바꾸면 이미 받은 구독이 모두 죽으니 지우지 말 것.
var webpush = require("web-push");
var ops = require("./lib/ops");

var SEND_TIMEOUT_MS = 3000; // 챗봇 '신고관리'에서도 부르므로 짧게(카카오 스킬 제한 5초)
var TTL_S = 7 * 24 * 60 * 60;

module.exports = function (ctx) {
    var admin = ctx.admin, db = ctx.db, HttpsError = ctx.HttpsError, origin = ctx.origin;
    var DEL = function () { return admin.firestore.FieldValue.delete(); };

    async function vapid() {
        var ref = db.collection("system").doc("webpush");
        var snap = await ref.get();
        if (snap.exists) return snap.data();
        // 두 요청이 함께 처음 와도 키는 하나만 남아야 한다.
        return db.runTransaction(async function (tx) {
            var cur = await tx.get(ref);
            if (cur.exists) return cur.data();
            var k = webpush.generateVAPIDKeys();
            var d = { public_key: k.publicKey, private_key: k.privateKey };
            tx.set(ref, d);
            return d;
        });
    }

    // op: key(웹 구독에 쓸 공개키) | add({id, uid?, device, lang})
    // uid 는 로그인 없이 보낸 글의 접수증. 고객센터(mySupport)와 같은 기준으로 내 글인지 본다.
    async function handler(request) {
        var data = request.data || {};
        if (data.op === "key") return { key: (await vapid()).public_key };
        if (data.op !== "add") throw new HttpsError("invalid-argument", "알 수 없는 동작이에요.");

        var device = ops.cleanPushDevice(data.device, data.lang);
        var id = String(data.id || "");
        if (!device || !/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpsError("invalid-argument", "알림 정보를 읽지 못했어요.");
        var authUid = request.auth && request.auth.uid;
        var receipt = ops.cleanReceipts([{ id: id, uid: data.uid }])[0];
        var ref = db.collection("reports").doc(id);
        return db.runTransaction(async function (tx) {
            var snap = await tx.get(ref);
            var d = (snap.exists && snap.data()) || {};
            var mine = !!d.reporter_uid && (d.reporter_uid === authUid || (!!receipt && d.reporter_uid === receipt.uid));
            if (!mine) throw new HttpsError("not-found", "보낸 글을 찾지 못했어요.");
            if (d.status !== "open") return { status: "closed" };
            tx.update(ref, { push: ops.addPushDevice(d.push, device) });
            return { status: "ok" };
        });
    }

    async function sendOne(device, id, keys) {
        var url = origin + "/support.html#t-" + id;
        var m = ops.replyPushText(device.lang);
        if (device.fcm) {
            await admin.messaging().send({
                token: device.fcm,
                notification: { title: m.title, body: m.body },
                data: { url: url },
                android: { ttl: TTL_S * 1000 }
            });
            return;
        }
        await webpush.sendNotification(
            { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
            JSON.stringify({ title: m.title, body: m.body, url: url, tag: "support-" + id }),
            {
                TTL: TTL_S, timeout: SEND_TIMEOUT_MS,
                vapidDetails: { subject: origin, publicKey: keys.public_key, privateKey: keys.private_key }
            }
        );
    }

    // 글을 닫은 뒤에 부른다. 절대 throw 하지 않는다 — 알림이 실패해도 처리는 끝난 일이다.
    // d 는 닫기 직전에 읽은 글이라, 그 사이 켠 기기까지 보려고 다시 읽는다.
    async function notifyClosed(ref) {
        try {
            var snap = await ref.get();
            var list = (snap.exists && snap.data().push) || [];
            if (!list.length) return 0;
            await ref.update({ push: DEL() });
            var keys = list.some(function (x) { return x.endpoint; }) ? await vapid() : null;
            var res = await Promise.allSettled(list.map(function (x) { return sendOne(x, snap.id, keys); }));
            var ok = 0;
            res.forEach(function (r) {
                if (r.status === "fulfilled") { ok += 1; return; }
                // 주소(endpoint)는 그 기기로 보내는 열쇠라 로그에 남기지 않는다.
                var e = r.reason || {};
                console.warn("답글 푸시 실패:", e.statusCode || e.code || e.message);
            });
            console.log("답글 푸시 - report_id:", snap.id, "보냄:", ok + "/" + list.length);
            return ok;
        } catch (e) {
            console.error("답글 푸시 예외:", e && e.message);
            return 0;
        }
    }

    return { handler: handler, notifyClosed: notifyClosed };
};
