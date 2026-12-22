// ops.js — 운영자 처리함·텔레그램 알림의 순수 로직 (부작용 없음, tests/ops-inbox.test.js)
//
// 인증 · 관리자 신청 · 소유권 클레임 · 신고/문의 네 갈래를 한 모양(item)으로 맞춘다.
// 처리함 목록(inbox.html), 새 건 알림, 밀린 건 재알림이 모두 이 모양을 쓴다.

var DAY_MS = 24 * 60 * 60 * 1000;
var STALE_MS = 3 * DAY_MS;            // 이만큼 기다린 건은 아침마다 다시 알린다
var CONTACT_KEEP_MS = 90 * DAY_MS;    // 답장용 메일은 처리 뒤 90일이면 지운다(privacy.html)

// 종류 → 컬렉션 · 기다리는 상태 · 접수 시각 필드
var KINDS = {
    verify: { col: "verification_requests", open: "pending", at: "requested_at", label: "팀 인증" },
    admin: { col: "club_admin_requests", open: "pending", at: "requested_at", label: "관리자 신청" },
    claim: { col: "club_claim_requests", open: "pending", at: "created_at", label: "소유권 클레임" },
    report: { col: "reports", open: "open", at: "created_at", label: "신고" }
};
var KIND_ORDER = ["verify", "admin", "claim", "report"];

var REPORT_REASON_LABELS = {
    wrong_info: "정보가 틀림",
    closed: "운영 종료/해체",
    duplicate: "중복 등록",
    inappropriate: "부적절한 내용",
    other: "기타"
};

function reportReasonLabel(reason) {
    return REPORT_REASON_LABELS[reason] || reason || "사유 없음";
}

// 신고를 닫을 때 운영자가 고르는 결과. resolution 필드에 남는다.
var REPORT_RESOLUTIONS = [
    { code: "fixed", label: "고쳤어요" },
    { code: "answered", label: "답했어요" },
    { code: "no_action", label: "조치 없음" }
];

function reportResolution(code) {
    var c = String(code == null ? "" : code);
    return REPORT_RESOLUTIONS.some(function (r) { return r.code === c; }) ? c : null;
}

// 운영자 답글. 앞뒤 공백을 떼고 길이를 자른다. 없으면 빈 문자열.
var REPLY_MAX = 1000;
function cleanReply(v) {
    return typeof v === "string" ? v.trim().slice(0, REPLY_MAX) : "";
}

function millis(v) {
    if (v && typeof v.toMillis === "function") return v.toMillis();
    if (v instanceof Date) return v.getTime();
    return typeof v === "number" ? v : 0;
}

function kindLabel(kind, d) {
    if (kind === "report" && d) {
        if (d.kind === "inquiry") return "문의";
        if (d.kind === "chatbot") return "카톡 제보";
    }
    return KINDS[kind] ? KINDS[kind].label : "";
}

// Firestore 문서 → 목록 한 줄. 증빙 사진·답장 메일은 싣지 않는다(처리 화면에서만 보인다).
function toItem(kind, id, d) {
    d = d || {};
    var title, sub = "";
    if (kind === "report") {
        title = d.kind === "inquiry" || d.kind === "chatbot"
            ? String(d.detail || "내용 없음").slice(0, 60)
            : (d.target_name || d.target_id || "대상 없음");
        if (d.kind === "club" || d.kind === "pickup") {
            sub = reportReasonLabel(d.reason) + (d.detail ? " · " + String(d.detail).slice(0, 60) : "");
        }
    } else {
        title = d.club_name || d.club_id || "이름 없는 팀";
        if (kind === "claim") sub = d.email_masked || "";
    }
    return {
        kind: kind, id: id, label: kindLabel(kind, d), title: title, sub: sub,
        at: millis(d[KINDS[kind].at]), wants_reply: !!d.contact, notify_failed: d.notify_failed === true
    };
}

// 오래 기다린 것부터. 접수 시각을 모르면 맨 앞(놓치지 않게).
function sortItems(items) {
    return items.slice().sort(function (a, b) { return a.at - b.at; });
}

