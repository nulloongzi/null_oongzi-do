// support-receipts.js — 보낸 신고·문의의 접수증(localStorage)과 새 답글 알림. 지도와 고객센터가 함께 쓴다.
//
// 로그인 없이 보낸 글은 익명 uid 에 묶이는데, 나중에 로그인하면 그 uid 를 잃는다. 그래서 보낼 때
// {id, uid} 를 남겨 두고 서버(mySupport)가 둘이 맞는지 본다. 로그인하고 보낸 글은 계정으로 찾으므로
// uid 를 남기지 않는다 — 같이 쓰는 기기에서 다음 사람에게 보이지 않게.
// Depends on: firebase-init.js(window.firebaseAuth, window.firebaseCallable), i18n.js, toast.js
(function () {
    var KEY = 'nz_support_receipts';
    var CHECK_KEY = 'nz_support_checked';
    var MAX = 30;                         // 서버(ops.js RECEIPT_MAX)와 같은 값
    var CHECK_MS = 6 * 60 * 60 * 1000;

    function read() {
        try {
            var v = JSON.parse(localStorage.getItem(KEY) || '[]');
            return Array.isArray(v) ? v.filter(function (r) { return r && typeof r.id === 'string'; }) : [];
        } catch (e) { return []; }
    }
    function write(list) {
        try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch (e) { /* 저장이 막힌 브라우저 */ }
    }

    // uid: 로그인 없이 보냈을 때만 익명 uid, 아니면 ''
    function add(id, uid) {
        var r = { id: id };
        if (uid) r.uid = uid;
        write(read().concat([r]));
    }

    // 내가 보낸 글 목록을 받아 온다. 처리된 글은 접수증에 적어 두어 다시 알리지 않는다.
    // 돌려주는 값: { items, fresh } — fresh 는 이번에 처음 처리된 것으로 본 글의 수
    function fetchMine() {
        var fn = window.firebaseCallable && window.firebaseCallable('mySupport');
        if (!fn) return Promise.reject(new Error('no-functions'));
        var receipts = read().filter(function (r) { return r.uid; })
            .map(function (r) { return { id: r.id, uid: r.uid }; });
        return fn({ receipts: receipts }).then(function (res) {
            var items = (res && res.data && res.data.items) || [];
            var closed = {};
            items.forEach(function (it) { if (it.status !== 'open') closed[it.id] = true; });
            var fresh = 0;
            write(read().map(function (r) {
                if (closed[r.id] && !r.done) { r.done = true; fresh += 1; }
                return r;
            }));
            return { items: items, fresh: fresh };
        });
    }

    // 지도를 열 때: 답을 기다리는 글이 있을 때만, 6시간에 한 번 조용히 확인한다.
    function check() {
        if (!read().some(function (r) { return !r.done; })) return;
        try {
            if (Date.now() - Number(localStorage.getItem(CHECK_KEY) || 0) < CHECK_MS) return;
            localStorage.setItem(CHECK_KEY, String(Date.now()));
        } catch (e) { return; }
        fetchMine().then(function (r) {
            if (r.fresh && window.showToast) window.showToast(window.t('sp_new_reply'), { ms: 6000 });
        }).catch(function (e) { console.warn('답글 확인 실패:', e && e.message); });
    }

    function find(id) { return read().filter(function (r) { return r.id === id; })[0]; }
    function uidOf(id) { return (find(id) || {}).uid || ''; }
    function hasPush(id) { return !!(find(id) || {}).push; }
    // 답글 푸시를 켠 글. 로그인해 다른 기기에서 보낸 글이면 접수증이 없으니 새로 남긴다.
    function markPush(id) {
        if (!find(id)) add(id, '');
        write(read().map(function (r) { if (r.id === id) r.push = true; return r; }));
    }

    window.supportReceipts = { add: add, fetchMine: fetchMine, check: check, uidOf: uidOf, hasPush: hasPush, markPush: markPush };

    // 고객센터에서는 목록을 바로 부르므로 여기서 확인하지 않는다.
    if (document.getElementById('supportList') || !window.firebaseAuth) return;
    var off = window.firebaseAuth.onAuthStateChanged(function () {
        setTimeout(function () { off(); check(); }, 3000);   // 지도가 먼저 뜨게
    });
})();
