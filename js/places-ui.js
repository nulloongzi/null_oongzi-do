// places-ui.js — 내 장소에서 찾기: 지도 위에서 출발·도착과 들를 곳을 고른다.
//   · 위쪽 줄(#routeTop): 출발 ⇄ 도착, 장소 고치기 / 아래 시트(#routePanel): 이동수단, 시간·요일, 갈 수 있는 곳 카드
//   · 지도: 들를 곳은 갈색 핀(고른 곳만 진하게). 핀이나 카드를 고르면 그곳을 들러 가는 길로 경로가 바뀐다(places-map.js)
//   · 내 일정(places-week.js)을 정했으면 시간·요일 칩 대신 운동할 요일 줄이 나오고, 출발지와 시각은 일정이 정한다.
//     요일은 오늘부터 7일이고, 고른 날의 일정을 누르면 그날만 빠진다(휴가·휴강·명절).
//     카드에는 나서는 시각 → 도착 → 운동 → 돌아온 시각을 한 줄로 그린다
//   · 장소 더하기·고치기·지우기는 places-pick.js. 담은 곳이 없으면 그 창부터 연다
// 검색 창(돋보기)의 '내 장소에서 찾기'로 연다. 계산과 저장은 places.js.
// Depends on: places.js, places-map.js, places-pick.js, places-week.js, club-detail.js(parseScheduleSlots), i18n.js, this-week-ui.js(openPlayRef), top-bar.js, back-nav.js
(function () {
    var MODES = ['transit', 'car', 'walk'], MORE = ['bike', 'pm']; // 자주 쓰는 것만 펼치고 나머지는 더보기(2026-12-23)
    var DAYS = window.PLACE_DAYS;

    var data = window.loadPlaces();
    var from = 0;
    var to = -1;         // 도착 장소. -1 = 출발지 주변
    var day = '';
    var found = { items: [], within: false };
    var chosen = null;   // 들를 곳(found.items 의 하나)
    var direct = null;   // 들르지 않는 경로
    var real = '';       // 고른 곳의 실제 시간 글(경로를 받은 뒤)
    var goBack = null;   // 도시락에서 왔으면 닫을 때 돌아갈 곳
    var turn = 0;        // 늦게 온 옛 경로가 새 경로를 덮지 않게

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
    function planned() { return !!(data.me && data.me.play.length); }
    function week() { return window.placeWeek(); }
    function open(d) { return week().some(function (w) { return w.day === d && window.placePlayOn(data.me, w); }); }
    function late(it) { return !!it.trip && it.trip.spare < 0; }
    function span(min) { // 95 → 1시간 35분
        var h = Math.floor(min / 60), m = min % 60;
        return [h && window.tf('pl_h', { n: h }), (m || !h) && window.tf('pl_exact', { n: m })].filter(Boolean).join(' ');
    }
    function spareText(trip) {
        return window.tf(trip.spare < 0 ? 'pl_late' : 'pl_spare', { t: span(Math.abs(trip.spare)) });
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
        $('plFrom').disabled = $('plTo').disabled = $('plSwap').disabled = planned(); // 일정이 정한다
        $('plSwap').hidden = to === -1;
        var more = el('select', MORE.indexOf(data.mode) !== -1 ? 'on' : '');
        more.id = 'plMore';
        more.setAttribute('aria-label', window.t('pl_more_label'));
        options(more, MORE.map(function (m) { return [m, window.t('pl_m_' + m)]; }), data.mode);
        if (!more.value) { // 고르기 전엔 '더보기'
            var ph = el('option', '', window.t('pl_more'));
            ph.value = '';
            ph.hidden = ph.disabled = true;
            more.insertBefore(ph, more.firstChild);
            more.value = '';
        }
        more.addEventListener('change', function () { data.mode = this.value; changed(); });
        fill($('plModes'), MODES.map(function (m) {
            var b = button('', window.t('pl_m_' + m), function () { data.mode = m; changed(); });
            b.setAttribute('aria-pressed', m === data.mode ? 'true' : 'false');
            return b;
        }).concat(more));
        $('plDays').hidden = !planned();
        $('plTime').hidden = $('plDay').hidden = planned();
        $('plBusy').hidden = !planned();
        if (planned()) {
            fill($('plDays'), week().map(function (w) {
                var d = w.day, mine = window.placePlayOn(data.me, w);
                var b = button('wk-day' + (mine ? '' : ' rest'), window.i18nDay(d), function () {
                    day = d;
                    $('plList').scrollLeft = 0;
                    changed();
                });
                b.setAttribute('aria-pressed', d === day ? 'true' : 'false');
                b.appendChild(el('span', 'wk-date', +w.date.slice(5, 7) + '/' + +w.date.slice(8)));
                if (mine || d === day) b.appendChild(el('span', '', window.tf('wk_n', { n: d === day ? found.fits : findOn(d).fits }))); // 그날 갈 수 있는 곳 수
                return b;
            }));
            renderBusy();
            return;
        }
        options($('plTime'), window.PLACE_TIMES.map(function (n) {
            return [n, window.tf(to === -1 ? 'pl_within' : 'pl_detour', { n: n })];
        }), data.minutes);
        options($('plDay'), [['', window.t('pl_any_day')]].concat(DAYS.map(function (d) { return [d, window.i18nDay(d)]; })), day);
        $('plDay').classList.toggle('selected', !!day);
    }

    // 고른 날의 내 일정. 누르면 그날만 빠지고, 다시 누르면 돌아온다
    function renderBusy() {
        var w = week().filter(function (x) { return x.day === day; })[0];
        fill($('plBusy'), data.me.rows.filter(function (r) { return r.days.indexOf(day) !== -1; }).map(function (r) {
            var on = window.placeRowOn(data.me, r, w.date), name = data.list[r.place] ? data.list[r.place].name : '';
            var b = button('wk-busy', null, function () {
                window.flipPlaceRow(data.me, r, w.date);
                changed();
            });
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
            b.setAttribute('aria-label', [name, r.start + '~' + r.end, window.t(on ? 'wk_skip' : 'wk_back')].filter(Boolean).join(' '));
            b.appendChild(window.placeIcon(name));
            b.appendChild(el('s', '', r.start + '~' + r.end));
            b.appendChild(el('span', '', on ? '×' : '↺'));
            return b;
        }));
    }

    // 일정으로 찾은 곳은 빈 시간마다 출발·도착이 다르다
    function ends(it) { return it.gap ? { from: it.gap.from, to: it.gap.from === it.gap.to ? -1 : it.gap.to } : { from: from, to: to }; }
    function minuteText(it) { return window.tf(ends(it).to === -1 ? 'pl_min' : 'pl_min_more', { n: it.minutes }); }
    function minLine(it, on) {
        return [
            on && real ? real : minuteText(it),
            it.trip ? (it.trip.spare ? spareText(it.trip) : '') : it.gap ? window.t('pl_no_time') : '',
            it.type === 'pickup' ? window.t('tw_kind_pickup') : ''
        ].filter(Boolean).join(' · ');
    }

    function stop(i, min) {
        var s = el('span', 'rt-stop');
        s.appendChild(window.placeIcon(data.list[i].name));
        s.appendChild(document.createTextNode(window.placeClock(min)));
        return s;
    }
    // 나서는 시각 ─ 도착 ┄ [운동] ─ 집. 시각만 적고 나머지는 그림으로
    function tripLine(it) {
        var p = it.trip, at = window.placeClock, box = el('span', 'rt-trip');
        box.setAttribute('role', 'img');
        box.setAttribute('aria-label', window.tf('pl_trip', {
            leave: at(p.leave), arrive: at(p.arrive), start: at(p.start), end: at(p.end), back: at(p.back)
        }));
        box.appendChild(stop(it.gap.from, p.leave));
        box.appendChild(el('span', 'rt-go'));
        if (p.spare > 0) {
            box.appendChild(el('span', '', at(p.arrive)));
            box.appendChild(el('span', 'rt-wait'));
        }
        box.appendChild(el('span', 'rt-play', at(p.start) + '~' + at(p.end)));
        box.appendChild(el('span', 'rt-go'));
        box.appendChild(stop(it.gap.to, p.back));
        return box;
    }

    function card(it) {
        var on = it === chosen, d = it.doc;
        var li = el('li', 'rt-card' + (on ? ' on' : ''));
        var main = button('rt-card-main', null, function () { choose(it); });
        main.setAttribute('aria-pressed', on ? 'true' : 'false');
        main.appendChild(el('span', 'rt-min' + (late(it) ? ' late' : ''), minLine(it, on)));
        main.appendChild(el('span', 'rt-name', docName(it)));
        main.appendChild(it.trip ? tripLine(it) : el('span', '', [window.twShortPlace(d.address), d.schedule || d.schedule_text].filter(Boolean).join(' · ')));
        li.appendChild(main);
        var row = el('div', 'rt-card-do');
        row.appendChild(button('btn', window.t('pl_see'), function () {
            // 팀 상세는 패널 위에 뜬다. 픽업 상세는 픽업 목록 안이라 지도를 되돌리고 연다
            if (it.type === 'pickup') { goBack = null; close(); }
            window.openPlayRef(it.type, d.id);
        }));
        var a = el('a', 'btn btn-way', window.t('btn_way'));
        a.href = window.placeRouteUrl(data.list[ends(it).from], d, data.mode, { start: window.t('pl_start'), end: window.t('pl_end') }, data.list[ends(it).to]);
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
        } else if (planned()) {
            sub = '';
            if (chosen && chosen.trip) {
                now = chosen.gap.leave === null ? window.tf('pl_go_at', { time: window.placeClock(chosen.trip.leave) })
                    : window.tf('pl_arrive', { time: window.placeClock(chosen.trip.arrive) }) + (chosen.trip.spare ? ', ' + spareText(chosen.trip) : '');
            } else {
                now = window.i18nDay(day) + ' · ' + (found.within ? window.tf('pl_found', { n: found.fits })
                    : window.t(found.items.length ? 'pl_none_day' : 'pl_none'));
            }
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
    function findOn(d) {
        return window.findForDay(window.clubs, window.pickupGames, {
            list: data.list, me: window.placeMeNow(data.me), day: d, mode: data.mode, parse: window.parseScheduleSlots
        });
    }
    function find() {
        if (planned()) {
            if (!day) day = nextPlayDay();
            found = findOn(day);
            return;
        }
        found = window.findFromPlace(window.clubs, window.pickupGames, {
            from: data.list[from], to: data.list[to], mode: data.mode, minutes: data.minutes, day: day
        });
    }
    // 오늘부터 세어 가장 가까운 운동할 날
    function nextPlayDay() { return week().filter(function (w) { return open(w.day); })[0].day; }
    function fit(route) {
        var points = [data.list[from], data.list[to]].filter(Boolean);
        if (route) {
            route.segs.forEach(function (s) { s.path.forEach(function (p) { points.push({ lat: p[1], lng: p[0] }); }); });
        }
        if (!route && chosen) points.push(chosen.doc);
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
        if (planned()) { showTrip(mine); return; }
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

    // 일정으로 고른 곳: 가는 길과 돌아가는 길을 따로 받아야 도착 시각을 안다. 받으면 어림한 시각들을 실제로 바꾼다
    async function showTrip(mine) {
        var it = chosen;
        if (!it) { // 고르기 전까지는 길이 없다
            window.drawPlaceRoute(null);
            renderStatus(null);
            fit(null);
            return;
        }
        var a = data.list[from], b = data.list[to];
        // 실제 길이 올 때까지 선은 그리지 않는다. 직선이 먼저 뜨면 잘못 찾은 길로 보인다(2026-12-24)
        window.drawPlaceRoute(null);
        renderStatus('loading');
        fit(null);
        var legs = await Promise.all([[a, it.doc], [it.doc, b]].filter(function (l) { return l[1]; }).map(function (l) {
            return window.loadPlaceRoute({ from: l[0], to: l[1], mode: data.mode });
        }));
        if (mine !== turn) return;
        var min = legs.map(function (l) { return l.seconds / 60; });
        if (it.trip) it.trip = window.placeTrip(it.slot, it.gap.leave, min[0], b ? min[1] : min[0]);
        var route = {
            seconds: 60 * min.reduce(function (s, m) { return s + m; }, 0),
            straight: legs.some(function (l) { return l.straight; }),
            segs: legs.reduce(function (s, l) { return s.concat(l.segs); }, [])
        };
        window.drawPlaceRoute(route);
        renderStatus(route);
        renderCards();
        fit(route);
    }
    // 위쪽 줄의 출발·도착을 고른 곳(없으면 맨 앞에 놓인 곳)의 빈 시간에 맞춘다
    function setEnds() {
        if (!planned()) return;
        var gaps = window.placeGaps(data.list, window.placeMeNow(data.me).rows, day);
        var e = ends(chosen || found.items[0] || { gap: gaps[gaps.length - 1] });
        from = e.from; to = e.to;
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
        setEnds();
        renderControls();
        renderCards();
        drawEnds();
        window.drawPlacePins(found.items.map(function (it) {
            return {
                id: key(it), name: docName(it), label: minLine(it), at: it.doc, late: late(it),
                minutes: late(it) ? spareText(it.trip) : window.tf(ends(it).to === -1 ? 'pl_pin' : 'pl_pin_more', { n: it.minutes })
            };
        }), function (id) { choose(found.items.filter(function (it) { return key(it) === id; })[0]); });
        window.selectPlacePin(chosen && key(chosen));
        showRoute();
    }
    function drawEnds() { window.drawPlaceEnds([data.list[from], data.list[to]].filter(Boolean)); }
    // 같은 곳을 다시 누르면 들르지 않는 길로 돌아간다
    function choose(it) {
        chosen = it === chosen ? null : it;
        real = '';
        if (planned()) { setEnds(); renderControls(); drawEnds(); }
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
            mode: data.mode, minutes: data.minutes, on_way: to === -1 ? 0 : 1, week: planned() ? 1 : 0, results: planned() ? found.fits : found.within ? found.items.length : 0
        });
    }

    // ── 여닫기 ──
    // 장소 정하기(places-pick.js)는 같은 지도 위에서 하므로 그린 것을 걷고 연다
    function openForm() {
        turn++;
        enterMap();
        showPanel(false);
        window.clearPlaceDraw();
        window.pickPlace(data, save, function (added) {
            var n = data.list.length;
            if (!n) { close(); return; }
            if (added !== undefined) {
                // 둘째부터는 새 장소를 도착으로 잡아 가는 길을 바로 보인다
                to = n > 1 ? added : -1;
                if (to === from || from >= n) from = 0;
            }
            if (to === from || to >= n || from >= n) { from = 0; to = n > 1 ? 1 : -1; }
            showMap();
            if (!data.me) openWeek();
        });
    }
    // 내 일정. 새 장소는 그 자리에서 담고 돌아온다. 한 번 닫으면 저절로 다시 묻지 않는다
    function openWeek() {
        window.editPlaceWeek(data, {
            label: 'wk_save',
            save: save,
            count: countOn,
            addPlace: function (back) {
                turn++;
                showPanel(false);
                window.clearPlaceDraw();
                window.pickPlace(data, save, function (added) {
                    if (!data.list.length) { close(); return; }
                    showPanel(true);
                    back(added);
                });
            },
            done: function () {
                chosen = null;
                if (!planned() || !open(day)) day = '';
                changed();
            }
        });
    }
    function countOn(me, d) {
        return window.findForDay(window.clubs, window.pickupGames, { list: data.list, me: me, day: d, mode: data.mode, parse: window.parseScheduleSlots }).fits;
    }
    // 도시락에서 여는 내 일정. 지도로 가지 않고 정하면 돌아간다. 새 장소만 지도 위에서 정한다
    window.openMyWeek = function (back) {
        data = window.loadPlaces();
        window.editPlaceWeek(data, {
            label: 'wk_keep', save: save, count: countOn, closed: back,
            addPlace: function (again) {
                window.setPlacesMap(true);
                window.pickPlace(data, save, function (added) {
                    window.setPlacesMap(false);
                    again(added);
                });
            },
            done: function () { save(); back(); }
        });
    };
    function showPanel(on) { $('routePanel').hidden = $('routeTop').hidden = !on; }
    function enterMap() {
        if (window.placesMapOn) return;
        window.setPlacesMap(true);
        if (window.backNav) window.backNav.open('places', function () { hide(); setTimeout(leave, 0); }); // 히스토리가 자리 잡은 다음에 돌아간다
    }
    function showMap() {
        enterMap();
        showPanel(true);
        refresh();
        track();
    }
    function hide() {
        turn++;
        chosen = null;
        showPanel(false);
        window.setPlacesMap(false);
    }
    function leave() {
        var back = goBack;
        goBack = null;
        if (back) back();
    }
    function close() {
        if (window.backNav) window.backNav.closed('places');
        hide();
        leave();
    }
    // startDay = 먼저 볼 요일, back = 닫으면 부를 것(식단표에서 왔을 때)
    window.openPlaces = function (startDay, back) {
        window.topBar.close();
        goBack = back || null;
        data = window.loadPlaces();
        from = 0;
        to = data.list.length > 1 ? 1 : -1;
        day = startDay || '';
        if (!data.list.length) { openForm(); return; }
        showMap();
        if (!data.me) openWeek();
    };

    $('plOpen').addEventListener('click', function () { window.openPlaces(); });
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
    $('plWeek').addEventListener('click', openWeek);
    $('plSwap').addEventListener('click', function () { var x = from; from = to; to = x; changed(); });
    $('plFrom').addEventListener('change', function () { var x = from; from = +this.value; if (to === from) to = x; changed(); });
    $('plTo').addEventListener('change', function () { to = +this.value; changed(); });
    $('plTime').addEventListener('change', function () { data.minutes = +this.value; changed(); });
    $('plDay').addEventListener('change', function () { day = this.value; changed(); });
    document.addEventListener('nurungji:langchange', function () {
        if (!$('routePanel').hidden) refresh();
    });
})();
