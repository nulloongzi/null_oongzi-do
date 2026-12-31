// tests/functions-provider-http.test.js
// 소셜 로그인 HTTP 경로 검증 — 에뮬레이터/네트워크 불필요.
// 로컬 HTTPS 서버를 카카오인 척 세워두고 https.request를 그쪽으로 돌린 뒤,
// 실제 functions/social-auth.js 핸들러를 .run()으로 호출한다.
//
// 핵심 회귀 방지: 전역 fetch(undici)가 붙이는 accept-language: * / sec-fetch-mode 가
// 요청에 섞이면 카카오 엣지가 406 not_acceptable(KOE001)을 돌려준다.
// 나가는 헤더 집합 자체를 여기서 고정한다.
//
// 실행: node --test tests/functions-provider-http.test.js

const { test, describe, before, after } = require('node:test');

// 이 파일은 실제 functions 핸들러를 부르므로 index.js 의 console.log/error 가
// 그대로 자식 프로세스 stdout 으로 나간다. node:test 러너는 같은 stdout 으로
// v8 직렬화 메시지를 주고받아서, 둘이 섞이면 러너가
// "Unable to deserialize cloned data" 로 죽는다 — 단언은 다 통과했는데 파일
// 전체가 실패로 잡히고, 재실행하면 통과하는 유령 실패가 된다(로컬 5회 중 2회).
// 프로덕션 로그는 그대로 두고, 이 파일에서만 입을 막는다.
const _quiet = { log: console.log, warn: console.warn, error: console.error, info: console.info };
before(() => {
    console.log = () => {}; console.warn = () => {};
    console.error = () => {}; console.info = () => {};
});
after(() => { Object.assign(console, _quiet); });
const assert = require('node:assert');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// ── 자체 서명 인증서로 로컬 HTTPS 서버 준비 ──
const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nulloong-cert-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048',
    '-keyout', path.join(certDir, 'k.pem'), '-out', path.join(certDir, 'c.pem'),
    '-days', '1', '-nodes', '-subj', '/CN=localhost'], { stdio: 'ignore' });

let server;
let port;
let received = [];      // 서버가 받은 요청 기록
let responder = null;   // 테스트별 응답 규칙

function startServer() {
    return new Promise((resolve) => {
        server = https.createServer({
            key: fs.readFileSync(path.join(certDir, 'k.pem')),
            cert: fs.readFileSync(path.join(certDir, 'c.pem'))
        }, (req, res) => {
            const chunks = [];
            req.on('data', (c) => chunks.push(c));
            req.on('end', () => {
                const entry = {
                    method: req.method,
                    url: req.url,
                    headers: req.headers,
                    body: Buffer.concat(chunks).toString(),
                    host: req.headers.host // 패치가 원래 목적지 호스트를 그대로 실어 보낸다
                };
                received.push(entry);
                const out = responder ? responder(entry) : { status: 200, body: '{}' };
                res.writeHead(out.status, { 'Content-Type': 'application/json' });
                res.end(out.body);
            });
        });
        server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(); });
    });
}

// https.request를 가로채 로컬 서버로 보낸다.
// 원래 목적지는 Host 헤더로 보존해서 "어느 호스트로 쏘려 했는지"를 검증할 수 있게 한다.
const realRequest = https.request;
function patchHttps() {
    https.request = function (options, cb) {
        const targetHost = options.host || options.hostname;
        const patched = Object.assign({}, options, {
            host: '127.0.0.1', hostname: '127.0.0.1', port,
            rejectUnauthorized: false,
            servername: 'localhost',
            headers: Object.assign({}, options.headers, { host: targetHost })
        });
        return realRequest.call(https, patched, cb);
    };
}

// ── 테스트 대상 로드 (firebase-admin은 스텁으로 교체) ──
let socialAuth;
let providerHttp;
let indexFns;

