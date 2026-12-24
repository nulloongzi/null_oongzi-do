/**
 * auth.js - Authentication, user profile loading, localStorage merge
 * Depends on: firebase-init.js (window.firebaseDB, window.firebaseDoc, window.firebaseSetDoc,
 *             window.firebaseUpdateDoc, firebase global)
 * Depends on: profile.js (window.generateRiceName, window.checkDuplicateNickname, window.renderProfileCard)
 */

var LS_BOOKMARKS_KEY = 'nulloong_bookmarks';
var LS_CUSTOM_TEAMS_KEY = 'nulloong_custom_teams';

window.currentUser = null;
window.currentProfileData = null;
window.isAdmin = false;

// /admins/{uid} 문서 존재 여부로 관리자 판별 (로그인 시 1회 체크해서 캐시)
window.checkIsAdmin = async function (user) {
    if (!user) { window.isAdmin = false; return false; }
    try {
        var adminRef = window.firebaseDoc(window.firebaseDB, 'admins', user.uid);
        var snap = await adminRef.get();
        window.isAdmin = snap.exists;
        return window.isAdmin;
    } catch (e) {
        console.warn('checkIsAdmin error:', e && e.message);
        window.isAdmin = false;
        return false;
    }
};

// 특정 팀에 대해 현재 유저가 삭제/수정 권한이 있는지
// 이 팀을 관리할 수 있는 uid 목록. admins 가 정본이고, 그 필드가 생기기 전
// 문서(필드가 없거나 배열이 아닐 때)만 registered_by 한 사람을 관리자로 본다.
// 빈 배열 `admins: []` 는 "관리자 없음"이다 — registered_by 로 되살리지 않는다.
//
// firestore.rules 의 clubAdmins() · functions/lib/pure.js 의 clubAdminUids() 와
// **같은 규칙이어야 한다.** 어긋나면 화면엔 수정 버튼이 보이는데 저장은 거부되는,
// 사용자가 원인을 알 수 없는 상태가 된다.
window.clubAdminUids = function (club) {
    var c = club || {};
    var out = [];
    if (!Array.isArray(c.admins)) {
        var owner = c.registered_by == null ? '' : String(c.registered_by).trim();
        if (owner) out.push(owner);
        return out;
    }
    for (var i = 0; i < c.admins.length; i++) {
        var v = String(c.admins[i] == null ? '' : c.admins[i]).trim();
        if (v && out.indexOf(v) === -1) out.push(v);
    }
    return out;
};

window.MAX_CLUB_ADMINS = 3;

window.canModifyClub = function (club) {
    if (!window.currentUser || !club) return false;
    if (window.isAdmin) return true;
    return window.clubAdminUids(club).indexOf(window.currentUser.uid) !== -1;
};

window.loginWithGoogle = async function () {
    var provider = new firebase.auth.GoogleAuthProvider();
    // 팝업 로그인이 지연될 때만 안개 효과 레이어 표시 (빠르면 안 뜸).
    // 성공 해제는 onAuthStateChanged가 프로필 로딩 후 담당.
    if (window.showAuthLoadingDelayed) {
        window.showAuthLoadingDelayed(800, 'auth_signing_in', 'auth_signing_in_desc', 'google');
    }
    try {
        var cred = await firebase.auth().signInWithPopup(provider);
        if (window.rememberLoginProvider) window.rememberLoginProvider('google');
        if (window.track) window.track('login', { method: 'google' });
        // 소셜 첫 로그인 = 가입. 예전엔 이메일 가입만 sign_up 을 보내 가입이 크게 과소집계됐다.
        if (window.track && cred && cred.additionalUserInfo && cred.additionalUserInfo.isNewUser) {
            window.track('sign_up', { method: 'google' });
        }
    } catch (error) {
        if (window.hideAuthLoading) window.hideAuthLoading();
        console.warn('로그인 실패:', error); window.showToast(window.t('au_login_fail'));
    }
};

// 이메일 로그인·가입 폼: 빈 칸 → 그 칸 아래에 표시(js/field-error.js)
function checkEmailForm(email, pw) {
    window.clearFieldError('emailInput'); // 다시 누르면 지난 표시부터 지운다
    window.clearFieldError('pwInput');
    if (!email) { window.fieldError('emailInput', window.t('au_err_email_empty')); return false; }
    if (!pw) { window.fieldError('pwInput', window.t('au_err_pw_empty')); return false; }
    return true;
}

