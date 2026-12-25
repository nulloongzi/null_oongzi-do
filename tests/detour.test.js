// 카카오에 연결이 안 될 때 서울 함수로 넘기기(functions/lib/detour.js)
// 실행: node --test tests/detour.test.js
const { test } = require('node:test');
const assert = require('node:assert');
const { MARK, REGIONS, withDetour } = require('../functions/lib/detour.js');
const { HttpsError } = require('../functions/node_modules/firebase-functions/lib/v2/providers/https.js');

console.warn = console.error = () => {};
const cut = () => { throw new HttpsError('unavailable', '못 함', { stage: 'connect' }); };
const req = (headers) => ({ data: { query: '강남역' }, rawRequest: { headers: headers || { authorization: 'Bearer me' } } });

function setup(handler, answer) {
    const sent = [];
    const fn = withDetour('f', handler, async (...a) => { sent.push(a); if (answer instanceof Error) throw answer; return answer; });
    return { fn, sent };
}

test('연결이 안 되면 부른 사람의 로그인 그대로 서울로 넘겨 그 답을 준다', async () => {
    assert.deepStrictEqual(REGIONS, ['us-central1', 'asia-northeast3']);
    const { fn, sent } = setup(cut, { result: { items: [1] } });
    assert.deepStrictEqual(await fn(req()), { items: [1] });
    assert.deepStrictEqual(sent, [['f', { query: '강남역' }, 'Bearer me']]);
    // 로그인 쪽은 감싸지 않은 오류가 그대로 온다
    const raw = setup(() => { throw Object.assign(new Error('x'), { stage: 'connect' }); }, { result: 1 });
    assert.strictEqual(await raw.fn(req()), 1);
});

test('잘 되거나 다른 실패면 넘기지 않고, 넘겨받은 요청은 다시 넘기지 않는다', async () => {
    const fine = setup(() => 'ok', { result: 0 });
    assert.strictEqual(await fine.fn(req()), 'ok');
    const late = setup(() => { throw new HttpsError('unavailable', '', { stage: 'response' }); }, { result: 0 });
    await assert.rejects(late.fn(req()), { code: 'unavailable' });
    const again = setup(cut, { result: 0 });
    await assert.rejects(again.fn(req({ [MARK]: '1' })), { code: 'unavailable' });
    assert.strictEqual(fine.sent.length + late.sent.length + again.sent.length, 0);
});

test('서울의 오류는 그대로 전하고, 서울도 안 되면 처음 오류를 준다', async () => {
    const no = setup(cut, { error: { status: 'NOT_FOUND', message: '경로가 없습니다.' } });
    await assert.rejects(no.fn(req()), { code: 'not-found', message: '경로가 없습니다.' });
    await assert.rejects(setup(cut, new Error('끊김')).fn(req()), { code: 'unavailable', message: '못 함' });
    await assert.rejects(setup(cut, {}).fn(req()), { code: 'unavailable' });
});