before(async () => {
    await startServer();
    patchHttps();

    // admin.auth 는 FirebaseNamespace의 접근자라 단순 대입이 먹지 않는다 → defineProperty로 교체.
    // (실제 커스텀 토큰 서명은 서비스 계정 키가 필요하므로 여기서만 스텁)
    const admin = require('../functions/node_modules/firebase-admin');
    Object.defineProperty(admin, 'auth', {
        value: () => ({
            createCustomToken: async (uid, claims) => 'CUSTOM:' + uid + ':' + JSON.stringify(claims)
        }),
        writable: true,
        configurable: true
    });

    process.env.KAKAO_REST_API_KEY = '  restkey123  \n'; // 앞뒤 공백/개행 일부러 섞음
    process.env.KAKAO_CLIENT_SECRET = 'secret456';
    process.env.NAVER_CLIENT_SECRET = 'nsecret';
    // defineString의 default는 배포 시 CLI가 함수 환경변수로 구워 넣는다.
    // 로컬 테스트 프로세스에는 그 주입이 없으므로 직접 세팅한다.
    process.env.NAVER_CLIENT_ID = '41TDNsngcV0J7W6ICtDj';

    providerHttp = require('../functions/lib/provider-http');
    socialAuth = require('../functions/social-auth');
    indexFns = require('../functions/index.js');
});

after(() => {
    https.request = realRequest;
    if (server) server.close();
    fs.rmSync(certDir, { recursive: true, force: true });
});

function reset(fn) { received = []; responder = fn; }

describe('provider-http: 나가는 헤더', () => {
    test('postForm은 undici 기본 헤더(accept-language/sec-fetch-mode)를 보내지 않는다', async () => {
        reset(() => ({ status: 200, body: '{"ok":true}' }));
        await providerHttp.postForm('kauth.kakao.com', '/oauth/token', 'grant_type=x');

        const h = received[0].headers;
        // 406(Accept-* 협상 실패)을 유발하던 헤더들이 없어야 한다
        assert.strictEqual(h['accept-language'], undefined, 'accept-language가 나가면 안 됨');
        assert.strictEqual(h['sec-fetch-mode'], undefined, 'sec-fetch-mode가 나가면 안 됨');
        assert.notStrictEqual(h['user-agent'], 'node', 'undici 기본 UA가 그대로면 안 됨');
        // 우리가 의도한 헤더는 있어야 한다
        assert.strictEqual(h['content-type'], 'application/x-www-form-urlencoded;charset=utf-8');
        assert.strictEqual(h['accept'], 'application/json');
        assert.strictEqual(h['user-agent'], 'nulloongzi-do-functions/1.0');
        assert.strictEqual(h['content-length'], '12');
        assert.strictEqual(received[0].body, 'grant_type=x');
    });

    test('postForm에 accessToken을 주면 Bearer 헤더가 붙는다', async () => {
        reset(() => ({ status: 200, body: '{}' }));
        await providerHttp.postForm('kapi.kakao.com', '/v2/api/talk/memo/default/send', 'template_object=%7B%7D', 'AT');
        assert.strictEqual(received[0].headers.authorization, 'Bearer AT');
    });

    test('getWithToken / getJson도 같은 헤더 정책', async () => {
        reset(() => ({ status: 200, body: '{}' }));
        await providerHttp.getWithToken('kapi.kakao.com', '/v2/user/me', 'AT');
        await providerHttp.getJson('nid.naver.com', '/oauth2.0/token?x=1');
        for (const r of received) {
            assert.strictEqual(r.headers['accept-language'], undefined);
            assert.strictEqual(r.headers['sec-fetch-mode'], undefined);
            assert.strictEqual(r.headers['user-agent'], 'nulloongzi-do-functions/1.0');
        }
        assert.strictEqual(received[0].headers.authorization, 'Bearer AT');
        assert.strictEqual(received[1].headers.authorization, undefined);
    });

    test('4xx/5xx여도 throw하지 않고 status/body를 그대로 돌려준다', async () => {
        reset(() => ({ status: 406, body: '{"error":"not_acceptable","error_code":"KOE001"}' }));
        const res = await providerHttp.postForm('kauth.kakao.com', '/oauth/token', 'a=1');
        assert.strictEqual(res.status, 406);
        assert.strictEqual(providerHttp.parseJson(res.body).error_code, 'KOE001');
    });
});