// Firebase 오류 코드 → 사람이 읽는 말. 칸에 붙일 수 있으면 그 칸 아래에, 아니면 토스트로.
// 원문(e.message, 영어 코드)은 화면에 내지 않는다
function showEmailAuthError(e) {
    console.warn('이메일 로그인/가입 실패:', e);
    var code = (e && e.code) || '';
    var map = {
        'auth/invalid-email': ['emailInput', 'au_err_email_invalid'],
        'auth/email-already-in-use': ['emailInput', 'au_err_in_use'],
        'auth/user-not-found': ['pwInput', 'au_err_wrong'],
        'auth/wrong-password': ['pwInput', 'au_err_wrong'],
        'auth/invalid-credential': ['pwInput', 'au_err_wrong'],
        'auth/invalid-login-credentials': ['pwInput', 'au_err_wrong'],
        'auth/missing-password': ['pwInput', 'au_err_pw_empty'],
        'auth/weak-password': ['pwInput', 'au_err_weak_pw'],
        'auth/too-many-requests': [null, 'au_err_too_many'],
        'auth/network-request-failed': [null, 'au_err_network']
    };
    var hit = map[code];
    if (hit && hit[0]) window.fieldError(hit[0], window.t(hit[1]));
    else window.showToast(window.t(hit ? hit[1] : 'au_login_fail'));
}

window.registerWithEmail = async function () {
    var email = document.getElementById('emailInput').value.trim();
    var pw = document.getElementById('pwInput').value;
    if (!checkEmailForm(email, pw)) return;
    // 누룽지도 계정 지연 시 이스터에그: 노란 습기(스팀) 레이어
    if (window.showAuthLoadingDelayed) {
        window.showAuthLoadingDelayed(800, 'auth_signing_in', 'auth_signing_in_desc', 'rice');
    }
    try {
        var cred = await firebase.auth().createUserWithEmailAndPassword(email, pw);
        if (window.track) window.track('sign_up', { method: 'email' });
        // 인증 메일. 팀 소유권 클레임(구글시트 접수 메일 매칭)은 **검증된 메일**만
        // 받는다 — 안 그러면 남의 팀 담당자 메일을 아는 사람이 그 주소로 가입해
        // 팀을 가져갈 수 있다. 구글 로그인은 이미 검증돼 있고 이 경로만 비어 있었다.
        // 실패해도 가입 자체는 성공이므로 막지 않는다(나중에 다시 보낼 수 있다).
        try {
            if (cred && cred.user && !cred.user.emailVerified) {
                await cred.user.sendEmailVerification();
            }
        } catch (ve) {
            console.warn('인증 메일 발송 실패:', ve && ve.message);
        }
    } catch (e) {
        if (window.hideAuthLoading) window.hideAuthLoading();
        showEmailAuthError(e);
    }
};

window.loginWithEmail = async function () {
    var email = document.getElementById('emailInput').value.trim();
    var pw = document.getElementById('pwInput').value;
    if (!checkEmailForm(email, pw)) return;
    if (window.showAuthLoadingDelayed) {
        window.showAuthLoadingDelayed(800, 'auth_signing_in', 'auth_signing_in_desc', 'rice');
    }
    try {
        await firebase.auth().signInWithEmailAndPassword(email, pw);
        if (window.track) window.track('login', { method: 'email' });
    } catch (e) {
        if (window.hideAuthLoading) window.hideAuthLoading();
        showEmailAuthError(e);
    }
};

window.logout = async function () {
    var ok = await window.nzConfirm({ title: window.t('au_logout_confirm'), confirm: window.t('au_logout_btn') });
    if (!ok) return;
    firebase.auth().signOut().then(function () {
        document.getElementById('profileOverlay').style.display = 'none';
        document.getElementById('lunchboxOverlay').style.display = 'none';
        if (window.backNav) { window.backNav.closed('profile'); window.backNav.closed('lunchbox'); }
    });
};

