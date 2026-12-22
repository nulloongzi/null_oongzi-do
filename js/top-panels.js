// top-panels.js — 위쪽 한 줄(top-bar.js)에서 펴지는 창 가운데 고객센터·사용설명서의 내용, 검색 점.
// Depends on: top-bar.js, i18n.js, support-receipts.js, data-trust.js(openInquiry), filters.js
(function () {
    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;   // 사용자·운영자가 쓴 글은 글자로만
        return e;
    }

    // ── 사용설명서: 누룽지도 인스타 릴스 '사용법 #1~#16' ──
    // 표지는 assets/guide/01.webp … 새 편을 올리면 여기 한 줄과 표지 한 장(300x400)을 더한다.
    var GUIDES = [
        { ko: '지도에서 팀 찾기', en: 'Find a team', reel: 'DerLWYRyCb0' },
        { ko: '팀을 도시락에 담기', en: 'Save teams', reel: 'DetcA22Roe4' },
        { ko: '내 배구 명함 만들기', en: 'Make a name card', reel: 'DevZw0tSlCV' },
        { ko: '우리 팀 직접 등록', en: 'Add your team', reel: 'DeyoczwyoU2' },
        { ko: '인증 배지 달기', en: 'Get verified', reel: 'De1KlOUSRlp' },
        { ko: '우리 팀 릴스 띄우기', en: 'Show your reels', reel: 'De38L47ypJk' },
        { ko: '이번 주 뛸 곳', en: 'Play this week', reel: 'De68i-6yMFa' },
        { ko: '팀 정보 고치기', en: 'Edit team info', reel: 'De87b1_y2N_' },
        { ko: '게스트 급구 올리기', en: 'Find a sub fast', reel: 'De_gor9yRP8' },
        { ko: '식구 모집하기', en: 'Recruit members', reel: 'DfCjDiFSmrw' },
        { ko: '세부 위치 감추기', en: 'Hide exact spot', reel: 'DfE12yxyaTM' },
        { ko: '픽업 게임 고르기', en: 'Pick a pickup', reel: 'DfMa5JeyC-q' },
        { ko: '안치기 자리 짜기', en: 'Set positions', reel: 'DfPf_UGSgvB' },
        { ko: '밥친구 맺기', en: 'Add friends', reel: 'DfTK_xKyFLg' },
        { ko: '같이 뛰는 날 찾기', en: 'Match schedules', reel: 'DfWtJaGykHq' },
        { ko: '꿀팁 3가지', en: '3 handy tips', reel: 'Dfj04ObyxJ9' }
    ];
    var SHELVES = [
        { key: 'gd_start', list: [1, 2, 7, 12, 3, 16] },
        { key: 'gd_together', list: [14, 15, 13] },
        { key: 'gd_team', list: [4, 5, 8, 9, 10, 6, 11] }
    ];

    function book(no) {
        var g = GUIDES[no - 1];
        var a = el('a', 'gd-book');
        a.href = 'https://www.instagram.com/reel/' + g.reel + '/';
        a.target = '_blank';
        a.rel = 'noopener';
        var img = el('img');
        img.src = 'assets/guide/' + (no < 10 ? '0' : '') + no + '.webp';
        img.alt = '';
        img.width = 104;
        img.height = 139;
        a.appendChild(img);
        a.appendChild(el('span', '', window.currentLang === 'en' ? g.en : g.ko));
        a.addEventListener('click', function () { if (window.track) window.track('guide_open', { no: no }); });
        return a;
    }
    function renderGuide() {
        var box = $('guideShelves');
        box.textContent = '';
        SHELVES.forEach(function (s) {
            box.appendChild(el('h4', 'gd-shelf', window.t(s.key)));
            var row = el('div', 'gd-books');
            s.list.forEach(function (no) { row.appendChild(book(no)); });
            box.appendChild(row);
        });
    }
    $('guidePanel').addEventListener('topbar:open', renderGuide); // 표지는 처음 펼 때 받는다

    // ── 고객센터: 내가 보낸 글과 답글 ──
    var turn = 0;
    function ticket(it) {
        var open = it.status === 'open';
        var li = el('li', 'hp-item');
        li.appendChild(el('span', 'hp-state' + (open ? '' : ' done'),
            window.t(open ? 'sp_st_open' : it.reply ? 'sp_st_replied' : 'sp_st_done')));
        li.appendChild(el('b', '', it.target_name || it.detail || window.t(it.kind === 'inquiry' ? 'sp_kind_inquiry' : 'sp_kind_report')));
        if (open) li.appendChild(el('p', '', window.t('sp_open_note')));
        else if (it.reply) li.appendChild(el('p', 'hp-reply', it.reply));
        return li;
    }
    function helpMessage(key) {
        $('helpList').textContent = '';
        $('helpMsg').textContent = key ? window.t(key) : '';
        $('helpMsg').hidden = !key;
    }
    $('helpPanel').addEventListener('topbar:open', function () {
        var mine = ++turn;
        // 보낸 글이 있을 수 없으면 서버를 부르지 않는다
        if (!window.supportReceipts.mayHave()) { helpMessage('sp_empty'); return; }
        helpMessage('sp_loading');
        window.supportReceipts.fetchMine(true).then(function (items) {
            if (mine !== turn) return;
            helpMessage(items.length ? '' : 'sp_empty');
            items.forEach(function (it) { $('helpList').appendChild(ticket(it)); });
        }).catch(function (e) {
            if (mine !== turn) return;
            console.warn('고객센터 불러오기 실패:', e && e.message);
            helpMessage('sp_error');
        });
    });
    $('helpInquiry').addEventListener('click', function () {
        window.topBar.close();
        window.openInquiry();
    });

    // ── 검색 ──
    var input = $('topSearchInput');
    var before = '';
    function chosen() { return JSON.stringify(window.activeFilters); }
    // 조건 칸은 같은 창 안에서 펼친다. 물방울이 내용만큼 커진다
    function showFilters(on) {
        $('filterFields').hidden = $('filterFoot').hidden = !on;
        $('filterBtnIcon').setAttribute('aria-expanded', on ? 'true' : 'false');
    }
    $('searchPanel').addEventListener('topbar:open', function () {
        before = chosen();
        var clubs = window.currentTab !== 'pickup';
        $('filterBtnIcon').hidden = !clubs; // 픽업의 조건은 목록 위에 있다
        showFilters(clubs && chosen() !== JSON.stringify({ region: [], day: [], target: [], flag: [] }));
        input.focus({ preventScroll: true }); // 누른 그 순간이라 폰 자판도 뜬다
    });
    $('searchPanel').addEventListener('topbar:close', function () {
        if (chosen() !== before) window.trackFilters();
    });
    $('filterBtnIcon').addEventListener('click', function () {
        showFilters($('filterFields').hidden);
        input.blur(); // 자판이 조건 칸을 가리지 않게
    });
    $('filterShow').addEventListener('click', function () { window.topBar.close(); });
    input.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault(); // 초점이 돋보기로 옮겨 가 그 버튼까지 눌리지 않게
        window.topBar.close();
    });
    // 검색어·필터가 켜진 채 창을 닫으면 지도가 왜 줄었는지 모르므로 돋보기에 점을 찍는다
    window.updateSearchDot = function () {
        var f = window.activeFilters;
        var on = !!input.value.trim() || (window.currentTab !== 'pickup' &&
            f.region.length + f.day.length + f.target.length + f.flag.length > 0);
        $('searchDot').hidden = !on;
    };

    document.addEventListener('nurungji:langchange', function () {
        if (window.topBar.isOpen('guide')) renderGuide();
    });
})();
