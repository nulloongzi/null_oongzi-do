// tests/places.test.js — 내 장소 계산(js/places.js). 표의 값은 앱 test/my_places_test.dart 와 같아야 한다.
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const store = {};
const sandbox = { window: {}, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } } };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'places.js'), 'utf8'), sandbox);
const W = sandbox.window;
const plain = (x) => JSON.parse(JSON.stringify(x));

const GANGNAM = { lat: 37.4979, lng: 127.0276 };
const SUWON = { lat: 37.2659, lng: 127.0001 };
const JAMSIL = { lat: 37.5133, lng: 127.1001 };

describe('시간 어림', () => {
    test('수단별 분 — 강남역→잠실역(직선 약 6.6km)과 수원역→강남역(약 25.9km)', () => {
        const near = {}, far = {};
        W.PLACE_MODES.forEach((m) => {
            near[m] = Math.round(W.placeMinutes(GANGNAM, JAMSIL, m));
            far[m] = Math.round(W.placeMinutes(SUWON, GANGNAM, m));
        });
        assert.deepStrictEqual(near, { walk: 115, bike: 46, pm: 40, transit: 37, car: 30 });
        assert.deepStrictEqual(far, { walk: 449, bike: 171, pm: 147, transit: 99, car: 70 });
    });
});

describe('찾기', () => {
    const near = { id: 'near', name: '가까운팀', lat: 37.50, lng: 127.03, schedule: '화 19:00~22:00' };
    const mid = { id: 'mid', name: '중간팀', lat: 37.38, lng: 127.012, schedule: '토요일 14:00~17:00' };
    const far = { id: 'far', name: '먼팀', lat: 35.16, lng: 129.06, schedule: '매일 19:00~21:00' };
    const spot = { id: 'pk', title: '픽업', lat: 37.51, lng: 127.09, schedule_text: '비정기 화' };
    const none = { id: 'x', title: '좌표 없음', lat: null, lng: null };
    const ids = (r) => plain(r.items.map((i) => i.doc.id));
    const q = (o) => Object.assign({ from: GANGNAM, to: null, mode: 'transit', minutes: 60, day: '' }, o);

    test('시간 안의 팀과 픽업을 가까운 순으로, 좌표 없는 곳은 뺀다', () => {
        const r = W.findFromPlace([far, mid, near], [spot, none], q());
        assert.deepStrictEqual(ids(r), ['near', 'pk', 'mid']);
        assert.strictEqual(r.within, true);
        assert.deepStrictEqual(ids(W.findFromPlace([far, mid, near], [spot], q({ mode: 'walk', minutes: 15 }))), ['near']);
    });
    test('시간 안에 없으면 가장 가까운 3곳', () => {
        const r = W.findFromPlace([far, mid, near], [spot], q({ from: { lat: 36.35, lng: 127.38 }, mode: 'walk', minutes: 15 }));
        assert.strictEqual(r.within, false);
        assert.deepStrictEqual(ids(r), ['mid', 'pk', 'near']);
        assert.deepStrictEqual(plain(W.findFromPlace([], [], q())), { items: [], within: false });
    });
    test("요일: '토요일'의 '일'은 일요일이 아니고, '매일'은 늘 맞는다", () => {
        assert.deepStrictEqual(ids(W.findFromPlace([mid, near], [spot], q({ day: '화' }))), ['near', 'pk']);
        assert.deepStrictEqual(ids(W.findFromPlace([mid, near, far], [], q({ day: '일' }))), ['far']);
    });
    test('가는 길: 더 걸리는 시간으로 — 사이에 있는 팀이 출발지 옆 반대편 팀보다 먼저', () => {
        const behind = { id: 'behind', name: '반대편', lat: 37.17, lng: 127.0, schedule: '' };
        const r = W.findFromPlace([behind, mid], [], q({ from: SUWON, to: GANGNAM, mode: 'car', minutes: 30 }));
        assert.deepStrictEqual(ids(r), ['mid']);
        assert.ok(r.items[0].minutes >= 7 && r.items[0].minutes <= 20, String(r.items[0].minutes));
    });
});

