// places-map.js — 내 장소 지도: 실제 경로 불러오기와 지도에 그리기(경로선 · 들를 곳 핀 · 출발/도착).
// 무엇을 보일지는 places-ui.js 가 정하고, 여기는 그리기만 한다. 경로는 서버 placeRoute(카카오 경로 API)에서 받는다.
// 카카오 정책상 받은 경로를 저장해 두고 다시 쓰지 않는다. 지금 화면에 그릴 때만 쓴다.
// Depends on: map-core.js(window.map), places.js, pickup-data.js(ensureUid), firebase-init.js
(function () {
    // 우리 배구공 핀(노랑·빨강과 같은 그림)의 갈색. 고른 곳만 진하게, 나머지는 연하게
    var PIN = './assets/marker_brown_light.png', PIN_ON = './assets/marker_brown.png';
    var lines = [];
    var pins = [];   // [{ overlay, el, id }]
    var ends = [];

    function ready() { return !!(window.map && window.kakao && kakao.maps && kakao.maps.CustomOverlay); }
    function latlng(p) { return new kakao.maps.LatLng(p.lat, p.lng); }
    function clear(list) { list.forEach(function (o) { (o.overlay || o).setMap(null); }); list.length = 0; }

    // ── 경로 ──
    // q = { from, via, to, mode } (via·to 중 하나는 없을 수 있다) → { seconds, segs, straight }
    // 못 받으면(한도 초과·끊김) 직선 어림으로 대신한다 — 화면은 '약'과 점선으로 구분한다.
    window.straightPlaceRoute = function (q) {
        var stops = [q.from, q.via, q.to].filter(Boolean), min = 0;
        for (var i = 1; i < stops.length; i++) min += window.placeMinutes(stops[i - 1], stops[i], q.mode);
        return {
            seconds: min * 60, straight: true,
            segs: [{ kind: 'straight', name: '', path: stops.map(function (p) { return [p.lng, p.lat]; }) }]
        };
    };
    window.loadPlaceRoute = function (q) {
        function at(p) { return { lat: p.lat, lng: p.lng }; } // 이름·주소는 보내지 않는다
        return Promise.resolve().then(window.ensureUid).then(function () {
            var data = { from: at(q.from), to: at(q.to || q.via), mode: q.mode };
            if (q.to && q.via) data.via = at(q.via);
            return window.firebaseCallable('placeRoute')(data);
        }).then(function (res) { return res.data; }).catch(function (e) {
            console.warn('경로를 못 받음:', e && e.message);
            return window.straightPlaceRoute(q);
        });
    };

    // ── 그리기 ──
    function line(path, opts) {
        var l = new kakao.maps.Polyline(Object.assign({
            map: window.map, path: path, strokeOpacity: 1, strokeStyle: 'solid'
        }, opts));
        lines.push(l);
    }
    window.drawPlaceRoute = function (route) {
        if (!ready()) return;
        clear(lines);
        if (!route) return;
        var color = getComputedStyle(document.documentElement).getPropertyValue('--nurungji-dark').trim();
        var paths = route.segs.map(function (s) { return s.path.map(function (p) { return new kakao.maps.LatLng(p[1], p[0]); }); });
        // 흰 테두리를 먼저 다 깔아야 구간이 이어지는 곳에서 선이 끊겨 보이지 않는다
        if (!route.straight) paths.forEach(function (p) { line(p, { strokeWeight: 11, strokeColor: '#ffffff', zIndex: 1 }); });
        paths.forEach(function (p, i) {
            var dotted = route.straight || (route.segs[i].kind === 'walk' && route.segs.length > 1);
            line(p, { strokeWeight: dotted ? 5 : 7, strokeColor: color, strokeStyle: dotted ? 'shortdot' : 'solid', zIndex: 2 });
        });
    };

    function overlay(p, el, yAnchor, z) {
        return new kakao.maps.CustomOverlay({ map: window.map, position: latlng(p), content: el, xAnchor: 0.5, yAnchor: yAnchor, zIndex: z, clickable: true });
    }
    // list = [{ id, name, minutes, label, at, late }] — minutes 는 핀 위에 적을 짧은 글, label 은 화면 읽기용
    window.drawPlacePins = function (list, onPick) {
        if (!ready()) return;
        clear(pins);
        list.forEach(function (it) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'rt-pin';
            var img = document.createElement('img');
            img.alt = '';
            img.src = PIN;
            b.appendChild(img);
            var tag = document.createElement('span');
            tag.textContent = it.minutes;
            b.appendChild(tag);
            b.setAttribute('aria-label', it.name + ', ' + it.label);
            b.addEventListener('click', function () { onPick(it.id); });
            pins.push({ id: it.id, el: b, img: img, tag: tag, item: it, overlay: overlay(it.at, b, 1, 10) });
        });
    };
    window.selectPlacePin = function (id) {
        pins.forEach(function (p) {
            var on = p.id === id;
            p.el.classList.toggle('on', on);
            p.el.setAttribute('aria-pressed', on ? 'true' : 'false');
            p.tag.classList.toggle('late', !on && !!p.item.late);
            p.tag.textContent = on ? p.item.name : p.item.minutes;
            p.img.src = on ? PIN_ON : PIN;
            p.overlay.setZIndex(on ? 30 : 10);
        });
        tidySoon();
    };

    // 핀이 몰리면 시간표가 서로 덮어 못 읽는다. 고른 곳 → 가까운 곳 순서로 자리를 주고, 겹치는 시간표는 숨긴다.
    // 지도를 당기면 자리가 나는 만큼 다시 나온다.
    function hits(a, b) { return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; }
    function tidy() {
        function box(el) { return el.getBoundingClientRect(); }
        var tags = pins.map(function (p) { return box(p.tag); });
        var balls = pins.map(function (p) { return box(p.img); });
        var taken = ends.map(function (e) { return box(e.getContent()); });
        var order = pins.map(function (p, i) { return i; }).sort(function (a, b) {
            return pins[b].el.classList.contains('on') - pins[a].el.classList.contains('on') || a - b;
        });
        order.forEach(function (i) {
            var on = pins[i].el.classList.contains('on');
            var free = on || !(taken.some(function (t) { return hits(t, tags[i]); }) ||
                balls.some(function (b, j) { return j !== i && hits(b, tags[i]); }));
            pins[i].el.classList.toggle('quiet', !free);
            if (free) taken.push(tags[i]);
        });
    }
    var tidying = 0;
    function tidySoon() {
        cancelAnimationFrame(tidying);
        tidying = requestAnimationFrame(tidy);
    }
    window.drawPlaceEnds = function (list) {
        if (!ready()) return;
        clear(ends);
        list.forEach(function (p) {
            var el = document.createElement('div');
            el.className = 'rt-end';
            el.textContent = p.name;
            ends.push(overlay(p, el, 0.5, 20));
        });
    };

    // 점들이 아래 패널에 가리지 않게 맞춘다
    window.fitPlaceMap = function (points, bottom) {
        if (!ready() || !points.length) return;
        var b = new kakao.maps.LatLngBounds();
        points.forEach(function (p) { b.extend(latlng(p)); });
        window.map.setBounds(b, 90, 50, bottom + 30, 50);
    };

    // ── 켜고 끄기: 켜 둔 동안 평소 핀은 걷는다 ──
    var listening = false;
    window.clearPlaceDraw = function () { clear(lines); clear(pins); clear(ends); };
    window.setPlacesMap = function (on) {
        if (on && !listening && ready() && kakao.maps.event) {
            listening = true;
            kakao.maps.event.addListener(window.map, 'idle', tidySoon);
        }
        window.placesMapOn = on;
        document.body.classList.toggle('route-mode', on);
        if (on) {
            if (window.clearClubMarkers) window.clearClubMarkers();
            if (window.clearPickupMarkers) window.clearPickupMarkers();
            return;
        }
        window.clearPlaceDraw();
        if (window.currentTab === 'pickup') {
            if (window.renderPickupMarkers) window.renderPickupMarkers();
        } else if (window.initMarkers) {
            window.initMarkers();
            window.applyFilters();
        }
    };
})();