// 회원 탈퇴: 서버(deleteMyAccount)가 개인 데이터와 로그인 계정을 지운다. 지운 뒤 이 기기에
// 남은 내 흔적(담아 둔 도시락·지난 로그인 수단·uid 가 붙은 표시 기록)도 지우고 로그아웃한다.
var accountDeleting = false;
window.deleteMyAccount = async function () {
    if (accountDeleting || !window.currentUser) return;
    var ok = await window.nzConfirm({
        title: window.t('acct_delete_title'),
        message: window.t('acct_delete_body'),
        confirm: window.t('acct_delete_btn'),
        danger: true
    });
    if (!ok) return;
    accountDeleting = true;
    var uid = window.currentUser.uid;
    window.showToast(window.t('acct_deleting'));
    try {
        await firebase.functions().httpsCallable('deleteMyAccount')({});
    } catch (e) {
        console.error('회원 탈퇴 실패:', e && e.message);
        accountDeleting = false;
        window.showToast(window.t('acct_delete_err'));
        return;
    }
    if (window.track) window.track('account_delete');
    try {
        [LS_BOOKMARKS_KEY, LS_CUSTOM_TEAMS_KEY, 'nulloong_last_login_provider', 'nulloong_places' /* 집·회사와 내 일정 */].forEach(function (k) { localStorage.removeItem(k); });
        for (var i = localStorage.length - 1; i >= 0; i--) {
            var key = localStorage.key(i);
            if (key && key.indexOf(uid) !== -1) localStorage.removeItem(key);
        }
    } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
    try { await firebase.auth().signOut(); } catch (e) { /* 계정이 이미 없다 */ }
    accountDeleting = false;
    document.getElementById('profileOverlay').style.display = 'none';
    document.getElementById('lunchboxOverlay').style.display = 'none';
    if (window.backNav) { window.backNav.closed('profile'); window.backNav.closed('lunchbox'); }
    window.showToast(window.t('acct_deleted'));
};

window.updateProfileUI = function (isLoggedIn) {
    var loginSection = document.getElementById('loginSection');
    var profileContent = document.getElementById('profileContent');
    if (isLoggedIn) {
        if (loginSection) loginSection.style.display = 'none';
        if (profileContent) profileContent.style.display = 'block';
    } else {
        if (loginSection) loginSection.style.display = 'flex';
        if (profileContent) profileContent.style.display = 'none';
    }
    // 운영자면 🍚 팝업 셋째 장에 처리함
    if (window.syncInboxCard) window.syncInboxCard(!!(isLoggedIn && window.isAdmin));
};

// users 비공개 필드(email/bookmarks/customTeams)는 /users/{uid}/private/profile에 저장.
// 공개 doc(/users/{uid})에는 닉네임/색상만 둔다. window.currentProfileData는
// 두 곳을 머지한 뷰로 유지하여 호출자 인터페이스는 동일하게 보존.
window.userPrivateRef = function (uid) {
    return window.firebaseDB.collection('users').doc(uid).collection('private').doc('profile');
};