function staleItems(items, nowMs) {
    return sortItems(items.filter(function (it) { return it.at > 0 && nowMs - it.at >= STALE_MS; }));
}

function waitedDays(it, nowMs) {
    return Math.max(0, Math.floor((nowMs - it.at) / DAY_MS));
}

function digestText(stale, nowMs) {
    var lines = ["⏰ 3일 넘게 기다리는 건이 " + stale.length + "개 있어요", ""];
    stale.slice(0, 8).forEach(function (it) {
        lines.push("· [" + it.label + "] " + it.title + " — " + waitedDays(it, nowMs) + "일째");
    });
    if (stale.length > 8) lines.push("…외 " + (stale.length - 8) + "개");
    return lines.join("\n");
}

// 신고·문의를 보낸 사람 — 처리 화면에 한 줄로 보인다.
// account: "missing"(계정이 없음) | Auth 사용자 { providerData, email }
// 카카오·네이버 로그인은 커스텀 토큰이라 providerData 가 비어 익명과 모양이 같다 → uid 앞머리로 가른다.
function senderLabel(uid, account, nickname, ownsTarget, teams) {
    if (!uid) return "";
    if (account === "missing") return "지워진 계정";
    var social = /^(kakao|naver):/.test(uid);
    if (!social && !account.email && !(account.providerData || []).length) return "로그인하지 않고 보냄";
    var who = nickname ? " (" + nickname + ")" : "";
    if (ownsTarget) return "올린 사람·관리자" + who;
    if (teams.length) return "팀 관리자" + who + " · " + teams.slice(0, 3).join(", ");
    return "가입한 사용자" + who;
}

// ── 고객센터(support.html) ──
// 보낸 사람에게 돌려주는 모양. 답장 메일 · 신고자 uid · 처리한 운영자는 싣지 않는다.
function toTicket(id, d) {
    d = d || {};
    return {
        id: id,
        kind: d.kind === "inquiry" ? "inquiry" : "report",
        target_name: d.kind === "inquiry" ? "" : String(d.target_name || ""),
        reason: d.kind === "inquiry" ? "" : String(d.reason || ""),
        detail: String(d.detail || ""),
        at: millis(d.created_at),
        status: d.status === "open" ? "open" : "resolved",
        resolution: d.status === "open" ? "" : String(d.resolution || ""),
        reply: d.status === "open" ? "" : String(d.reply || ""),
        resolved_at: d.status === "open" ? 0 : millis(d.resolved_at),
        unseen: replyUnseen(d)
    };
}

// 처리됐는데 보낸 사람이 아직 못 본 글. 봤는지는 reply_seen_at(ops-inbox.js mySupportHandler)에 남아
// 기기를 바꿔도 이어진다. 오래전에 처리한 글을 새 답처럼 알리지 않게 30일까지만 본다.
var UNSEEN_MS = 30 * 24 * 60 * 60 * 1000;
function replyUnseen(d) {
    return d.status !== "open" && !d.reply_seen_at && millis(d.resolved_at) > Date.now() - UNSEEN_MS;
}

// 로그인 없이 보낸 사람의 접수증 [{id, uid}]. 문서 id 와 그때의 익명 uid 를 둘 다 알아야
// 자기 글로 본다. 모양이 다른 값은 버리고 30장까지만 읽는다.
var RECEIPT_MAX = 30;
function cleanReceipts(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(function (r) {
        return r && typeof r.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(r.id)
            && typeof r.uid === "string" && /^[A-Za-z0-9:_-]{1,128}$/.test(r.uid);
    }).slice(-RECEIPT_MAX).map(function (r) { return { id: r.id, uid: r.uid }; });
}

// ── 답글 푸시(support-push.js) ──
// 서버가 이 주소로 직접 요청하므로 브라우저 회사의 푸시 서버만 받는다.
var PUSH_HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
var PUSH_DEVICE_MAX = 5;

function pushEndpointOk(v) {
    if (typeof v !== "string" || v.length > 1000) return false;
    var u;
    try { u = new URL(v); } catch (e) { return false; }
    return u.protocol === "https:" && !u.port && !u.username && !u.password && PUSH_HOSTS.some(function (h) {
        return u.hostname === h || u.hostname.endsWith("." + h);
    });
}

