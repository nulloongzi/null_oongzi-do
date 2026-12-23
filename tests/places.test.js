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

describe('저장과 길찾기', () => {
    beforeEach(() => { delete store.nulloong_places; });
    test('없거나 깨졌으면 기본값, 이상한 장소는 버리고 5곳까지', () => {
        const base = { list: [], mode: 'transit', minutes: 60 };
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
