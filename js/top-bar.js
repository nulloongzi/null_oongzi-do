// top-bar.js — 지도 위쪽 한 줄: 고객센터 · 사용설명서 · [동호회|픽업] · 자리(확성기) · 검색.
// 아이콘을 누르면 그 아이콘에서 물방울처럼 내려와 옆으로 퍼지며 창이 된다(M24). 창은 한 번에 하나.
// 자리 창만 접힌 모습(한 줄 띠)이 따로 있고, 갈 곳이 있으면 지도를 열 때부터 켜져 있다.
//   확성기 누르기 = 띠 접기/펴기 · 띠 누르기 = 전체 목록 · 다른 창을 닫으면 띠가 돌아온다.
//
//   window.topBar.open(name) / close() / isOpen(name)   name: help · guide · room · search
//   window.topBar.setStrip(n)                            갈 곳 수(0 이면 띠·배지 없음)
// 모양과 움직임은 droplet.js 가 계산한다. 몸은 언제나 하나라 창을 바꿔도 닫혔다 열리지 않고 이어진다.
// Depends on: spring.js(calmMotion), droplet.js, i18n.js, back-nav.js. 창 내용은 각자(this-week-ui · filters · top-panels).
(function () {
    var R = 20, TOP = 48, EDGE = 12, STRIP_H = 44; // 아이콘 반지름 · 창 윗변(#topBar 기준) · 옆 여백 · 띠 높이
    var root = document.getElementById('topBar');
    if (!root) return;

    var NS = 'http://www.w3.org/2000/svg';
    var ink = document.getElementById('topBarInk').appendChild(document.createElementNS(NS, 'path'));
    var strip = document.getElementById('thisWeekStrip');
    var badge = document.getElementById('twBadge');
    var veil = document.getElementById('topBarVeil');
    var tabs = [
        { name: 'help', btn: 'tbHelp', pan: 'helpPanel' },
        { name: 'guide', btn: 'tbGuide', pan: 'guidePanel' },
        { name: 'room', btn: 'tbRoom', pan: 'thisWeekOverlay' },
        { name: 'search', btn: 'tbSearch', pan: 'searchPanel' }
    ].map(function (d) {
        return {
            name: d.name, btn: document.getElementById(d.btn), pan: document.getElementById(d.pan), h: STRIP_H
        };
    });
    var room = tabs[2];
    // 방울 위에 얹히는 내용: 창 넷과 띠. o = 보이는 정도(0~1)
    var faces = tabs.map(function (s) { return { el: s.pan, tab: s, h: 0, o: 0 }; });
    faces.push({ el: strip, tab: room, h: STRIP_H, o: 0 });
    var shownFace = null;
    var current = null;     // 펼친 창(띠는 빼고)
    var stripOn = true;     // 사용자가 띠를 접었는지
    var places = 0;
    var raf = 0, last = 0;

    function find(name) { return tabs.filter(function (s) { return s.name === name; })[0]; }
    function centers() { return tabs.map(function (s) { return s.btn.offsetLeft + R; }); }
    var drop = new window.Droplet(centers(), root.clientWidth);

    // ── 그리기 ──
    // 내용은 방울이 거의 다 퍼진 뒤 아이콘 쪽에서 흐릿하게 떠올라 또렷해지고, 떠날 때는 먼저 사라진다
    function paintFace(f, body) {
        var st = f.el.style, o = f.o;
        st.opacity = o;
        // 펴지는 동안에도 초점을 받을 수 있게 열린 창은 처음부터 visible
        st.visibility = o > 0.01 || (current && f === shownFace) ? 'visible' : 'hidden';
        if (o > 0.99) { st.transform = st.filter = ''; }
        else {
            st.transformOrigin = (f.tab.btn.offsetLeft + R - 12) + 'px 0';
            st.transform = 'scale(' + (0.92 + 0.08 * o) + ')';
            st.filter = 'blur(' + (1 - o) * 7 + 'px)';
        }
        // 창보다 방울이 작은 동안 글자가 밖으로 새지 않게
        if (!body || o < 0.01 || f.el === strip) { st.clipPath = ''; return; }
        var over = [root.clientWidth - EDGE - body.r, TOP + f.h - body.b, body.l - EDGE].map(function (x) { return Math.max(0, x) + 'px'; });
        st.clipPath = 'inset(0 ' + over.join(' ') + ' round 28px)';
    }
    function paint() {
        var body = drop.body();
        ink.setAttribute('d', drop.svg());
        tabs.forEach(function (s, i) { s.btn.style.transform = 'scale(' + drop.icons[i].r.x / R + ')'; });
        faces.forEach(function (f) { paintFace(f, body); });
    }

    // ── 움직임 ──
    function tick(now) {
        var left = Math.min(0.05, (now - last) / 1000), dt = left, moving;
        last = now;
        for (; left > 0; left -= 0.004) drop.step(Math.min(0.004, left));
        moving = drop.moving();
        if (!moving) drop.settle();
        faces.forEach(function (f) {
            var to = f === shownFace && drop.roomy() ? 1 : 0;
            f.o += (to - f.o) * (1 - Math.exp(-dt * (to ? 13 : 30)));
            if (Math.abs(to - f.o) < 0.01) f.o = to;
            else moving = true;
        });
        paint();
        raf = moving ? requestAnimationFrame(tick) : 0;
    }
    function run() {
        if (window.calmMotion()) {
            drop.settle();
            faces.forEach(function (f) { f.o = f === shownFace ? 1 : 0; });
            paint();
        } else if (!raf) {
            last = window.performance.now();
            raf = requestAnimationFrame(tick);
        }
    }

    // ── 상태 ──
    // 창 높이: 내용만큼, 다만 아래 버튼(동호회 탭)은 가리지 않게
    function fit(s) {
        var top = root.getBoundingClientRect().top + TOP;
        var below = document.body.classList.contains('pickup-mode') ? 30 :
            document.body.classList.contains('app-banner-on') ? 229 : 165;
        var max = Math.min(Math.max(window.innerHeight - top - below, 240), window.innerHeight - top - 12);
        s.pan.style.maxHeight = max + 'px';
        return s.pan.offsetHeight;
    }
    function apply() {
        var showStrip = !current && stripOn && places > 0;
        var shown = current || (showStrip ? room : null);
        if (shown) shown.h = showStrip ? STRIP_H : fit(shown);
        shownFace = faces.filter(function (f) { return showStrip ? f.el === strip : !!shown && f.tab === shown && f.el !== strip; })[0] || null;
        if (shownFace) shownFace.h = shown.h;
        drop.resize(centers(), root.clientWidth);
        drop.to(tabs.indexOf(shown), shown ? shown.h : 0);
        tabs.forEach(function (s) { s.btn.setAttribute('aria-expanded', s === shown ? 'true' : 'false'); });
        veil.hidden = !current;
        badge.hidden = !places || shown === room;
        // 검색 결과 0 안내(.empty-result)가 이 아래에 뜬다
        document.documentElement.style.setProperty('--top-bar-bottom',
            Math.round(root.getBoundingClientRect().top + (shown ? TOP + shown.h : 2 * R)) + 'px');
        run();
    }
    function left(s) { s.pan.dispatchEvent(new CustomEvent('topbar:close')); }
    function hide() {
        if (!current) return;
        var s = current;
        current = null;
        left(s);
        if (s.pan.contains(document.activeElement)) {
            document.activeElement.blur();
            s.btn.focus({ preventScroll: true });
        }
        apply();
    }
    function open(name) {
        var s = find(name);
        if (!s || s === current) return;
        if (current) left(current);
        current = s;
        s.pan.style.visibility = 'visible';
        s.pan.scrollTop = 0;
        s.pan.dispatchEvent(new CustomEvent('topbar:open')); // 창마다 내용을 채운다
        apply();
        if (window.backNav) window.backNav.open('topBar', hide);
        if (window.track) window.track('top_panel_open', { panel: name });
    }
    function close() {
        if (!current) return;
        hide();
        if (window.backNav) window.backNav.closed('topBar');
    }

    function press(i) { drop.pressed = i; run(); }
    tabs.forEach(function (s, i) {
        s.btn.addEventListener('pointerdown', function () { press(i); }); // 손을 떼기 전에 눌린 느낌부터
        ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (e) {
            s.btn.addEventListener(e, function () { if (drop.pressed === i) press(-1); });
        });
        s.btn.addEventListener('click', function () {
            if (current === s) { close(); return; }
            if (s === room && places > 0) { // 띠 접기/펴기. 다른 창이 열려 있었으면 띠로 돌아간다
                stripOn = current ? true : !stripOn;
                if (current) close(); else apply();
                return;
            }
            open(s.name);
        });
    });
    strip.addEventListener('click', function () { open('room'); });
    veil.addEventListener('click', close);
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && current && !e.defaultPrevented) close();
    });
    window.addEventListener('resize', function () { apply(); drop.settle(); paint(); });
    if (window.ResizeObserver) {
        var watch = new window.ResizeObserver(function () {
            if (current && Math.abs(current.pan.offsetHeight - current.h) > 1) apply();
        });
        tabs.forEach(function (s) { watch.observe(s.pan); });
    }

    window.topBar = {
        open: open,
        close: close,
        isOpen: function (name) { return !!current && current.name === name; },
        setStrip: function (n) {
            if (n === places) return;
            places = n;
            badge.textContent = n > 99 ? '99+' : n;
            apply();
        }
    };
    apply();
    paint();
})();
