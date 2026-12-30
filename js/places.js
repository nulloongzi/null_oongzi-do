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
    window.PLACE_DAYS = ['월', '화', '수', '목', '금', '토', '일'];
    var LATE_PART = 1 / 3;  // 그 팀 운동 시간의 이만큼까지 늦는 곳은 '늦음'으로 밝히고 남긴다(2026-12-24 Sungwon)
    var FAR_MIN = 90, FAR_HOME = 120; // 내 일정으로 찾을 때 한도: 가는 길에 더 걸리는 시간, 집에서 다녀올 때 가는 시간. 전국이 나오지 않게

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
            minutes: window.PLACE_TIMES.indexOf(d.minutes) !== -1 ? d.minutes : 60,
            me: cleanMe(d.me)
        };
    };
    // 내 일정: { rows: [{ place(장소 번호, 없으면 -1), days: ['월'], start: '09:00', end: '17:00', off, on }], play: ['월'](운동할 요일), gender: '' | 'f' | 'm',
    //   off: [{ from: '2027-02-05', to: '2027-02-09' }](일정이 모두 비는 날들) }
    // 줄의 off·on 은 그날만 빼거나, 모두 비는 날인데도 넣은 날짜들. 지난 날짜는 읽을 때 버린다
    // 아직 묻지 않았으면 null. 장소와 같이 기기에만 둔다
    function cleanMe(m) {
        if (!m || typeof m !== 'object') return null;
        function days(list) { return window.PLACE_DAYS.filter(function (d) { return Array.isArray(list) && list.indexOf(d) !== -1; }); }
        function time(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t); }
        var today = window.placeWeek()[0].date;
        function left(d) { return typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && d >= today; }
        function dates(list) { return (Array.isArray(list) ? list : []).filter(left); }
        return {
            rows: (Array.isArray(m.rows) ? m.rows : []).filter(function (r) { return r && time(r.start) && time(r.end); }).map(function (r) {
                return { place: typeof r.place === 'number' ? r.place : -1, days: days(r.days), start: r.start, end: r.end, off: dates(r.off), on: dates(r.on) };
            }),
            play: days(m.play),
            gender: m.gender === 'f' || m.gender === 'm' ? m.gender : '',
            off: (Array.isArray(m.off) ? m.off : []).filter(function (o) { return o && left(o.to) && typeof o.from === 'string' && o.from <= o.to; })
                .map(function (o) { return { from: o.from, to: o.to }; })
        };
    }

    // ── 그날만 다른 일정(휴가·휴강·명절) ──
    window.placeDate = function (d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
    // 오늘부터 7일 [{ day: '수', date: '2026-12-30' }]
    window.placeWeek = function (now) {
        var t = now || new Date();
        return window.PLACE_DAYS.map(function (x, i) {
            var d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + i);
            return { day: window.PLACE_DAYS[(d.getDay() + 6) % 7], date: window.placeDate(d) };
        });
    };
    function has(list, x) { return !!list && list.indexOf(x) !== -1; }
    function freeOn(me, date) { return (me.off || []).some(function (o) { return o.from <= date && date <= o.to; }); }
    window.placeRowOn = function (me, row, date) { return !has(row.off, date) && (!freeOn(me, date) || has(row.on, date)); };
    // 그날만 빼거나 다시 넣는다
    window.flipPlaceRow = function (me, row, date) {
        var add = window.placeRowOn(me, row, date) ? 'off' : 'on';
        ['off', 'on'].forEach(function (k) { row[k] = (row[k] || []).filter(function (d) { return d !== date; }); });
        if (window.placeRowOn(me, row, date) !== (add === 'on')) row[add].push(date);
    };
    // 앞으로 7일의 내 일정: 비는 날을 요일에서 뺀 사본. 아래 계산은 요일만 보면 된다
    window.placeMeNow = function (me, now) {
        var week = window.placeWeek(now);
        return Object.assign({}, me, {
            rows: me.rows.map(function (r) {
                return Object.assign({}, r, { days: week.filter(function (w) {
                    return has(r.days, w.day) && window.placeRowOn(me, r, w.date);
                }).map(function (w) { return w.day; }) });
            })
        });
    };
    // 추천할 날: 운동할 요일이거나, 있던 일정이 비어 시간이 난 날
    window.placePlayOn = function (me, w) {
        return has(me.play, w.day) || me.rows.some(function (r) { return has(r.days, w.day) && !window.placeRowOn(me, r, w.date); });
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

    // ── 내 일정 ──
    function clock(text) { return +text.slice(0, 2) * 60 + +text.slice(3); }
    window.placeClock = function (min) {
        min = (min + 2880) % 1440;
        return ('0' + Math.floor(min / 60)).slice(-2) + ':' + ('0' + min % 60).slice(-2);
    };
    // 집: 이름으로 찾고, 없으면 일정에 안 쓴 첫 장소. 장소가 없으면 -1
    window.placeHome = function (list, rows) {
        function first(ok) {
            for (var i = 0; i < list.length; i++) if (ok(list[i], i)) return i;
            return -1;
        }
        var home = first(function (p) { return ['집', 'Home', '본가', 'Family home'].indexOf(p.name) !== -1; });
        if (home === -1) home = first(function (p, i) { return !(rows || []).some(function (r) { return r.place === i; }); });
        return home === -1 && list.length ? 0 : home;
    };
    // 그날의 빈 시간들 [{ from, to, leave, until }]. 출발지는 바로 앞 일정의 장소, 돌아갈 곳은 바로 뒤 일정의 장소, 없으면 집.
    // leave·until 은 분, 앞뒤에 일정이 없으면 null. 장소 없는 일정은 시간만 막는다
    window.placeGaps = function (list, rows, day) {
        var home = window.placeHome(list, rows);
        var before = window.PLACE_DAYS[(window.PLACE_DAYS.indexOf(day) + 6) % 7];
        var blocks = [];
        rows.forEach(function (r) {
            var a = clock(r.start), b = clock(r.end), place = list[r.place] ? r.place : -1;
            function add(x, y) { if (y > x) blocks.push({ start: x, end: y, place: place }); }
            if (r.days.indexOf(day) !== -1) add(a, b > a ? b : 1440);
            if (b <= a && r.days.indexOf(before) !== -1) add(0, b); // 자정을 넘긴 일정의 나머지
        });
        blocks.sort(function (x, y) { return x.start - y.start || x.end - y.end; });
        var gaps = [], now = { from: home, leave: null };
        blocks.forEach(function (b) {
            if (now.leave === null ? b.start > 0 : b.start > now.leave) {
                gaps.push({ from: now.from, to: b.place === -1 ? home : b.place, leave: now.leave, until: b.start });
            }
            if (now.leave === null || b.end >= now.leave) now = { from: b.place === -1 ? now.from : b.place, leave: b.end };
        });
        if (now.leave === null || now.leave < 1440) gaps.push({ from: now.from, to: home, leave: now.leave, until: null });
        return gaps;
    };

    // 한 번 다녀오는 시각들(분). go·back = 가는·돌아오는 분. 어림이라 5분 단위로, 늦는 쪽으로 맞춘다.
    // leave 가 없으면(앞 일정 없음) 시작에 맞춰 나갈 시각을 거꾸로 센다. spare = 시작까지 남는 분(음수면 늦음)
    window.placeTrip = function (slot, leave, go, back) {
        var start = slot.startH * 60 + slot.startM, end = slot.endH * 60 + slot.endM;
        if (end <= start) end += 1440;
        var arrive = leave === null ? start : Math.ceil((leave + go) / 5) * 5;
        return {
            leave: leave === null ? Math.floor((start - go) / 5) * 5 : leave,
            arrive: arrive, start: start, end: end, spare: start - arrive, back: Math.ceil((end + back) / 5) * 5
        };
    };

    // 내가 못 가는 성별 전용 팀. 팀이 '대상'에 전용이라고 적은 것만 본다(이름으로 넘겨짚지 않는다)
    function shut(doc, gender) {
        var only = gender === 'm' ? '여성전용' : gender === 'f' ? '남성전용' : '';
        return !!only && String(doc.target || '').replace(/\s/g, '').indexOf(only) !== -1;
    }

    // q = { from, to(가는 길일 때), mode, minutes, day } → { items, within }
    // items 는 가까운 순 [{ type, doc, minutes }]. 가는 길이면 minutes = 들렀다 가느라 더 걸리는 시간.
    // 시간 안에 없으면 within=false 와 함께 가장 가까운 3곳을 준다.
    window.findFromPlace = function (clubs, pickups, q) {
        var direct = q.to ? window.placeMinutes(q.from, q.to, q.mode) : 0;
        var all = [];
        each(clubs, pickups, function (type, doc) {
            if (!playsOn(doc, q.day)) return;
            var min = window.placeMinutes(q.from, doc, q.mode);
            if (q.to) min = Math.max(0, min + window.placeMinutes(doc, q.to, q.mode) - direct);
            all.push({ type: type, doc: doc, minutes: Math.max(1, Math.round(min)) });
        });
        all.sort(function (a, b) { return a.minutes - b.minutes; });
        var hit = all.filter(function (x) { return x.minutes <= q.minutes; });
        return { items: hit.length ? hit : all.slice(0, 3), within: hit.length > 0 };
    };
    function each(clubs, pickups, run) {
        [['club', clubs], ['pickup', pickups]].forEach(function (g) {
            (g[1] || []).forEach(function (doc) { if (hasSpot(doc)) run(g[0], doc); });
        });
    }

    // 내 일정으로 하루 찾기. q = { list, me, day, mode, parse(시간표 글 → { 월: [slot] }) } → { items, fits, within }
    // items: 제시간 → 늦음 → 시각을 모르는 곳, 그 안에서는 덜 돌아가는 순. trip 과 gap(어느 빈 시간에 가는지)이 붙는다.
    // fits = 갈 수 있는 곳 수(시각 모름 빼고). 없으면 within=false 와 함께 아쉽게 안 맞는 가장 가까운 3곳
    window.findForDay = function (clubs, pickups, q) {
        if (!q.list.length) return { items: [], fits: 0, within: false }; // 출발지를 모른다
        var gaps = window.placeGaps(q.list, q.me.rows, q.day);
        var fit = [], miss = [], unknown = [];
        function legs(gap, doc) {
            var from = q.list[gap.from], to = q.list[gap.to];
            var go = window.placeMinutes(from, doc, q.mode), back = window.placeMinutes(doc, to, q.mode);
            var extra = gap.from === gap.to ? go : go + back - window.placeMinutes(from, to, q.mode);
            return { go: go, back: back, minutes: Math.max(1, Math.round(extra)) };
        }
        function reach(l, gap) { return l.minutes <= (gap.from === gap.to ? FAR_HOME : FAR_MIN); }
        each(clubs, pickups, function (type, doc) {
            if (shut(doc, q.me.gender)) return;
            var slots = q.parse(doc.schedule || doc.schedule_text);
            if (!Object.keys(slots).length) {
                var g = gaps[gaps.length - 1], l = g && legs(g, doc);
                if (l && reach(l, g)) unknown.push({ type: type, doc: doc, gap: g, minutes: l.minutes });
                return;
            }
            var best = null;
            (slots[q.day] || []).forEach(function (slot) {
                gaps.forEach(function (gap) {
                    var l = legs(gap, doc), trip = window.placeTrip(slot, gap.leave, l.go, l.back);
                    var late = Math.max(0, -trip.spare), long = trip.end - trip.start;
                    if (late >= long || (gap.until !== null && trip.back > gap.until)) return; // 끝난 뒤 도착하거나 뒤 일정에 못 맞춘다
                    var it = {
                        type: type, doc: doc, slot: slot, gap: gap, trip: trip, minutes: l.minutes,
                        ok: late <= long * LATE_PART && reach(l, gap)
                    };
                    if (!best || order(it, best) < 0) best = it;
                });
            });
            if (best) (best.ok ? fit : miss).push(best);
        });
        function order(a, b) {
            return b.ok - a.ok || (a.trip.spare < 0) - (b.trip.spare < 0) || a.minutes - b.minutes;
        }
        function near(a, b) { return a.minutes - b.minutes; }
        return {
            items: (fit.length ? fit.sort(order) : miss.sort(near).slice(0, 3)).concat(unknown.sort(near)),
            fits: fit.length, within: fit.length > 0
        };
    };

    // ── 식단표 ──
    // 그날 막혀 있는 내 일정 [{ start, end, row }](분). 자정을 넘긴 일정은 다음 날로 나눈다
    window.placeBusy = function (rows, day) {
        var before = window.PLACE_DAYS[(window.PLACE_DAYS.indexOf(day) + 6) % 7], out = [];
        rows.forEach(function (r) {
            var a = clock(r.start), b = clock(r.end);
            if (r.days.indexOf(day) !== -1) out.push({ start: a, end: b > a ? b : 1440, row: r });
            if (b > 0 && b <= a && r.days.indexOf(before) !== -1) out.push({ start: 0, end: b, row: r });
        });
        return out;
    };
    // 하루의 추천을 식단표 칸으로: 시간이 겹치는 곳끼리 한 칸 [{ start, end, count }](분).
    // found = findForDay 의 답, taken = 그날 이미 담은 팀의 시간들. 겹치는 곳은 빼서, 담으면 그 칸이 비켜난다
    window.placeCells = function (found, taken) {
        if (!found.within) return [];
        var cells = [];
        found.items.map(function (it) { return it.trip; }).filter(function (t) {
            return t && !taken.some(function (x) { return t.start < x.end && t.end > x.start; });
        }).sort(function (a, b) { return a.start - b.start; }).forEach(function (t) {
            var last = cells[cells.length - 1];
            if (last && t.start < last.end) {
                last.end = Math.max(last.end, t.end);
                last.count++;
            } else {
                cells.push({ start: t.start, end: t.end, count: 1 });
            }
        });
        return cells;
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