// 기기 하나 → 저장할 모양. 모양이 다르면 null.
function cleanPushDevice(d, lang) {
    if (!d || typeof d !== "object") return null;
    var l = lang === "en" ? "en" : "ko";
    if (typeof d.fcm === "string") {
        return /^[A-Za-z0-9:_-]{20,1000}$/.test(d.fcm) ? { fcm: d.fcm, lang: l } : null;
    }
    // p256dh 는 65바이트, auth 는 16바이트의 base64url
    if (!pushEndpointOk(d.endpoint) || !/^[A-Za-z0-9_-]{87}=?$/.test(String(d.p256dh)) || !/^[A-Za-z0-9_-]{22}={0,2}$/.test(String(d.auth))) return null;
    return { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, lang: l };
}

// 같은 기기가 다시 켜면 바꿔 넣고, 넘치면 오래된 것부터 뺀다.
function addPushDevice(list, device) {
    var key = device.fcm || device.endpoint;
    return (Array.isArray(list) ? list : [])
        .filter(function (x) { return (x.fcm || x.endpoint) !== key; })
        .concat([device]).slice(-PUSH_DEVICE_MAX);
}

// 잠금 화면에 뜨므로 신고 대상·내용은 싣지 않는다.
function replyPushText(lang) {
    return lang === "en"
        ? { title: "We replied to your message", body: "Open the Help center to see it." }
        : { title: "보낸 글에 답이 왔어요", body: "누르면 고객센터에서 볼 수 있어요." };
}

// ── 텔레그램 ──
// 토큰 모양: <봇 id>:<35자 안팎>. 여기서 걸러야 엉뚱한 값이 요청 경로에 실리지 않는다.
function telegramTokenOk(token) {
    return typeof token === "string" && /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token);
}

// getUpdates 결과에서 우리가 준 연결 코드로 시작한 **1:1 대화**를 찾는다.
// 봇 주소는 누구나 찾을 수 있어서, 코드 없이 온 사람을 운영자로 연결하면 안 된다.
function findLinkedChat(updates, code) {
    if (!code || !Array.isArray(updates)) return null;
    for (var i = updates.length - 1; i >= 0; i--) {
        var m = updates[i] && updates[i].message;
        if (m && m.chat && m.chat.type === "private" && m.text === "/start " + code) return m.chat.id;
    }
    return null;
}

// rows: [[{text, url}], …] → sendMessage 본문(form). parse_mode 를 안 쓰므로 사용자
// 글이 서식·링크로 해석되지 않는다. 미리보기도 끈다(서명 링크를 미리 열지 않게).
function telegramForm(chatId, text, rows) {
    var f = "chat_id=" + encodeURIComponent(String(chatId))
        + "&text=" + encodeURIComponent(String(text).slice(0, 4000))
        + "&link_preview_options=" + encodeURIComponent(JSON.stringify({ is_disabled: true }));
    if (rows && rows.length) {
        f += "&reply_markup=" + encodeURIComponent(JSON.stringify({ inline_keyboard: rows }));
    }
    return f;
}

module.exports = {
    STALE_MS: STALE_MS,
    CONTACT_KEEP_MS: CONTACT_KEEP_MS,
    KINDS: KINDS,
    KIND_ORDER: KIND_ORDER,
    REPORT_RESOLUTIONS: REPORT_RESOLUTIONS,
    reportResolution: reportResolution,
    reportReasonLabel: reportReasonLabel,
    REPLY_MAX: REPLY_MAX,
    cleanReply: cleanReply,
    senderLabel: senderLabel,
    toTicket: toTicket,
    cleanReceipts: cleanReceipts,
    PUSH_DEVICE_MAX: PUSH_DEVICE_MAX,
    cleanPushDevice: cleanPushDevice,
    addPushDevice: addPushDevice,
    replyPushText: replyPushText,
    kindLabel: kindLabel,
    toItem: toItem,
    sortItems: sortItems,
    staleItems: staleItems,
    digestText: digestText,
    telegramTokenOk: telegramTokenOk,
    findLinkedChat: findLinkedChat,
    telegramForm: telegramForm
};
