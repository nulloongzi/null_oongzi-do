// pure.js — Cloud Functions의 순수 로직 추출 (Phase 2, 방법론 "티어 1.5 소규모 추출").
// firebase 의존 없음 → 루트 `node --test`(tests/functions-pure.test.js)로 에뮬레이터 없이 검증.
// index.js가 require하여 사용. 동작은 기존 인라인 구현과 동일(단, renderResultPage는
// HTML 이스케이프가 추가됨 — club_name 등 사용자 입력이 관리자 브라우저에 그대로
// 삽입되던 XSS 가능성 수정).
var crypto = require("crypto");

// HTML 특수문자 이스케이프 (웹 dom-utils escapeHtml과 동일 정책)
function escapeHtml(value) {
    return String(value == null ? "" : value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

// HMAC 토큰 생성 (승인/거절 링크 보안용)
function generateToken(secret, requestId, action) {
    return crypto
        .createHmac("sha256", secret)
        .update(requestId + action)
        .digest("hex")
        .substring(0, 16);
}

// 권한 없음 응답 (카카오 챗봇 통일 포맷)
function unauthorizedResponse() {
    return {
        version: "2.0",
        template: {
            outputs: [{
                simpleText: {
                    text: "⛔ 운영자만 쓸 수 있는 명령어예요."
                }
            }]
        }
    };
}

// 챗봇 요청에서 request_id 추출: 버튼 extra(clientExtra) 우선, utterance 마지막 토큰 폴백.
// (chatbotApprove / chatbotRejectAsk 공통 — 기존 3중 복붙을 단일 소스로)
function extractRequestId(body) {
    var clientExtra = (body && body.action && body.action.clientExtra) || {};
    var requestId = clientExtra.request_id || "";
    var source = "clientExtra";
    if (!requestId) {
        source = "utterance";
        var utterance = (body && body.userRequest && body.userRequest.utterance) || "";
        var parts = utterance.split(/\s+/);
        requestId = parts.length > 1 ? parts[parts.length - 1].trim() : "";
    }
    return { requestId: requestId, source: source };
}

// 거절확정 요청 파싱: clientExtra → action.params → contexts(reject_context) 3중 폴백.
// reason은 clientExtra.reason 우선, 없으면 utterance 전체.
function extractRejectInfo(body) {
    body = body || {};
    var clientExtra = (body.action && body.action.clientExtra) || {};
    var requestId = clientExtra.request_id || null;
    var clubName = clientExtra.club_name || null;
    var reason = clientExtra.reason ||
        (body.userRequest && body.userRequest.utterance) || "";
    var contexts = clientExtra.contexts || body.contexts || [];

    if (!requestId && body.action && body.action.params) {
        requestId = body.action.params.request_id;
        clubName = body.action.params.club_name;
    }
    if (!requestId && Array.isArray(contexts)) {
        for (var i = 0; i < contexts.length; i++) {
            if (contexts[i].name === "reject_context") {
                requestId = contexts[i].params.request_id && contexts[i].params.request_id.value;
                clubName = contexts[i].params.club_name && contexts[i].params.club_name.value;
                break;
            }
        }
    }
    var source = clientExtra.request_id ? "clientExtra" : "fallback";
    return { requestId: requestId, clubName: clubName, reason: reason, source: source };
}

// 승인/거절 결과 페이지. title/message는 이스케이프되어 삽입된다(XSS 방지).
function renderResultPage(title, message) {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>누룽지도 인증 관리</title>' +
        '<style>body{font-family:-apple-system,sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#fff8e1;}' +
        '.card{background:#fff;border-radius:20px;padding:40px;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,0.1);max-width:400px;}' +
        'h1{color:#4e342e;font-size:24px;}p{color:#666;font-size:16px;line-height:1.5;}</style></head>' +
        '<body><div class="card"><h1>' + escapeHtml(title) + '</h1><p>' + escapeHtml(message) + '</p></div></body></html>';
}

// ── 카카오 refresh token 선택 ────────────────────────────────────
// 회전된 토큰은 system/kakao_token 에 쌓이고, 시크릿은 seed 역할만 한다.
// "저장분과 seed 중 무엇을 쓸 것인가"가 이 기능의 전부이자, 틀리면 60일 뒤
// 알림이 조용히 끊기는 지점이다(2026-09-08 KOE322 장애). 그래서 I/O 를 뺀
// 판단만 여기로 꺼내 테스트로 고정한다.
//
// 규칙: 저장된 회전분이 있고 그것이 **현재 seed 에서 파생된 것**일 때만 쓴다.
// 운영자가 시크릿을 새 값으로 갈아끼우면 지문이 달라지므로 저장분을 버린다 —
// 수동 복구가 항상 자동 회전분을 이겨야 한다.
function refreshTokenFingerprint(v) {
    return crypto.createHash("sha256").update(String(v || "")).digest("hex").slice(0, 16);
}

function chooseRefreshToken(cached, seedRefresh) {
    var c = cached || {};
    var fp = refreshTokenFingerprint(seedRefresh);
    var usingStored = !!(c.refresh_token && c.refresh_token_seed_fp === fp);
    return {
        token: usingStored ? c.refresh_token : seedRefresh,
        usingStored: usingStored,
        seedFp: fp
    };
}

// ── 카카오 장소(키워드) 검색 응답 → 좌표 ──────────────────────────
// 주소 지오코딩은 '주소'만 안다. 배구 동호회의 주소칸에는 '석관중', '잠실학생체육관'
// 처럼 **장소 이름**이 들어오는 게 자연스럽고(체육관 이름으로 찾는다), 그때 주소
// 전용 지오코더는 0건을 돌려준다. 그 폴백으로 쓰는 카카오 키워드 검색의 응답 파싱.
// 좌표가 숫자로 안 오면 버린다 — NaN 이 그대로 Firestore 에 박히면 지도에서 사라진다.
function pickKakaoPlace(json) {
    var docs = json && json.documents;
    if (!docs || !docs.length) return null;
    var d = docs[0];
    var lat = parseFloat(d.y);
    var lng = parseFloat(d.x);
    if (!isFinite(lat) || !isFinite(lng)) return null;
    return {
        lat: lat,
        lng: lng,
        roadAddress: d.road_address_name || d.address_name || null,
        placeName: d.place_name || null
    };
}

// ── 팀 소유권 클레임(과거 구글시트 접수 메일 ↔ 가입자 매핑) ─────────
// 초기 51개 팀은 구글시트로 접수했고, 그때 받은 담당자 메일이 있다. 나중에
// 같은 메일로 가입한 사람이 있으면 그 팀의 소유자로 이어주려는 것.
//
// 매칭은 공백 제거 + 소문자화만 한다. gmail 의 점·+별칭까지 같은 사서함으로
// 접어주면 매칭률은 오르지만, 도메인마다 규칙이 달라 남의 팀에 붙을 위험이
// 생긴다. 어차피 운영자가 승인하는 구조라 **덜 잡히는 쪽**을 택한다.
function normalizeEmail(v) {
    var s = String(v == null ? "" : v).trim().toLowerCase();
    // 형식이 아니면 빈 문자열 — 시트에 '없음', '-' 같은 값이 섞여 들어온다.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "";
    return s;
}

// 알림·승인 화면에 쓸 가림 표기. 운영자는 원본 시트를 갖고 있으므로 앞 몇 자로
// 충분히 대조되고, 카톡/로그에 주소 전문이 남지 않는다.
function maskEmail(v) {
    var s = normalizeEmail(v);
    if (!s) return "";
    var at = s.indexOf("@");
    var local = s.slice(0, at), domain = s.slice(at);
    var keep = local.length <= 2 ? 1 : Math.min(3, local.length - 1);
    return local.slice(0, keep) + "***" + domain;
}

// 이 팀을 지금 이 사람에게 넘겨도 되나. 지금 관리자가 있는 팀은 절대 건드리지
// 않는다 — 메일이 맞다고 남의 팀을 빼앗을 수는 없다(시트의 메일이 낡았거나
// 담당자가 바뀌었을 수 있다). 그런 건 운영자가 손으로 옮긴다.
//
// "관리자가 있다"는 clubAdminUids 로 본다. registered_by 만 보면, 마지막 관리자가
// 빠져 admins: [] 가 된 팀(아무도 못 고친다)도 '주인 있음'으로 막혀 영영 갇힌다.
function claimBlockReason(club) {
    if (!club) return "not_found";
    if (clubAdminUids(club).length > 0) return "already_owned";
    return null;
}

// 클레임 요청 문서 id 를 (팀, 사람)으로 고정한다.
//
// 예전에는 add() 로 자동 id 를 썼고, 중복은 "pending 이 있나" 조회로만 막았다.
// 읽고 나서 쓰는 사이에 같은 사람의 두 번째 호출이 끼어들면 둘 다 "없다"를 보고
// 각자 문서를 만든다 — 실제로 로그인 한 번에 claimMyClubs 가 같은 초에 두 번
// 불린 기록이 있다(2026-09-16). id 를 고정하면 Firestore 가 같은 문서로 모아
// 주므로 겹쳐 불려도 문서는 하나다.
//
// uid 는 영숫자라 구분자 "__" 가 팀 id 쪽 밑줄과 섞여도 갈라지지 않는다.
function claimRequestId(clubId, uid) {
    var c = String(clubId == null ? "" : clubId).trim();
    var u = String(uid == null ? "" : uid).trim();
    if (!c || !u) return "";
    // Firestore 문서 id 제약: "/" 불가, "." ".." 불가, "__...__" 불가.
    if (c.indexOf("/") !== -1 || u.indexOf("/") !== -1) return "";
    return c + "__" + u;
}

// 이미 문서가 있을 때 새 요청을 만들지 말지.
//
// 거절은 운영자가 내린 판단이다. 예전 코드는 pending 만 막아서, 거절당한
// 사람이 로그인할 때마다 요청이 새로 생겼다 — 운영자 목록에 같은 건이 무한히
// 다시 올라온다는 뜻이다. 거절도 막는다. 잘못 거절한 경우는 '관리자 신청'
// (사진 증빙)이라는 다른 통로가 이미 있으므로 사람이 갇히지는 않는다.
function claimReuseReason(existing) {
    if (!existing) return null;
    var status = String(existing.status == null ? "" : existing.status).trim();
    if (status === "pending") return "already_requested";
    if (status === "rejected") return "already_rejected";
    if (status === "approved") return "already_yours";
    return null;
}

// ── 딥링크 URL ──────────────────────────────────────────────────
// 카카오 알림의 '자세히 보기'는 지금까지 사이트 첫 화면으로만 갔다. 신고를 받고
// 눌러도 "어느 팀이었지"부터 다시 찾아야 했다는 뜻이다 — 알림에 대상 이름이
// 적혀 있는데도.
//
// 착지 처리는 이미 양쪽에 다 있다(웹 js/app.js 의 ?club=/?spot=, 앱
// deep_link_service.dart). 링크를 안 만들어 주고 있었을 뿐이라 여기서 붙인다.
//
// 픽업의 쿼리 키는 'spot' 인데 reports.kind 는 'pickup' 이다. 이 어긋남을
// 호출부마다 기억하게 두면 언젠가 틀린다 — 여기서 한 번만 옮긴다.
var SITE_ORIGIN = "https://do.nulloongzi.com";

var DEEP_LINK_PARAM = {
    club: "club",
    pickup: "spot",
    spot: "spot"
};

function deepLinkUrl(kind, id) {
    var key = DEEP_LINK_PARAM[String(kind || "")];
    var value = String(id == null ? "" : id).trim();
    // 대상이 없으면 첫 화면으로. 빈 ?club= 를 달면 착지 쪽이 헛돈다.
    if (!key || !value) return SITE_ORIGIN;
    return SITE_ORIGIN + "/?" + key + "=" + encodeURIComponent(value);
}

// 카카오 template_object 의 link 는 web/mobile 두 벌을 같은 값으로 요구한다.
function kakaoLink(kind, id) {
    var url = deepLinkUrl(kind, id);
    return { web_url: url, mobile_web_url: url };
}

// ── 팀 관리자 ────────────────────────────────────────────────────
// 팀 하나를 여러 사람이 관리한다. 동호회 운영은 대개 한 사람이 하지 않고,
// 담당자가 바뀌어도 팀 정보가 방치되지 않아야 한다.
//
// 정원 3명은 운영자가 정한 값이다. 최초 등록자도 이 3명 안에 든다 —
// "등록자 1 + 관리자 3" 보다 "관리자 3명"이 설명하기 쉽다.
var MAX_CLUB_ADMINS = 3;

// 이 팀을 관리할 수 있는 uid 목록.
//
// admins 배열이 정본이지만, 그 필드가 생기기 전에 만들어진 문서에는 없다.
// 그때(필드가 없거나 배열이 아닐 때)만 registered_by 한 사람을 관리자로 본다 —
// 마이그레이션을 안 돌려도 기존 소유자가 권한을 잃지 않는다.
//
// 배열이 있으면 비어 있어도 그게 답이다: `admins: []` 는 "관리자 없음"이다.
// 마지막 관리자가 스스로 빠진 팀이 registered_by 로 되살아나면, 떠난 사람이
// 수정 권한을 도로 쥔다. (firestore.rules 의 clubAdmins() 도 같은 규칙이다.
// 두 곳이 어긋나면 화면엔 버튼이 보이는데 저장은 거부되는 꼴이 된다.)
function clubAdminUids(club) {
    var c = club || {};
    var out = [];
    if (!Array.isArray(c.admins)) {
        var owner = c.registered_by == null ? "" : String(c.registered_by).trim();
        if (owner) out.push(owner);
        return out;
    }
    for (var i = 0; i < c.admins.length; i++) {
        var s = String(c.admins[i] == null ? "" : c.admins[i]).trim();
        if (s && out.indexOf(s) === -1) out.push(s);
    }
    return out;
}

function canManageClub(club, uid) {
    var u = String(uid == null ? "" : uid).trim();
    if (!u) return false;
    return clubAdminUids(club).indexOf(u) !== -1;
}

// 지금 이 사람을 관리자로 받아도 되나. 막는 이유를 문자열로 돌려준다.
function adminRequestBlockReason(club, uid) {
    if (!club) return "not_found";
    var u = String(uid == null ? "" : uid).trim();
    if (!u) return "no_uid";
    var admins = clubAdminUids(club);
    if (admins.indexOf(u) !== -1) return "already_admin";
    if (admins.length >= MAX_CLUB_ADMINS) return "full";
    return null;
}

// 승인 시점에 다시 계산한다. 신청이 접수된 뒤 정원이 찼을 수 있다.
function addClubAdmin(club, uid) {
    var blocked = adminRequestBlockReason(club, uid);
    if (blocked) return { admins: clubAdminUids(club), added: false, reason: blocked };
    return {
        admins: clubAdminUids(club).concat([String(uid).trim()]),
        added: true,
        reason: null
    };
}

// 스스로 빠지기. 마지막 한 명이 나가면 팀은 관리자 없는 상태로 돌아간다 —
// 그래야 팀을 떠난 사람이 수정 권한을 쥔 채 남지 않고, 다음 사람이 신청할 수
// 있다. 막아두면 "그만뒀는데 못 빠지는" 쪽이 되어 더 나쁘다.
function removeClubAdmin(club, uid) {
    var u = String(uid == null ? "" : uid).trim();
    var admins = clubAdminUids(club);
    var at = admins.indexOf(u);
    if (at === -1) return { admins: admins, removed: false, reason: "not_admin" };
    var next = admins.slice(0, at).concat(admins.slice(at + 1));
    return { admins: next, removed: true, reason: null };
}

// 회원 탈퇴(deleteMyAccount) 때 팀 문서에서 이 사람을 빼는 패치. 팀 정보는 다른 사람도 쓰는
// 공개 정보라 남기고, 관리자 명단(admins)과 등록자(registered_by)에서만 빠진다.
// 반환: { admins?: [...], unsetRegisteredBy: bool } — 바꿀 게 없으면 null.
//   · admins 배열이 있으면 거기서 뺀다(없던 사람이면 그대로).
//   · admins 배열이 없고 registered_by 가 이 사람이면, 지금 관리자는 이 사람뿐이라
//     admins 를 [] 로 못박는다 — registered_by 만 지우면 '관리자 없음' 판정이 흔들리지 않게.
//   · registered_by 가 이 사람이면 지운다(내부 고유 ID 도 삭제 대상, data-deletion.html).
function accountDeletionClubPatch(club, uid) {
    var u = String(uid == null ? "" : uid).trim();
    if (!u) return null;
    var c = club || {};
    var patch = { unsetRegisteredBy: false };
    var changed = false;
    if (Array.isArray(c.admins)) {
        var r = removeClubAdmin(c, u);
        if (r.removed) { patch.admins = r.admins; changed = true; }
    } else if (String(c.registered_by == null ? "" : c.registered_by).trim() === u) {
        patch.admins = [];
        changed = true;
    }
    if (String(c.registered_by == null ? "" : c.registered_by).trim() === u) {
        patch.unsetRegisteredBy = true;
        changed = true;
    }
    return changed ? patch : null;
}

// 운영자가 관리자 신청을 손으로 거절할 때 고르는 사유. 챗봇 '관리자관리'의 거절 버튼과
// 알림의 거절 링크(review.html)가 같은 목록을 쓴다. label 은 운영자가 보는 짧은 말,
// 신청자가 보는 문장은 웹 i18n ad_reason_* · 앱 strings.dart 같은 키가 따로 갖는다.
var ADMIN_MANUAL_REJECT_REASONS = [
    { code: "photo_unclear", label: "사진으로 확인 안 됨" },
    { code: "photo_unrelated", label: "관련 없는 사진" },
    { code: "duplicate", label: "중복 신청" },
    { code: "other", label: "기타" }
];

// 관리자 신청에 서버가 남길 수 있는 거절 사유 — 서버가 스스로 닫을 때(full ·
// already_admin · not_found · duplicate) + 운영자가 고른 것. 화면이 이 코드를 문구로
// 바꾼다(웹 i18n ad_reason_* · 앱 같은 키). 목록 밖의 이유(오류 등)로는 거절을 쓰지
// 않는다 — 신청을 pending 으로 두고 운영자가 다시 누르게 한다.
var ADMIN_REJECT_REASONS = ["full", "already_admin", "not_found", "duplicate"]
    .concat(ADMIN_MANUAL_REJECT_REASONS.map(function (r) { return r.code; })
        .filter(function (c) { return c !== "duplicate"; }));

function adminRejectReason(reason) {
    var r = String(reason == null ? "" : reason);
    return ADMIN_REJECT_REASONS.indexOf(r) !== -1 ? r : null;
}

// 운영자가 고를 수 있는 사유인가(챗봇·링크에서 들어온 값 검사). 아니면 null.
function adminManualRejectReason(reason) {
    var r = String(reason == null ? "" : reason);
    for (var i = 0; i < ADMIN_MANUAL_REJECT_REASONS.length; i++) {
        if (ADMIN_MANUAL_REJECT_REASONS[i].code === r) return r;
    }
    return null;
}

// 팀 인증 거절 사유 — 예전부터 글자 그대로 reject_reason 에 들어가고 화면도 그대로
// 보여 준다(코드 아님). 챗봇 '인증관리'와 알림 링크가 같은 목록을 쓴다.
var VERIFY_REJECT_REASONS = ["사진 불분명", "관련 없는 사진", "내용 부족", "중복 신청", "기타 부적합"];

function verifyRejectReason(reason) {
    var r = String(reason == null ? "" : reason);
    return VERIFY_REJECT_REASONS.indexOf(r) !== -1 ? r : null;
}

// ── 알림에서 바로 심사 (do.nulloongzi.com/review.html) ──────────────
// 운영자에게 가는 카카오 알림에 ✅승인 / ❌거절 버튼을 단다. 버튼은 우리 사이트의
// 확인 페이지로 가고(카카오 메시지 링크는 등록된 도메인만 열린다), 페이지가 이 서명을
// 들고 서버(reviewRequest)를 부른다. 서명은 (종류, 요청 id) 에 묶여 있어 다른 요청에
// 못 쓰고, 요청이 처리되고 나면 할 일이 없다. 링크를 연다고 바로 처리되지 않는다 —
// 페이지에서 한 번 더 눌러야 한다(미리보기·실수 방지).
var REVIEW_KINDS = ["verify", "admin", "claim", "report"];

function reviewToken(secret, kind, id) {
    return crypto
        .createHmac("sha256", String(secret || ""))
        .update("review|" + kind + "|" + id)
        .digest("hex")
        .substring(0, 32);
}

function reviewTokenOk(secret, kind, id, token) {
    if (!secret) return false;
    if (REVIEW_KINDS.indexOf(kind) === -1) return false;
    if (typeof id !== "string" || !id || id.length > 200 || id.indexOf("/") !== -1) return false;
    if (typeof token !== "string" || !/^[0-9a-f]{32}$/.test(token)) return false;
    var want = Buffer.from(reviewToken(secret, kind, id));
    var got = Buffer.from(token);
    return want.length === got.length && crypto.timingSafeEqual(want, got);
}

function reviewUrl(kind, id, token, action) {
    return SITE_ORIGIN + "/review.html?k=" + encodeURIComponent(kind)
        + "&id=" + encodeURIComponent(id) + "&t=" + encodeURIComponent(token)
        + (action ? "&a=" + encodeURIComponent(action) : "");
}

// 카카오 텍스트 템플릿의 buttons(최대 2개). 서명이 없으면 버튼 없이 보낸다.
function reviewButtons(secret, kind, id) {
    if (!secret || !id || REVIEW_KINDS.indexOf(kind) === -1) return null;
    var token = reviewToken(secret, kind, String(id));
    function btn(title, action) {
        var url = reviewUrl(kind, String(id), token, action);
        return { title: title, link: { web_url: url, mobile_web_url: url } };
    }
    return [btn("✅ 승인", "approve"), btn("❌ 거절", "reject")];
}

function requestMillis(d) {
    var t = d && d.requested_at;
    if (t && typeof t.toMillis === "function") return t.toMillis();
    if (t instanceof Date) return t.getTime();
    return 0;
}

// 새 관리자 신청을 운영자에게 올리기 전에 거를 이유.
//   · already_admin — 이미 이 팀 관리자다.
//   · duplicate     — 같은 사람이 같은 팀에 **먼저** 낸 pending 신청이 있다.
// "먼저"를 (신청 시각, 문서 id) 순으로 정하는 이유: 두 신청이 거의 동시에 들어오면
// 두 트리거가 서로를 pending 으로 보고 둘 다 스스로를 거절할 수 있다. 순서를
// 정해 두면 둘 중 나중 것만 닫힌다.
// others 는 { id, data } 목록(같은 사람이 낸 신청들). club 은 팀 문서(없으면 null).
function adminRequestSkipReason(mine, myId, others, club) {
    var me = mine || {};
    var uid = String(me.requested_by == null ? "" : me.requested_by).trim();
    if (!uid) return null;
    if (club && canManageClub(club, uid)) return "already_admin";
    var myMs = requestMillis(me);
    var list = Array.isArray(others) ? others : [];
    for (var i = 0; i < list.length; i++) {
        var o = list[i] || {};
        var od = o.data || {};
        if (String(o.id) === String(myId)) continue;
        if (String(od.club_id) !== String(me.club_id)) continue;
        if (String(od.requested_by) !== uid) continue;
        if (od.status !== "pending") continue;
        var oMs = requestMillis(od);
        if (oMs < myMs || (oMs === myMs && String(o.id) < String(myId))) return "duplicate";
    }
    return null;
}

// 관리자 신청 사진(다운로드 URL) → Storage 객체 경로. 심사가 끝나면 지운다 —
// 단톡방 캡처처럼 남의 이름이 찍힌 사진이라 결정 뒤엔 남겨 둘 이유가 없다.
//
// 지우는 함수라 받아들이는 모양을 좁힌다: firebasestorage 다운로드 URL 이고,
// 경로가 admin_request_photos/{uid}/{파일} 한 겹이어야 한다(uid 를 주면 그 사람
// 폴더만). 인증 사진(verification_photos)이나 다른 경로는 null — 건드리지 않는다.
var FIREBASE_DL_RE = /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/([^/?#]+)\/o\/([^?#]+)(?:[?#].*)?$/;

function adminRequestPhotoPath(url, uid) {
    var m = FIREBASE_DL_RE.exec(String(url == null ? "" : url).trim());
    if (!m) return null;
    var objectPath;
    try {
        objectPath = decodeURIComponent(m[2]);
    } catch (e) {
        return null;
    }
    var parts = objectPath.split("/");
    if (parts.length !== 3 || parts[0] !== "admin_request_photos") return null;
    if (!parts[1] || !parts[2] || parts[1] === "." || parts[1] === ".." || parts[2] === "." || parts[2] === "..") return null;
    if (uid != null && String(uid).trim() && parts[1] !== String(uid).trim()) return null;
    var bucket;
    try {
        bucket = decodeURIComponent(m[1]);
    } catch (e2) {
        return null;
    }
    return { bucket: bucket, path: objectPath };
}

// 운영자 소유자 재할당. registered_by 만 바꾸면 admins 배열이 있는 팀에서는
// 기존 관리자가 권한을 그대로 쥔다(규칙은 admins 를 먼저 본다). 그래서 명단도
// 새 소유자 한 명으로 바꾼다 — 이게 문제 있는 관리자를 확실히 빼는 길이다.
// 다른 관리자를 다시 넣고 싶으면 새 소유자가 관리자 신청 승인 흐름을 다시 탄다.
function reassignOwnerUpdate(uid) {
    var u = String(uid == null ? "" : uid).trim();
    if (!u) return null;
    return { registered_by: u, admins: [u] };
}

// ── 위치 공개 수준 ───────────────────────────────────────────────
// 팀은 대개 학교·구민 체육관을 빌려 쓴다. 장소와 시간표를 함께 공개하면
// "그 체육관 그 시간에 누가 쓰는지"가 누구에게나 보인다 — 대관에서 밀린
// 사람이 그걸 보고 찾아가 민원을 넣은 일이 실제로 있었다(2026-09, 교사 동호회).
//
// 그래서 팀이 공개 수준을 고른다. 'area' 를 고르면 **화면에서만 흐리는 게
// 아니라 애초에 정확한 좌표를 저장하지 않는다.** clubs 는 allow read: if true
// 라서, 정확한 값을 두고 UI 에서만 가리면 Firestore 를 직접 읽어 그대로 꺼낸다.
//
// 격자 0.005° ≈ 위도 550m · 경도 440m(위도 37° 기준). 동네를 찾는 데는 충분하고
// 건물 한 채를 짚기에는 모자란 크기를 노렸다.
var AREA_GRID_DIVISOR = 200; // 1/0.005

// 저장용 좌표. 규칙(firestore.rules)이 **같은 식**으로 검증하므로 식을 바꾸면
// 양쪽을 함께 바꿔야 한다 — 부동소수 결과가 비트 단위로 같아야 통과한다.
function roundToAreaGrid(v) {
    var n = Number(v);
    if (!isFinite(n)) return null;
    return Math.round(n * AREA_GRID_DIVISOR) / AREA_GRID_DIVISOR;
}

function isAreaGridAligned(v) {
    var n = Number(v);
    if (!isFinite(n)) return false;
    return roundToAreaGrid(n) === n;
}

// 주소에서 시군구까지만 남긴다. 체육관 이름이 진짜 위험한 부분이라 통째로 버린다.
//   "서울 성북구 화랑로13길 144"                    → "서울 성북구"
//   "경기도 성남시 분당구 양현로 262"               → "경기도 성남시 분당구"
//   "구리 여자중학교 체육관(경기도 구리시 벌말로 168)" → "경기도 구리시"
//
// 앞에서부터 자르지 않고 **행정구역 토큰을 찾아서** 시작한다. 실제 입력은
// "체육관 이름 + (주소)" 처럼 장소 이름이 앞에 오는 경우가 많아, 첫 토큰을
// 그대로 쓰면 엉뚱한 말("구리 여자중학교" 의 '구리')이 라벨이 된다.
//
// 못 찾으면 빈 문자열이다 — "하남종합운동장국민체육센터" 처럼 주소가 아예 없는
// 입력도 흔하다. 그때는 호출부가 좌표를 역지오코딩해 라벨을 만든다.
var SIDO_PREFIX = /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|충청|전라|경상)/;

function areaLabel(address) {
    var raw = String(address == null ? "" : address)
        .replace(/[()[\]]/g, " ")
        .trim().replace(/\s+/g, " ");
    if (!raw) return "";
    var parts = raw.split(" ");
    var start = -1;
    for (var i = 0; i < parts.length; i++) {
        if (SIDO_PREFIX.test(parts[i])) { start = i; break; }
    }
    if (start === -1) return "";
    var out = [parts[start]];
    for (var j = start + 1; j < parts.length && out.length < 3; j++) {
        if (!/[시군구]$/.test(parts[j])) break;
        out.push(parts[j]);
    }
    return out.join(" ");
}

// 'exact' 가 기본이다. 필드가 없는 기존 문서는 지금까지처럼 정확히 보인다 —
// 조용히 뭉개면 팀이 모르는 사이에 지도에서 옮겨진 것처럼 보인다.
function locationPrecision(club) {
    var v = club && club.location_precision;
    return v === "area" ? "area" : "exact";
}

function isAreaOnly(club) {
    return locationPrecision(club) === "area";
}

// ── 장소 검색 질의 변형 ──────────────────────────────────────────
// 주소 검색이 0건이면 카카오 키워드(장소) 검색으로 넘어간다. 그런데 지금까지는
// 입력 문자열을 **통째로 한 번만** 던지고, 0건이면 그대로 포기했다.
//
// 사람이 쓰는 표기는 "광남초등학교 체육관", "오산 죽미 다목적 체육관" 처럼
// 시설 종류가 뒤에 붙는다. 카카오에 '광남초등학교' 라는 장소는 있어도
// '광남초등학교 체육관' 이라는 이름의 장소는 없을 수 있고, 그러면 실패한다 —
// 사용자는 지도에서 핀을 직접 찍어야 한다.
//
// 그래서 좁은 질의부터 넓은 질의까지 차례로 시도한다.
//   "광남초등학교 체육관" → 원문 → 붙여쓰기 → 시설어 제거
// 붙여쓰기 변형을 넣는 이유는 POI 이름이 띄어쓰기 없이 등록된 경우가 많아서다.
//
// 뒤에서 떼는 말은 **정해진 목록**으로만 한정한다. 아무 토큰이나 떼면
// "서울 강남구 삼성로135길 42" 에서 번지가 날아가 엉뚱한 곳을 찍는다.
var FACILITY_TAIL = [
    "국민체육센터", "다목적체육관", "실내체육관", "체육센터", "체육관",
    "다목적", "실내", "강당", "경기장", "운동장", "코트", "센터", "관"
];

function placeQueryVariants(raw) {
    var base = String(raw == null ? "" : raw).trim().replace(/\s+/g, " ");
    if (!base) return [];

    var out = [];
    function push(v) {
        var t = String(v || "").trim().replace(/\s+/g, " ");
        if (t && out.indexOf(t) === -1) out.push(t);
    }

    push(base);
    push(base.replace(/\s+/g, ""));

    // 뒤쪽 시설어를 떼어 낸 형태. 토큰이 하나만 남을 때까지만.
    var parts = base.split(" ");
    var changed = false;
    while (parts.length > 1) {
        var last = parts[parts.length - 1];
        if (FACILITY_TAIL.indexOf(last) === -1) break;
        parts.pop();
        changed = true;
    }
    if (changed) {
        push(parts.join(" "));
        push(parts.join(""));
    }

    // 질의 한 번이 곧 API 호출 한 번이다. 넓게 퍼뜨리기보다 네 번에서 끊는다.
    return out.slice(0, 4);
}

// ── 챗봇 스킬 호출 검증 ───────────────────────────────────────────
// 스킬 URL 은 invoker: "public" 이다. 카카오 서버가 불러야 하니 어쩔 수 없는데,
// 지금까지는 본문에 실린 user.id 만 봤다. 그러면 운영자의 카카오 user id 를 아는
// 사람이 주소만 알면 팀 삭제·관리자 승인·소유권 이전까지 할 수 있다 —
// 그 id 는 카카오가 정하는 값이라 새어도 사장이 바꿀 수가 없다.
//
// 그래서 카카오 콘솔이 붙여 보내는 공유 비밀을 **먼저** 본다.
function skillKeyOk(provided, expected) {
    var want = String(expected == null ? "" : expected).trim();
    if (!want) return false;
    var got = String(provided == null ? "" : provided).trim();
    // 길이로 먼저 빠지면 길이가 새지만, 비밀 자체보다 훨씬 덜 민감하다.
    if (got.length !== want.length) return false;
    var diff = 0;
    for (var i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
    return diff === 0;
}

// 키를 **여러 개** 받는다. 하나만 두면 값을 바꾸는 순간 콘솔과 서버 중 어느 쪽을
// 먼저 고쳐도 그 사이 챗봇이 죽는다. 목록이면 회전이 끊김 없이 된다:
//   새 키 추가 → 콘솔 헤더 교체 → 옛 키 제거
//
// 목록이 비어 있으면 '아직 설정 안 함'이고 통과시킨다. 설정 전에 배포해도
// 챗봇이 죽지 않아야 이행이 가능하다(호출부가 경고를 남긴다).
function skillKeyMatches(provided, keys) {
    var list = Array.isArray(keys) ? keys : [];
    var usable = [];
    for (var i = 0; i < list.length; i++) {
        var k = String(list[i] == null ? "" : list[i]).trim();
        if (k) usable.push(k);
    }
    if (!usable.length) return { configured: false, ok: true };
    for (var j = 0; j < usable.length; j++) {
        if (skillKeyOk(provided, usable[j])) return { configured: true, ok: true };
    }
    return { configured: true, ok: false };
}

// ── 신고 종류 라벨 ───────────────────────────────────────────────
// 'chatbot' 은 카톡 채널로 들어온 제보다. 앱 신고와 한 목록에 섞이는데,
// 모르는 값을 전부 '동호회' 로 보여주면 대상이 특정되지 않은 글을 보고
// 운영자가 어느 팀인지 찾아 헤맨다.
var REPORT_KIND_LABEL = { club: "동호회", pickup: "픽업", chatbot: "카톡 제보", inquiry: "문의" };
// 신고 대상 문서의 컬렉션. 신고의 kind 는 규칙이 'club'|'pickup' 로 묶는다.
var REPORT_KIND_COLLECTION = { club: "clubs", pickup: "pickup_games" };

function reportTargetCollection(kind) {
    var k = String(kind == null ? "" : kind);
    return Object.prototype.hasOwnProperty.call(REPORT_KIND_COLLECTION, k) ? REPORT_KIND_COLLECTION[k] : null;
}

function reportKindLabel(kind) {
    return REPORT_KIND_LABEL[String(kind == null ? "" : kind)] || "동호회";
}

// ── 공개 제보 파싱 ───────────────────────────────────────────────
// "제보 GVT 주소가 바뀌었어요" → "GVT 주소가 바뀌었어요"
// 오픈빌더가 발화 전체를 넘겨주므로 앞의 키워드만 떼고 나머지를 내용으로 본다.
// 되묻는 단계를 두지 않는 이유: 카톡 스킬은 5초 제한이 있고, 왕복이 늘수록
// 제보를 하다 마는 사람이 늘어난다. 한 번에 받는 쪽이 실제로 접수된다.
var PUBLIC_REPORT_PREFIX = /^(제보하기|제보|정보수정|정보 수정|수정요청|수정 요청|오류신고|오류 신고)\s*/;
var PUBLIC_REPORT_MAX = 500;
function parsePublicReport(utterance) {
    var raw = String(utterance == null ? "" : utterance).replace(/\s+/g, " ").trim();
    if (!raw) return { ok: false, reason: "empty", text: "" };
    var body = raw.replace(PUBLIC_REPORT_PREFIX, "").trim();
    // 키워드만 보냈다 — 안내를 돌려줘야지 빈 제보를 접수하면 안 된다.
    if (!body) return { ok: false, reason: "no_body", text: "" };
    if (body.length < 2) return { ok: false, reason: "too_short", text: body };
    return { ok: true, reason: null, text: body.slice(0, PUBLIC_REPORT_MAX) };
}

// ── 인스타 릴스 커버 추출 (insta-cover.js) ──
// 2025-11-03 Meta 가 oEmbed 응답에서 thumbnail_url 을 뺐다. Meta 가 권한 대안은
// "게시물 HTML 메타데이터에서 직접" — 익명 fetch 용으로 만들어진 /embed/ 페이지에서
// 미디어 <img> 를, 없으면 og:image / 인라인 JSON 의 display_url 을 본다.
// 결과는 반드시 isInstaCdnUrl 로 걸러서 쓴다 (이 URL 로 이미지를 다시 fetch 하므로 SSRF 가드).

function decodeHtmlAttr(v) {
    return String(v)
        .replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'")
        .replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function extractInstaPoster(html) {
    if (typeof html !== "string" || !html) return null;
    var m;
    // 1) /embed/ 페이지의 미디어 이미지. 속성 순서가 바뀌어도 잡히게 두 방향.
    m = html.match(/<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]*\ssrc="([^"]+)"/i)
        || html.match(/<img[^>]*\ssrc="([^"]+)"[^>]*class="[^"]*EmbeddedMediaImage[^"]*"/i);
    if (m) return decodeHtmlAttr(m[1]);
    // 2) og:image (permalink 페이지 / 일부 embed 변형)
    m = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/i)
        || html.match(/<meta[^>]+content="([^"]+)"[^>]+property="og:image"/i);
    if (m) return decodeHtmlAttr(m[1]);
    // 3) 인라인 JSON: "display_url":"https:\/\/..." (역슬래시·유니코드 이스케이프는 JSON 파서에 맡긴다)
    m = html.match(/"(?:display_url|thumbnail_src)"\s*:\s*"((?:\\.|[^"\\])+)"/);
    if (m) {
        try { return JSON.parse("\"" + m[1] + "\""); } catch (e) { return null; }
    }
    return null;
}

