// top-bar.js — 지도 위쪽 한 줄: 고객센터 · 사용설명서 · [동호회|픽업] · 자리(확성기) · 검색.
// 아이콘을 누르면 그 아이콘에서 물방울처럼 내려와 옆으로 퍼지며 창이 된다(M24). 창은 한 번에 하나.
// 자리 창만 접힌 모습(한 줄 띠)이 따로 있고, 갈 곳이 있으면 지도를 열 때부터 켜져 있다.
//   확성기 누르기 = 띠 접기/펴기 · 띠 누르기 = 전체 목록 · 다른 창을 닫으면 띠가 돌아온다.
//
//   window.topBar.open(name) / close() / isOpen(name)   name: help · guide · room · search
//   window.topBar.setStrip(n)                            갈 곳 수(0 이면 띠·배지 없음)
// 모양은 SVG path 하나씩(원 → 목 → 창), 움직임은 스프링 두 개(아래로 v, 옆으로 w).
// Depends on: i18n.js, back-nav.js. 창 내용은 각자(this-week-ui · filters · top-panels).
(function () {
    var R = 20, CY = 20, TOP = 48;          // 아이콘 반지름 · 중심 y · 창 윗변(#topBar 기준)
    var NECK = 13.5, FLARE = 11, EDGE = 12; // 목 반폭 · 목이 벌어지는 폭 · 화면 옆 여백
    var CORNER = 28, STRIP_H = 44;
    var root = document.getElementById('topBar');
    if (!root) return;

    var NS = 'http://www.w3.org/2000/svg';
    var ink = document.getElementById('topBarInk');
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
            name: d.name, btn: document.getElementById(d.btn), pan: document.getElementById(d.pan),
            path: ink.appendChild(document.createElementNS(NS, 'path')),
            v: 0, vv: 0, w: 0, wv: 0, to: 0, h: STRIP_H, strip: false
        };
    });
    var room = tabs[2];
    var current = null;     // 펼친 창(띠는 빼고)
    var stripOn = true;     // 사용자가 띠를 접었는지
    var places = 0;
    var raf = 0, last = 0;

    function calm() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
    function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
    function find(name) { return tabs.filter(function (s) { return s.name === name; })[0]; }
    function centerX(s) { return s.btn.offsetLeft + R; }

    // ── 모양 ──
    // 창 윗변에서 목까지: f = 목이 벌어지는 폭, r = 창 모서리. 맨 끝 아이콘은 옆선이 곧게 이어져 없다(null)
    function shoulder(dist, flush, corner) {
        if (flush) return null;
        var free = Math.max(0, dist - NECK), f = Math.min(FLARE, free);
        return { f: f, r: clamp(free - f, 0, corner) };
    }
    function shape(s) {
        var c = centerX(s), W = root.clientWidth, dy = Math.sqrt(R * R - NECK * NECK);
        if (s.v < 0.002 && !s.to) {
            return 'M' + (c - R) + ' ' + CY + 'a' + R + ' ' + R + ' 0 1 1 ' + 2 * R + ' 0a' + R + ' ' + R + ' 0 1 1 ' + -2 * R + ' 0Z';
        }
        var w = Math.max(0, s.w), flushL = c - R <= EDGE + 1, flushR = c + R >= W - EDGE - 1;
        var x0 = c - (flushL ? R : NECK + (c - EDGE - NECK) * w);
        var x1 = c + (flushR ? R : NECK + (W - EDGE - c - NECK) * w);
        // 맨 끝 아이콘은 반대쪽만 퍼진다
        var bottom = Math.max(CY + R + (TOP + s.h - CY - R) * Math.max(0, s.v), CY + dy + 1);
        var rb = clamp(CORNER, 0, Math.min((x1 - x0) / 2, (bottom - CY) / 2));
        var rt = clamp(bottom - TOP - rb, 0, CORNER);
        var L = shoulder(c - x0, flushL, rt), Q = shoulder(x1 - c, flushR, rt);
        var y = Math.min(TOP, bottom - rb), wide = bottom > TOP;
        var d = 'M' + x0 + ' ' + (bottom - rb);
        if (!L) d += 'L' + x0 + ' ' + CY;
        else if (wide) {
            d += 'L' + x0 + ' ' + (y + L.r) + 'Q' + x0 + ' ' + y + ' ' + (x0 + L.r) + ' ' + y +
                'L' + (c - NECK - L.f) + ' ' + y +
                'C' + (c - NECK - L.f / 4) + ' ' + y + ' ' + (c - NECK) + ' ' + (y - 4) + ' ' + (c - NECK) + ' ' + (CY + dy);
        } else d += 'L' + (c - NECK) + ' ' + (CY + dy);
        d += 'A' + R + ' ' + R + ' 0 1 1 ' + (Q ? (c + NECK) + ' ' + (CY + dy) : (c + R) + ' ' + CY);
        if (Q && wide) {
            d += 'C' + (c + NECK) + ' ' + (y - 4) + ' ' + (c + NECK + Q.f / 4) + ' ' + y + ' ' + (c + NECK + Q.f) + ' ' + y +
                'L' + (x1 - Q.r) + ' ' + y + 'Q' + x1 + ' ' + y + ' ' + x1 + ' ' + (y + Q.r);
        }
        return d + 'L' + x1 + ' ' + (bottom - rb) + 'Q' + x1 + ' ' + bottom + ' ' + (x1 - rb) + ' ' + bottom +
            'L' + (x0 + rb) + ' ' + bottom + 'Q' + x0 + ' ' + bottom + ' ' + x0 + ' ' + (bottom - rb) + 'Z';
    }
    function fade(el, o) {
        el.style.opacity = o;
        el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
        el.style.transform = 'translateY(' + (o - 1) * 10 + 'px)';
    }
    function paint() {
        tabs.forEach(function (s) {
            s.path.setAttribute('d', shape(s));
            var o = clamp((Math.min(s.v, s.w) - 0.84) / 0.14, 0, 1); // 창이 거의 다 퍼진 뒤에 내용이 나타난다
            fade(s.pan, s.strip ? 0 : o);
            if (s === current) s.pan.style.visibility = 'visible'; // 펴지는 동안에도 초점을 받을 수 있게
            if (s === room) fade(strip, s.strip ? o : 0);
        });
    }

    // ── 움직임 ──
    function spring(s, x, vel, to, k, damp, dt) {
        s[vel] += (k * (to - s[x]) - damp * s[vel]) * dt;
        s[x] += s[vel] * dt;
    }
    function step(s, dt) {
        if (s.to) {             // 내려온 뒤 퍼진다(살짝 넘쳤다 돌아옴)
            spring(s, 'v', 'vv', 1, 210, 21, dt);
            spring(s, 'w', 'wv', s.v > 0.22 ? 1 : 0, 230, 22, dt);
        } else {                // 모인 뒤 올라간다(넘침 없음)
            spring(s, 'v', 'vv', s.w < 0.35 ? 0 : Math.min(s.v, 0.45), 420, 41, dt);
            spring(s, 'w', 'wv', 0, 460, 43, dt);
        }
    }
    function tick(now) {
        var left = Math.min(0.05, (now - last) / 1000), moving = false;
        last = now;
        for (; left > 0; left -= 0.004) tabs.forEach(function (s) { step(s, Math.min(0.004, left)); });
        tabs.forEach(function (s) {
            if (Math.abs(s.to - s.v) + Math.abs(s.to - s.w) + (Math.abs(s.vv) + Math.abs(s.wv)) * 0.05 > 0.004) moving = true;
            else { s.v = s.w = s.to; s.vv = s.wv = 0; }
        });
        paint();
        raf = moving ? requestAnimationFrame(tick) : 0;
    }
    function run() {
        if (calm()) {
            tabs.forEach(function (s) { s.v = s.w = s.to; s.vv = s.wv = 0; });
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
        tabs.forEach(function (s) {
            s.to = s === shown ? 1 : 0;
            if (s === shown) {
                s.strip = showStrip;
                s.h = showStrip ? STRIP_H : fit(s);
                ink.appendChild(s.path); // 열리는 창이 닫히는 창 위로
            }
            s.btn.setAttribute('aria-expanded', s === shown ? 'true' : 'false');
        });
        veil.hidden = !current;
        badge.hidden = !places || shown === room;
        // 검색 결과 0 안내(.empty-result)가 이 아래에 뜬다
        document.documentElement.style.setProperty('--top-bar-bottom',
            Math.round(root.getBoundingClientRect().top + (shown ? TOP + shown.h : 2 * R)) + 'px');
        run();
    }
    function hide() {
        if (!current) return;
        var s = current;
        current = null;
        if (s.pan.contains(document.activeElement)) {
            document.activeElement.blur();
            s.btn.focus({ preventScroll: true });
        }
        apply();
    }
    function open(name) {
        var s = find(name);
        if (!s || s === current) return;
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

    tabs.forEach(function (s) {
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
    window.addEventListener('resize', function () { apply(); paint(); });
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
