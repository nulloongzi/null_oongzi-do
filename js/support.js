// support.js — 고객센터(support.html): 내가 보낸 신고·문의의 상태와 답글.
// Depends on: firebase-init.js, i18n.js, support-receipts.js
(function () {
    var REASONS = {
        wrong_info: 'rp_wrong_info', closed: 'rp_closed', duplicate: 'rp_duplicate',
        inappropriate: 'rp_inappropriate', other: 'rp_other'
    };
    var RESOLUTIONS = {
        fixed: 'sp_res_fixed', answered: 'sp_res_answered',
        no_action: 'sp_res_no_action', reels_hidden: 'sp_res_reels_hidden'
    };
    var items = null;    // null: 아직 못 받음
    var state = 'sp_loading';
    var turn = 0;        // 로그인 상태가 바뀌면 늦게 온 앞 응답을 버린다

    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;   // 사용자·운영자가 쓴 글은 글자로만
        return e;
    }
    function date(ms) {
        if (!ms) return '';
        return new Date(ms).toLocaleDateString(window.currentLang === 'en' ? 'en-US' : 'ko-KR',
            { year: 'numeric', month: 'short', day: 'numeric' });
    }

    function ticket(it) {
        var open = it.status === 'open';
        var li = el('li', 'ticket');
        var row = el('div', 'row');
        row.appendChild(el('span', 'sub', window.t(it.kind === 'inquiry' ? 'sp_kind_inquiry' : 'sp_kind_report')
            + (it.at ? ' · ' + date(it.at) : '')));
        row.appendChild(el('span', 'state ' + (open ? 'wait' : 'done'),
            window.t(open ? 'sp_st_open' : it.reply ? 'sp_st_replied' : 'sp_st_done')));
        li.appendChild(row);
        if (it.target_name) li.appendChild(el('p', 'name', it.target_name));
        if (REASONS[it.reason]) li.appendChild(el('p', 'sub', window.t(REASONS[it.reason])));
        if (it.detail) li.appendChild(el('p', 'text', it.detail));

        if (open) {
            li.appendChild(el('p', 'sub', window.t('sp_open_note')));
            return li;
        }
        var box = el('div', 'reply');
        var by = window.t('sp_reply') + (it.resolved_at ? ' · ' + date(it.resolved_at) : '');
        box.appendChild(el('p', 'sub', by));
        box.appendChild(el('p', 'text', it.reply || window.t(RESOLUTIONS[it.resolution] || 'sp_res_done')));
        li.appendChild(box);
        return li;
    }

    function render() {
        document.title = window.t('sp_title') + ' · ' + window.t('brand');
        var list = $('supportList');
        list.textContent = '';
        (items || []).forEach(function (it) { list.appendChild(ticket(it)); });
        var msg = items === null ? state : items.length ? '' : 'sp_empty';
        $('msg').textContent = msg ? window.t(msg) : '';
        $('msg').hidden = !msg;
        $('retry').hidden = !(items === null && state === 'sp_error');
        $('again').hidden = !(items || []).some(function (it) { return it.status !== 'open'; });
    }

    function load() {
        var mine = ++turn;
        items = null;
        state = 'sp_loading';
        render();
        window.supportReceipts.fetchMine().then(function (r) {
            if (mine !== turn) return;
            items = r.items;
            render();
        }).catch(function (e) {
            if (mine !== turn) return;
            console.warn('고객센터 불러오기 실패:', e && e.message);
            state = 'sp_error';
            render();
        });
    }

    $('retry').onclick = load;
    document.addEventListener('nurungji:langchange', render);

    if (!window.firebaseAuth) { state = 'sp_error'; render(); return; }
    window.firebaseAuth.onAuthStateChanged(function (user) {
        $('guestNote').hidden = !!user && !user.isAnonymous;
        load();
    });
})();