// 커버 이미지를 받아올 호스트 화이트리스트: 인스타/메타 CDN 만.
function isInstaCdnUrl(u) {
    if (typeof u !== "string") return false;
    return /^https:\/\/[a-z0-9.-]+\.(?:cdninstagram\.com|fbcdn\.net|instagram\.com)\/[^\s"'<>]+$/i.test(u);
}

// insta_reel_covers 값이 "우리 Storage 캐시" 인가. 예전 oEmbed 시절 값(인스타 CDN, 서명 만료)은
// false → 다시 캐싱 대상. Cloud Function 의 무한 루프 가드는 이 판정으로 끝난다(캐시 URL 이면 pending 아님).
function isCachedCoverUrl(u) {
    return typeof u === "string" &&
        /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/[^/]+\/o\/reel_covers%2F[^?]+\?alt=media&token=/.test(u);
}

// 릴스/게시물 URL → shortcode. 클라이언트 insta-embed.js 의 reelCodeFromUrl 과 같은 규칙.
function instaReelCode(u) {
    if (typeof u !== "string") return null;
    var m = u.match(/^https:\/\/(?:www\.)?instagram\.com\/(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
}

// ── 급구 · 회원 모집 ──────────────────────────────────────────────
// 급구는 운동 **한 번**에 묶인다. 고른 운동이 끝나면(urgent_until) 저절로 내려가고,
// 7일 안의 운동만 고를 수 있다. 켜기는 postUrgent(callable) 하나로만 — 문구 검사와
// 기록(urgent_log)을 서버가 쥔다. 끄기는 클라이언트도 직접 한다.
// 회원 모집(is_recruiting)은 따로 있는 평범한 표시다. 팀 관리자가 직접 켜고 끄고,
// 팀 정보를 60일 동안 안 고치면 매시간 도는 정리(sweepClubFlags)가 끈다.
//
// 문구 검사 정규식은 웹 js/urgent.js · 앱과 **같아야** 한다 — 어긋나면 화면은
// 통과시켰는데 서버가 거절한다.
var URGENT_MSG_MAX = 60;                       // 코드 포인트 기준(이모지 1개 = 1)
var URGENT_MIN_LEAD_MS = 5 * 60 * 1000;        // 끝나기 5분도 안 남은 운동은 못 고른다
var URGENT_MAX_AHEAD_MS = 8 * 24 * 3600 * 1000; // 화면은 7일, 서버는 하루 여유(시간대·끝 시각)
var URGENT_MIGRATE_MS = 7 * 24 * 3600 * 1000;  // urgent_until 없는 예전 급구에 줄 기한
var RECRUIT_STALE_MS = 60 * 24 * 3600 * 1000;
var URGENT_LINK_RE = /(https?:\/\/|www\.|open\.kakao|[a-z0-9-]+\.(com|net|org|kr|co|io|me|ly|gl|link|app|page)\b)/i;
var URGENT_PHONE_RE = /(01[016789]|0\d{1,2})[-.\s]?\d{3,4}[-.\s]?\d{4}/;

// Firestore Timestamp · Date · ms 숫자 → ms. 그 밖(문자열·null·이상한 값)은 null.
function toMillis(v) {
    if (v == null) return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    if (v instanceof Date) { var t = v.getTime(); return isFinite(t) ? t : null; }
    if (typeof v.toMillis === "function") {
        var ms = v.toMillis();
        return typeof ms === "number" && isFinite(ms) ? ms : null;
    }
    if (typeof v.seconds === "number") return v.seconds * 1000 + Math.floor((v.nanoseconds || 0) / 1e6);
    return null;
}

// 급구 문구 문제. 없으면 null. 링크·전화번호를 막는 이유: 연락은 팀 연락처로 받는다 —
// 지도 맨 위에 크게 뜨는 자리라 광고·개인번호가 실리면 곤란하다.
function urgentMsgProblem(msg) {
    var s = typeof msg === "string" ? msg.trim() : "";
    if (!s) return "msg_empty";
    if (Array.from(s).length > URGENT_MSG_MAX) return "msg_too_long";
    if (URGENT_LINK_RE.test(s)) return "msg_link";
    if (URGENT_PHONE_RE.test(s)) return "msg_phone";
    return null;
}

// postUrgent 가 막는 이유(로그인·입력 형식·팀 없음은 index.js 가 먼저 거른다).
// 순서가 곧 화면에 뜨는 이유다 — 권한 → 팀 상태 → 시간 → 문구.
function postUrgentBlockReason(p) {
    var club = p.club || {};
    var now = p.nowMs;
    if (!p.isOperator && !canManageClub(club, p.uid)) return "not_manager";
    if (club.is_verified !== true) return "unverified";
    var blocked = toMillis(club.urgent_blocked_until);
    if (blocked != null && blocked > now) return "blocked";
    if (!(p.untilMs > now + URGENT_MIN_LEAD_MS)) return "past";
    if (p.untilMs > now + URGENT_MAX_AHEAD_MS) return "too_far";
    return urgentMsgProblem(p.msg);
}

// 급구가 지금 떠 있나. 웹 window.isUrgentActive · 앱과 같은 판정.
// urgent_until 이 없는 예전 급구는 떠 있는 걸로 본다(정리가 기한을 붙인다).
function isUrgentActive(club, nowMs) {
    if (!club || club.is_urgent !== true) return false;
    if (typeof club.urgent_msg !== "string" || !club.urgent_msg.trim()) return false;
    if (club.urgent_until == null) return true;
    var until = toMillis(club.urgent_until);
    return until != null && until > nowMs;
}

// 매시간 정리가 is_urgent == true 인 팀에 할 일.
//   expire     — 고른 운동이 끝났다(또는 문구가 비어 애초에 안 보이는 급구)
//   unverified — 인증이 풀린 팀
//   no_admin   — 관리자가 한 명도 없는 팀(끌 사람이 없다)
//   migrate    — urgent_until 이 없는 예전 급구: 지금부터 7일 기한을 붙인다
// 끄는 일이 기한 붙이기보다 먼저다 — 꺼야 할 급구에 기한을 붙여 살려두지 않게.
function urgentSweepAction(club, nowMs) {
    if (!club || club.is_urgent !== true) return null;
    var until = toMillis(club.urgent_until);
    if (typeof club.urgent_msg !== "string" || !club.urgent_msg.trim()) return "expire";
    if (until != null && until <= nowMs) return "expire";
    if (club.is_verified !== true) return "unverified";
    if (clubAdminUids(club).length === 0) return "no_admin";
    if (until == null) return "migrate";
    return null;
}

// 서버 시각(serverTimestamp)은 지금보다 뒤일 수 없다. 앞날짜가 박힌 값은 손으로
// 넣은 것이라 기준으로 쓰지 않는다 — 안 그러면 영영 안 꺼지는 모집이 생긴다.
function pastMillis(v, nowMs) {
    var ms = toMillis(v);
    return ms != null && ms <= nowMs ? ms : null;
}

// 회원 모집이 낡았나: max(recruit_at, last_verified_at) 가 60일보다 오래됐다.
// recruit_at 이 없으면(콘솔에서 켠 예전 값) 낡았다고 보지 않는다 — 정리가 지금
// 시각을 붙이고(recruitSweepAction 'stamp') 그때부터 60일을 센다. 모르는 채로
// 바로 끄면 방금 켠 모집이 사라질 수 있다.
function recruitStale(club, nowMs) {
    if (!club || club.is_recruiting !== true) return false;
    var at = pastMillis(club.recruit_at, nowMs);
    if (at == null) return false;
    var verified = pastMillis(club.last_verified_at, nowMs);
    var base = verified != null && verified > at ? verified : at;
    return nowMs - base > RECRUIT_STALE_MS;
}

// 정리가 is_recruiting == true 인 팀에 할 일: 'off' | 'stamp'(recruit_at 붙이기) | null
function recruitSweepAction(club, nowMs) {
    if (!club || club.is_recruiting !== true) return null;
    if (pastMillis(club.recruit_at, nowMs) == null) return "stamp";
    return recruitStale(club, nowMs) ? "off" : null;
}

module.exports = {
    skillKeyOk: skillKeyOk,
    skillKeyMatches: skillKeyMatches,
    reportKindLabel: reportKindLabel,
    reportTargetCollection: reportTargetCollection,
    reassignOwnerUpdate: reassignOwnerUpdate,
    parsePublicReport: parsePublicReport,
    PUBLIC_REPORT_MAX: PUBLIC_REPORT_MAX,
    escapeHtml: escapeHtml,
    placeQueryVariants: placeQueryVariants,
    AREA_GRID_DIVISOR: AREA_GRID_DIVISOR,
    roundToAreaGrid: roundToAreaGrid,
    isAreaGridAligned: isAreaGridAligned,
    areaLabel: areaLabel,
    locationPrecision: locationPrecision,
    isAreaOnly: isAreaOnly,
    MAX_CLUB_ADMINS: MAX_CLUB_ADMINS,
    clubAdminUids: clubAdminUids,
    ADMIN_REJECT_REASONS: ADMIN_REJECT_REASONS,
    adminRejectReason: adminRejectReason,
    ADMIN_MANUAL_REJECT_REASONS: ADMIN_MANUAL_REJECT_REASONS,
    adminManualRejectReason: adminManualRejectReason,
    VERIFY_REJECT_REASONS: VERIFY_REJECT_REASONS,
    verifyRejectReason: verifyRejectReason,
    REVIEW_KINDS: REVIEW_KINDS,
    reviewToken: reviewToken,
    reviewTokenOk: reviewTokenOk,
    reviewUrl: reviewUrl,
    reviewButtons: reviewButtons,
    adminRequestSkipReason: adminRequestSkipReason,
    adminRequestPhotoPath: adminRequestPhotoPath,
    canManageClub: canManageClub,
    adminRequestBlockReason: adminRequestBlockReason,
    addClubAdmin: addClubAdmin,
    removeClubAdmin: removeClubAdmin,
    accountDeletionClubPatch: accountDeletionClubPatch,
    SITE_ORIGIN: SITE_ORIGIN,
    deepLinkUrl: deepLinkUrl,
    kakaoLink: kakaoLink,
    normalizeEmail: normalizeEmail,
    maskEmail: maskEmail,
    claimBlockReason: claimBlockReason,
    claimRequestId: claimRequestId,
    claimReuseReason: claimReuseReason,
    pickKakaoPlace: pickKakaoPlace,
    generateToken: generateToken,
    unauthorizedResponse: unauthorizedResponse,
    extractRequestId: extractRequestId,
    extractRejectInfo: extractRejectInfo,
    renderResultPage: renderResultPage,
    refreshTokenFingerprint: refreshTokenFingerprint,
    chooseRefreshToken: chooseRefreshToken,
    extractInstaPoster: extractInstaPoster,
    isInstaCdnUrl: isInstaCdnUrl,
    isCachedCoverUrl: isCachedCoverUrl,
    instaReelCode: instaReelCode,
    URGENT_MSG_MAX: URGENT_MSG_MAX,
    URGENT_MIN_LEAD_MS: URGENT_MIN_LEAD_MS,
    URGENT_MAX_AHEAD_MS: URGENT_MAX_AHEAD_MS,
    URGENT_MIGRATE_MS: URGENT_MIGRATE_MS,
    RECRUIT_STALE_MS: RECRUIT_STALE_MS,
    toMillis: toMillis,
    urgentMsgProblem: urgentMsgProblem,
    postUrgentBlockReason: postUrgentBlockReason,
    isUrgentActive: isUrgentActive,
    urgentSweepAction: urgentSweepAction,
    recruitStale: recruitStale,
    recruitSweepAction: recruitSweepAction
};
