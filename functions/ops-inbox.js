// ops-inbox.js — 운영자 처리함(inbox.html)과 텔레그램 알림. 문서: docs/ops-inbox.md
//
// 왜 텔레그램인가: 카카오 '나에게 보내기'는 메모용이라 푸시가 울리지 않는다. 텔레그램이
// 연결돼 있으면 그쪽으로 보내고, 연결 전이거나 전송이 실패하면 예전처럼 카카오로 보낸다.
//
// 봇 토큰은 system/telegram 에 둔다(규칙상 Functions 만 읽는다). Secret Manager 를 안 쓰는
// 이유: 값이 없으면 배포가 막히고, 바꿀 때마다 재배포해야 한다.
// 토큰은 요청 경로에 실리므로 **경로를 로그에 찍지 않는다.**
var crypto = require("node:crypto");
var ops = require("./lib/ops");

var TG_HOST = "api.telegram.org";

module.exports = function (ctx) {
    var admin = ctx.admin, db = ctx.db, pure = ctx.pure, http = ctx.providerHttp, HttpsError = ctx.HttpsError;
    var tgRef = function () { return db.collection("system").doc("telegram"); };
    var inboxUrl = pure.SITE_ORIGIN + "/inbox.html";

    async function requireOperator(request) {
        if (!request.auth) throw new HttpsError("unauthenticated", "로그인이 필요해요.");
        var snap = await db.collection("admins").doc(request.auth.uid).get();
        if (!snap.exists) throw new HttpsError("permission-denied", "운영자만 쓸 수 있어요.");
    }

    async function tgConfig() {
        var snap = await tgRef().get();
        return (snap.exists && snap.data()) || {};
    }

    async function tgCall(token, method, form) {
        var res = await http.postForm(TG_HOST, "/bot" + token + "/" + method, form || "");
        var json = http.parseJson(res.body);
        return { ok: http.isOk(res.status) && json.ok === true, status: res.status, result: json.result, error: json.description || "" };
    }

    // 결과: { ok, configured }. 절대 throw 하지 않는다 — 실패하면 부르는 쪽이 카카오로 보낸다.
    async function sendTelegram(text, rows) {
        try {
            var c = await tgConfig();
            if (!c.token || !c.chat_id) return { ok: false, configured: false };
            var r = await tgCall(c.token, "sendMessage", ops.telegramForm(c.chat_id, text, rows));
            if (r.ok) {
                if (c.last_error) await tgRef().set({ last_error: admin.firestore.FieldValue.delete() }, { merge: true });
                return { ok: true, configured: true };
            }
            console.error("텔레그램 전송 실패:", r.status, r.error);
            await tgRef().set({ last_error: r.status + " " + String(r.error).slice(0, 200) }, { merge: true });
            return { ok: false, configured: true };
        } catch (e) {
            console.error("텔레그램 전송 예외:", e && e.message);
            return { ok: false, configured: true };
        }
    }

    function reviewLink(kind, id) {
        var secret = ctx.reviewSecret();
        return secret ? pure.reviewUrl(kind, id, pure.reviewToken(secret, kind, id)) : "";
    }

    // 새 건 하나를 알린다. 버튼은 그 건의 처리 화면(서명 링크, 로그인 불필요)과 처리함.
    function notifyNew(kind, id, text) {
        var rows = [];
        var url = reviewLink(kind, id);
        if (url) rows.push([{ text: "✅ 확인하고 처리하기", url: url }]);
        rows.push([{ text: "📥 처리함 열기", url: inboxUrl }]);
        return sendTelegram(text, rows);
    }

    async function openItems() {
        var lists = await Promise.all(ops.KIND_ORDER.map(async function (kind) {
            var k = ops.KINDS[kind];
            var snap = await db.collection(k.col).where("status", "==", k.open).limit(100).get();
            var out = [];
            snap.forEach(function (doc) { out.push(ops.toItem(kind, doc.id, doc.data())); });
            return out;
        }));
        return ops.sortItems([].concat.apply([], lists));
    }

    function publicStatus(c) {
        return {
            connected: !!(c.token && c.chat_id), bot: c.bot_username || "",
            waiting: !!(c.token && !c.chat_id),
            link_url: c.token && !c.chat_id && c.link_code
                ? "https://t.me/" + c.bot_username + "?start=" + c.link_code : "",
            last_error: c.last_error || ""
        };
    }

    async function inboxHandler(request) {
        await requireOperator(request);
        var got = await Promise.all([openItems(), tgConfig()]);
        got[0].forEach(function (it) { it.url = reviewLink(it.kind, it.id); });
        return { items: got[0], telegram: publicStatus(got[1]) };
    }

    // 고객센터(support.html): 내가 보낸 신고·문의와 답글. 로그인 없이 보낸 글도 봐야 하므로
    // 로그인을 요구하지 않는다 — uid 로 찾은 글과, 접수증이 맞는 글만 돌려준다.
    // seen: 보낸 사람이 답을 봤다(고객센터를 열었거나 안내를 닫았다). 다음부터 새 답으로 알리지 않는다.
    async function mySupportHandler(request) {
        var uid = request.auth && request.auth.uid;
        var found = {};
        if (uid) {
            var snap = await db.collection("reports").where("reporter_uid", "==", uid).limit(100).get();
            snap.forEach(function (doc) { found[doc.id] = ops.toTicket(doc.id, doc.data()); });
        }
        var receipts = ops.cleanReceipts(request.data && request.data.receipts)
            .filter(function (r) { return !found[r.id]; });
        var docs = await Promise.all(receipts.map(function (r) { return db.collection("reports").doc(r.id).get(); }));
        docs.forEach(function (doc, i) {
            var d = doc.exists ? doc.data() || {} : {};
            // 탈퇴로 신고자를 지운 글은 reporter_uid 가 없다 — 접수증이 있어도 열지 않는다.
            if (d.reporter_uid && d.reporter_uid === receipts[i].uid) found[doc.id] = ops.toTicket(doc.id, d);
        });
        var items = Object.keys(found).map(function (id) { return found[id]; });
        items.sort(function (a, b) { return b.at - a.at; });
        if (request.data && request.data.seen === true) await markSeen(items);
        return { items: items };
    }

    // 못 적어도 글은 보여 준다 — 안내가 한 번 더 뜰 뿐이다.
    async function markSeen(items) {
        try {
            await Promise.all(items.filter(function (it) { return it.unseen; }).map(function (it) {
                return db.collection("reports").doc(it.id).update({ reply_seen_at: admin.firestore.FieldValue.serverTimestamp() });
            }));
        } catch (e) { console.error("답글 확인 표시 실패:", e && e.message); }
    }

    // op: connect(토큰 확인·저장) → 운영자가 link_url 에서 '시작' → link(대화 찾기) → test
    async function telegramHandler(request) {
        await requireOperator(request);
        var data = request.data || {};
        var c = await tgConfig();
        if (data.op === "connect") {
            var token = String(data.token || "").trim();
            if (!ops.telegramTokenOk(token)) throw new HttpsError("invalid-argument", "봇 토큰 모양이 아니에요. BotFather가 준 값을 그대로 넣어 주세요.");
            var me = await tgCall(token, "getMe");
            if (!me.ok || !me.result || !me.result.username) throw new HttpsError("invalid-argument", "텔레그램이 이 토큰을 모른다고 해요. 다시 확인해 주세요.");
            c = {
                token: token, bot_username: String(me.result.username),
                link_code: crypto.randomBytes(12).toString("hex"),
                updated_at: admin.firestore.FieldValue.serverTimestamp(), updated_by: request.auth.uid
            };
            await tgRef().set(c);
            return publicStatus(c);
        }
        if (data.op === "link") {
            if (!c.token) throw new HttpsError("failed-precondition", "봇 토큰부터 넣어 주세요.");
            if (c.chat_id) return publicStatus(c);
            var up = await tgCall(c.token, "getUpdates", "limit=100&timeout=0");
            if (!up.ok) throw new HttpsError("unavailable", "텔레그램에서 답을 받지 못했어요. 잠시 후 다시 눌러 주세요.");
            var chatId = ops.findLinkedChat(up.result, c.link_code);
            if (chatId === null) throw new HttpsError("not-found", "아직 '시작'을 누른 기록이 없어요. 텔레그램에서 봇을 열고 시작을 누른 뒤 다시 눌러 주세요.");
            await tgRef().set({ chat_id: chatId, link_code: admin.firestore.FieldValue.delete() }, { merge: true });
            await sendTelegram("🍚 연결됐어요. 이제 인증·신고·문의가 들어오면 여기로 알려 드릴게요.", [[{ text: "📥 처리함 열기", url: inboxUrl }]]);
            return publicStatus(await tgConfig());
        }
        if (data.op === "test") {
            var sent = await sendTelegram("🔔 테스트 알림이에요.", [[{ text: "📥 처리함 열기", url: inboxUrl }]]);
            if (!sent.ok) throw new HttpsError("unavailable", sent.configured ? "보내지 못했어요. 봇을 차단했는지 확인해 주세요." : "아직 연결되지 않았어요.");
            return publicStatus(await tgConfig());
        }
        if (data.op === "disconnect") {
            await tgRef().delete();
            return publicStatus({});
        }
        throw new HttpsError("invalid-argument", "알 수 없는 동작이에요.");
    }

    // 답장용 메일은 처리 뒤 90일이 지나면 지운다(닫을 때 contact_purge_at 을 적어 둔다).
    async function purgeContacts(nowMs) {
        var snap = await db.collection("reports")
            .where("contact_purge_at", "<=", admin.firestore.Timestamp.fromMillis(nowMs)).limit(200).get();
        if (snap.empty) return 0;
        var batch = db.batch(), del = admin.firestore.FieldValue.delete();
        snap.forEach(function (doc) { batch.update(doc.ref, { contact: del, contact_purge_at: del }); });
        await batch.commit();
        return snap.size;
    }

    async function dailyHandler() {
        var nowMs = Date.now();
        try {
            var purged = await purgeContacts(nowMs);
            if (purged) console.log("답장용 메일 삭제:", purged);
        } catch (e) {
            console.error("답장용 메일 삭제 실패:", e && e.message);
        }
        var stale = ops.staleItems(await openItems(), nowMs);
        if (!stale.length) return;
        var text = ops.digestText(stale, nowMs);
        var rows = stale.slice(0, 8).map(function (it) {
            var url = reviewLink(it.kind, it.id);
            return url ? [{ text: "[" + it.label + "] " + it.title.slice(0, 30), url: url }] : null;
        }).filter(Boolean);
        rows.push([{ text: "📥 처리함 열기", url: inboxUrl }]);
        var r = await sendTelegram(text, rows);
        if (!r.ok) await ctx.sendKakaoMemo(text, inboxUrl);
        console.log("밀린 건 재알림:", stale.length, r.ok ? "telegram" : "kakao");
    }

    return {
        inboxUrl: inboxUrl,
        notifyNew: notifyNew,
        inboxHandler: inboxHandler,
        mySupportHandler: mySupportHandler,
        telegramHandler: telegramHandler,
        dailyHandler: dailyHandler
    };
};
