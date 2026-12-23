// places-ui.js — 내 장소에서 찾기: 지도 위에서 출발·도착과 들를 곳을 고른다.
//   · 위쪽 줄(#routeTop): 출발 ⇄ 도착, 장소 고치기 / 아래 시트(#routePanel): 이동수단, 시간·요일, 갈 수 있는 곳 카드
//   · 지도: 들를 곳은 보라색 핀. 핀이나 카드를 고르면 그곳을 들러 가는 길로 경로가 바뀐다(places-map.js)
//   · 장소 창(#placesOverlay): 장소 더하기·지우기. 담은 곳이 없으면 이 창부터 연다
// 검색 창(돋보기)의 '내 장소에서 찾기'로 연다. 계산과 저장은 places.js.
// Depends on: places.js, places-map.js, i18n.js, registration.js(geocodeOrPlace · startMapPicker),
//             this-week-ui.js(openPlayRef), top-bar.js, back-nav.js, field-error.js, dialog.js
(function () {
    var NAME_KEYS = ['pl_n_home', 'pl_n_work', 'pl_n_school', 'pl_n_family'];
    var DAYS = ['월', '화', '수', '목', '금', '토', '일'];

    var data = window.loadPlaces();
    var from = 0;
    var to = -1;         // 도착 장소. -1 = 출발지 주변
    var day = '';
    var found = { items: [], within: false };
    var chosen = null;   // 들를 곳(found.items 의 하나)
    var direct = null;   // 들르지 않는 경로
    var real = '';       // 고른 곳의 실제 시간 글(경로를 받은 뒤)
    var turn = 0;        // 늦게 온 옛 경로가 새 경로를 덮지 않게
    var picked = null;   // 지도에서 고른 좌표. 주소를 다시 쓰면 지운다

    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text; // 이용자가 쓴 글은 글자로만
        return e;
    }
    function button(cls, text, onClick) {
        var b = el('button', cls, text);
        b.type = 'button';
        b.addEventListener('click', onClick);
        return b;
    }
    function fill(box, nodes) {
        box.textContent = '';
        nodes.forEach(function (n) { box.appendChild(n); });
    }
    function options(select, list, value) {
        fill(select, list.map(function (o) {
            var e = el('option', '', o[1]);
            e.value = o[0];
            return e;
        }));
        select.value = value;
    }
    function save() {
        if (!window.savePlaces(data)) window.showToast(window.t('pl_save_fail'));
    }
    function key(it) { return it.type + ':' + it.doc.id; }
    function docName(it) { return it.doc.name || it.doc.title || ''; }

    // ── 패널 ──
    function renderControls() {
        var list = data.list;
        options($('plFrom'), list.map(function (p, i) { return [i, p.name]; }), from);
        options($('plTo'), [[-1, window.t('pl_around')]].concat(list.map(function (p, i) {
            return [i, p.name];
        }).filter(function (o) { return o[0] !== from; })), to);
        $('plSwap').hidden = to === -1;
        fill($('plModes'), window.PLACE_MODES.map(function (m) {
            var b = button('', window.t('pl_m_' + m), function () { data.mode = m; changed(); });
            b.setAttribute('aria-pressed', m === data.mode ? 'true' : 'false');
            return b;
        }));
        options($('plTime'), window.PLACE_TIMES.map(function (n) {
            return [n, window.tf(to === -1 ? 'pl_within' : 'pl_detour', { n: n })];
        }), data.minutes);
        options($('plDay'), [['', window.t('pl_any_day')]].concat(DAYS.map(function (d) { return [d, window.i18nDay(d)]; })), day);
        $('plDay').classList.toggle('selected', !!day);
    }

    function minuteText(it) { return window.tf(to === -1 ? 'pl_min' : 'pl_min_more', { n: it.minutes }); }

    function card(it) {
        var on = it === chosen, d = it.doc;
        var li = el('li', 'rt-card' + (on ? ' on' : ''));
        var main = button('rt-card-main', null, function () { choose(it); });
        main.setAttribute('aria-pressed', on ? 'true' : 'false');
        main.appendChild(el('span', 'rt-min', (on && real ? real : minuteText(it)) + (it.type === 'pickup' ? ' · ' + window.t('tw_kind_pickup') : '')));
        main.appendChild(el('span', 'rt-name', docName(it)));
        main.appendChild(el('span', '', [window.twShortPlace(d.address), d.schedule || d.schedule_text].filter(Boolean).join(' · ')));
        li.appendChild(main);
        var row = el('div', 'rt-card-do');
        row.appendChild(button('btn', window.t('pl_see'), function () {
            // 팀 상세는 패널 위에 뜬다. 픽업 상세는 픽업 목록 안이라 지도를 되돌리고 연다
            if (it.type === 'pickup') close();
            window.openPlayRef(it.type, d.id);
        }));
        var a = el('a', 'btn btn-way', window.t('btn_way'));
        a.href = window.placeRouteUrl(data.list[from], d, data.mode, { start: window.t('pl_start'), end: window.t('pl_end') }, data.list[to]);
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        row.appendChild(a);
        li.appendChild(row);
        return li;
    }
    function renderCards() {
        fill($('plList'), found.items.map(card));
        var on = $('plList').querySelector('.on');
        if (on) $('plList').scrollTo({ left: on.offsetLeft - 20, behavior: window.calmMotion && window.calmMotion() ? 'auto' : 'smooth' });
    }

    function timeText(route, seconds) {
        return window.tf(route.straight ? 'pl_min' : 'pl_exact', { n: Math.max(1, Math.round(seconds / 60)) });
    }
    function renderStatus(route) {
        var count = found.within ? window.tf('pl_found', { n: found.items.length })
            : window.t(found.items.length ? 'pl_none_near' : 'pl_none');
        var now = count;
        var sub = found.items.length ? window.t(to === -1 ? 'pl_hint_near' : 'pl_hint') : '';
        if (route === 'loading') {
            now = window.t('pl_loading');
        } else if (route && chosen) {
            now = to === -1 ? window.tf('pl_reach', { name: docName(chosen), time: timeText(route, route.seconds) })
                : window.tf('pl_via', {
                    name: docName(chosen), time: timeText(route, route.seconds),
                    more: timeText(route, Math.max(0, route.seconds - direct.seconds))
                });
        } else if (route) {
            now = window.tf('pl_direct', { time: timeText(route, route.seconds) }) + ' · ' + count;
        }
        if (route && route.straight) sub = window.t('pl_straight');
        $('rtNow').textContent = now;
        $('rtSub').textContent = sub;
    }

    // ── 찾기와 경로 ──
    function find() {
        found = window.findFromPlace(window.clubs, window.pickupGames, {
            from: data.list[from], to: data.list[to], mode: data.mode, minutes: data.minutes, day: day
        });
    }
    function fit(route) {
        var points = [data.list[from], data.list[to]].filter(Boolean);
        if (route) {
            route.segs.forEach(function (s) { s.path.forEach(function (p) { points.push({ lat: p[1], lng: p[0] }); }); });
        }
        if (!chosen) points = points.concat(found.items.map(function (it) { return it.doc; }));
        window.fitPlaceMap(points, $('routePanel').offsetHeight);
    }

    async function showRoute() {
        var mine = ++turn;
        var a = data.list[from], b = data.list[to], via = chosen && chosen.doc;
        if (!b && !via) { // 주변만 볼 때는 고르기 전까지 길이 없다
            window.drawPlaceRoute(null);
            renderStatus(null);
            fit(null);
            return;
        }
        real = '';
        renderStatus('loading');
        var jobs = [window.loadPlaceRoute({ from: a, via: via, to: b, mode: data.mode })];
        if (b && via && !direct) jobs.push(window.loadPlaceRoute({ from: a, to: b, mode: data.mode }));
        var got = await Promise.all(jobs);
        if (mine !== turn) return;
        var route = got[0];
        if (b && !via) direct = route;
        if (got[1]) direct = got[1];
        // 한쪽만 직선 어림이면 '더 걸리는 시간'이 엉터리가 된다 — 둘 다 어림으로 맞춘다
        if (b && via && !!route.straight !== !!direct.straight) {
            route = Object.assign({}, route, { straight: true });
            route.seconds = 60 * (window.placeMinutes(a, via, data.mode) + window.placeMinutes(via, b, data.mode));
            direct = { straight: true, seconds: 60 * window.placeMinutes(a, b, data.mode) };
        }
        window.drawPlaceRoute(route);
        renderStatus(route);
        // 고른 카드의 어림값을 실제 시간으로 바꾼다
        var min = $('plList').querySelector('.on .rt-min');
        if (min && !route.straight) {
            real = window.tf(b ? 'pl_exact_more' : 'pl_exact', { n: Math.max(b ? 0 : 1, Math.round((route.seconds - (b ? direct.seconds : 0)) / 60)) });
            min.textContent = real + (chosen.type === 'pickup' ? ' · ' + window.t('tw_kind_pickup') : '');
        }
        fit(route);
    }

    // 조건이 바뀌면 후보부터 다시. 고른 곳이 아직 후보면 그대로 둔다
    function refresh() {
        if (from >= data.list.length) from = 0;
        if (to >= data.list.length || to === from) to = -1;
        var before = chosen && key(chosen);
        find();
        chosen = found.items.filter(function (it) { return key(it) === before; })[0] || null;
        direct = null;
        real = '';
        renderControls();
        renderCards();
        window.drawPlaceEnds([data.list[from], data.list[to]].filter(Boolean));
        window.drawPlacePins(found.items.map(function (it) {
            return { id: key(it), name: docName(it), label: minuteText(it), minutes: window.tf(to === -1 ? 'pl_pin' : 'pl_pin_more', { n: it.minutes }), at: it.doc };
        }), function (id) { choose(found.items.filter(function (it) { return key(it) === id; })[0]); });
        window.selectPlacePin(chosen && key(chosen));
        showRoute();
    }
    // 같은 곳을 다시 누르면 들르지 않는 길로 돌아간다
    function choose(it) {
        chosen = it === chosen ? null : it;
        real = '';
        renderCards();
        window.selectPlacePin(chosen && key(chosen));
        showRoute();
        if (chosen && window.track) window.track('places_via', { mode: data.mode, on_way: to === -1 ? 0 : 1 });
    }
    function changed() {
        save();
        refresh();
        track();
    }
    // 계측에는 장소를 담지 않는다
    function track() {
        if (!window.track) return;
        window.track('places_find', {
            mode: data.mode, minutes: data.minutes, on_way: to === -1 ? 0 : 1, results: found.within ? found.items.length : 0
        });
    }

    // ── 장소 창 ──
    function renderForm() {
        fill($('plMine'), data.list.map(function (p) {
            var li = el('li');
            li.appendChild(el('b', '', p.name));
            li.appendChild(el('span', '', p.addr || ''));
            var del = button('', window.t('pl_del'), function () { remove(p); });
            del.setAttribute('aria-label', p.name + ' ' + window.t('pl_del'));
            li.appendChild(del);
            return li;
        }));
        $('plForm').hidden = data.list.length >= window.PLACES_MAX;
        var input = $('plName');
        fill($('plNames'), NAME_KEYS.map(function (k) {
            var on = input.value === window.t(k);
            var b = button('chip' + (on ? ' selected' : ''), window.t(k), function () { input.value = window.t(k); renderForm(); });
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            return b;
        }));
    }
    function resetForm() {
        picked = null;
        $('plName').value = $('plAddr').value = '';
        window.clearFieldErrors($('plForm'));
    }
    async function submit(e) {
        e.preventDefault();
        var name = $('plName').value.trim();
        var addr = $('plAddr').value.trim();
        window.clearFieldErrors($('plForm'));
        if (!name) window.fieldError('plName', window.t('pl_err_name'), { focus: true });
        if (!addr) window.fieldError('plAddr', window.t('pl_err_addr'), { focus: !!name });
        if (!name || !addr) return;
        var btn = $('plSave');
        btn.disabled = true;
        var spot = picked;
        try {
            if (!spot) {
                spot = await window.geocodeOrPlace(addr, { quiet: true });
                addr = [spot.placeName, spot.roadAddress].filter(Boolean).join(' · ') || addr;
            }
        } catch (err) {
            console.warn('장소를 못 찾음:', err && err.message);
        }
        btn.disabled = false;
        if (!spot) { window.fieldError('plAddr', window.t('pl_err_find'), { focus: true }); return; }
        data.list.push({ name: name, addr: addr, lat: spot.lat, lng: spot.lng });
        // 둘째부터는 새 장소를 도착으로 잡아 가는 길을 바로 보인다
        from = Math.min(from, data.list.length - 1);
        to = data.list.length > 1 ? data.list.length - 1 : -1;
        if (to === from) from = 0;
        save();
        closeForm();
    }
    async function remove(p) {
        var ok = await window.nzConfirm({ title: window.tf('pl_del_q', { name: p.name }), confirm: window.t('pl_del'), danger: true });
        if (!ok) return;
        data.list.splice(data.list.indexOf(p), 1);
        from = 0;
        to = data.list.length > 1 ? 1 : -1;
        save();
        renderForm();
    }

    // ── 여닫기 ──
    function openForm() {
        resetForm();
        renderForm();
        showPanel(false); // 지도에서 고를 때 가리지 않게
        $('placesOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('placesForm', hideForm);
    }
    function hideForm() {
        $('placesOverlay').style.display = 'none';
        if (data.list.length) showMap();
        else if (window.placesMapOn) close();
    }
    function closeForm() {
        if (window.backNav) window.backNav.closed('placesForm');
        hideForm();
    }
    function showPanel(on) { $('routePanel').hidden = $('routeTop').hidden = !on; }
    function showMap() {
        showPanel(true);
        if (!window.placesMapOn) {
            window.setPlacesMap(true);
            if (window.backNav) window.backNav.open('places', hide);
        }
        refresh();
        track();
    }
    function hide() {
        turn++;
        chosen = null;
        showPanel(false);
        window.setPlacesMap(false);
    }
    function close() {
        if (window.backNav) window.backNav.closed('places');
        hide();
    }
    window.openPlaces = function () {
        window.topBar.close();
        data = window.loadPlaces();
        from = 0;
        to = data.list.length > 1 ? 1 : -1;
        if (data.list.length) showMap(); else openForm();
    };

    $('plOpen').addEventListener('click', window.openPlaces);
    $('plClose').addEventListener('click', closeForm);
    $('placesOverlay').addEventListener('click', function (e) { if (e.target === this) closeForm(); });
    $('plForm').addEventListener('submit', submit);
    $('plName').addEventListener('input', renderForm);
    $('plAddr').addEventListener('input', function () { picked = null; });
    $('plMap').addEventListener('click', function () {
        window.startMapPicker({
            overlay: 'placesOverlay', input: 'plAddr',
            resolve: function (r) { if (r.ok) picked = r.coords; }
        });
    });
    $('rtClose').addEventListener('click', close);
    // 손잡이: 팀 상세 시트처럼 쓸어내려 닫는다. 높이의 40%를 넘기거나(남은 60% 아래) 아래로 던지면 닫힘
    (function () {
        var bar = $('rtHandle'), panel = $('routePanel'), y0 = null, y = 0, t = 0, v = 0;
        bar.addEventListener('click', function (e) { if (e.detail === 0) close(); }); // 키보드·화면 낭독기
        bar.addEventListener('pointerdown', function (e) {
            bar.setPointerCapture(e.pointerId);
            y0 = y = e.clientY; t = e.timeStamp; v = 0;
            panel.style.transition = 'none';
        });
        bar.addEventListener('pointermove', function (e) {
            if (y0 === null) return;
            if (e.timeStamp > t) v = 0.7 * (e.clientY - y) / (e.timeStamp - t) + 0.3 * v; // px/ms
            y = e.clientY; t = e.timeStamp;
            panel.style.transform = 'translateY(' + Math.max(0, y - y0) + 'px)';
        });
        function end(e) {
            if (y0 === null) return;
            var gone = y - y0;
            if (e.timeStamp - t > 100) v = 0; // 멈췄다 놓으면 던진 것이 아니다
            y0 = null;
            var shut = e.type === 'pointerup' && gone > 0 && (v > 0.5 || gone > panel.offsetHeight * 0.4);
            panel.style.transition = shut || (window.calmMotion && window.calmMotion()) ? '' : 'transform 0.3s ease-out';
            panel.style.transform = '';
            if (shut) close();
        }
        bar.addEventListener('pointerup', end);
        bar.addEventListener('pointercancel', end);
    })();
    $('plEdit').addEventListener('click', openForm);
    $('plSwap').addEventListener('click', function () { var x = from; from = to; to = x; changed(); });
    $('plFrom').addEventListener('change', function () { var x = from; from = +this.value; if (to === from) to = x; changed(); });
    $('plTo').addEventListener('change', function () { to = +this.value; changed(); });
    $('plTime').addEventListener('change', function () { data.minutes = +this.value; changed(); });
    $('plDay').addEventListener('change', function () { day = this.value; changed(); });
    document.addEventListener('nurungji:langchange', function () {
        if (!$('routePanel').hidden) refresh();
    });
})();
