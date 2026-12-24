'use strict';
// llms.txt(AI 도우미를 위한 공개 안내) — 끊긴 주소와, 알리지 않을 화면·개인정보가 들어가는 것을 막는다.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const text = read('llms.txt');
const SITE = 'https://do.nulloongzi.com/';
const links = [...text.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]);

test('우리 주소는 모두 실제 파일을 가리킨다', () => {
    const ours = links.filter((u) => u.startsWith(SITE));
    assert.ok(ours.length > 0);
    ours.forEach((u) => {
        const file = new URL(u).pathname.slice(1) || 'index.html';
        assert.ok(fs.existsSync(path.join(ROOT, file)), u);
    });
});

test('robots.txt 가 막은 화면은 적지 않는다', () => {
    const blocked = [...read('robots.txt').matchAll(/^Disallow:\s*\/(\S+)/gm)].map((m) => m[1]);
    assert.ok(blocked.length > 0);
    blocked.forEach((p) => assert.ok(!text.includes(p), p));
});

test('메일 주소·전화번호와 내부 구조를 적지 않는다', () => {
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.\w+/);
    assert.doesNotMatch(text, /01\d[- ]?\d{3,4}[- ]?\d{4}/);
    assert.doesNotMatch(text, /firestore|firebase|cloudfunctions|admins?\b|관리자 화면|처리함/i);
});

test('픽업 주소에 쓰는 지역·레벨 값이 코드와 같다', () => {
    const src = read('js/pickup-filter.js');
    const values = (name) => [...src.match(new RegExp(name + ' = \\[([^\\]]+)\\]'))[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const line = (key) => text.split('\n').find((l) => l.includes('`' + key + '`'));
    values('PICKUP_REGIONS').forEach((v) => assert.ok(line('region').includes(v), v));
    values('PICKUP_LEVELS').forEach((v) => assert.ok(line('level').includes(v), v));
});

test('robots.txt 와 첫 화면이 llms.txt 를 가리킨다', () => {
    assert.ok(read('robots.txt').includes(SITE + 'llms.txt'));
    assert.match(read('index.html'), /href="\/llms\.txt"/);
});
