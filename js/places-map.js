// places-map.js — 내 장소 지도: 실제 경로 불러오기와 지도에 그리기(경로선 · 들를 곳 핀 · 출발/도착).
// 무엇을 보일지는 places-ui.js 가 정하고, 여기는 그리기만 한다. 경로는 서버 placeRoute(카카오 경로 API)에서 받는다.
// 카카오 정책상 받은 경로를 저장해 두고 다시 쓰지 않는다. 지금 화면에 그릴 때만 쓴다.
// Depends on: map-core.js(window.map), places.js, pickup-data.js(ensureUid), firebase-init.js
(function () {
    var PIN = '<svg viewBox="0 0 40 53" aria-hidden="true"><path d="M20 0C9 0 0 9 0 20c0 14 20 33 20 33s20-19 20-33C40 9 31 0 20 0z" fill="var(--route-color)"/>' +
        '<circle cx="20" cy="20" r="8" fill="#fff"/></svg>';
    var lines = [];
    var pins = [];   // [{ overlay, el, id }]
    var ends = [];

    function ready() { return !!(window.map && window.kakao && kakao.maps && kakao.maps.CustomOverlay); }
    function latlng(p) { return new kakao.maps.LatLng(p.lat, p.lng); }
    function clear(list) { list.forEach(function (o) { (o.overlay || o).setMap(null); }); list.length = 0; }

    // ── 경로 ──
    // q = { from, via, to, mode } (via·to 중 하나는 없을 수 있다) → { seconds, segs, straight }
    // 못 받으면(한도 초과·끊김) 직선 어림으로 대신한다 — 화면은 '약'과 점선으로 구분한다.
    window.loadPlaceRoute = function (q) {
        var stops = [q.from, q.via, q.to].filter(Boolean);
        function straight() {
            var min = 0;
            for (var i = 1; i < stops.length; i++) min += window.placeMinutes(stops[i - 1], stops[i], q.mode);
            return {
                seconds: min * 60, straight: true,
                segs: [{ kind: 'straight', name: '', path: stops.map(function (p) { return [p.lng, p.lat]; }) }]
            };
        }
        function at(p) { return { lat: p.lat, lng: p.lng }; } // 이름·주소는 보내지 않는다
        return Promise.resolve().then(window.ensureUid).then(function () {
            var data = { from: at(q.from), to: at(q.to || q.via), mode: q.mode };
            if (q.to && q.via) data.via = at(q.via);
            return window.firebaseCallable('placeRoute')(data);
        }).then(function (res) { return res.data; }).catch(function (e) {
            console.warn('경로를 못 받음:', e && e.message);
            return straight();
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
        var color = getComputedStyle(document.documentElement).getPropertyValue('--route-color').trim();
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
    // list = [{ id, name, minutes, label, at }] — minutes 는 핀 위에 적을 짧은 글, label 은 화면 읽기용
    window.drawPlacePins = function (list, onPick) {
        if (!ready()) return;
        clear(pins);
        list.forEach(function (it) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'rt-pin';
            b.innerHTML = PIN; // 정적 SVG
            var tag = document.createElement('span');
            tag.textContent = it.minutes;
            b.appendChild(tag);
            b.setAttribute('aria-label', it.name + ', ' + it.label);
            b.addEventListener('click', function () { onPick(it.id); });
            pins.push({ id: it.id, el: b, tag: tag, item: it, overlay: overlay(it.at, b, 1, 10) });
        });
    };
    window.selectPlacePin = function (id) {
        pins.forEach(function (p) {
            var on = p.id === id;
            p.el.classList.toggle('on', on);
            p.el.setAttribute('aria-pressed', on ? 'true' : 'false');
            p.tag.textContent = on ? p.item.name : p.item.minutes;
            p.overlay.setZIndex(on ? 30 : 10);
        });
    };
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
    window.setPlacesMap = function (on) {
        window.placesMapOn = on;
        document.body.classList.toggle('route-mode', on);
        if (on) {
            if (window.clearClubMarkers) window.clearClubMarkers();
            if (window.clearPickupMarkers) window.clearPickupMarkers();
            return;
        }
        clear(lines); clear(pins); clear(ends);
        if (window.currentTab === 'pickup') {
            if (window.renderPickupMarkers) window.renderPickupMarkers();
        } else if (window.initMarkers) {
            window.initMarkers();
            window.applyFilters();
        }
    };
})();