window.loadOrCreateUserProfile = async function (user) {
    var userRef = window.firebaseDoc(window.firebaseDB, 'users', user.uid);
    var privateRef = window.userPrivateRef(user.uid);
    try {
        var userSnap = await userRef.get();

        if (!userSnap.exists) {
            // 신규 가입: 닉네임 생성 + 공개/비공개 doc 분리 저장
            var newNameObj = null;
            var isUnique = false;
            var retryCount = 0;
            while (!isUnique && retryCount < 10) {
                newNameObj = window.generateRiceName();
                var isDup = await window.checkDuplicateNickname(newNameObj.full);
                if (!isDup) isUnique = true; else retryCount++;
            }
            if (!isUnique) newNameObj.full += Date.now().toString().slice(-4);
            var now = new Date();
            var publicData = {
                nickname: newNameObj.base,
                suffix: newNameObj.code,
                full_nickname: newNameObj.full,
                color: newNameObj.color,
                created_at: now
            };
            var privateData = {
                email: user.email,
                bookmarks: [],
                customTeams: {}
            };
            await window.firebaseSetDoc(userRef, publicData);
            await window.firebaseSetDoc(privateRef, privateData);
            window.currentProfileData = Object.assign({}, publicData, privateData);
            window.showToast(window.tf('au_welcome', { name: newNameObj.full }));
        } else {
            // 기존 가입자: 공개 + 비공개 머지, 필요 시 lazy migration
            var publicData2 = userSnap.data();
            var privateSnap = await privateRef.get();
            var privateData2 = privateSnap.exists ? privateSnap.data() : {};

            var needsMigration =
                publicData2.email !== undefined ||
                publicData2.bookmarks !== undefined ||
                publicData2.customTeams !== undefined;

            if (needsMigration) {
                // 1) public에 있던 비공개 필드를 private로 복사 (private에 이미 값이 있으면 우선)
                var migrated = {};
                if (publicData2.email !== undefined && privateData2.email === undefined) {
                    migrated.email = publicData2.email;
                }
                if (publicData2.bookmarks !== undefined && privateData2.bookmarks === undefined) {
                    migrated.bookmarks = publicData2.bookmarks;
                }
                if (publicData2.customTeams !== undefined && privateData2.customTeams === undefined) {
                    migrated.customTeams = publicData2.customTeams;
                }
                if (Object.keys(migrated).length > 0) {
                    await privateRef.set(migrated, { merge: true });
                    privateData2 = Object.assign({}, privateData2, migrated);
                }
                // 2) public에서 비공개 필드 제거 (rules의 hasOnly 통과를 위해)
                var del = firebase.firestore.FieldValue.delete();
                var cleanup = {};
                if (publicData2.email !== undefined) cleanup.email = del;
                if (publicData2.bookmarks !== undefined) cleanup.bookmarks = del;
                if (publicData2.customTeams !== undefined) cleanup.customTeams = del;
                try {
                    await userRef.update(cleanup);
                } catch (cleanupErr) {
                    // 정리 실패해도 사용자 경험은 영향 없음 (다음 로그인 때 재시도)
                    console.warn("public users doc 정리 실패:", cleanupErr && cleanupErr.message);
                }
            }

            if (!privateData2.customTeams) privateData2.customTeams = {};
            if (!privateData2.bookmarks) privateData2.bookmarks = [];
            // 공개 doc에서 비공개 필드를 제거한 클린 카피
            var publicClean = {
                nickname: publicData2.nickname,
                suffix: publicData2.suffix,
                full_nickname: publicData2.full_nickname,
                color: publicData2.color,
                created_at: publicData2.created_at
            };
            window.currentProfileData = Object.assign({}, publicClean, privateData2);
        }

        // localStorage 머지 (북마크/customTeams) - private 경로로 저장
        var localBM = JSON.parse(localStorage.getItem(LS_BOOKMARKS_KEY) || 'null');
        var localCT = JSON.parse(localStorage.getItem(LS_CUSTOM_TEAMS_KEY) || 'null');
        if ((localBM && localBM.some(function (b) { return b !== null; })) || (localCT && Object.keys(localCT).length > 0)) {
            var mergedCT = Object.assign({}, localCT || {}, window.currentProfileData.customTeams || {});
            var mergedBM = (window.currentProfileData.bookmarks || []).slice();
            while (mergedBM.length < 5) mergedBM.push(null);
            (localBM || []).forEach(function (localId) {
                if (localId && mergedBM.indexOf(localId) === -1) {
                    var idx = mergedBM.indexOf(null);
                    if (idx !== -1) mergedBM[idx] = localId;
                }
            });
            await privateRef.set({ bookmarks: mergedBM, customTeams: mergedCT }, { merge: true });
            window.currentProfileData.bookmarks = mergedBM;
            window.currentProfileData.customTeams = mergedCT;
            localStorage.removeItem(LS_BOOKMARKS_KEY);
            localStorage.removeItem(LS_CUSTOM_TEAMS_KEY);
        }

        window.renderProfileCard();
    } catch (error) {
        console.error("DB Error:", error);
    }
};

