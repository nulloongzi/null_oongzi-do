// support-receipts.js — 보낸 신고·문의의 접수증(localStorage)과 새 답글 알림. 지도와 고객센터가 함께 쓴다.
//
// 로그인 없이 보낸 글은 익명 uid 에 묶이는데, 나중에 로그인하면 그 uid 를 잃는다. 그래서 보낼 때
// {id, uid} 를 남겨 두고 서버(mySupport)가 둘이 맞는지 본다. 로그인하고 보낸 글은 계정으로 찾으므로
// uid 를 남기지 않는다 — 같이 쓰는 기기에서 다음 사람에게 보이지 않게.
// 답을 봤는지는 서버가 기억한다 — 다른 기기에서 로그인해도 못 본 답을 알리고, 한 번 보면 다시 알리지 않는다.
// Depends on: firebase-init.js(window.firebaseAuth, window.firebaseCallable), i18n.js, dialog.js
(function () {
    var KEY = 'nz_support_receipts';
    var MAX = 30;                         // 서버(ops.js RECEIPT_MAX)와 같은 값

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

    // 내가 보낸 글 목록을 받아 온다. seen 이면 답을 본 것으로 서버에 남긴다.
    function fetchMine(seen) {
        var fn = window.firebaseCallable && window.firebaseCallable('mySupport');
        if (!fn) return Promise.reject(new Error('no-functions'));
        var receipts = read().filter(function (r) { return r.uid; })
            .map(function (r) { return { id: r.id, uid: r.uid }; });
        return fn({ receipts: receipts, seen: seen === true }).then(function (res) {
            var items = (res && res.data && res.data.items) || [];
            var done = {};
            items.forEach(function (it) { if (it.status !== 'open' && (seen || !it.unseen)) done[it.id] = true; });
            write(read().map(function (r) { if (done[r.id]) r.done = true; return r; }));
            return items;
        });
    }

    // 지도를 열거나 계정을 바꿔 로그인할 때마다 못 본 답이 있는지 확인한다.
    // 로그인하지 않았으면 답을 기다리는 접수증이 있을 때만 서버를 부른다.
    var turn = 0;      // 확인하는 사이 계정이 바뀌면 앞 계정의 답은 버린다
    function check(user) {
        var mine = ++turn;
        var member = !!user && !user.isAnonymous;
        if (!member && !read().some(function (r) { return r.uid && !r.done; })) return;
        fetchMine().then(function (items) {
            var fresh = items.filter(function (it) { return it.unseen; });
            if (fresh.length) notice(fresh, mine);
        }).catch(function (e) { console.warn('답글 확인 실패:', e && e.message); });
    }

    function notice(fresh, mine) {
        if (mine !== turn) return;
        // 글을 쓰는 중이면 끼어들지 않고 기다린다.
        if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) {
            setTimeout(function () { notice(fresh, mine); }, 3000);
            return;
        }
        window.nzConfirm({
            title: window.t('sp_new_reply'), message: window.t('sp_new_reply_body'),
            confirm: window.t('sp_new_reply_open'), cancel: window.t('sp_new_reply_close')
        }).then(function (open) {
            if (open) window.backNav.leave('support.html' + (fresh.length === 1 ? '#t-' + fresh[0].id : ''));
            else fetchMine(true).catch(function (e) { console.warn('답글 확인 표시 실패:', e && e.message); });
        });
    }

    // 보낸 글이 있을 수 있나: 로그인했거나, 로그인 없이 보낸 접수증이 있거나
    function mayHave() {
        var user = window.firebaseAuth && window.firebaseAuth.currentUser;
        return (!!user && !user.isAnonymous) || read().some(function (r) { return r.uid; });
    }

    function find(id) { return read().filter(function (r) { return r.id === id; })[0]; }
    function uidOf(id) { return (find(id) || {}).uid || ''; }
    function hasPush(id) { return !!(find(id) || {}).push; }
    // 답글 푸시를 켠 글. 로그인해 다른 기기에서 보낸 글이면 접수증이 없으니 새로 남긴다.
    function markPush(id) {
        if (!find(id)) add(id, '');
        write(read().map(function (r) { if (r.id === id) r.push = true; return r; }));
    }

    window.supportReceipts = { add: add, fetchMine: fetchMine, mayHave: mayHave, uidOf: uidOf, hasPush: hasPush, markPush: markPush };

    // 고객센터에서는 목록을 바로 부르므로 여기서 확인하지 않는다.
    if (document.getElementById('supportList') || !window.firebaseAuth) return;
    var last;
    window.firebaseAuth.onAuthStateChanged(function (user) {
        var uid = user ? user.uid : '';
        if (uid === last) return;
        last = uid;
        turn++;
        setTimeout(function () { if (uid === last) check(user); }, 3000);   // 지도가 먼저 뜨게
    });
})();