describe('provider-http: parseJson / secretValue', () => {
    test('parseJson은 어떤 입력에도 throw하지 않는다', () => {
        assert.deepStrictEqual(providerHttp.parseJson('<html>502 Bad Gateway</html>'), {});
        assert.deepStrictEqual(providerHttp.parseJson(''), {});
        assert.deepStrictEqual(providerHttp.parseJson('null'), {});
        assert.deepStrictEqual(providerHttp.parseJson('"문자열"'), {});
        assert.deepStrictEqual(providerHttp.parseJson('{"a":1}'), { a: 1 });
    });

    test('secretValue는 앞뒤 공백/개행을 제거한다 (secrets:set 붙여넣기 사고 방지)', () => {
        assert.strictEqual(providerHttp.secretValue({ value: () => '  key\n' }), 'key');
        assert.strictEqual(providerHttp.secretValue({ value: () => undefined }), '');
        assert.strictEqual(providerHttp.secretValue({ value: () => { throw new Error('미설정'); } }), '');
        assert.strictEqual(providerHttp.secretValue(null), '');
    });
});

describe('kakaoCustomToken 핸들러 (실제 코드 .run 호출)', () => {
    test('정상 흐름: code 교환 → 토큰 검증 → 사용자 조회 → 커스텀 토큰', async () => {
        reset((req) => {
            if (req.url === '/oauth/token') return { status: 200, body: '{"access_token":"AT-1"}' };
            if (req.url === '/v1/user/access_token_info') return { status: 200, body: '{"app_id":111}' };
            if (req.url === '/v2/user/me') return { status: 200, body: '{"id":98765}' };
            return { status: 404, body: '{}' };
        });

        const out = await socialAuth.kakaoCustomToken.run({
            data: { code: 'AUTHCODE', redirectUri: 'https://do.nulloongzi.com/' }
        });

        assert.strictEqual(out.token, 'CUSTOM:kakao:98765:{"provider":"kakao"}');

        // 토큰 교환 요청이 카카오 규격대로 나갔는지
        const tokenReq = received.find((r) => r.url === '/oauth/token');
        assert.strictEqual(tokenReq.host, 'kauth.kakao.com');
        assert.match(tokenReq.body, /grant_type=authorization_code/);
        assert.match(tokenReq.body, /code=AUTHCODE/);
        assert.match(tokenReq.body, /client_secret=secret456/);
        // 시크릿에 섞인 공백/개행이 client_id를 오염시키지 않아야 한다
        assert.match(tokenReq.body, /client_id=restkey123(&|$)/);
        assert.ok(!tokenReq.body.includes('%0A'), 'client_id에 개행이 새어나감');
        // 사용자 조회는 kapi 호스트 + Bearer
        const meReq = received.find((r) => r.url === '/v2/user/me');
        assert.strictEqual(meReq.host, 'kapi.kakao.com');
        assert.strictEqual(meReq.headers.authorization, 'Bearer AT-1');
    });

    test('406/KOE001: 에러 메시지에 카카오 코드가 실리고 진단 프로브가 발사된다', async () => {
        reset(() => ({ status: 406, body: '{"error":"not_acceptable","error_code":"KOE001"}' }));

        await assert.rejects(
            () => socialAuth.kakaoCustomToken.run({
                data: { code: 'AUTHCODE', redirectUri: 'https://x/' }
            }),
            (err) => {
                assert.match(err.message, /KOE001/);
                return true;
            }
        );

        // 교환 1회 + 원인 분류 프로브 1회
        const tokenCalls = received.filter((r) => r.url === '/oauth/token');
        assert.strictEqual(tokenCalls.length, 2);
        assert.match(tokenCalls[0].body, /grant_type=authorization_code/);
        assert.match(tokenCalls[1].body, /grant_type=refresh_token/, '프로브는 refresh_token으로 나가야 함');
    });

    test('앱 네이티브 흐름(accessToken 직접 전달)은 토큰 교환을 건너뛴다', async () => {
        reset((req) => {
            if (req.url === '/v1/user/access_token_info') return { status: 200, body: '{"app_id":111}' };
            if (req.url === '/v2/user/me') return { status: 200, body: '{"id":42}' };
            return { status: 404, body: '{}' };
        });
        const out = await socialAuth.kakaoCustomToken.run({ data: { accessToken: 'NATIVE-AT' } });
        assert.strictEqual(out.token, 'CUSTOM:kakao:42:{"provider":"kakao"}');
        assert.strictEqual(received.filter((r) => r.url === '/oauth/token').length, 0);
    });

    test('code/redirectUri 둘 다 없으면 invalid-argument', async () => {
        reset(() => ({ status: 200, body: '{}' }));
        await assert.rejects(
            () => socialAuth.kakaoCustomToken.run({ data: {} }),
            (err) => err.code === 'invalid-argument'
        );
        assert.strictEqual(received.length, 0);
    });

    test('kapi가 HTML을 뱉어도(엣지 차단) throw 없이 unauthenticated로 떨어진다', async () => {
        reset((req) => {
            if (req.url === '/oauth/token') return { status: 200, body: '{"access_token":"AT-1"}' };
            return { status: 406, body: '<html>Not Acceptable</html>' };
        });
        await assert.rejects(
            () => socialAuth.kakaoCustomToken.run({ data: { code: 'C', redirectUri: 'https://x/' } }),
            (err) => err.code === 'unauthenticated'
        );
    });
});

