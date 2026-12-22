// inbox.js — 운영자 처리함(inbox.html) 화면. 목록·텔레그램 연결은 전부 서버 콜러블이 한다.
// Depends on: firebase-init.js (window.firebaseAuth, window.firebaseCallable)

(function () {
    var DAY = 24 * 60 * 60 * 1000;
    var KINDS = [['', '전체'], ['verify', '인증'], ['admin', '관리자'], ['claim', '클레임'], ['report', '신고·문의']];
    var items = [];
    var filter = '';

    function $(id) { return document.getElementById(id); }
    function show(id, on) { $(id).hidden = !on; }
    function say(text) { $('msg').textContent = text; show('msg', !!text); }

    function call(name, data) {
        var fn = window.firebaseCallable && window.firebaseCallable(name);
        if (!fn) return Promise.reject(new Error('연결이 안 됐어요. 잠시 후 다시 열어 주세요.'));
        return fn(data || {}).then(function (r) { return r.data; });
    }

    function waited(at) {
        if (!at) return '날짜 모름';
        var d = Math.floor((Date.now() - at) / DAY);
        return d <= 0 ? '오늘' : d + '일째';
    }

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;   // 이름·내용은 사용자가 쓴 글이다
        return e;
    }

    function renderList() {
        var box = $('filters');
        box.textContent = '';
        KINDS.forEach(function (k) {
            var n = items.filter(function (it) { return !k[0] || it.kind === k[0]; }).length;
            var b = el('button', 'chip', k[1] + ' ' + n);
            b.type = 'button';
            b.setAttribute('aria-pressed', String(filter === k[0]));
            b.onclick = function () { filter = k[0]; renderList(); };
            box.appendChild(b);
        });
        var list = $('list');
        list.textContent = '';
        var shown = items.filter(function (it) { return !filter || it.kind === filter; });
        say(shown.length ? '' : '기다리는 건이 없어요 ✅');
        shown.forEach(function (it) {
            var li = el('li');
            var a = el(it.url ? 'a' : 'div', 'item');
            if (it.url) a.href = it.url;
            var row = el('div', 'row');
            row.appendChild(el('span', '', it.label + (it.wants_reply ? ' · ✉️ 답장 기다림' : '')));
            row.appendChild(el('span', it.at && Date.now() - it.at >= 3 * DAY ? 'late' : '', waited(it.at)));
            a.appendChild(row);
            a.appendChild(el('div', 't', it.title));
            if (it.sub) a.appendChild(el('p', 'sub', it.sub));
            if (it.notify_failed) a.appendChild(el('p', 'sub late', '알림이 안 나간 건이에요'));
            li.appendChild(a);
            list.appendChild(li);
        });
    }

    // 최근 등록된 팀 10개 — 이상한 팀이 올라왔는지 훑어보고 지도에서 고치거나 지운다.
    // 팀 문서는 누구나 읽을 수 있다. 못 불러와도 처리함은 그대로 쓴다.
    function loadRecent() {
        if (!window.firebaseDB) return;
        window.firebaseDB.collection('clubs').orderBy('metadata.created_at', 'desc').limit(10).get()
            .then(function (snap) {
                var teams = [];
                snap.forEach(function (doc) { teams.push({ id: doc.id, d: doc.data() || {} }); });
                renderRecent(teams);
            }).catch(function (e) { console.warn('최근 팀 조회 실패:', e && e.message); });
    }

    function renderRecent(teams) {
        var list = $('recentList');
        list.textContent = '';
        teams.forEach(function (t) {
            var at = t.d.metadata && t.d.metadata.created_at;
            var a = el('a');
            a.href = './?club=' + encodeURIComponent(t.id);
            a.appendChild(el('div', 't', t.d.name || '이름 없음'));
            a.appendChild(el('p', 'sub', [
                at && at.toDate ? at.toDate().toLocaleDateString('ko-KR') : '',
                t.d.is_verified ? '인증됨' : '미인증',
                t.d.address || '주소 없음'
            ].filter(Boolean).join(' · ')));
            var li = el('li');
            li.appendChild(a);
            list.appendChild(li);
        });
        show('recent', !!teams.length);
    }

    function renderTelegram(t) {
        $('tgState').textContent = t.connected ? '@' + t.bot + '로 알림을 보내고 있어요.'
            : t.waiting ? '@' + t.bot + '에서 시작을 누르면 연결돼요.'
                : '연결하면 새 건이 올 때 휴대폰이 울려요. 지금은 카카오톡 나에게 보내기로 가고 있어요.';
        show('tgToken', !t.connected && !t.waiting);
        show('tgLink', !!t.waiting);
        if (/^https:\/\/t\.me\//.test(t.link_url || '')) $('tgOpen').href = t.link_url;
        show('tgOn', !!t.connected);
        show('tgReset', !!(t.connected || t.waiting));
        tgError(t.last_error ? '마지막 알림을 보내지 못했어요: ' + t.last_error : '');
    }

    function tgError(text) { $('tgErr').textContent = text; show('tgErr', !!text); }

    function tg(btn, data, done) {
        btn.disabled = true;
        tgError('');
        call('adminTelegram', data).then(function (t) {
            renderTelegram(t);
            if (done) done();
        }).catch(function (e) {
            tgError((e && e.message) || '처리하지 못했어요. 잠시 후 다시 눌러 주세요.');
        }).then(function () { btn.disabled = false; });
    }

    function load() {
        say('불러오는 중…');
        call('adminInbox').then(function (d) {
            items = d.items || [];
            show('main', true);
            show('refresh', true);
            renderList();
            renderTelegram(d.telegram || {});
            loadRecent();
        }).catch(function (e) {
            show('main', false);
            say(e && e.code === 'functions/permission-denied'
                ? '운영자 계정이 아니에요. 지도에서 운영자 계정으로 다시 로그인해 주세요.'
                : '불러오지 못했어요. 잠시 후 다시 열어 주세요.');
            show('login', !!(e && e.code === 'functions/permission-denied'));
            show('refresh', true);
        });
    }

    $('refresh').onclick = load;
    $('tgConnect').onclick = function () {
        var token = $('token').value.trim();
        if (!token) { tgError('봇 토큰을 넣어 주세요.'); return; }
        tg(this, { op: 'connect', token: token }, function () { $('token').value = ''; });
    };
    $('tgDone').onclick = function () { tg(this, { op: 'link' }); };
    $('tgTest').onclick = function () { tg(this, { op: 'test' }); };
    // 지금 연결은 새 토큰을 넣어 바꿀 때까지 그대로 둔다 — 잘못 눌러도 알림이 끊기지 않는다.
    $('tgChange').onclick = function () { show('tgToken', true); show('tgLink', false); $('token').focus(); };

    if (!window.firebaseAuth) { say('연결이 안 됐어요. 잠시 후 다시 열어 주세요.'); return; }
    window.firebaseAuth.onAuthStateChanged(function (user) {
        var ok = !!user && !user.isAnonymous;
        show('login', !ok);
        if (ok) { load(); return; }
        show('main', false);
        say('운영자 로그인이 필요해요. 지도에서 로그인한 뒤 이 페이지를 다시 열어 주세요.\n텔레그램 안에서 열렸다면 Chrome으로 열어 주세요.');
    });
})();