describe('내 일정', () => {
    const LIST = [{ name: '집', ...SUWON }, { name: '회사', ...GANGNAM }, { name: '알바', ...JAMSIL }];
    const row = (place, days, start, end) => ({ place, days: [...days], start, end });
    const gaps = (rows, day, list = LIST) => plain(W.placeGaps(list, rows, day));
    const slot = (t) => { const m = t.match(/\d+/g).map(Number); return { startH: m[0], startM: m[1], endH: m[2], endM: m[3] }; };
    // '월 19:00~21:00/일 …' 만 읽는 대역(진짜는 schedule-parse.test.js)
    const parse = (text) => {
        const o = {};
        String(text || '').split('/').filter(Boolean).forEach((p) => { (o[p[0]] = o[p[0]] || []).push(slot(p)); });
        return o;
    };
    const club = (id, schedule, more) => ({ id, name: id, lat: 37.4979, lng: 127.0276, schedule, ...more }); // 회사 바로 옆
    const find = (clubs, rows, day, o) => W.findForDay(clubs, [], { list: LIST, me: { rows, play: [day], gender: '', ...o }, day, mode: 'transit', parse });
    const names = (r) => plain(r.items.map((i) => i.doc.id));
    const WORK = [row(1, '월화수목금', '09:00', '17:00')];

    test('그날만 다른 일정: 오늘부터 7일 · 하루 빼기 · 여러 날 비우기 · 비는 날에 하루 넣기 · 지난 날짜는 버린다', () => {
        const now = new Date(2026, 11, 30, 23, 50); // 수요일
        const week = plain(W.placeWeek(now));
        assert.deepStrictEqual([week[0], week[2], week[6]], [{ day: '수', date: '2026-12-30' }, { day: '금', date: '2027-01-01' }, { day: '화', date: '2027-01-05' }]);
        const me = { rows: [...WORK, row(2, '금', '18:00', '22:00')].map((r) => ({ ...r })), play: ['월'], gender: '', off: [] };
        const days = () => plain(W.placeMeNow(me, now).rows.map((r) => r.days.join('')));
        assert.deepStrictEqual(days(), ['수목금월화', '금']);
        W.flipPlaceRow(me, me.rows[0], '2027-01-01'); // 회사만 쉬고 알바는 간다
        assert.deepStrictEqual(days(), ['수목월화', '금']);
        assert.deepStrictEqual(week.filter((w) => W.placePlayOn(me, w)).map((w) => w.day), ['금', '월']);
        W.flipPlaceRow(me, me.rows[0], '2027-01-01');
        assert.deepStrictEqual(days(), ['수목금월화', '금']);
        me.off = [{ from: '2026-12-31', to: '2027-01-04' }];
        assert.deepStrictEqual(days(), ['수화', '']);
        W.flipPlaceRow(me, me.rows[0], '2027-01-04');
        assert.deepStrictEqual(days(), ['수월화', '']);
        W.flipPlaceRow(me, me.rows[0], '2027-01-04');
        assert.deepStrictEqual([days(), plain(me.rows[0].off), plain(me.rows[0].on)], [['수화', ''], [], []]);
        assert.deepStrictEqual(me.rows[0].days.length, 5); // 매주 일정은 그대로

        const old = '2020-01-01', far = '2999-01-01';
        W.savePlaces({ list: [], me: { rows: [{ days: ['월'], start: '09:00', end: '17:00', off: [old, far, 3], on: 'x' }], off: [{ from: old, to: old }, { from: old, to: far }, { from: far, to: old }, null] } });
        const got = plain(W.loadPlaces().me);
        assert.deepStrictEqual([got.rows[0].off, got.rows[0].on, got.off], [[far], [], [{ from: old, to: far }]]);
    });

    test('빈 시간: 회사원 · 일정 없는 날 · 수업과 알바 사이 · 장소 없는 일정 · 자정을 넘긴 일정', () => {
        assert.deepStrictEqual(gaps(WORK, '월'), [{ from: 0, to: 1, leave: null, until: 540 }, { from: 1, to: 0, leave: 1020, until: null }]);
        assert.deepStrictEqual(gaps(WORK, '토'), [{ from: 0, to: 0, leave: null, until: null }]);
        const both = [row(2, '화목', '18:00', '22:00'), row(1, '월화수목', '09:00', '16:00')];
        assert.deepStrictEqual(gaps(both, '화')[1], { from: 1, to: 2, leave: 960, until: 1080 });
        assert.deepStrictEqual(gaps(both, '화')[2], { from: 2, to: 0, leave: 1320, until: null });
        // 회사에서 나와 장소 없는 약속까지 있으면, 약속이 끝난 뒤에도 회사에서 나선다고 본다
        assert.deepStrictEqual(gaps(WORK.concat(row(-1, '월', '17:00', '19:00')), '월')[1], { from: 1, to: 0, leave: 1140, until: null });
        assert.deepStrictEqual(gaps([row(1, '월', '22:00', '06:00')], '화'), [{ from: 1, to: 0, leave: 360, until: null }]);
        assert.strictEqual(gaps([row(1, '월', '22:00', '06:00')], '월').length, 1);
        // 겹친 일정은 하나로
        assert.strictEqual(gaps([row(1, '월', '09:00', '18:00'), row(2, '월', '10:00', '12:00')], '월')[1].leave, 1080);
    });
    test('집: 이름이 먼저, 없으면 일정에 안 쓴 첫 장소', () => {
        assert.strictEqual(W.placeHome([{ name: '회사' }, { name: '자취방' }], [row(0, '월', '09:00', '17:00')]), 1);
        assert.strictEqual(W.placeHome([{ name: '회사' }], [row(0, '월', '09:00', '17:00')]), 0);
        assert.strictEqual(W.placeHome([], []), -1);
    });
    test('도착: 시작 전이면 맞음, 운동 시간의 1/3 까지는 늦음으로 뒤에, 넘으면 뺀다', () => {
        // 회사 옆이라 대중교통 준비 15분 → 17:15 도착
        const r = find([club('late40', '월 16:35~18:35'), club('late45', '월 16:30~18:30'), club('ok', '월 19:00~21:00'), club('gone', '월 10:00~12:00')], WORK, '월');
        assert.deepStrictEqual(names(r), ['ok', 'late40']);
        assert.deepStrictEqual(plain(r.items.map((i) => i.trip.spare)), [105, -40]);
        assert.deepStrictEqual([r.fits, r.within], [2, true]);
    });
    test('시간이 맞는 곳이 없으면 아쉽게 늦는 곳을, 이미 끝난 곳은 그래도 안 보인다', () => {
        const r = find([club('late45', '월 16:30~18:30'), club('gone', '월 10:00~12:00')], WORK, '월');
        assert.deepStrictEqual(names(r), ['late45']);
        assert.deepStrictEqual([r.fits, r.within], [0, false]);
    });
    test('뒤 일정에 못 맞추면 뺀다. 일정 앞의 빈 시간에도 갈 수 있다', () => {
        const sat = [row(2, '토', '13:00', '18:00')];
        assert.deepStrictEqual(names(find([club('am', '토 09:00~11:00'), club('noon', '토 11:00~13:00'), club('pm', '토 20:00~22:00')], sat, '토')), ['am', 'pm']);
        const r = find([club('am', '토 09:00~11:00')], sat, '토').items[0];
        assert.deepStrictEqual(plain(r.gap), { from: 0, to: 2, leave: null, until: 780 });
        assert.strictEqual(r.trip.spare, 0);
    });
    test('하루 두 타임이면 맞는 쪽을 고른다', () => {
        assert.strictEqual(find([club('two', '월 14:00~16:00/월 19:00~21:00')], WORK, '월').items[0].trip.start, 1140);
    });
    test('성별 전용은 반대쪽만 빼고, 안 정했으면 그대로. 이름으로 넘겨짚지 않는다', () => {
        const list = [club('f', '월 19:00~21:00', { target: '성인, 여성전용 (초보환영)' }), club('m', '월 19:00~21:00', { target: '무관, 남성전용' }),
            club('구리남자', '월 19:00~21:00', { target: '성인' })];
        assert.deepStrictEqual(names(find(list, WORK, '월', { gender: 'm' })), ['m', '구리남자']);
        assert.deepStrictEqual(names(find(list, WORK, '월', { gender: 'f' })), ['f', '구리남자']);
        assert.strictEqual(find(list, WORK, '월').fits, 3);
    });
    test('시각을 모르는 팀은 맨 뒤에, 수에는 넣지 않는다. 너무 먼 곳은 일정 없는 날에도 뺀다', () => {
        const r = find([club('blank', ''), club('ok', '토 14:00~17:00'), club('busan', '토 14:00~17:00', { lat: 35.16, lng: 129.06 })], WORK, '토');
        assert.deepStrictEqual(names(r), ['ok', 'blank']);
        assert.strictEqual(r.fits, 1);
    });
    test('저장: 이상한 줄은 버리고 요일은 순서대로', () => {
        W.savePlaces({ list: [], me: { rows: [{ place: 'x', days: ['수', '월', '?'], start: '09:00', end: '17:00' }, { start: '25:00', end: '1' }, null], play: ['일', '월'], gender: 'z' } });
        assert.deepStrictEqual(plain(W.loadPlaces().me), { rows: [{ place: -1, days: ['월', '수'], start: '09:00', end: '17:00', off: [], on: [] }], play: ['월', '일'], gender: '', off: [] });
        delete store.nulloong_places;
    });
});