describe('naverCustomToken 핸들러', () => {
    test('code 교환 → /nid/me → 커스텀 토큰', async () => {
        reset((req) => {
            if (req.url.startsWith('/oauth2.0/token')) return { status: 200, body: '{"access_token":"NAT"}' };
            if (req.url === '/v1/nid/me') return { status: 200, body: '{"resultcode":"00","response":{"id":"n-7"}}' };
            return { status: 404, body: '{}' };
        });
        const out = await socialAuth.naverCustomToken.run({ data: { code: 'C', state: 'naver_abc' } });
        assert.strictEqual(out.token, 'CUSTOM:naver:n-7:{"provider":"naver"}');

        const tokenReq = received.find((r) => r.url.startsWith('/oauth2.0/token'));
        assert.strictEqual(tokenReq.host, 'nid.naver.com');
        assert.strictEqual(tokenReq.headers['accept-language'], undefined);
        assert.match(tokenReq.url, /state=naver_abc/);
        assert.strictEqual(received.find((r) => r.url === '/v1/nid/me').host, 'openapi.naver.com');
    });

    test('resultcode가 00이 아니면 거부', async () => {
        reset((req) => {
            if (req.url.startsWith('/oauth2.0/token')) return { status: 200, body: '{"access_token":"NAT"}' };
            return { status: 200, body: '{"resultcode":"024","message":"Authentication failed"}' };
        });
        await assert.rejects(
            () => socialAuth.naverCustomToken.run({ data: { code: 'C', state: 'naver_abc' } }),
            (err) => err.code === 'unauthenticated'
        );
    });
});

