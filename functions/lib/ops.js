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
    { code: "answered", label: "답장했어요" },
    { code: "no_action", label: "조치 없음" }
];

function reportResolution(code) {
    var c = String(code == null ? "" : code);
    return REPORT_RESOLUTIONS.some(function (r) { return r.code === c; }) ? c : null;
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
    kindLabel: kindLabel,
    toItem: toItem,
    sortItems: sortItems,
    staleItems: staleItems,
    digestText: digestText,
    telegramTokenOk: telegramTokenOk,
    findLinkedChat: findLinkedChat,
    telegramForm: telegramForm
};
