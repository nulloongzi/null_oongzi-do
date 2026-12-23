// tests/anchigi-image.test.js — 안치기 '이미지로 저장' 누적표 계산(js/anchigi-image.js summarize · teamSize).
// 실행: node --test tests/anchigi-image.test.js
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const box = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'anchigi-image.js'), 'utf-8'), box);
const { summarize, teamSize } = box.window.anchigiImage;
const plain = (v) => JSON.parse(JSON.stringify(v));

const P = (id, p) => ({ id, n: id.toUpperCase(), p });
const B = (id) => ({ id, n: id.toUpperCase() });
const players = ['a', 'b', 'c', 'd', 'e', 'z'].map((id) => ({ id, name: '새' + id }));
const rounds = [
    { round: 1, games: [
        { teams: [[P('a', 'S'), P('b', 'OH')], [P('c', 'S'), P('d', 'OH')]], bench: [B('e')] },
        { teams: [[P('a', 'OH'), P('b', 'S')], [P('c', 'S'), { empty: true, p: 'OH' }]], bench: [B('d'), B('e')] },
    ] },
    { round: 2, games: [{ teams: [[P('e', 'S'), P('x', 'OH')], [P('b', 'S'), P('a', 'OH')]], bench: [B('c'), B('d')] }] },
];

describe('안치기 누적표', () => {
    const T = summarize(rounds, players);
    const row = (id) => T.rows.find((r) => r.id === id);

    test('경기 칸은 라운드-경기 순서', () => {
        assert.deepStrictEqual(plain(T.cols), [{ round: 1, game: 1 }, { round: 1, game: 2 }, { round: 2, game: 1 }]);
    });

    test('출전 · 대기 · 자리별 횟수', () => {
        assert.deepStrictEqual(plain(row('a').cells), ['S', 'OH', 'OH']);
        assert.deepStrictEqual([row('a').play, row('a').bench], [3, 0]);
        assert.deepStrictEqual(plain(row('a').pos), { S: 1, OH: 2 });
        assert.deepStrictEqual(plain(row('d').cells), ['OH', 'rest', 'rest']);
    });

    test('이름은 지금 명단, 지운 사람은 기록의 이름, 한 번도 안 온 사람은 뺀다', () => {
        assert.strictEqual(row('a').name, '새a');
        assert.strictEqual(row('x').name, 'X');
        assert.strictEqual(row('z'), undefined);
    });

    test('늦게 온 사람은 첫 경기 전이 대기가 아니라 빈칸', () => {
        assert.deepStrictEqual(plain(row('x').cells), ['', '', 'OH']);
        assert.deepStrictEqual([row('x').from, row('x').bench], [2, 0]);
    });

    test('두 경기 연속 쉰 사람 수 — 라운드가 바뀌어도 이어서 센다', () => {
        assert.strictEqual(T.restTwice, 2);     // d(1-2, 2-1), e(1-1, 1-2)
    });

    test('같은 팀 짝: 만난 짝 수 · 가장 많이 만난 짝', () => {
        assert.deepStrictEqual(plain(T.pairs), { made: 3, all: 15, top: 3, topPairs: 1 });
    });

    test('팀당 인원: 다 같을 때만 숫자, 빈자리가 있으면 0', () => {
        assert.strictEqual(teamSize([rounds[1]]), 2);
        assert.strictEqual(teamSize(rounds), 0);
    });
});
