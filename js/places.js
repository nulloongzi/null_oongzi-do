// places.js — 내 장소(집·회사 등)에서 갈 수 있는 팀·픽업 찾기의 계산과 기기 저장. 화면은 places-ui.js.
// 앱 lib/services/my_places.dart 와 같은 식·같은 값이라 함께 고친다(같은 표로 두 쪽을 검사한다).
//
// 후보를 고를 때는 직선거리로 어림한다: 분 = 준비 + 직선거리 × 우회(1.3) ÷ 속도. 팀마다 경로를 묻지 않으려는 것.
// 강·산은 모르므로 화면엔 '약 N분'으로 쓰고, 고른 한 곳만 실제 경로로 다시 계산한다(places-map.js). 근거는 docs/places.md.
(function () {
    var KEY = 'nulloong_places';
    var DETOUR = 1.3;
    var MODES = {
        walk: { prep: 0, kmh: 4.5, kakao: 'walk' },
        bike: { prep: 3, kmh: 12, kakao: 'bicycle' },
        pm: { prep: 3, kmh: 14, kakao: 'bicycle' }, // 카카오맵에 킥보드 길찾기가 없다
        transit: { prep: 15, kmh: 24, kakao: 'traffic' },
        car: { prep: 7, kmh: 22, farKmh: 40, kakao: 'car' } // 길 10km 뒤로는 빠른 길을 탄다고 본다
    };
    var CAR_NEAR_KM = 10;

    window.PLACE_MODES = Object.keys(MODES);
    window.PLACE_TIMES = [15, 30, 45, 60, 90];
    window.PLACES_MAX = 5;

    function hasSpot(o) { return !!o && typeof o.lat === 'number' && typeof o.lng === 'number' && isFinite(o.lat) && isFinite(o.lng); }

    // ── 기기 저장: 장소와 마지막으로 고른 조건. 서버로 보내지 않는다 ──
    window.loadPlaces = function () {
        var d = null;
        try { d = JSON.parse(localStorage.getItem(KEY)); } catch (e) { /* 깨진 값은 처음부터 */ }
        d = d && typeof d === 'object' ? d : {};
        return {
            list: (Array.isArray(d.list) ? d.list : []).filter(function (p) {
                return hasSpot(p) && typeof p.name === 'string' && p.name;
            }).slice(0, window.PLACES_MAX),
            mode: window.PLACE_MODES.indexOf(d.mode) !== -1 ? d.mode : 'transit',
            minutes: window.PLACE_TIMES.indexOf(d.minutes) !== -1 ? d.minutes : 60
        };
    };
    window.savePlaces = function (d) {
        try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch (e) { return false; }
    };

    // ── 주소·장소 검색 결과를 고르기 좋은 한 모양으로 ──
    // 카카오 주소 검색과 장소(키워드) 검색 결과를 합친다. 주소가 먼저. 서버 functions/lib/place-search.js 와 같은 규칙
    window.placeHits = function (addrs, places) {
        var seen = {};
        return (addrs || []).map(function (a) {
            var r = a.road_address, j = a.address;
            return {
                name: (r && r.building_name) || '', road: (r && r.address_name) || '',
                jibun: (j && j.address_name) || (r ? '' : a.address_name) || '', lat: +a.y, lng: +a.x
            };
        }).concat((places || []).map(function (p) {
            return { name: p.place_name || '', road: p.road_address_name || '', jibun: p.address_name || '', lat: +p.y, lng: +p.x };
        })).filter(function (h) {
            var key = h.name + '|' + (h.road || h.jibun);
            if (!isFinite(h.lat) || !isFinite(h.lng) || seen[key]) return false;
            return (seen[key] = true);
        }).slice(0, 10);
    };

    // ── 계산 ──
    window.placeKm = function (a, b) {
        var r = Math.PI / 180;
        var h = Math.pow(Math.sin((b.lat - a.lat) * r / 2), 2) +
            Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.pow(Math.sin((b.lng - a.lng) * r / 2), 2);
        return 12742 * Math.asin(Math.sqrt(h));
    };
    window.placeMinutes = function (a, b, mode) {
        var m = MODES[mode];
        var road = window.placeKm(a, b) * DETOUR;
        var near = m.farKmh ? Math.min(road, CAR_NEAR_KM) : road;
        return m.prep + near / m.kmh * 60 + (road - near) / (m.farKmh || m.kmh) * 60;
    };

    // 요일 규칙은 지도 필터(filters.js)와 같다: 글자에 그 요일이 있거나 '매일'
    function playsOn(doc, day) {
        if (!day) return true;
        var text = String(doc.schedule || doc.schedule_text || '').replace(/요일/g, '');
        return text.indexOf('매일') !== -1 || text.indexOf(day) !== -1;
    }

    // q = { from, to(가는 길일 때), mode, minutes, day } → { items, within }
    // items 는 가까운 순 [{ type, doc, minutes }]. 가는 길이면 minutes = 들렀다 가느라 더 걸리는 시간.
    // 시간 안에 없으면 within=false 와 함께 가장 가까운 3곳을 준다.
    window.findFromPlace = function (clubs, pickups, q) {
        var direct = q.to ? window.placeMinutes(q.from, q.to, q.mode) : 0;
        var all = [];
        function add(type, docs) {
            (docs || []).forEach(function (doc) {
                if (!hasSpot(doc) || !playsOn(doc, q.day)) return;
                var min = window.placeMinutes(q.from, doc, q.mode);
                if (q.to) min = Math.max(0, min + window.placeMinutes(doc, q.to, q.mode) - direct);
                all.push({ type: type, doc: doc, minutes: Math.max(1, Math.round(min)) });
            });
        }
        add('club', clubs);
        add('pickup', pickups);
        all.sort(function (a, b) { return a.minutes - b.minutes; });
        var hit = all.filter(function (x) { return x.minutes <= q.minutes; });
        return { items: hit.length ? hit : all.slice(0, 3), within: hit.length > 0 };
    };

    // 카카오맵 길찾기. 장소 이름('집')은 넘기지 않는다. to 가 있으면 팀을 들러 간다 —
    // 대중교통은 카카오맵이 경유지를 받지 않아 팀까지만 연다.
    window.placeRouteUrl = function (from, doc, mode, label, to) {
        function point(name, p) { return encodeURIComponent(String(name).replace(/[,/]/g, ' ')) + ',' + p.lat + ',' + p.lng; }
        var stops = [point(label.start, from), point(doc.name || doc.title || '', doc)];
        if (to && mode !== 'transit') stops.push(point(label.end, to));
        return 'https://map.kakao.com/link/by/' + MODES[mode].kakao + '/' + stops.join('/');
    };
})();
