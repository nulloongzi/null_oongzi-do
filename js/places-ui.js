// places-ui.js — 내 장소 창: 장소 고르기·더하기, 이동수단·시간·요일, 갈 수 있는 팀과 픽업 목록.
// 검색 창(돋보기)의 '내 장소에서 찾기'로 연다. 계산과 저장은 places.js.
// Depends on: places.js, i18n.js, registration.js(geocodeOrPlace · startMapPicker), this-week-ui.js(openPlayRef),
//             top-bar.js, back-nav.js, field-error.js, dialog.js
(function () {
    var MODE_ICON = { walk: '🚶', bike: '🚲', pm: '🛴', transit: '🚇', car: '🚗' };
    var NAME_KEYS = ['pl_n_home', 'pl_n_work', 'pl_n_school', 'pl_n_family'];
    var DAYS = ['월', '화', '수', '목', '금', '토', '일'];

    var data = window.loadPlaces();
    var from = 0;        // 고른 장소
    var to = -1;         // 가는 길의 도착 장소. -1 = 이 장소 주변
    var day = '';
    var adding = false;
    var picked = null;   // 지도에서 고른 좌표. 주소를 다시 쓰면 지운다

    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text; // 이용자가 쓴 글은 글자로만
        return e;
    }
    function chip(text, on, onClick) {
        var b = el('button', 'chip' + (on ? ' selected' : ''), text);
        b.type = 'button';
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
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

    // ── 그리기 ──
    function render() {
        var list = data.list;
        if (!list.length) adding = true;
        if (from >= list.length) from = 0;
        if (to >= list.length || to === from) to = -1;

        var chips = list.map(function (p, i) {
            return chip(p.name, !adding && i === from, function () { adding = false; from = i; render(); });
        });
        if (list.length && list.length < window.PLACES_MAX) {
            var add = chip(window.t('pl_add'), adding, function () { adding = !adding; render(); });
            chips.push(add);
        }
        fill($('plChips'), chips);
        $('plForm').hidden = !adding;
        $('plFind').hidden = adding;
        if (adding) renderNames(); else renderFind();
    }

    function renderNames() {
        var input = $('plName');
        fill($('plNames'), NAME_KEYS.map(function (k) {
            return chip(window.t(k), input.value === window.t(k), function () { input.value = window.t(k); renderNames(); });
        }));
    }

    function renderFind() {
        var place = data.list[from];
        $('plAddrLine').textContent = place.addr || '';
        fill($('plModes'), window.PLACE_MODES.map(function (m) {
            return chip(MODE_ICON[m] + ' ' + window.t('pl_m_' + m), m === data.mode, function () { data.mode = m; changed(); });
        }));
        var others = data.list.map(function (p, i) { return [i, window.tf('pl_on_way', { name: p.name })]; })
            .filter(function (o) { return o[0] !== from; });
        options($('plTo'), [[-1, window.t('pl_around')]].concat(others), to);
        $('plTo').hidden = !others.length;
        options($('plTime'), window.PLACE_TIMES.map(function (n) {
            return [n, window.tf(to === -1 ? 'pl_within' : 'pl_detour', { n: n })];
        }), data.minutes);
        options($('plDay'), [['', window.t('pl_any_day')]].concat(DAYS.map(function (d) { return [d, window.i18nDay(d)]; })), day);
        renderResults(place);
    }

    function find() {
        return window.findFromPlace(window.clubs, window.pickupGames, {
            from: data.list[from], to: data.list[to], mode: data.mode, minutes: data.minutes, day: day
        });
    }

    function renderResults(place) {
        var r = find();
        $('plCount').textContent = r.within ? window.tf('pl_found', { n: r.items.length })
            : window.t(r.items.length ? 'pl_none_near' : 'pl_none');
        fill($('plList'), r.items.map(function (it) { return row(it, place); }));
    }

    function row(it, place) {
        var d = it.doc;
        var li = el('li', 'pl-row');
        var main = el('button', 'pl-row-main');
        main.type = 'button';
        var top = el('span', 'pl-row-top');
        top.appendChild(el('b', '', window.tf(to === -1 ? 'pl_min' : 'pl_min_more', { n: it.minutes })));
        if (it.type === 'pickup') top.appendChild(el('span', 'tw-badge', window.t('tw_kind_pickup')));
        main.appendChild(top);
        main.appendChild(el('span', 'pl-row-name', d.name || d.title));
        var when = d.schedule || d.schedule_text;
        main.appendChild(el('span', 'pl-row-sub', [window.twShortPlace(d.address), when]
            .filter(Boolean).join(' · ')));
        main.addEventListener('click', function () {
            close();
            window.openPlayRef(it.type, d.id);
        });
        li.appendChild(main);
        var a = el('a', 'tw-contact', window.t('pl_route'));
        a.href = window.placeRouteUrl(place, d, data.mode, window.t('pl_start'));
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        li.appendChild(a);
        return li;
    }

    // 조건이 바뀔 때마다 기억하고 다시 찾는다. 계측에는 장소를 담지 않는다
    function changed() {
        save();
        render();
        track();
    }
    function track() {
        if (!window.track || !data.list.length) return;
        var r = find();
        window.track('places_find', {
            mode: data.mode, minutes: data.minutes, on_way: to === -1 ? 0 : 1, results: r.within ? r.items.length : 0
        });
    }

    // ── 장소 더하기 ──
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
        from = data.list.length - 1;
        to = -1;
        adding = false;
        resetForm();
        changed();
    }
    async function remove() {
        var p = data.list[from];
        var ok = await window.nzConfirm({ title: window.tf('pl_del_q', { name: p.name }), confirm: window.t('pl_del'), danger: true });
        if (!ok) return;
        data.list.splice(data.list.indexOf(p), 1);
        from = 0;
        to = -1;
        save();
        render();
    }

    // ── 여닫기 ──
    function hide() { $('placesOverlay').style.display = 'none'; }
    function close() {
        hide();
        if (window.backNav) window.backNav.closed('places');
    }
    window.openPlaces = function () {
        window.topBar.close();
        data = window.loadPlaces();
        adding = false;
        resetForm();
        render();
        $('placesOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('places', hide);
        track();
    };

    $('plOpen').addEventListener('click', window.openPlaces);
    $('plClose').addEventListener('click', close);
    $('placesOverlay').addEventListener('click', function (e) { if (e.target === this) close(); });
    $('plForm').addEventListener('submit', submit);
    $('plName').addEventListener('input', renderNames);
    $('plAddr').addEventListener('input', function () { picked = null; });
    $('plMap').addEventListener('click', function () {
        window.startMapPicker({
            overlay: 'placesOverlay', input: 'plAddr',
            resolve: function (r) { if (r.ok) picked = r.coords; }
        });
    });
    $('plDelete').addEventListener('click', remove);
    $('plTo').addEventListener('change', function () { to = +this.value; changed(); });
    $('plTime').addEventListener('change', function () { data.minutes = +this.value; changed(); });
    $('plDay').addEventListener('change', function () { day = this.value; changed(); });
    document.addEventListener('nurungji:langchange', function () {
        if ($('placesOverlay').style.display === 'flex') render();
    });
})();