describe('식단표', () => {
    const row = (days, start, end) => ({ place: -1, days, start, end });
    test('막힌 시간: 자정을 넘긴 일정은 다음 날로 나눈다', () => {
        const rows = [row(['일'], '22:00', '02:00'), row(['월'], '09:00', '17:00'), row(['월'], '18:00', '00:00')];
        const at = (d) => plain(W.placeBusy(rows, d)).map((b) => [b.start, b.end]);
        assert.deepStrictEqual(at('월'), [[0, 120], [540, 1020], [1080, 1440]]);
        assert.deepStrictEqual(at('일'), [[1320, 1440]]);
        assert.deepStrictEqual(at('화'), []);
    });
    test('추천 칸: 겹치는 곳끼리 묶어 세고, 담은 팀과 겹치면 비켜난다', () => {
        const trip = (start, end) => ({ trip: { start, end } });
        const found = { within: true, items: [trip(1200, 1320), trip(1140, 1260), trip(600, 720), { gap: {} }] };
        assert.deepStrictEqual(plain(W.placeCells(found, [])), [{ start: 600, end: 720, count: 1 }, { start: 1140, end: 1320, count: 2 }]);
        assert.deepStrictEqual(plain(W.placeCells(found, [{ start: 1140, end: 1260 }])), [{ start: 600, end: 720, count: 1 }]);
        assert.deepStrictEqual(plain(W.placeCells({ within: false, items: [trip(600, 720)] }, [])), []);
    });
    test('장소가 없으면 추천하지 않는다', () => {
        assert.deepStrictEqual(plain(W.findForDay([], [], { list: [], me: { rows: [], play: ['월'], gender: '' }, day: '월', mode: 'transit' })), { items: [], fits: 0, within: false });
    });
});