// 이 둘은 main에 없어 전체 배포 때 삭제된 적이 있다. 소스가 여기 고정돼 있고
// 카카오 호스트로는 fetch가 아닌 providerHttp로 나가는지까지 묶어 둔다.
describe('geocodeAddress / nearestStation (복원된 함수)', () => {
    const isAddr = (req) => req.url.includes('/search/address.json');
    const none = { status: 200, body: '{"documents":[]}' };

    test('geocodeAddress: 카카오 주소 검색으로 좌표 반환', async () => {
        reset(() => ({
            status: 200,
            body: JSON.stringify({
                documents: [{
                    address_name: '서울 강남구 테헤란로 1', y: '37.5', x: '127.02',
                    road_address: { address_name: '서울 강남구 테헤란로 1' }, address: null
                }]
            })
        }));
        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '테헤란로 1' }
        });
        // source: 주소로 찾았는지 장소 이름으로 찾았는지. 앱은 'place' 일 때만
        // 주소칸을 도로명으로 덮는다(사용자가 이름을 쳤다는 뜻이므로).
        assert.deepStrictEqual(out, {
            lat: 37.5, lng: 127.02,
            roadAddress: '서울 강남구 테헤란로 1',
            source: 'address'
        });
        const r = received[0];
        assert.strictEqual(r.host, 'dapi.kakao.com');
        assert.strictEqual(r.headers.authorization, 'KakaoAK restkey123');
        assert.strictEqual(r.headers['accept-language'], undefined);
        assert.ok(isAddr(r));
    });

    // 실제 응답(2026-12-31, PVC 부천 핀). 도로명 앞은 '경기도'로 길게 온다.
    const PVC = {
        road_address: { address_name: '경기도 부천시 원미구 계남로 268', region_1depth_name: '경기' },
        address: { address_name: '경기 부천시 원미구 중동 1074', region_1depth_name: '경기' }
    };
    const at = (lat, lng, auth) => indexFns.reverseGeocode.run({
        auth: auth === undefined ? { uid: 'u1' } : auth, data: { lat, lng }
    });

    test('reverseGeocode: 핀 좌표의 도로명, 없으면 지번, 바다면 null', async () => {
        reset(() => ({ status: 200, body: JSON.stringify({ documents: [PVC] }) }));
        assert.deepStrictEqual(await at(37.505, 126.778), { address: '경기 부천시 원미구 계남로 268' });
        assert.strictEqual(received[0].host, 'dapi.kakao.com');
        assert.match(received[0].url, /coord2address\.json\?x=126\.778&y=37\.505$/);
        reset(() => ({ status: 200, body: JSON.stringify({ documents: [{ road_address: null, address: PVC.address }] }) }));
        assert.deepStrictEqual(await at(37.505, 126.778), { address: '경기 부천시 원미구 중동 1074' });
        reset(() => none);
        assert.deepStrictEqual(await at(37.2, 125.9), { address: null });
    });

    test('reverseGeocode: 키가 거절되면 못 찾음(null)이 아니라 오류. 비로그인·틀린 좌표는 거부', async () => {
        reset(() => ({ status: 401, body: '' }));
        await assert.rejects(at(37.5, 127), { code: 'unavailable' });
        reset(() => none);
        await assert.rejects(at(37.5, 127, null), { code: 'unauthenticated' });
        for (const [a, b] of [[NaN, 127], ['37', 127], [91, 127], [37, 181]]) {
            await assert.rejects(at(a, b), { code: 'invalid-argument' });
        }
        assert.strictEqual(received.length, 0);
    });

    // 주소로도 장소로도 못 찾은 경우. 카카오 스텁도 빈 응답이라 폴백이 헛치고
    // 내려온다. throw 가 아니라 null 이어야 호출부가 지도 피커를 연다.
    test('geocodeAddress: 결과 없으면 null (앱은 지도 피커로 폴백)', async () => {
        reset(() => ({ status: 200, body: '{"documents":[]}' }));
        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '없는주소' }
        });
        assert.deepStrictEqual(out, {
            lat: null, lng: null, roadAddress: null, source: null
        });
    });

    // 2026-09-09: '석관중' 으로 주소 검색이 안 잡혀 지도에서 핀을 직접 찍어야 했다.
    // 주소 지오코더는 장소 이름을 모른다 — 그런데 이 폼의 주소칸에는 체육관·학교
    // 이름이 들어오는 게 자연스럽다. 0건에서 포기하지 말고 장소 검색으로 가야 한다.
    test('geocodeAddress: 주소 0건이면 장소(키워드) 검색으로 폴백', async () => {
        reset((req) => (isAddr(req)
            ? none
            : {
                status: 200,
                body: JSON.stringify({
                    documents: [{
                        place_name: '석관중학교',
                        road_address_name: '서울 성북구 한천로 526',
                        x: '127.0573', y: '37.6099'
                    }]
                })
            }));
        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '석관중' }
        });
        assert.strictEqual(out.source, 'place');
        assert.strictEqual(out.placeName, '석관중학교');
        assert.strictEqual(out.roadAddress, '서울 성북구 한천로 526');
        assert.ok(Math.abs(out.lat - 37.6099) < 1e-9);

        // 카카오 호스트로 나갔는지 + 전역 fetch 가 아니라 providerHttp 경유인지
        const k = received.find((r) => r.url.includes('/search/keyword.json'));
        assert.ok(k, '장소 검색이 카카오로 나가지 않았다');
        assert.match(k.headers.authorization, /^KakaoAK /);
        assert.strictEqual(k.headers['accept-language'], undefined,
            '카카오 호스트인데 undici 헤더가 나감');
    });

    // "광남초등학교 체육관" 처럼 시설 종류가 뒤에 붙는 표기가 흔하다. 카카오에
    // 그 이름의 장소는 없고 '광남초등학교' 만 있으면, 통째로 한 번만 던지던
    // 예전 코드는 0건을 받고 그대로 포기했다 — 사용자는 핀을 직접 찍어야 했다.
    test('geocodeAddress: 첫 질의가 0건이면 시설어를 떼고 재시도한다', async () => {
        const asked = [];
        reset((req) => {
            if (isAddr(req)) {
                return none;
            }
            const q = decodeURIComponent((req.url.match(/query=([^&]*)/) || [])[1] || '');
            asked.push(q);
            // 시설어가 붙은 질의는 못 찾고, 학교 이름만 남았을 때 찾는다.
            if (q !== '광남초등학교') return { status: 200, body: '{"documents":[]}' };
            return {
                status: 200,
                body: JSON.stringify({
                    documents: [{
                        place_name: '광남초등학교',
                        road_address_name: '서울 광진구 아차산로 452',
                        x: '127.0861', y: '37.5461'
                    }]
                })
            };
        });

        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '광남초등학교 체육관' }
        });

        assert.strictEqual(out.source, 'place');
        assert.strictEqual(out.placeName, '광남초등학교');
        assert.ok(Math.abs(out.lat - 37.5461) < 1e-9);

        // 원문 → 붙여쓰기 → 시설어 제거 순으로 좁은 것부터 물어봤는지.
        assert.deepStrictEqual(asked, ['광남초등학교 체육관', '광남초등학교체육관', '광남초등학교']);
    });

    // 변형을 전부 물어봐도 없으면 null 이다. 아무거나 찍어주면 잘못된 좌표가
    // 저장되고, 그건 못 찾는 것보다 나쁘다.
    test('geocodeAddress: 모든 변형이 0건이면 null', async () => {
        reset((req) => (isAddr(req)
            ? none
            : { status: 200, body: '{"documents":[]}' }));
        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '있을 리 없는 체육관' }
        });
        assert.strictEqual(out.lat, null);
    });

    // 주소 검색이 죽어도 장소 검색으로 살아남아야 한다. 전엔 여기서
    // unavailable 로 throw 해서 사용자는 아무것도 못 하고 막혔다.
    test('geocodeAddress: 주소 검색이 5xx여도 장소 검색으로 산다', async () => {
        reset((req) => (isAddr(req)
            ? { status: 503, body: 'down' }
            : {
                status: 200,
                body: '{"documents":[{"place_name":"어디체육관","address_name":"서울 어딘가","x":"127","y":"37"}]}'
            }));
        const out = await indexFns.geocodeAddress.run({
            auth: { uid: 'u1' }, data: { address: '어디체육관' }
        });
        assert.strictEqual(out.source, 'place');
        assert.strictEqual(out.roadAddress, '서울 어딘가');
    });

    test('geocodeAddress: 비로그인/빈 주소는 거부', async () => {
        reset(() => ({ status: 200, body: '{}' }));
        await assert.rejects(
            () => indexFns.geocodeAddress.run({ data: { address: 'x' } }),
            (e) => e.code === 'unauthenticated'
        );
        await assert.rejects(
            () => indexFns.geocodeAddress.run({ auth: { uid: 'u1' }, data: { address: '   ' } }),
            (e) => e.code === 'invalid-argument'
        );
        assert.strictEqual(received.length, 0);
    });

    test('nearestStation: KakaoAK 헤더 + 역명 정리', async () => {
        reset(() => ({
            status: 200,
            body: '{"documents":[{"place_name":"강남역 2호선","distance":"350"}]}'
        }));
        const out = await indexFns.nearestStation.run({
            auth: { uid: 'u1' }, data: { lat: 37.5, lng: 127.02 }
        });
        assert.deepStrictEqual(out, { name: '강남역', distance: 350 });

        const r = received[0];
        assert.strictEqual(r.host, 'dapi.kakao.com');
        assert.match(r.headers.authorization, /^KakaoAK restkey123$/); // 시크릿 개행 제거 확인
        assert.strictEqual(r.headers['accept-language'], undefined, '카카오 호스트인데 undici 헤더가 나감');
        assert.strictEqual(r.headers['user-agent'], 'nulloongzi-do-functions/1.0');
    });

    test('nearestStation: 실패/무결과는 throw 없이 null', async () => {
        reset(() => ({ status: 401, body: '{"msg":"unauthorized"}' }));
        assert.deepStrictEqual(
            await indexFns.nearestStation.run({ auth: { uid: 'u1' }, data: { lat: 1, lng: 2 } }),
            { name: null, distance: null });

        reset(() => ({ status: 200, body: '{"documents":[]}' }));
        assert.deepStrictEqual(
            await indexFns.nearestStation.run({ auth: { uid: 'u1' }, data: { lat: 1, lng: 2 } }),
            { name: null, distance: null });
    });

    test('nearestStation: 좌표 누락은 invalid-argument', async () => {
        reset(() => ({ status: 200, body: '{}' }));
        await assert.rejects(
            () => indexFns.nearestStation.run({ auth: { uid: 'u1' }, data: { lat: '37.5', lng: 127 } }),
            (e) => e.code === 'invalid-argument'
        );
    });
});

