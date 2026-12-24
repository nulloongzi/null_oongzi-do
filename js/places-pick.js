// places-pick.js — 내 장소 정하기: 찾기 → 목록에서 고르기 → 지도에서 확인하고 이름 붙이기(배달앱 주소 설정과 같은 순서).
//   · 찾는 창(#placesOverlay): 검색칸, 지도에서 고르기, 담아 둔 장소. 집·회사는 비어 있으면 '추가' 줄로 먼저 권한다
//   · 확인 화면(#placeSpot): 가운데 핀 아래로 지도를 움직여 맞추면 주소가 따라 바뀐다
// 배달앱의 '현재 위치로 찾기'는 두지 않는다: 이 기능은 좌표를 서버(경로)로 보내므로 GPS 를 쓰지 않기로 했다(docs/places.md).
// 상세주소(동·호)도 받지 않는다 — 길 찾기에 쓰이지 않는 집 정보다.
// Depends on: places.js, places-map.js, i18n.js, dom-utils.js(placeQueryVariants), back-nav.js, field-error.js, dialog.js
(function () {
    var NAME_KEYS = ['pl_n_home', 'pl_n_work', 'pl_n_school', 'pl_n_family'];
    var ICONS = {
        pl_n_home: 'M4 11.5 12 4.5l8 7M6 10v9.5h12V10',
        pl_n_work: 'M4 8.5h16v11H4zM9 8.5V5.5h6v3M4 13h16',
        pl_n_school: 'M3 9.5 12 5l9 4.5-9 4.5zM7 12v4.5c3 2 7 2 10 0V12',
        spot: 'M12 20.5s6.5-6 6.5-10.7a6.5 6.5 0 0 0-13 0c0 4.7 6.5 10.7 6.5 10.7zM12 12.2a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z'
    };
    var data, save, done;
    var turn = 0;        // 늦게 온 옛 검색 결과를 버린다
    var timer = 0;
    var editing = null;  // 고치는 중인 장소
    var name = '';       // 고른 이름. '' = 직접 입력
    var spot = null;     // { name, road, jibun, lat, lng, addr }
    var pin = null;      // 확인 화면에서 핀이 서 있는 화면 자리

    function $(id) { return document.getElementById(id); }
    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text; // 이용자가 쓴 글은 글자로만
        return e;
    }
    function fill(box, nodes) {
        box.textContent = '';
        nodes.forEach(function (n) { box.appendChild(n); });
    }
    function icon(key) {
        var s = el('span', 'pl-ic');
        s.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="' + (ICONS[key] || ICONS.spot) + '"/></svg>';
        return s;
    }
    window.placeIcon = function (name) { return icon(iconOf(name)); }; // 장소 이름에 맞는 그림
    function row(key, title, lines, onClick) {
        var b = el('button', 'pl-row');
        b.type = 'button';
        b.appendChild(icon(key));
        var box = el('span', 'pl-text');
        box.appendChild(typeof title === 'string' ? el('b', '', title) : title);
        lines.filter(Boolean).forEach(function (t) { box.appendChild(el('span', '', t)); });
        b.appendChild(box);
        b.addEventListener('click', onClick);
        return b;
    }
    function iconOf(n) {
        return NAME_KEYS.filter(function (k) { return window.t(k) === n; })[0] || 'spot';
    }
    function free(k) { return !data.list.some(function (p) { return p !== editing && p.name === window.t(k); }); }

    // ── 찾는 창 ──
    function renderMine() {
        var full = data.list.length >= window.PLACES_MAX;
        $('plFind').hidden = full;
        $('plNote').textContent = window.t(full ? 'pl_full' : 'pl_private');
        var rows = [];
        editing = null;
        if (!full) {
            ['pl_n_home', 'pl_n_work'].filter(free).forEach(function (k) {
                var li = el('li');
                li.appendChild(row(k, window.tf('pl_add', { name: window.t(k) }), [], function () {
                    name = window.t(k);
                    $('plQuery').placeholder = window.tf('pl_find_ph_of', { name: name });
                    $('plQuery').focus();
                }));
                rows.push(li);
            });
        }
        data.list.forEach(function (p) {
            var li = el('li');
            li.appendChild(row(iconOf(p.name), p.name, [p.addr], function () {
                editing = p;
                name = NAME_KEYS.some(function (k) { return window.t(k) === p.name; }) ? p.name : '';
                openSpot({ lat: p.lat, lng: p.lng, addr: p.addr });
            }));
            var del = el('button', 'pl-del', window.t('pl_del'));
            del.type = 'button';
            del.setAttribute('aria-label', p.name + ' ' + window.t('pl_del'));
            del.addEventListener('click', function () { remove(p); });
            li.appendChild(del);
            rows.push(li);
        });
        fill($('plMine'), rows);
    }
    async function remove(p) {
        var ok = await window.nzConfirm({ title: window.tf('pl_del_q', { name: p.name }), confirm: window.t('pl_del'), danger: true });
        if (!ok) return;
        var at = data.list.indexOf(p);
        data.list.splice(at, 1);
        // 내 일정은 장소를 번호로 가리킨다
        if (data.me) data.me.rows.forEach(function (r) { r.place = r.place === at ? -1 : r.place > at ? r.place - 1 : r.place; });
        save();
        renderMine();
    }

    // 찾은 말을 굵게 보여 맞는 결과를 빨리 고르게 한다
    function marked(text, q) {
        var b = el('b'), i = text.toLowerCase().indexOf(q.toLowerCase());
        if (i < 0) { b.textContent = text; return b; }
        b.appendChild(document.createTextNode(text.slice(0, i)));
        b.appendChild(el('mark', '', text.slice(i, i + q.length)));
        b.appendChild(document.createTextNode(text.slice(i + q.length)));
        return b;
    }
    function ask(run) {
        return new Promise(function (ok, fail) {
            run(function (list, status) {
                var S = kakao.maps.services.Status;
                if (status === S.ERROR) fail(new Error('SEARCH_ERROR')); else ok(status === S.OK ? list : []);
            });
        });
    }
    // 주소와 장소 이름을 함께 찾는다. '광남초등학교 체육관'처럼 뒤에 붙은 말 때문에 없으면 떼고 다시
    window.searchPlaces = async function (q) {
        var svc = kakao.maps.services;
        var addrs = ask(function (cb) { new svc.Geocoder().addressSearch(q, cb, { size: 5 }); }).catch(function () { return null; });
        var places = null, words = window.placeQueryVariants(q);
        try {
            for (var i = 0; i < words.length && !(places && places.length); i++) {
                places = await ask(function (cb) { new svc.Places().keywordSearch(words[i], cb, { size: 10 }); });
            }
        } catch (e) { places = null; }
        addrs = await addrs;
        if (!addrs && !places) throw new Error('SEARCH_ERROR');
        return window.placeHits(addrs, places);
    };
    async function search() {
        clearTimeout(timer);
        var q = $('plQuery').value.trim(), mine = ++turn;
        $('plHits').hidden = $('plSay').hidden = !q;
        $('plMine').hidden = $('plMap').hidden = !!q;
        if (!q) return;
        var hits = null;
        if (q.length > 1) {
            if (!$('plHits').children.length) $('plSay').textContent = window.t('pl_searching');
            try { hits = await window.searchPlaces(q); } catch (e) { console.warn('장소 검색 실패:', e && e.message); }
            if (mine !== turn) return;
            $('plSay').textContent = !hits ? window.t('pl_find_fail') : hits.length ? window.tf('pl_hits', { n: hits.length }) : window.tf('pl_no_hit', { q: q });
        } else {
            $('plSay').textContent = window.t('pl_type_more');
        }
        $('plSay').classList.toggle('pl-quiet', !!(hits && hits.length));
        $('plMap').hidden = !!(hits && hits.length);
        fill($('plHits'), (hits || []).map(function (h) {
            var li = el('li');
            li.appendChild(row('spot', marked(h.name || h.road || h.jibun, q), [
                h.name ? h.road || h.jibun : '', h.road && h.jibun ? window.tf('pl_jibun', { addr: h.jibun }) : ''
            ], function () { openSpot(h); }));
            return li;
        }));
    }

    // ── 지도에서 확인 ──
    function addrOf(s) { return s.addr || [s.name, s.road || s.jibun].filter(Boolean).join(' · '); }
    function renderSpot() {
        $('spName').textContent = spot ? (spot.name || spot.road || spot.jibun || spot.addr) : window.t('pl_locating');
        $('spAddr').textContent = spot && spot.name ? spot.road || spot.jibun : '';
        $('spSave').disabled = !spot;
    }
    function renderNames() {
        var keys = NAME_KEYS.filter(free);
        fill($('plNames'), keys.map(function (k) { return window.t(k); }).concat('').map(function (n) {
            var b = el('button', 'chip' + (n === name ? ' selected' : ''), n || window.t('pl_n_own'));
            b.type = 'button';
            b.setAttribute('aria-pressed', n === name ? 'true' : 'false');
            b.addEventListener('click', function () {
                name = n;
                window.clearFieldErrors($('placeSpot'));
                renderNames();
                if (!n) $('plName').focus();
            });
            return b;
        }));
        $('plName').hidden = !!name;
    }
    function at() { return window.map.getProjection().coordsFromContainerPoint(new kakao.maps.Point(pin.x, pin.y)); }
    function moved() {
        if (!pin) return;
        var c = at(), here = { lat: c.getLat(), lng: c.getLng() };
        // 고른 자리 그대로면(지도를 막 맞췄을 때) 장소 이름을 지키고, 옮겼으면 주소를 다시 읽는다
        if (spot && window.placeKm(spot, here) < 0.01) return;
        var mine = ++turn;
        spot = null;
        renderSpot();
        new kakao.maps.services.Geocoder().coord2Address(here.lng, here.lat, function (list, status) {
            if (mine !== turn || !pin) return;
            var r = status === kakao.maps.services.Status.OK && list[0], road = r && r.road_address;
            spot = {
                name: (road && road.building_name) || '', road: (road && road.address_name) || '',
                jibun: (r && r.address && r.address.address_name) || (road ? '' : window.t('reg_map_loc')), lat: here.lat, lng: here.lng
            };
            renderSpot();
        });
    }
    // s 가 없으면 지금 보고 있던 지도 자리에서 시작한다
    function openSpot(s) {
        turn++;
        clearTimeout(timer);
        if (document.activeElement) document.activeElement.blur();
        spot = s || null;
        if (!editing && (!name || !NAME_KEYS.some(function (k) { return window.t(k) === name && free(k); }))) {
            var k = NAME_KEYS.slice(0, 2).filter(free)[0]; // 집·회사가 있으면 넘겨짚지 않고 직접 적게 둔다
            name = k ? window.t(k) : '';
        }
        $('plName').value = editing && !name ? editing.name : '';
        $('placesOverlay').style.display = 'none';
        $('placeSpot').hidden = false;
        renderNames();
        renderSpot();
        var box = $('map').getBoundingClientRect();
        pin = { x: box.width / 2, y: (box.height - $('spPanel').offsetHeight + 40) / 2 };
        $('spPin').style.top = pin.y + 'px';
        window.map.setLevel(s ? 3 : Math.min(5, window.map.getLevel()));
        if (s) {
            window.map.setCenter(new kakao.maps.LatLng(s.lat, s.lng));
            // 핀은 아래 패널만큼 위에 있으니 그만큼 지도를 민다
            window.map.setCenter(window.map.getProjection().coordsFromContainerPoint(
                new kakao.maps.Point(box.width / 2, box.height - pin.y)));
        } else {
            moved();
        }
        kakao.maps.event.addListener(window.map, 'idle', moved);
        if (window.backNav) window.backNav.open('placesSpot', hideSpot);
    }
    function leaveSpot() {
        turn++;
        pin = null;
        kakao.maps.event.removeListener(window.map, 'idle', moved);
        $('placeSpot').hidden = true;
        window.clearFieldErrors($('placeSpot'));
    }
    function hideSpot() {
        leaveSpot();
        editing = null;
        $('placesOverlay').style.display = 'flex';
    }
    function submit(e) {
        e.preventDefault();
        var n = name || $('plName').value.trim();
        if (!n) { window.fieldError('plName', window.t('pl_err_name'), { focus: true }); return; }
        if (!spot) return;
        var p = { name: n, addr: addrOf(spot), lat: spot.lat, lng: spot.lng };
        var added = editing ? undefined : data.list.length;
        if (editing) Object.assign(editing, p); // 고쳐도 같은 장소다(고치던 일정 줄이 이것으로 다시 찾는다)
        else data.list.push(p);
        save();
        leaveSpot();
        if (window.backNav) window.backNav.closed('placesSpot');
        close(added);
    }

    // ── 여닫기 ──
    function hide(added) {
        turn++;
        clearTimeout(timer);
        editing = null;
        $('placesOverlay').style.display = 'none';
        done(added);
    }
    function close(added) {
        if (window.backNav) window.backNav.closed('placesForm');
        hide(added);
    }
    // d = 장소 목록, onSave() = 기기에 저장, onDone(새 장소 번호) = 닫힐 때. 새로 담지 않았으면 번호가 없다
    window.pickPlace = function (d, onSave, onDone) {
        data = d; save = onSave; done = onDone;
        name = '';
        $('plQuery').value = '';
        $('plQuery').placeholder = window.t('pl_find_ph');
        fill($('plHits'), []);
        search();
        renderMine();
        $('placesOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('placesForm', function () { hide(); });
    };

    $('plClose').addEventListener('click', function () { close(); });
    $('placesOverlay').addEventListener('click', function (e) { if (e.target === this) close(); });
    $('plQuery').addEventListener('input', function () {
        clearTimeout(timer);
        if (!this.value.trim()) search(); else timer = setTimeout(search, 300);
    });
    $('plFind').addEventListener('submit', function (e) { e.preventDefault(); search(); });
    $('plMap').addEventListener('click', function () { openSpot(null); });
    $('spBack').addEventListener('click', function () {
        if (window.backNav) window.backNav.closed('placesSpot');
        hideSpot();
    });
    $('spForm').addEventListener('submit', submit);
})();
