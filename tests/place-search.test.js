// tests/place-search.test.js — 내 장소 주소·장소 찾기. 웹(js/places.js)과 서버(functions/lib/place-search.js)가 같은 목록을 내야 한다.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lib = require('../functions/lib/place-search.js');

const web = { window: {}, localStorage: {} };
vm.createContext(web);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'places.js'), 'utf8'), web);
const plain = (x) => JSON.parse(JSON.stringify(x));

const ADDR = [
    { address_name: '서울 광진구 능동로 110', x: '127.07', y: '37.54', road_address: { address_name: '서울 광진구 능동로 110', building_name: '스타시티' }, address: { address_name: '서울 광진구 자양동 1' } },
    { address_name: '서울 광진구 화양동', x: '127.071', y: '37.545', road_address: null, address: { address_name: '서울 광진구 화양동' } }
];
const PLACE = [
    { place_name: '스타시티', road_address_name: '서울 광진구 능동로 110', address_name: '서울 광진구 자양동 1', x: '127.07', y: '37.54' },
    { place_name: '건대입구역 2호선', road_address_name: '', address_name: '서울 광진구 화양동 7', x: '127.0704', y: '37.5404' },
    { place_name: '좌표 없음', address_name: '어딘가', x: '', y: 'x' }
];

describe('고를 목록', () => {
    test('주소가 먼저, 같은 곳은 한 번, 좌표가 없으면 뺀다. 웹과 서버가 같다', () => {
        const got = lib.hits(ADDR, PLACE);
        assert.deepStrictEqual(got, [
            { name: '스타시티', road: '서울 광진구 능동로 110', jibun: '서울 광진구 자양동 1', lat: 37.54, lng: 127.07 },
            { name: '', road: '', jibun: '서울 광진구 화양동', lat: 37.545, lng: 127.071 },
            { name: '건대입구역 2호선', road: '', jibun: '서울 광진구 화양동 7', lat: 37.5404, lng: 127.0704 }
        ]);
        assert.deepStrictEqual(plain(web.window.placeHits(ADDR, PLACE)), got);
        assert.strictEqual(lib.hits(null, Array.from({ length: 30 }, (_, i) => Object.assign({}, PLACE[0], { place_name: 'p' + i }))).length, 10);
        assert.deepStrictEqual(plain(web.window.placeHits(null, null)), []);
    });
    test('찾을 말은 두 글자부터 60자까지', () => {
        assert.strictEqual(lib.cleanQuery({ query: '  강남   역 ' }), '강남 역');
        [null, {}, { query: '역' }, { query: 3 }, { query: 'a'.repeat(61) }].forEach((x) => assert.strictEqual(lib.cleanQuery(x), null));
    });
});

describe('함수', () => {
    const http = require('../functions/lib/provider-http.js');
    const keep = { getRetry: http.getRetry, error: console.error };
    let fn, calls, logs, reply;
    before(() => {
        process.env.KAKAO_REST_API_KEY = 'k';
        process.env.GCLOUD_PROJECT = process.env.GCLOUD_PROJECT || 'demo';
        http.getRetry = async (host, p) => { calls.push(decodeURIComponent(p)); return reply(decodeURIComponent(p)); };
        console.error = (...a) => logs.push(a.join(' '));
        fn = require('../functions/index.js').searchPlaces;
    });
    after(() => { http.getRetry = keep.getRetry; console.error = keep.error; });
    const run = (query, auth) => { calls = []; logs = []; return fn.run({ data: { query }, auth: auth === undefined ? { uid: 'u' } : auth }); };
    const ok = (documents) => ({ status: 200, body: JSON.stringify({ documents }) });

    test('주소와 장소를 함께 찾고, 없으면 뒤에 붙은 시설 말을 떼고 다시', async () => {
        reply = (p) => ok(p.includes('address.json') ? [] : p.endsWith('광남초등학교') ? [PLACE[1]] : []);
        await assert.rejects(run('강남역', null), { code: 'unauthenticated' });
        await assert.rejects(run('역'), { code: 'invalid-argument' });
        const r = await run('광남초등학교 체육관');
        assert.deepStrictEqual(r.items.map((h) => h.name), ['건대입구역 2호선']);
        assert.ok(calls.length >= 3);
    });
    test('한쪽만 되면 그것으로, 둘 다 안 되면 오류. 찾은 말은 로그에 없다', async () => {
        reply = (p) => p.includes('address.json') ? ok(ADDR) : { status: 500, body: '' };
        assert.strictEqual((await run('능동로 110')).items.length, 2);
        reply = () => ({ status: 429, body: '능동로' });
        await assert.rejects(run('능동로 110'), { code: 'unavailable' });
        assert.ok(logs.length === 2 && !/능동로/.test(logs.join()), logs.join());
    });
});