window.setupAuthListener = function () {
    firebase.auth().onAuthStateChanged(async function (user) {
        if (user && user.isAnonymous) {
            // 익명(무로그인 픽업 등록용): 공개 프로필/관리자 생성 안 함.
            // UI는 로그아웃 상태로 유지 → 진짜 로그인/claim을 계속 유도.
            window.currentUser = user;
            window.currentProfileData = null;
            window.isAdmin = false;
            window.updateProfileUI(false);
            if (window.onFriendsAuth) window.onFriendsAuth(null);
        } else if (user) {
            window.currentUser = user;
            await window.loadOrCreateUserProfile(user);
            await window.checkIsAdmin(user);
            window.updateProfileUI(true);
            // 카카오/네이버 리다이렉트 로그인 안내 화면은 프로필까지 준비된 뒤에 내린다
            if (window.hideAuthLoading) window.hideAuthLoading();
            // 로그인 게이트로 중단됐던 팀 등록이 있으면 이어서 자동 재제출
            if (window.resumePendingRegistration) window.resumePendingRegistration();
            // 구글시트로 접수했던 팀 담당자 메일과 일치하면 소유권 요청을 넣는다
            if (window.checkClubClaims) window.checkClubClaims();
            // 밥친구: 관계 구독 + 초대 링크(?invite=)로 들어왔으면 이어서 추가 화면
            if (window.onFriendsAuth) window.onFriendsAuth(user);
        } else {
            window.currentUser = null;
            window.currentProfileData = null;
            window.isAdmin = false;
            window.updateProfileUI(false);
            if (window.onFriendsAuth) window.onFriendsAuth(null);
            // Reset watermark and background on logout
            var wm = document.getElementById('pcRiceWatermark');
            if (wm) wm.innerText = '';
            var card = document.getElementById('myProfileCard');
            if (card) {
                card.style.backgroundColor = '#fff9c4';
                card.classList.remove('has-provider-mark');
            }
            var pm = document.getElementById('pcProviderMark');
            if (pm) { pm.innerHTML = ''; pm.className = 'pc-provider-mark'; }
        }
    });
};

// ── 팀 소유권 클레임 ──
//
// 초기 51개 팀은 구글시트로 접수했고(PHILOSOPHY.md) 그때 받은 담당자 메일이 있다.
// 같은 메일로 가입한 사람이면 그 팀의 소유자로 이어준다. 판단은 전부 서버가 한다 —
// 여기서는 부르고 결과만 보여준다. 메일 주소는 클라이언트로 내려오지 않는다.
//
// 로그인할 때마다 불리므로 조용해야 한다: 매칭이 없으면 아무것도 띄우지 않는다.
window.checkClubClaims = async function () {
    var user = window.currentUser;
    if (!user || user.isAnonymous || !user.email) return;
    try {
        var fn = firebase.functions().httpsCallable('claimMyClubs');
        var res = await fn({});
        var d = (res && res.data) || {};

        if (d.status === 'requested') {
            window.showToast(window.t('claim_requested'));
            if (window.track) window.track('club_claim_requested', { count: (d.matches || []).length });
            return;
        }
        // 이메일 미검증이라 매칭을 못 돌린 경우.
        //
        // 주의: 서버(claimMyClubs)는 club_claims 를 보기 **전에** emailVerified 로
        // 먼저 끊는다. 그래서 이 상태는 "당신 팀이 있는데 인증만 남았다"가 아니라
        // "인증이 안 돼서 확인조차 못 했다"는 뜻이다 — 시트에 없는 사람에게도 뜬다.
        // 순서를 뒤집으면 이 안내가 정확해지는 대신, 미인증 상태에서 "이 메일이
        // 시트에 있다"를 알 수 있게 된다(이메일 가입은 검증이 없으므로 남의 주소로
        // 떠볼 수 있다). 지금은 덜 새는 쪽을 택했다.
        if (d.status === 'needs_verification') {
            if (await window.nzConfirm({
                title: window.t('claim_needs_verification'),
                confirm: window.t('claim_send_btn'),
                cancel: window.t('claim_later')
            })) {
                try {
                    await user.sendEmailVerification();
                    window.showToast(window.t('claim_verify_sent'));
                } catch (e) {
                    console.warn('인증 메일 재발송 실패:', e && e.message);
                }
            }
        }
    } catch (e) {
        // 클레임은 부가 기능이다. 실패해도 로그인 흐름을 막지 않는다.
        console.warn('클레임 확인 실패:', e && e.message);
    }
};
