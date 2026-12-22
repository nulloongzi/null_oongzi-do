// inbox-card.js — 🍚 팝업 셋째 장: 운영자 처리함 요약. 운영자가 아니면 장도 점도 없다.
// 권한은 서버(adminInbox)가 admins/{uid} 로 다시 본다. 여기서 숨기는 것은 화면 정리일 뿐이다.
// Depends on: firebase-init.js(window.firebaseCallable), i18n.js, friends.js(window.syncProfilePager)
(function () {
    var SHOW = 5;
    var CACHE_MS = 60 * 1000;
    var on = false, items = null, failed = false, loadedAt = 0, turn = 0;

    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;   // 이름·내용은 사용자가 쓴 글이다
        return e;
    }

    function render() {
        var body = $('inboxCardBody');
        if (!body) return;
        body.textContent = '';
        if (on) {
            var n = items ? items.length : 0;
            body.appendChild(el('h3', 'fr-title', n ? window.t('ib_title_n').replace('{n}', n) : window.t('ib_page')));
            if (failed) body.appendChild(el('p', 'fr-empty', window.t('ib_error')));
            else if (!items) body.appendChild(el('p', 'fr-empty', window.t('fr_loading')));
            else if (!n) body.appendChild(el('p', 'fr-empty', window.t('ib_empty')));
            (items || []).slice(0, SHOW).forEach(function (it) {
                var a = el('a', 'fr-row');
                a.href = it.url || 'inbox.html';
                var meta = el('div', 'fr-meta');
                meta.appendChild(el('b', '', it.title));
                meta.appendChild(el('span', '', it.label));
                a.appendChild(meta);
                a.appendChild(el('span', 'fr-chev', '›'));
                body.appendChild(a);
            });
            if (n > SHOW) body.appendChild(el('p', 'fr-empty', window.t('ib_more').replace('{n}', n - SHOW)));
            var open = el('a', 'fr-btn yellow ib-open', window.t('ib_open'));
            open.href = 'inbox.html';
            body.appendChild(open);
        }
        if (window.syncProfilePager) window.syncProfilePager();
    }

    // auth.js updateProfileUI 가 로그인 상태가 바뀔 때마다 부른다.
    window.syncInboxCard = function (isOperator) {
        on = isOperator;
        if (!on) { items = null; failed = false; loadedAt = 0; turn += 1; }
        if ($('inboxCard')) $('inboxCard').hidden = !on;
        if ($('pcInboxDot')) $('pcInboxDot').hidden = !on;
        render();
    };

    window.inboxWaiting = function () { return items ? items.length : 0; };

    // 팝업을 열 때 friends.js resetProfilePager 가 부른다.
    window.loadInboxCard = function () {
        var fn = on && window.firebaseCallable && window.firebaseCallable('adminInbox');
        if (!fn || Date.now() - loadedAt < CACHE_MS) return;
        loadedAt = Date.now();
        var mine = ++turn;
        fn({}).then(function (r) {
            if (mine !== turn) return;
            items = (r && r.data && r.data.items) || [];
            failed = false;
            render();
        }).catch(function (e) {
            if (mine !== turn) return;
            console.warn('처리함 요약 실패:', e && e.message);
            failed = !items;
            loadedAt = 0;
            render();
        });
    };

    document.addEventListener('nurungji:langchange', render);
})();
