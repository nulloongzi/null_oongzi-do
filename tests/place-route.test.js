// tests/place-route.test.js — '내 장소' 경로 서버(functions/lib/place-route.js · index.js placeRoute).
// 응답 모양은 카카오 문서(developers.kakao.com/docs/ko/kakaomap/rest-api, kakaonavi/rest-api)를 따랐다.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const lib = require('../functions/lib/place-route.js');

const A = { lat: 37.2659, lng: 127.0001 };
const B = { lat: 37.4979, lng: 127.0276 };
const V = { lat: 37.36, lng: 126.93 };
const car = (sec) => ({ routes: [{ result_code: 0, summary: { duration: sec, distance: 9000 }, sections: [{ roads: [{ vertexes: [127, 37.2, 127.1, 37.3] }, { vertexes: [127.1, 37.3, 127.2, 37.4] }] }] }] });
const walk = { status: 'OK', route: { properties: { totalDistance: 7000, totalTime: 1500 }, legs: [{ steps: [{ path: { points: [[127, 37.2], [127.123456789, 37.3]] } }] }] } };
const step = (type, points, name) => ({ properties: { type, vehicles: name ? [{ name }] : [] }, path: { points } });
const transit = (times) => ({ status: 'OK', routes: times.map((t) => ({ properties: { totalTime: t, totalDistance: 100 }, steps: [step('WALKING', [[127, 37], [127.1, 37]]), step('SUBWAY', [[127.1, 37], [127.2, 37.1]], '신분당선')] })) });

describe('요청', () => {
    test('좌표·수단을 검사하고, 이름 같은 다른 값은 버린다', () => {
        assert.deepStrictEqual(lib.cleanRequest({ from: Object.assign({ name: '집' }, A), to: B, mode: 'car' }), { from: A, to: B, via: null, mode: 'car' });
        [null, {}, { from: A, mode: 'car' }, { from: A, to: B, mode: 'boat' }, { from: A, to: { lat: 1, lng: 1 }, mode: 'car' },
            { from: A, to: B, via: { lat: '37', lng: 127 }, mode: 'car' }, { from: A, to: B, mode: 'constructor' }]
            .forEach((x) => assert.strictEqual(lib.cleanRequest(x), null, JSON.stringify(x)));
    });
    test('대중교통은 들를 곳에서 두 번으로 나누고, 나머지는 경유지로 한 번', () => {
        const paths = (mode, via) => lib.requests({ from: A, to: B, via, mode }).map((q) => q.path);
        assert.strictEqual(paths('transit', V).length, 2);
        assert.strictEqual(paths('transit', null).length, 1);
        assert.match(paths('car', V)[0], /^\/v1\/directions\?origin=127\.0001%2C37\.2659&destination=127\.0276%2C37\.4979&waypoints=126\.93%2C37\.36$/);
        assert.match(paths('walk', V)[0], /^\/v2\/routing\/walk\?start_x=127\.0001&start_y=37\.2659&end_x=127\.0276&end_y=37\.4979&via_x=126\.93&via_y=37\.36$/);
        assert.match(paths('pm', null)[0], /^\/v2\/routing\/bicycle\?/);
    });
});

describe('응답', () => {
    test('자가용: 구간의 점을 한 줄로 잇는다', () => {
        const r = lib.parse('car', [car(1200)]);
        assert.strictEqual(r.seconds, 1200);
        assert.deepStrictEqual(r.segs[0].path, [[127, 37.2], [127.1, 37.3], [127.1, 37.3], [127.2, 37.4]]);
    });
    test('킥보드는 자전거 길에 시속 14km, 좌표는 소수 다섯 자리', () => {
        assert.strictEqual(lib.parse('bike', [walk]).seconds, 1500);
        const pm = lib.parse('pm', [walk]);
        assert.strictEqual(pm.seconds, 1800);
        assert.deepStrictEqual(pm.segs[0].path[1], [127.12346, 37.3]);
    });
    test('대중교통: 가장 빠른 길을 고르고, 두 구간을 더한다', () => {
        const r = lib.parse('transit', [transit([3000, 2000]), transit([500])]);
        assert.strictEqual(r.seconds, 2500);
        assert.deepStrictEqual(r.segs.map((s) => s.kind), ['walk', 'subway', 'walk', 'subway']);
        assert.strictEqual(r.segs[1].name, '신분당선');
    });
    test('길이 없거나 모양이 다르면 null', () => {
        assert.strictEqual(lib.parse('car', [{ routes: [{ result_code: 1 }] }]), null);
        assert.strictEqual(lib.parse('walk', [{ status: 'TOO_FAR_AWAY' }]), null);
        assert.strictEqual(lib.parse('transit', [transit([1]), { status: 'NO_RESULTS' }]), null);
        ['car', 'walk', 'transit'].forEach((m) => assert.strictEqual(lib.parse(m, [{}]), null));
    });
});

describe('함수', () => {
    const http = require('../functions/lib/provider-http.js');
    const keep = { getRetry: http.getRetry, error: console.error };
    let fn, calls, logs, reply;
    before(() => {
        process.env.KAKAO_REST_API_KEY = 'k';
        process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo';
        http.getRetry = async (host, path, headers) => { calls.push([host, headers.Authorization]); return reply; };
        console.error = (...a) => logs.push(a.join(' '));
        fn = require('../functions/index.js').placeRoute;
    });
    after(() => { http.getRetry = keep.getRetry; console.error = keep.error; });
    const run = (data, auth) => { calls = []; logs = []; return fn.run({ data, auth: auth === undefined ? { uid: 'u' } : auth }); };

    test('로그인(익명 포함)이 있어야 하고, 카카오 키로 부른다', async () => {
        reply = { status: 200, body: JSON.stringify(car(600)) };
        await assert.rejects(run({ from: A, to: B, mode: 'car' }, null), { code: 'unauthenticated' });
        assert.strictEqual((await run({ from: A, to: B, mode: 'car' })).seconds, 600);
        assert.deepStrictEqual(calls, [['apis-navi.kakaomobility.com', 'KakaoAK k']]);
    });
    test('한도 초과·길 없음은 오류로, 좌표는 로그에 남기지 않는다', async () => {
        reply = { status: 400, body: '{"code":-10,"msg":"API limit has been exceeded."}' };
        await assert.rejects(run({ from: A, to: B, mode: 'walk' }), { code: 'unavailable' });
        assert.ok(logs.length === 1 && !/37\.|127\./.test(logs[0]), logs[0]);
        reply = { status: 200, body: '{"status":"TOO_FAR_AWAY"}' };
        await assert.rejects(run({ from: A, to: B, mode: 'walk' }), { code: 'not-found' });
    });
});
