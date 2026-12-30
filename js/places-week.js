// places-week.js — 내 일정(#weekOverlay): 일정 줄(장소 + 요일들 + 시작~끝), 운동할 요일, 일정이 비는 날(휴가·명절·방학), 성별.
// 회사·수업·알바·학원처럼 종류를 묻지 않고 같은 줄로 받는다. 줄이 여럿이면 하루에 여러 덩어리도 담긴다.
// 정한 것은 장소와 같이 기기에만 둔다(places.js savePlaces). 빈 시간·도착 계산은 places.js, 결과는 places-ui.js.
// Depends on: places.js, places-pick.js(placeIcon), i18n.js, back-nav.js
(function () {
    var DAYS = window.PLACE_DAYS, WEEKDAYS = DAYS.slice(0, 5);
    var data, on, draft;

    function $(id) { return document.getElementById(id); }
    function el(tag, cls) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        return e;
    }
    function button(cls, text, onClick) {
        var b = el('button', cls);
        b.type = 'button';
        b.textContent = text;
        b.addEventListener('click', onClick);
        return b;
    }
    function toggle(cls, text, pressed, onClick) {
        var b = button(cls, text, onClick);
        b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        return b;
    }
    function fill(box, nodes) {
        box.textContent = '';
        nodes.forEach(function (n) { box.appendChild(n); });
    }
    function select(label, list, value, onChange) {
        var s = el('select');
        s.setAttribute('aria-label', label);
        fill(s, list.map(function (o) {
            var e = el('option');
            e.value = o[0];
            e.textContent = o[1]; // 이용자가 쓴 이름은 글자로만
            return e;
        }));
        s.value = value;
        s.addEventListener('change', function () { onChange(s.value); });
        return s;
    }
    function times(value) {
        var list = [];
        for (var m = 0; m < 1440; m += 30) list.push(window.placeClock(m));
        if (list.indexOf(value) === -1) list.push(value);
        return list.sort().map(function (t) { return [t, t]; });
    }
    function flip(list, d) {
        var i = list.indexOf(d);
        if (i === -1) list.push(d); else list.splice(i, 1);
    }

    // ── 그리기 ──
    function rowView(r, n) {
        var li = el('li', 'wk-row'), top = el('div', 'wk-top');
        var place = data.list[r.place];
        top.appendChild(window.placeIcon(place ? place.name : ''));
        var places = data.list.map(function (p, i) { return [i, p.name]; }).concat([[-1, window.t('wk_no_place')]]);
        if (data.list.length < window.PLACES_MAX) places.push(['new', window.t('wk_new_place')]);
        top.appendChild(select(window.t('pl_name_label'), places, place ? r.place : -1, function (v) {
            if (v === 'new') { addPlace(r); return; }
            r.place = +v;
            render();
        }));
        top.appendChild(select(window.t('wk_start'), times(r.start), r.start, function (v) { r.start = v; render(); }));
        top.appendChild(document.createTextNode('~'));
        top.appendChild(select(window.t('wk_end'), times(r.end), r.end, function (v) { r.end = v; render(); }));
        var del = button('wk-del', '×', function () { draft.rows.splice(n, 1); render(); });
        del.setAttribute('aria-label', window.t('wk_del'));
        top.appendChild(del);
        li.appendChild(top);

        var box = el('div', 'wk-days eight');
        var all = WEEKDAYS.every(function (d) { return r.days.indexOf(d) !== -1; });
        box.appendChild(toggle('wk-day', window.t('wk_weekdays'), all, function () {
            r.days = r.days.filter(function (d) { return WEEKDAYS.indexOf(d) === -1; }).concat(all ? [] : WEEKDAYS);
            render();
        }));
        DAYS.forEach(function (d) {
            box.appendChild(toggle('wk-day', window.i18nDay(d), r.days.indexOf(d) !== -1, function () { flip(r.days, d); render(); }));
        });
        li.appendChild(box);
        return li;
    }
    function dateInput(label, value, onChange) {
        var i = el('input');
        i.type = 'date';
        i.required = true; // 지우기 단추를 없앤다
        i.min = window.placeWeek()[0].date;
        i.value = value;
        i.setAttribute('aria-label', label);
        i.addEventListener('change', function () { if (i.value) onChange(i.value); render(); });
        return i;
    }
    function offView(o, n) {
        var li = el('li', 'wk-off');
        li.appendChild(dateInput(window.t('wk_start'), o.from, function (v) { o.from = v; if (o.to < v) o.to = v; }));
        li.appendChild(document.createTextNode('~'));
        li.appendChild(dateInput(window.t('wk_end'), o.to, function (v) { o.to = v; if (o.from > v) o.from = v; }));
        var del = button('wk-del', '×', function () { draft.off.splice(n, 1); render(); });
        del.setAttribute('aria-label', window.t('wk_off_del'));
        li.appendChild(del);
        return li;
    }
    function render() {
        fill($('wkRows'), draft.rows.map(rowView));
        fill($('wkPlay'), DAYS.map(function (d) {
            var b = toggle('wk-day', window.i18nDay(d), draft.play.indexOf(d) !== -1, function () { flip(draft.play, d); render(); });
            var n = el('span');
            n.textContent = on.count(draft, d); // 그날 갈 수 있는 곳 수: 보고 고르게
            b.appendChild(n);
            return b;
        }));
        fill($('wkOff'), draft.off.map(offView));
        fill($('wkGender'), ['f', 'm'].map(function (g) {
            return toggle('chip' + (draft.gender === g ? ' selected' : ''), window.t('wk_' + g), draft.gender === g, function () {
                draft.gender = draft.gender === g ? '' : g; // 다시 누르면 안 고른 것으로
                render();
            });
        }));
    }

    // ── 여닫기 ──
    function show() {
        render();
        $('weekOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('placesWeek', hideByBack);
    }
    function hide() {
        $('weekOverlay').style.display = 'none';
        if (!data.me) { data.me = { rows: [], play: [], gender: '', off: [] }; on.save(); }
    }
    // 뒤로가기로 닫힐 때는 히스토리가 자리 잡은 다음에 돌아갈 창을 연다
    function hideByBack() {
        hide();
        if (on.closed) setTimeout(on.closed, 0);
    }
    function close() {
        if (window.backNav) window.backNav.closed('placesWeek');
        hide();
        if (on.closed) on.closed();
    }
    function addPlace(r) {
        $('weekOverlay').style.display = 'none';
        if (window.backNav) window.backNav.closed('placesWeek');
        var spots = draft.rows.map(function (x) { return data.list[x.place]; });
        on.addPlace(function (added) {
            // 그 창에서 장소를 지웠으면 번호가 밀린다
            draft.rows.forEach(function (x, i) { x.place = data.list.indexOf(spots[i]); });
            if (added !== undefined) r.place = added;
            show();
        });
    }
    // 처음이면 담아 둔 회사·학교로 평일 줄을 채워 둔다
    function firstRows() {
        return data.list.map(function (p, i) { return { place: i, days: WEEKDAYS.slice(), start: '09:00', end: '17:00', name: p.name }; })
            .filter(function (r) { return ['회사', 'Work', '학교', 'School'].indexOf(r.name) !== -1; })
            .map(function (r) { delete r.name; return r; });
    }
    // d = 장소 데이터(places.js). h = { save, count(me, 요일), addPlace(뒤에 부를 것), done(정하고 닫을 때), closed(정하지 않고 닫을 때, 없을 수 있다), label(단추 글) }
    window.editPlaceWeek = function (d, h) {
        data = d; on = h;
        $('wkSave').textContent = window.t(h.label);
        draft = data.me ? JSON.parse(JSON.stringify(data.me)) : { rows: firstRows(), play: [], gender: '', off: [] };
        if (!draft.rows.length && !draft.play.length && data.me) draft.rows = firstRows();
        show();
    };

    $('wkAdd').addEventListener('click', function () {
        draft.rows.push({ place: -1, days: [], start: '09:00', end: '17:00' });
        render();
    });
    $('wkOffAdd').addEventListener('click', function () {
        var today = window.placeWeek()[0].date;
        draft.off.push({ from: today, to: today });
        render();
    });
    $('wkClose').addEventListener('click', close);
    $('weekOverlay').addEventListener('click', function (e) { if (e.target === this) close(); });
    $('wkSave').addEventListener('click', function () {
        data.me = {
            rows: draft.rows.filter(function (r) { return r.days.length; }),
            play: DAYS.filter(function (d) { return draft.play.indexOf(d) !== -1; }), gender: draft.gender, off: draft.off
        };
        if (window.backNav) window.backNav.closed('placesWeek');
        hide();
        on.done();
    });
})();
