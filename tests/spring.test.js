// 손을 뗀 뒤의 움직임(js/spring.js)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/spring.js');
const { springStep, rubberBand, sheetMotion } = globalThis;

function run(from, to, v, spec, dt) {
    const s = { x: from, v };
    let t = 0, min = from, max = from;
    while (springStep(s, to, spec, dt) && t < 3) { t += dt; min = Math.min(min, s.x); max = Math.max(max, s.x); }
    return { t, min, max, x: s.x };
}

test('살살 놓으면 넘치지 않고 0.6초 안에 붙는다', () => {
    const r = run(390, 760, 0, sheetMotion.SETTLE, 1 / 60);
    assert.ok(r.max <= 760.01 && r.t < 0.6, JSON.stringify(r));
});
test('세게 던질수록 빨리 닿고, 던졌을 때만 조금 넘친다', () => {
    const reach = (v) => { const s = { x: 390, v }; let t = 0; while (s.x < 755) { springStep(s, 760, sheetMotion.FLICK, 0.002); t += 0.002; } return t; };
    assert.ok(reach(3000) < reach(900));
    const r = run(390, 760, 2000, sheetMotion.FLICK, 1 / 60);
    assert.ok(r.max > 762 && r.max < 800, JSON.stringify(r));
});
test('프레임이 길어도 같은 길을 간다', () => {
    const a = { x: 0, v: 500 }, b = { x: 0, v: 500 };
    for (let i = 0; i < 10; i++) springStep(a, 100, sheetMotion.FLICK, 0.01);
    springStep(b, 100, sheetMotion.FLICK, 0.1);
    assert.ok(Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.v - b.v) < 1e-6);
});
test('고무줄: 많이 당겨도 정해진 만큼만 늘어난다', () => {
    assert.ok(rubberBand(20, 48) > 5 && rubberBand(20, 48) < 20);
    assert.ok(rubberBand(1000, 48) <= 48);
    assert.equal(rubberBand(-5, 48), -5);
});