describe('저장과 길찾기', () => {
    beforeEach(() => { delete store.nulloong_places; });
    test('없거나 깨졌으면 기본값, 이상한 장소는 버리고 5곳까지', () => {
        const base = { list: [], mode: 'transit', minutes: 60, me: null };
        assert.deepStrictEqual(plain(W.loadPlaces()), base);
        store.nulloong_places = '{깨짐';
        assert.deepStrictEqual(plain(W.loadPlaces()), base);
        store.nulloong_places = 'null';
        assert.deepStrictEqual(plain(W.loadPlaces()), base);
        const ok = { name: '집', addr: '', lat: 1, lng: 2 };
        W.savePlaces({ list: [{ name: '좌표없음' }, null, ok, ok, ok, ok, ok, ok], mode: 'constructor', minutes: 7 });
        const d = W.loadPlaces();
        assert.strictEqual(d.list.length, 5);
        assert.strictEqual(d.mode, 'transit');
        assert.strictEqual(d.minutes, 60);
    });
    test('카카오맵 주소: 수단이 맞고, 이름의 쉼표·빗금이 좌표를 밀지 않는다', () => {
        const u = W.placeRouteUrl(GANGNAM, { name: 'A,B/C 팀', lat: 37.5, lng: 127.1 }, 'pm', { start: '출발', end: '도착' });
        assert.strictEqual(u, 'https://map.kakao.com/link/by/bicycle/' + encodeURIComponent('출발') + ',37.4979,127.0276/' +
            encodeURIComponent('A B C 팀') + ',37.5,127.1');
        // 들러 가기: 대중교통만 경유지를 못 받아 팀까지만
        const via = (m) => W.placeRouteUrl(GANGNAM, { name: '팀', lat: 37.5, lng: 127.1 }, m, { start: '출발', end: '도착' }, JAMSIL).split('/').length;
        assert.strictEqual(via('car') - via('transit'), 1);
    });
});