test('getRetry: 답이 없으면 새 연결로 다시 묻고, 끝내 없으면 멈춘 곳과 함께 실패한다', async () => {
    const asked = [];
    const flaky = (fails, stage) => async (o) => {
        asked.push(o);
        if (asked.length <= fails) throw Object.assign(new Error('시간 초과'), { stage });
        return { status: 200, body: '{}' };
    };
    const res = await providerHttp.getRetry('h', '/p', { Authorization: 'K' }, flaky(2, 'response'));
    assert.equal(res.status, 200);
    assert.equal(asked.length, 3);
    assert.ok(asked.every((o) => o.agent === false && o.headers.Authorization === 'K'));

    asked.length = 0;
    await assert.rejects(providerHttp.getRetry('h', '/p', {}, flaky(9, 'tls')), { stage: 'tls' });
    assert.equal(asked.length, 3);

    // 연결 자체가 안 되면 막힌 것이라 다시 묻지 않는다
    asked.length = 0;
    await assert.rejects(providerHttp.getRetry('h', '/p', {}, flaky(9, 'connect')), { stage: 'connect' });
    assert.equal(asked.length, 1);
});

test('getRetry: 오류 답(4xx/5xx)은 답이 온 것이라 다시 묻지 않는다', async () => {
    let n = 0;
    const res = await providerHttp.getRetry('h', '/p', {}, async () => { n++; return { status: 429, body: '' }; });
    assert.equal(res.status, 429);
    assert.equal(n, 1);
});
