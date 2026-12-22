// 물방울 창(js/droplet.js) — 어떤 순서로 눌러도 윤곽이 깨지지 않고, 제자리에 멈춘다.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
require('../js/droplet.js');
const Droplet = globalThis.Droplet;

const W = 360;
const CENTERS = [32, 78, W - 78, W - 32];
const DT = 0.004;

function run(d, seconds, each) {
    for (let t = 0; t < seconds; t += DT) {
        d.step(DT);
        if (each) each(t);
    }
}
function checkShape(d) {
    const svg = d.svg();
    assert.ok(!/NaN|Infinity|undefined/.test(svg), svg);
    const b = d.body();
    if (b) {
        assert.ok(b.l >= 12 - 5.01 && b.r <= W - 12 + 5.01, '옆으로 5px 넘게 넘치지 않는다');
        assert.ok(b.b > b.t && b.r > b.l && b.corner >= 0);
    }
}

test('어느 아이콘이든 펴면 1.3초 안에 제자리에 멈춘다', () => {
    CENTERS.forEach((_, i) => {
        const d = new Droplet(CENTERS, W);
        d.settle();
        d.to(i, 430);
        let lowest = 0;
        run(d, 1.3, () => { checkShape(d); lowest = Math.max(lowest, d.B.x - 478); });
        assert.ok(lowest > 3 && lowest < 22, '적당히 튕긴다: ' + lowest);
        assert.equal(d.moving(), false, '아이콘 ' + i);
        const b = d.body();
        assert.ok(Math.abs(b.l - 12) < 0.3 && Math.abs(b.r - 348) < 0.3 && Math.abs(b.b - 478) < 0.3);
        assert.ok(d.roomy());
    });
});

test('접으면 방울이 되어 아이콘으로 돌아가고, 아이콘이 한 번 부푼다', () => {
    CENTERS.forEach((_, i) => {
        const d = new Droplet(CENTERS, W);
        d.to(i, 430);
        d.settle();
        d.to(-1);
        let widest = 0, gone = null;
        run(d, 1.2, (t) => {
            checkShape(d);
            widest = Math.max(widest, d.icons[i].r.x);
            if (gone === null && !d.alive) gone = t;
        });
        assert.ok(gone !== null && gone < 0.5, '0.5초 안에 빨려 든다: ' + gone);
        assert.ok(widest > 21.5 && widest < 26, '부푼 반지름 ' + widest);
        assert.equal(d.moving(), false);
    });
});

test('창에서 창으로 옮길 때 몸은 사라지지 않고 목은 하나만 남는다', () => {
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
        if (a === b) continue;
        const d = new Droplet(CENTERS, W);
        d.to(a, 430);
        d.settle();
        d.to(b, 150);
        run(d, 1.2, () => { checkShape(d); assert.ok(d.alive); });
        assert.equal(d.moving(), false);
        assert.equal(d.shape().filter((c) => c[0] === 'O').length, 3);
    }
});

test('움직이는 도중에 아무 때나 다시 눌러도 깨지지 않는다', () => {
    const d = new Droplet(CENTERS, W);
    const next = [0, 2, -1, 3, 3, -1, -1, 1, 0, -1, 2, 1];
    for (let gap = 0.02; gap < 0.4; gap += 0.03) {
        next.forEach((i, n) => { d.to(i, n % 2 ? 44 : 430); run(d, gap, () => checkShape(d)); });
    }
    d.to(-1);
    run(d, 1.5, () => checkShape(d));
    assert.equal(d.moving(), false);
    assert.equal(d.shape().length, 4);
});
