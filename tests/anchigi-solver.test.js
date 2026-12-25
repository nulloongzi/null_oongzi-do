// tests/anchigi-solver.test.js
// 안치기(anchigi.html) 배치 솔버 검증.
// 실행: node --test tests/anchigi-solver.test.js
//
// anchigi.html 은 단일 파일(인라인 classic script)이라, <script> 블록만 떼어
// vm 샌드박스에서 돌린다. DOM·localStorage 는 렌더가 터지지 않을 만큼만 흉내 낸다.
// 검증 대상은 렌더가 아니라 솔버(solveRound)와 명단 모델이다.

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const htmlPath = path.join(__dirname, '..', 'anchigi.html');
const html = fs.readFileSync(htmlPath, 'utf-8');
const source = html.split('<script>')[1].split('</script>')[0];
const imageSource = fs.readFileSync(path.join(__dirname, '..', 'js', 'anchigi-image.js'), 'utf-8');

function stubEl() {
    const el = {
        innerHTML: '', textContent: '', value: '', files: null,
        style: {}, classList: { toggle() { }, add() { }, remove() { } },
        onclick: null, onchange: null, onkeydown: null,
        addEventListener() { }, removeEventListener() { },
        setAttribute() { }, getAttribute() { return null; }, hasAttribute() { return false; },
        appendChild() { }, removeChild() { }, remove() { }, insertAdjacentHTML() { },
        scrollIntoView() { }, click() { }, focus() { },
        querySelector() { return stubEl(); }, querySelectorAll() { return []; },
        closest() { return null; },
    };
    return el;
}

/** seed 로 localStorage 를 미리 채운 뒤 스크립트를 돌린다(저장본 마이그레이션 검증용). */
function makeSandbox(seed) {
    const store = new Map(Object.entries(seed || {}));
    const sandbox = {
        console,
        URLSearchParams,
        setTimeout, clearTimeout,
        Math, Date, JSON,
        alert() { }, confirm() { return true; },
        localStorage: {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => store.set(k, String(v)),
            removeItem: (k) => store.delete(k),
        },
        location: { search: '', origin: 'https://nulloongzi.do', href: '' },
        history: { length: 1, back() { } },
        document: {
            referrer: '',
            documentElement: stubEl(),
            body: stubEl(),
            getElementById: () => stubEl(),
            querySelector: () => stubEl(),
            querySelectorAll: () => [],
            createElement: () => stubEl(),
            addEventListener() { },
        },
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(imageSource, sandbox);   // 기록 탭 표가 쓴다
    vm.runInContext(source, sandbox);
    return sandbox;
}

/** 명단을 갈아 끼우고(참석 전원) 라운드를 뽑는다. */
function draw(box, people, { sport = 'v6', mode = 'free', prio = 'custom', nGames = 3, tactic = '5-1' } = {}) {
    box.sport = sport;
    box.POS = box.POS_BY_SPORT[sport];
    box.mode = mode;
    box.prio = prio;
    box.nGames = nGames;
    box.flexSlots = null;
    box.tactic = tactic;
    box.allowed = box.TEMPLATES.map((t) => t.id);
    box.stat = {};
    box.round = 1;
    box.players = people.map((p) => box.normalizePlayer(p));
    return box.solveRound(box.players.filter((p) => p.here), nGames);
}

/** 이름 n명을 만든다. tiers 는 {포지션: 티어} 맵이나 null(=어디든). */
function roster(n, tierOf) {
    const out = [];
    for (let i = 0; i < n; i++) {
        out.push({ name: 'P' + (i + 1), tier: tierOf ? tierOf(i) : {}, here: true, leave: null });
    }
    return out;
}

/** 6-2 전술은 세터 두 명이 코트에 선다. */
const V6_TWO_SETTERS = (i) => {
    const cycle = [
        { S: 'main' }, { S: 'main' },
        { OH: 'main' }, { OH: 'main' },
        { MB: 'main' }, { MB: 'main', Li: 'sub' },
    ];
    return Object.assign({}, cycle[i % cycle.length]);
};

const V6_MAIN = (i) => {
    const cycle = [
        { S: 'main', OH: 'sub' },
        { OH: 'main', MB: 'sub' },
        { MB: 'main', OH: 'sub' },
        { OP: 'main', OH: 'sub' },
        { OH: 'main', Li: 'sub' },
        { Li: 'main', OH: 'sub' },
    ];
    return Object.assign({}, cycle[i % cycle.length]);
};

let box;
beforeEach(() => { box = makeSandbox(); });

describe('명단 모델', () => {
    test('자리를 하나도 안 고르면 어디든 설 수 있는 사람이 된다', () => {
        const p = box.normalizePlayer({ name: '누룽', tier: {}, here: true });
        assert.strictEqual(box.isFlex(p), true);
        assert.deepStrictEqual(p.pos, box.POS_BY_SPORT.v6);
        assert.strictEqual(box.tierOf(p, 'Li'), 'main');
    });

    test('예전 저장본(pos 배열)은 전부 주 자리로 올라온다', () => {
        const p = box.normalizePlayer({ name: '옛날', pos: ['S', 'OH'], here: true });
        // 샌드박스 안에서 만들어진 배열이라 Array.from 으로 이쪽 realm 배열로 옮겨 비교한다
        assert.deepStrictEqual(Array.from(p.pos), ['S', 'OH']);
        assert.strictEqual(p.tier.S, 'main');
        assert.strictEqual(box.isFlex(p), false);
    });

    test('종목을 바꾸면 가능 자리가 그 종목 자리로 갈린다', () => {
        box.players = [box.normalizePlayer({ name: 'A', tier: { S: 'main' }, here: true })];
        box.sport = 'v9';
        box.refreshSport();
        assert.deepStrictEqual(box.players[0].pos, box.POS_BY_SPORT.v9); // 9인제 자리는 미지정 → 어디든
    });
});

/** 배치가 규칙을 지키는지 — 자리는 가능 자리 안, 한 경기에 한 번만. */
function assertLineupSane(box, games, { sport = 'v6' } = {}) {
    const byId = {};
    box.players.forEach((p) => { byId[p.id] = p; });
    games.forEach((g) => {
        const seen = new Set();
        g.teams.forEach((t) => {
            t.forEach((x) => {
                if (x.empty) {
                    assert.ok(box.POS_BY_SPORT[sport].includes(x.p), '빈 자리도 그 종목 자리여야 한다');
                    return;
                }
                assert.ok(!seen.has(x.id), '한 사람이 한 경기에 두 번 설 수 없다');
                seen.add(x.id);
                assert.ok(byId[x.id].pos.includes(x.p), x.n + ' 은 ' + x.p + ' 를 볼 수 있어야 한다');
            });
        });
        g.bench.forEach((b) => {
            assert.ok(!seen.has(b.id), '뛰는 사람이 동시에 대기일 수 없다');
        });
    });
}

describe('6인제 배치', () => {
    test('12명이면 자리가 다 차고 대기가 없다', () => {
        const games = draw(box, roster(12, V6_MAIN));
        assert.ok(games, '배치가 나와야 한다');
        assert.strictEqual(games.length, 3);
        games.forEach((g) => {
            assert.strictEqual(g.teams[0].length + g.teams[1].length, 12);
            assert.strictEqual(g.teams[0].concat(g.teams[1]).filter((x) => x.empty).length, 0);
            assert.strictEqual(g.bench.length, 0);
        });
        assertLineupSane(box, games);
    });

    test('A · B · C 고정 모드도 같은 규칙을 지킨다', () => {
        const games = draw(box, roster(14, V6_MAIN), { mode: 'abc' });
        assert.ok(games);
        games.forEach((g) => {
            assert.ok(g.cores, 'ABC 모드는 코어를 남긴다');
            assert.strictEqual(g.teams[0].concat(g.teams[1]).filter((x) => x.empty).length, 0);
        });
        assertLineupSane(box, games);
    });

    test('연속 대기를 피한다 — 13명 3경기에서 같은 사람이 두 번 쉬지 않는다', () => {
        const games = draw(box, roster(13, V6_MAIN));
        assert.ok(games);
        const benched = [];
        games.forEach((g) => g.bench.forEach((b) => benched.push(b.id)));
        // 13명·3경기면 구성에 따라(6+7=13) 대기가 없는 경기도 있다.
        // 중요한 건 같은 사람이 한 라운드에 두 번 쉬지 않는 것.
        assert.strictEqual(new Set(benched).size, benched.length,
            '한 사람이 한 라운드에 두 번 쉬면 안 된다');
    });
});

describe('6인제 전술', () => {
    test('5-1 은 코트에 세터가 한 명', () => {
        const games = draw(box, roster(12, V6_MAIN));
        assert.ok(games);
        games.forEach((g) => g.teams.forEach((t) => {
            assert.strictEqual(t.filter((x) => x.p === 'S').length, 1);
        }));
    });

    test('6-2 는 코트에 세터가 두 명 — 하나는 라이트 자리', () => {
        const games = draw(box, roster(12, V6_TWO_SETTERS), { tactic: '6-2' });
        assert.ok(games, '6-2 로도 배치가 나와야 한다');
        games.forEach((g) => g.teams.forEach((t) => {
            const setters = t.filter((x) => x.p === 'S');
            assert.strictEqual(setters.length, 2);
            // 전위 세터는 라이트(존 4) 자리에 선다
            assert.deepStrictEqual(Array.from(setters.map((x) => x.z).sort()), [1, 4]);
        }));
        assertLineupSane(box, games);
    });

    test('존이 겹치지 않는다', () => {
        const games = draw(box, roster(12, V6_MAIN));
        games.forEach((g) => g.teams.forEach((t) => {
            const zones = t.filter((x) => !x.off).map((x) => x.z).sort();
            assert.strictEqual(new Set(zones).size, zones.length, '한 존에 두 명이 설 수 없다');
        }));
    });
});

describe('인원이 모자랄 때 — 빈 자리를 (필요)로 남긴다', () => {
    test('9명이면 뽑히긴 하고 빈 자리가 표시된다', () => {
        const games = draw(box, roster(9, V6_MAIN));
        assert.ok(games, '인원이 모자라도 배치는 나와야 한다');
        games.forEach((g) => {
            const all = g.teams[0].concat(g.teams[1]);
            const empties = all.filter((x) => x.empty);
            assert.ok(empties.length > 0, '빈 자리가 있어야 한다');
            assert.strictEqual(all.length - empties.length, 9, '온 사람은 전원 코트에 선다');
            assert.deepStrictEqual(
                g.need[0].concat(g.need[1]).slice().sort(),
                empties.map((x) => x.p).sort(),
                'need 목록과 빈 칸이 일치해야 한다',
            );
        });
        assertLineupSane(box, games);
    });

    test('아무도 못 서는 자리는 비운다 — 리베로 가능자가 없어도 뽑힌다', () => {
        // 전원 세터/레프트만 가능 → Li 자리는 채울 사람이 없다
        const people = roster(12, () => ({ S: 'sub', OH: 'sub' }));
        const games = draw(box, people);
        box.allowed = ['mb1li'];   // 리베로가 반드시 필요한 구성만 남긴다
        const g2 = box.solveRound(box.players, 3);
        assert.ok(g2, '리베로 가능자가 없어도 배치는 나와야 한다');
        assert.ok(
            g2.some((g) => g.need[0].concat(g.need[1]).indexOf('Li') >= 0),
            '리베로 자리가 (필요)로 남아야 한다',
        );
        assert.ok(games);
        assertLineupSane(box, games);
    });

    test('A · B · C 인원이 안 되면 자유 편성으로 내려간다', () => {
        const games = draw(box, roster(9, V6_MAIN), { mode: 'abc' });
        assert.ok(games);
        assert.strictEqual(box.abcFellBack, true);
    });
});

describe('검수에서 나온 것들', () => {
    test('자리를 볼 사람이 자리 수보다 적어도 뽑히고 (필요)로 남는다', () => {
        // 18명 중 세터를 볼 사람은 한 명인데 코트에는 세터 자리가 둘(팀당 하나)
        const people = roster(18, (i) => (i === 0
            ? { S9: 'main' }
            : { QK: 'main', L9: 'sub', R9: 'sub', CH: 'sub', BK: 'sub' }));
        box.tactic = '5-1';
        box.sport = 'v9';
        box.POS = box.POS_BY_SPORT.v9;
        box.mode = 'free';
        box.prio = 'custom';
        box.nGames = 3;
        box.flexSlots = null;
        box.allowed = ['v9q1'];
        box.stat = {};
        box.round = 1;
        box.players = people.map((p) => box.normalizePlayer(p));

        assert.strictEqual(box.shortHanded(box.players), true, '미리 알려줘야 한다');
        const games = box.solveRound(box.players, 3);
        assert.ok(games, '막지 말고 뽑아야 한다');
        games.forEach((g) => {
            assert.ok(
                g.need[0].concat(g.need[1]).indexOf('S9') >= 0,
                '세터 자리가 (필요)로 남아야 한다',
            );
        });
    });

    test('빈 자리가 있는 라운드를 확정해도 지난 기록이 날아가지 않는다', () => {
        const games = draw(box, roster(9, V6_MAIN), { nGames: 1 });
        assert.ok(games);
        // dropLegacyPast 가 쓰는 판정과 같은 식
        const legacy = games.some((g) => g.teams.some((t) =>
            t.some((x) => !x || (!x.empty && x.id == null))));
        assert.strictEqual(legacy, false, '빈 자리는 구형 기록이 아니다');
    });

    test('고정 때문에 A · B · C 가 막히면 고정을 풀지, 자유 편성으로 내려가지 않는다', () => {
        // 12명 · 6인 팀이면 C 코어가 0명이라 C 로 지정한 사람은 들어갈 자리가 없다
        const people = roster(12, V6_MAIN);
        people[0].pinTeam = 2;
        const games = draw(box, people, { mode: 'abc' });
        assert.ok(games, '배치는 나와야 한다');
        assert.strictEqual(box.pinsRelaxed, true, '고정을 풀었다고 알려야 한다');
        assert.strictEqual(box.abcFellBack, false, 'A · B · C 를 포기할 일이 아니다');
        assert.ok(games[0].cores, 'A · B · C 로 짜여야 한다');
    });

    test('껐던 구성은 다시 켜지지 않는다', () => {
        // 새 구성을 아는 저장본(6-2 를 꺼 둔 상태)은 그대로 읽어야 한다
        const kept = ['mb2', 'mb1li', 'mb2li', 'v9q1', 'v9q2', 'v9q3'];
        const box2 = makeSandbox({ 'anchigi.tpl.v1': JSON.stringify(kept) });
        assert.ok(box2.allowed.indexOf('mb2x62') < 0, '꺼 둔 6-2 구성이 되살아나면 안 된다');
    });

    test('5-1 구성만 있던 예전 저장본에는 새 구성을 켜 준다', () => {
        const box2 = makeSandbox({ 'anchigi.tpl.v1': JSON.stringify(['mb2', 'mb1li', 'mb2li']) });
        assert.ok(box2.allowed.indexOf('mb2x62') >= 0, '6-2 를 몰랐던 저장본이다');
        assert.ok(box2.allowed.indexOf('v9q2') >= 0);
    });

    test('확정할 때 빈 자리를 사람으로 세지 않는다', () => {
        const games = draw(box, roster(9, V6_MAIN), { nGames: 1 });
        box.current = { round: 1, games: games, sport: 'v6', mode: 'free', prio: 'custom', budget: 1, flexAsked: 1 };
        box.commit();
        assert.ok(!('undefined' in box.stat), "stat 에 'undefined' 가 생기면 안 된다");
        assert.strictEqual(Object.keys(box.stat).length, 9);
    });
});

describe('9인제', () => {
    test('18명이면 포메이션 아홉 자리를 채운다', () => {
        const games = draw(box, roster(18, null), { sport: 'v9' });
        assert.ok(games);
        games.forEach((g) => {
            assert.strictEqual(g.teams[0].length, 9);
            assert.strictEqual(g.teams[1].length, 9);
            g.teams.forEach((t, ti) => {
                const tpl = box.tplById(g.tpls[ti]);
                assert.ok(tpl, '어떤 포메이션으로 짰는지 남아야 한다');
                // 자리 구성이 포메이션 정의와 같아야 한다(속공 수 · 줄 인원)
                assert.deepStrictEqual(
                    t.map((x) => x.p),
                    tpl.slots.map((sl) => sl.p),
                );
                assert.strictEqual(
                    tpl.rows.reduce((a, b) => a + b, 0), 9,
                    '줄 인원의 합이 아홉이어야 한다',
                );
            });
        });
        assertLineupSane(box, games, { sport: 'v9' });
    });

    test('포메이션마다 속공 수가 1 · 2 · 3 으로 갈린다', () => {
        const counts = box.TEMPLATES
            .filter((t) => t.sport === 'v9')
            .map((t) => t.slots.filter((sl) => sl.p === 'QK').length);
        assert.deepStrictEqual(Array.from(counts), [1, 2, 3]);
    });

    test('12명이면 여섯 자리를 (필요)로 남긴다', () => {
        const games = draw(box, roster(12, null), { sport: 'v9' });
        assert.ok(games);
        games.forEach((g) => {
            const all = g.teams[0].concat(g.teams[1]);
            assert.strictEqual(all.filter((x) => x.empty).length, 6);
        });
    });
});

describe('고정(핀)', () => {
    test('자리를 고정하면 그 자리에만 선다', () => {
        const people = roster(12, V6_MAIN);
        people[0].tier = { S: 'main', OH: 'sub' };
        people[0].pin = { v6: 'S' };
        const games = draw(box, people);
        assert.ok(games);
        const pinnedId = box.players[0].id;
        let seen = 0;
        games.forEach((g) => g.teams.forEach((t) => t.forEach((x) => {
            if (x.id === pinnedId) { seen++; assert.strictEqual(x.p, 'S'); }
        })));
        assert.ok(seen > 0, '고정한 사람은 실제로 뛰어야 한다');
    });

    test('팀을 고정하면 그 코어로 간다 (A · B · C 모드)', () => {
        const people = roster(14, V6_MAIN);
        people[0].pinTeam = 2;   // C 코어
        const games = draw(box, people, { mode: 'abc' });
        assert.ok(games);
        const pinnedId = box.players[0].id;
        assert.ok(games[0].cores[2].some((x) => x.id === pinnedId), 'C 코어에 있어야 한다');
    });

    test('고정을 다 지킬 수 없으면 풀고 뽑되 그 사실을 남긴다', () => {
        // 열두 명 전원을 세터 자리에 고정 → 지킬 수 없다
        const people = roster(12, () => ({ S: 'main', OH: 'sub' }));
        people.forEach((p) => { p.pin = { v6: 'S' }; });
        const games = draw(box, people);
        assert.ok(games, '고정을 풀어서라도 배치는 나와야 한다');
        assert.strictEqual(box.pinsRelaxed, true);
    });
});

/** 결정적 난수(mulberry32). 솔버는 Math.random 으로 동점을 가르므로 공정성 검사는 시드를 고정한다. */
function seededRandom(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

describe('공정성', () => {
    // 무작위 그대로 두면 편차가 대부분 3, 가끔(약 3~12%) 4 가 나와 CI 가 들쭉날쭉 실패했다(2026-09-29).
    // 샌드박스는 호스트 Math 를 그대로 쓰므로 이 테스트 동안만 Math.random 을 시드 고정하고 되돌린다.
    let realRandom;
    beforeEach(() => { realRandom = Math.random; Math.random = seededRandom(20260929); });
    afterEach(() => { Math.random = realRandom; });

    test('여러 라운드를 돌려도 출전 편차가 벌어지지 않는다', () => {
        const people = roster(15, V6_MAIN);
        box.sport = 'v6';
        box.POS = box.POS_BY_SPORT.v6;
        box.mode = 'free';
        box.prio = 'custom';
        box.nGames = 3;
        box.flexSlots = null;
        box.allowed = ['mb2', 'mb1li', 'mb2li'];
        box.stat = {};
        box.round = 1;
        box.players = people.map((p) => box.normalizePlayer(p));

        for (let r = 0; r < 4; r++) {
            const games = box.solveRound(box.players, 3);
            assert.ok(games, r + 1 + '라운드가 나와야 한다');
            games.forEach((g) => {
                g.teams.forEach((t) => t.forEach((x) => {
                    if (x.empty) return;
                    const s = box.st(x.id);
                    s.play++; s.pos[x.p]++;
                }));
                g.bench.forEach((b) => { box.st(b.id).bench++; });
            });
            box.round++;
        }
        const plays = box.players.map((p) => box.st(p.id).play);
        const gap = Math.max(...plays) - Math.min(...plays);
        assert.ok(gap <= 3, '출전 편차가 3경기를 넘지 않아야 한다 (실제 ' + gap + ')');
    });
});

/** 같은 저장소로 다시 연 것처럼 — 지금 sandbox 의 localStorage 를 새 sandbox 에 넣는다. */
function reopen(old) {
    const seed = {};
    ['players', 'stat', 'round', 'past', 'days', 'day', 'sport'].forEach((n) => {
        const k = 'anchigi.' + n + '.v1';
        const v = old.localStorage.getItem(k);
        if (v != null) seed[k] = v;
    });
    return makeSandbox(seed);
}

/** 명단 · 설정을 직접 꾸린다(draw 와 달리 구성 템플릿을 고를 수 있다). */
function setup(box, people, { mode = 'free', prio = 'custom', allowed = ['mb2'] } = {}) {
    box.sport = 'v6';
    box.POS = box.POS_BY_SPORT.v6;
    box.mode = mode;
    box.prio = prio;
    box.nGames = 3;
    box.flexSlots = null;
    box.tactic = '5-1';
    box.allowed = allowed;
    box.stat = {};
    box.round = 1;
    box.players = people.map((p) => box.normalizePlayer(p));
    return box.players;
}

describe('☕ 첫 경기 쉬기', () => {
    let realRandom;
    beforeEach(() => { realRandom = Math.random; Math.random = seededRandom(20261203); });
    afterEach(() => { Math.random = realRandom; });

    test('자유 편성: 첫 경기 대기로 간다', () => {
        const people = roster(14, V6_MAIN);
        people[0].restFirst = true; people[1].restFirst = true;
        const ps = setup(box, people);
        const games = box.solveRound(ps, 3);
        assert.ok(games);
        const bench0 = games[0].bench.map((b) => b.id).sort();
        assert.deepStrictEqual(bench0, [ps[0].id, ps[1].id].sort());
        assertLineupSane(box, games);
    });

    test('A · B · C: C 코어로 가서 첫 경기(A vs B)를 쉰다', () => {
        // P2(OH · MB)는 어느 코어에 가도 팀이 짜인다. (OP 가능자가 둘뿐인 P4 를 C 로 빼면
        // A · B 중 한쪽에 OP 가 없어 코어가 안 나온다 — 그럴 땐 '되도록'이라 못 쉰다.)
        const people = roster(14, V6_MAIN);
        people[1].restFirst = true;
        const ps = setup(box, people, { mode: 'abc' });
        const games = box.solveRound(ps, 3);
        assert.ok(games);
        assert.ok(games[0].bench.some((b) => b.id === ps[1].id), '첫 경기 대기에 있어야 한다');
        assert.ok(games[0].cores[2].some((x) => x.id === ps[1].id), 'C 코어여야 한다');
    });

    test('그 사람 없이는 자리가 비면 들어간다', () => {
        const people = roster(12, V6_MAIN);
        people[0].restFirst = true;
        const ps = setup(box, people);
        const games = box.solveRound(ps, 3);
        assert.ok(games);
        const on = games[0].teams[0].concat(games[0].teams[1]);
        assert.strictEqual(on.filter((x) => x.empty).length, 0, '빈 자리가 없어야 한다');
        assert.ok(on.some((x) => x.id === ps[0].id));
    });

    test('켠 사람만 저장본에 남는다', () => {
        assert.strictEqual('restFirst' in box.normalizePlayer({ name: 'A', tier: {}, restFirst: false }), false);
        assert.strictEqual(box.normalizePlayer({ name: 'B', tier: {}, restFirst: true }).restFirst, true);
    });
});

describe('같이 뛴 사람 섞기', () => {
    let realRandom;
    beforeEach(() => { realRandom = Math.random; Math.random = seededRandom(20261203); });
    afterEach(() => { Math.random = realRandom; });

    test('늘 같이 뛴 무리끼리만 한 팀이 되지 않는다', () => {
        const ps = setup(box, roster(12, null), { prio: 'variety' });
        // P1~P6, P7~P12 가 각각 늘 같은 팀이었다고 친다
        ps.forEach((p, i) => {
            const s = box.st(p.id);
            s.mates = {};
            ps.forEach((q, j) => { if (i !== j && (i < 6) === (j < 6)) s.mates[q.id] = 20; });
        });
        const games = box.solveRound(ps, 3);
        assert.ok(games);
        const g1 = new Set(ps.slice(0, 6).map((p) => p.id));
        games.forEach((g) => g.teams.forEach((t) => {
            const same = t.filter((x) => g1.has(x.id)).length;
            assert.ok(same >= 2 && same <= 4, '한 팀이 한 무리로만 차면 안 된다 (' + same + '/6)');
        }));
    });

    test('라운드 안에서도 경기마다 같이 뛴 횟수가 쌓인다', () => {
        const ps = setup(box, roster(12, null));
        const sc = box.snapshot(ps);
        const g = box.solveRound(ps, 1)[0];
        box.applyGame(sc, g);
        const a = g.teams[0][0].id, b = g.teams[0][1].id, c = g.teams[1][0].id;
        assert.strictEqual(sc[a].mates[b], 1);
        assert.strictEqual(sc[a].mates[c] || 0, 0);
    });
});

describe('두 경기 연속 쉬는 사람 줄이기', () => {
    let realRandom;
    beforeEach(() => { realRandom = Math.random; Math.random = seededRandom(20261222); });
    afterEach(() => { Math.random = realRandom; });

    const ONE = (pos, n) => Array.from({ length: n }, (_, i) => ({ name: pos + i, tier: { [pos]: 'main' }, here: true }));

    /** 라운드를 뽑아 확정하기를 되풀이하고, 사람마다 뛴 경기(O)와 쉰 경기(-)를 잇는다. */
    function playDay(ps, rounds) {
        const seq = {};
        ps.forEach((p) => { seq[p.id] = ''; });
        for (let r = 0; r < rounds; r++) {
            const games = box.solveRound(ps, 3);
            assert.ok(games);
            games.forEach((g) => {
                const on = new Set(g.teams.flatMap((t) => t.map((x) => x.id)));
                ps.forEach((p) => { seq[p.id] += on.has(p.id) ? 'O' : '-'; });
            });
            box.current = { round: box.round, games, mode: box.mode, sport: 'v6' };
            box.commit();
        }
        return Object.values(seq);
    }

    test('20명 자유 편성 3라운드 — 라운드가 바뀌는 사이에도 연속으로 쉬지 않는다', () => {
        const people = [].concat(ONE('S', 3), ONE('OH', 5), ONE('OP', 3), ONE('MB', 3), ONE('Li', 3), [
            { name: '어디든', tier: {}, here: true },
            { name: '둘', tier: { OH: 'main', OP: 'sub' }, here: true },
            { name: '셋', tier: { OH: 'main', OP: 'sub', MB: 'sub' }, here: true },
        ]);
        const seqs = playDay(setup(box, people, { allowed: ['mb1li'] }), 3);
        assert.strictEqual(seqs.filter((s) => s.includes('--')).length, 0, seqs.join(' '));
        const plays = seqs.map((s) => s.split('O').length - 1);
        assert.ok(Math.max(...plays) - Math.min(...plays) <= 1, '출전 수도 1경기 차 안: ' + plays);
    });

    test('쉬는 중인 경기 수는 확정한 라운드를 넘어 이어지고, 자리에 없던 경기에서 끊긴다', () => {
        const ps = setup(box, roster(3, null));
        const [a, b, c] = ps.map((p) => p.id);
        const game = (on, bench) => ({ teams: [on.map((id) => ({ id })), []], bench: bench.map((id) => ({ id })) });
        box.pastRounds = [
            { games: [game([a], [b, c]), game([a], [b, c])] },
            { games: [game([a, c], [b]), game([b], [a])] },
        ];
        assert.strictEqual(box.benchStreakOf(a), 1);
        assert.strictEqual(box.benchStreakOf(b), 0);
        assert.strictEqual(box.benchStreakOf(c), 0, '마지막 경기에 없던 사람은 쉰 게 아니다');
        box.pastRounds.pop();
        assert.strictEqual(box.benchStreakOf(c), 2);
        assert.strictEqual(box.snapshot(ps)[c].bstreak, 2);
    });
});

describe('날짜별 안치기', () => {
    test('처음 쓰면 오늘 날짜 하나로 시작한다', () => {
        assert.strictEqual(box.days.length, 1);
        assert.strictEqual(box.days[0].date, box.todayStr());
    });

    test('날짜 기능 전의 저장본은 날짜 미정 하나로 이어진다', () => {
        const old = makeSandbox({
            'anchigi.players.v1': JSON.stringify([{ id: 'p1', name: '옛 사람', tier: { S: 'main' }, here: true }]),
            'anchigi.round.v1': '3',
        });
        assert.strictEqual(old.days.length, 1);
        assert.strictEqual(old.days[0].date, '');
        assert.strictEqual(old.players[0].name, '옛 사람');
        assert.strictEqual(old.round, 3);
    });

    test('새 날짜는 명단 · 기록이 따로이고, 돌아가면 그대로다', () => {
        box.players.push(box.normalizePlayer({ name: '가', tier: { S: 'main' }, here: false, leave: '15:00' }));
        box.st(box.players[0].id).play = 4;
        box.round = 2;
        box.persist();
        const firstId = box.dayId;

        box.addDay('2026-12-27', '연말 픽업', true);
        assert.strictEqual(box.days.length, 2);
        assert.strictEqual(box.players.length, 1, '명단을 가져왔다');
        assert.strictEqual(box.players[0].here, true, '참석은 그날 다시 정한다');
        assert.strictEqual(box.players[0].leave, null);
        assert.strictEqual(box.round, 1, '기록은 새로');
        assert.deepStrictEqual(Object.keys(box.stat), []);

        box.switchDay(firstId);
        assert.strictEqual(box.round, 2);
        assert.strictEqual(box.st(box.players[0].id).play, 4);
        assert.strictEqual(box.players[0].here, false);
    });

    test('뽑아 둔 배치는 다시 열어도 남는다', () => {
        const ps = setup(box, roster(12, V6_MAIN));
        box.current = { round: 1, games: box.solveRound(ps, 3), sport: 'v6', mode: 'free' };
        box.persist();
        const again = reopen(box);
        assert.ok(again.current, '배치가 남아 있어야 한다');
        assert.strictEqual(again.current.games.length, 3);
    });

    test('마지막 날짜는 지울 수 없다', () => {
        box.deleteDay();
        assert.strictEqual(box.days.length, 1);
    });
});

describe('이름 바꾸기', () => {
    test('지난 라운드 · 뽑아 둔 배치의 이름도 같이 바뀐다', () => {
        const ps = setup(box, roster(12, V6_MAIN));
        const games = box.solveRound(ps, 3);
        box.pastRounds = [{ round: 1, games: JSON.parse(JSON.stringify(games)), mode: 'free', sport: 'v6' }];
        box.current = { round: 2, games: games, sport: 'v6', mode: 'free' };
        const id = ps[0].id;
        box.renamePlayer(id, '새 이름');
        assert.strictEqual(box.players[0].name, '새 이름');
        const names = (gs) => gs.flatMap((g) => g.teams.flat().concat(g.bench)).filter((x) => x.id === id).map((x) => x.n);
        assert.ok(names(box.pastRounds[0].games).every((n) => n === '새 이름'));
        assert.ok(names(box.current.games).every((n) => n === '새 이름'));
        assert.ok(names(box.current.games).length > 0);
    });
});

describe('☕ 와 A · B · C', () => {
    test('C 로 빼면 코어가 안 나오는 사람이어도 A · B · C 를 포기하지 않는다', () => {
        // OP 가능자가 P4 · P10 둘뿐(5-1 MB 2 구성) — P4 · P10 이 둘 다 ☕ 면 C 로 보낼 수 없다
        const people = roster(14, V6_MAIN);
        people[3].restFirst = true; people[9].restFirst = true;
        const ps = setup(box, people, { mode: 'abc' });
        const games = box.solveRound(ps, 3);
        assert.ok(games);
        assert.strictEqual(box.abcFellBack, false, '자유 편성으로 내려가면 안 된다');
        assert.ok(games[0].cores, 'A · B · C 코어가 있어야 한다');
    });
});

describe('신청 포지션 다 해보기', () => {
    let realRandom;
    beforeEach(() => { realRandom = Math.random; Math.random = seededRandom(20261227); });
    afterEach(() => { Math.random = realRandom; });

    // 21명 · 7인 팀(MB 2 + 리베로) — 세터만 · OP만 · 리베로만 하는 사람이 셋씩이라
    // A · B · C 의 7인 코어마다 한 명씩 들어가 그 자리를 늘 차지하는 명단.
    const TRYOUT = [
        { OH: 'main', MB: 'sub' }, { OH: 'main', MB: 'sub' },
        { MB: 'main', S: 'sub', OH: 'sub', Li: 'sub', OP: 'sub' },
        { OH: 'main', MB: 'sub' }, { OH: 'main', MB: 'sub' },
        { Li: 'main' }, { Li: 'main' }, { OH: 'main', MB: 'sub' },
        { OP: 'main' }, { MB: 'main' }, { S: 'main', OH: 'sub' },
        { OP: 'main', OH: 'sub' }, { S: 'main' }, { S: 'main' }, { S: 'main' },
        { OP: 'main' }, { OP: 'sub', S: 'main', OH: 'sub', Li: 'sub' },
        { OH: 'main', MB: 'sub' }, { MB: 'main' }, { OP: 'main' }, { Li: 'main' },
    ];

    function playRounds(box, n) {
        const rounds = [];
        for (let r = 0; r < n; r++) {
            const games = box.solveRound(box.players.filter((p) => p.here), 3);
            assert.ok(games, r + 1 + 'R 배치가 나와야 한다');
            rounds.push(games);
            box.current = { round: box.round, games: games, mode: box.mode, sport: 'v6' };
            box.commit();
        }
        return rounds;
    }
    function untriedOf(box) {
        const out = [];
        box.players.forEach((p) => {
            const s = box.stat[p.id];
            Object.keys(p.tier).forEach((P) => { if (!(s && s.pos[P] > 0)) out.push(p.name + ':' + P); });
        });
        return out;
    }

    test('끄면 A · B · C 에서 세터 자리는 세터 전용만 선다(옵션이 필요한 이유)', () => {
        setup(box, TRYOUT.map((t, i) => ({ name: 'P' + (i + 1), tier: t, here: true })), { mode: 'abc', allowed: ['mb2li'] });
        box.flexSlots = 2;
        playRounds(box, 3);
        const left = untriedOf(box);
        assert.ok(left.includes('P11:S'), 'S 주 · OH 가능인 P11 은 세터를 못 서 봐야 한다: ' + left);
    });

    test('켜면 A · B · C 4라운드 안에 모두 신청한 자리를 한 번씩 선다', () => {
        setup(box, TRYOUT.map((t, i) => ({ name: 'P' + (i + 1), tier: t, here: true })), { mode: 'abc', allowed: ['mb2li'] });
        box.flexSlots = 2;
        box.tryAll = true;
        const rounds = playRounds(box, 4);
        assert.deepStrictEqual(untriedOf(box), []);
        rounds.forEach((games) => assertLineupSane(box, games));
    });

    test('켜도 A · B · C 를 지키고, 쉬는 팀에서 데려온 사람은 안 서 본 자리에만 선다', () => {
        setup(box, TRYOUT.map((t, i) => ({ name: 'P' + (i + 1), tier: t, here: true })), { mode: 'abc', allowed: ['mb2li'] });
        box.flexSlots = 2;
        box.tryAll = true;
        for (let r = 0; r < 3; r++) {
            const before = JSON.parse(JSON.stringify(box.stat));
            const games = box.solveRound(box.players.filter((p) => p.here), 3);
            assert.ok(games && games[0].cores, 'A · B · C 코어가 있어야 한다');
            assert.strictEqual(box.abcFellBack, false);
            const coreOf = {};
            games[0].cores.forEach((c, i) => c.forEach((x) => { coreOf[x.id] = box.TEAM_NAME[i]; }));
            const seen = {};
            games.forEach((g) => {
                g.teams.forEach((t, ti) => t.forEach((x) => {
                    if (x.empty || coreOf[x.id] === g.names[ti]) return;
                    const prev = (before[x.id] && before[x.id].pos[x.p]) || 0;
                    assert.strictEqual(prev + (seen[x.id + x.p] || 0), 0, x.n + ' 은 ' + x.p + ' 를 이미 서 봤다');
                    assert.ok(box.players.find((p) => p.id === x.id).tier[x.p], x.n + ' 의 신청 자리여야 한다');
                }));
                g.teams.forEach((t) => t.forEach((x) => { if (!x.empty) seen[x.id + x.p] = (seen[x.id + x.p] || 0) + 1; }));
            });
            box.current = { round: box.round, games: games, mode: 'abc', sport: 'v6' };
            box.commit();
        }
    });

    test('자유 편성에서도 4라운드 안에 모두 신청한 자리를 선다', () => {
        setup(box, TRYOUT.map((t, i) => ({ name: 'P' + (i + 1), tier: t, here: true })), { mode: 'free', allowed: ['mb2li'] });
        box.flexSlots = 2;
        box.tryAll = true;
        playRounds(box, 4);
        assert.deepStrictEqual(untriedOf(box), []);
    });
});

describe('경기 종류(남자겜 · 여자겜)와 팀 고정', () => {
    /* 12/19 픽업 같은 명단: 남 15 · 여 7. club 이면 앞의 남자 9명을 A 팀으로 고정한다 */
    const V9 = [
        { S9: 'main', BK: 'sub' }, { QK: 'main', CH: 'sub' }, { L9: 'main', BK: 'sub' },
        { CH: 'main', R9: 'sub' }, { BK: 'main', L9: 'sub' }, { R9: 'main', CH: 'sub' },
        { BK: 'main', CH: 'sub' }, { CH: 'main', BK: 'sub' }, { BK: 'main', QK: 'sub' },
    ];
    function day(club) {
        const out = [];
        for (let i = 0; i < 15; i++) {
            out.push({ name: 'M' + (i + 1), g: 'm', pinTeam: club && i < 9 ? 0 : null, tier: Object.assign({}, V9[i % 9]), here: true });
        }
        for (let i = 0; i < 7; i++) {
            out.push({ name: 'W' + (i + 1), g: 'f', tier: Object.assign({}, V9[(i + 3) % 9]), here: true });
        }
        return out;
    }
    function count(box, team, fn) {
        const byId = {};
        box.players.forEach((p) => { byId[p.id] = p; });
        return team.filter((x) => !x.empty && fn(byId[x.id])).length;
    }

    test('남자겜은 남자 전원 출전, 양 팀 남자 수 차이 1 이하', () => {
        box.useTags = true;
        box.gameKinds = ['m', 'm', 'm'];
        for (let r = 0; r < 5; r++) {
            const games = draw(box, day(), { sport: 'v9' });
            assert.ok(games);
            games.forEach((g) => {
                const m = g.teams.map((t) => count(box, t, (p) => p.g === 'm'));
                assert.strictEqual(m[0] + m[1], 15);
                assert.ok(Math.abs(m[0] - m[1]) <= 1, '남자 ' + m.join(':'));
                assert.ok(!g.relaxed);
                assert.strictEqual(g.kind, 'm');
            });
        }
    });

    test('여자겜은 여자 전원 출전, 양 팀 여자 수 차이 1 이하', () => {
        box.useTags = true;
        box.gameKinds = ['f', 'f', 'f'];
        for (let r = 0; r < 5; r++) {
            const games = draw(box, day(), { sport: 'v9' });
            assert.ok(games);
            games.forEach((g) => {
                const f = g.teams.map((t) => count(box, t, (p) => p.g === 'f'));
                assert.strictEqual(f[0] + f[1], 7);
                assert.ok(Math.abs(f[0] - f[1]) <= 1, '여자 ' + f.join(':'));
                assert.strictEqual(g.bench.length, 4);
                assert.ok(!g.relaxed);
            });
        }
    });

    test('남자겜 + 팀 고정: 고정한 아홉은 A 팀, 남자는 전원 출전', () => {
        box.useTags = true;
        box.gameKinds = ['m', '', 'm'];
        for (let r = 0; r < 5; r++) {
            const games = draw(box, day(true), { sport: 'v9' });
            assert.ok(games);
            assert.strictEqual(box.pinsRelaxed, false);
            games.forEach((g) => {
                assert.strictEqual(count(box, g.teams[1], (p) => p.pinTeam === 0), 0, '고정한 사람이 B 로 갔다');
                if (g.kind !== 'm') return;
                assert.strictEqual(count(box, g.teams[0], (p) => p.pinTeam === 0), 9);
                assert.strictEqual(count(box, g.teams[1], (p) => p.g === 'm'), 6);
                assert.ok(!g.relaxed);
            });
        }
    });

    test('추가 기능은 기본이 꺼져 있고, 꺼져 있으면 경기 종류를 쓰지 않는다', () => {
        assert.strictEqual(box.useTags, false);
        box.gameKinds = ['f', 'f', 'f'];
        const games = draw(box, day(), { sport: 'v9' });
        assert.ok(games);
        games.forEach((g) => assert.ok(!g.kind && !g.relaxed));
        assert.strictEqual(box.genderOf(box.players[0]), '');
        assert.strictEqual(box.players[0].g, 'm', '적어 둔 값은 남는다');
    });

    test('성별은 남 · 여만 받고, 없앤 소속 칸은 저장본에서도 지운다', () => {
        const p = box.normalizePlayer({ name: 'x', g: 'x', grp: '삼육대', tier: {} });
        assert.strictEqual(p.g, undefined);
        assert.ok(!('grp' in p));
    });
});

describe('A · B · C 코어 성별 고르게', () => {
    beforeEach(() => { box.useTags = true; });

    test('남 19 · 여 8 이면 세 코어에 남 6~7 · 여 2~3', () => {
        const people = [];
        for (let i = 0; i < 19; i++) people.push({ name: 'M' + i, g: 'm', tier: {}, here: true });
        for (let i = 0; i < 8; i++) people.push({ name: 'W' + i, g: 'f', tier: {}, here: true });
        for (let r = 0; r < 5; r++) {
            const games = draw(box, people, { sport: 'v9', mode: 'abc' });
            assert.ok(games && games[0].cores);
            const byId = {};
            box.players.forEach((p) => { byId[p.id] = p; });
            games[0].cores.forEach((c) => {
                const m = c.filter((x) => byId[x.id].g === 'm').length;
                assert.ok(m === 6 || m === 7, '남 ' + m);
            });
        }
    });
});

describe('자유 편성 팀 고정', () => {
    test('A · B 로 고정한 사람은 그 팀에만 서고, C 로 지정한 사람은 자동이다', () => {
        const people = roster(16, null);
        people[0].pinTeam = people[1].pinTeam = 0;
        people[2].pinTeam = people[3].pinTeam = 1;
        people[4].pinTeam = 2;
        for (let r = 0; r < 5; r++) {
            const games = draw(box, people);
            const id = box.players.map((p) => p.id);
            assert.strictEqual(box.pinsRelaxed, false);
            games.forEach((g) => {
                g.teams[1].forEach((x) => assert.ok(x.id !== id[0] && x.id !== id[1]));
                g.teams[0].forEach((x) => assert.ok(x.id !== id[2] && x.id !== id[3]));
            });
            assert.ok(games.some((g) => g.teams.some((t) => t.some((x) => x.id === id[4]))));
        }
    });
});

describe('있었던 경기 중 뛴 비율로 맞추기', () => {
    /* 라운드를 n 번 확정한다. late 번째 사람은 첫 라운드에 없다 */
    function play(people, rounds, late) {
        box.players = people.map((p) => box.normalizePlayer(Object.assign({ pin: {} }, p)));
        const who = box.players[late];
        for (let r = 1; r <= rounds; r++) {
            who.here = r > 1;
            const games = box.solveRound(box.here(), 3);
            assert.ok(games);
            box.current = { round: box.round, games, mode: 'free', sport: 'v6' };
            box.commit();
        }
        return box.players.map((p) => box.st(p.id));
    }

    test('한 라운드 늦게 온 사람이 처음부터 있던 사람만큼 뛰지 않는다', () => {
        box.sport = 'v6'; box.POS = box.POS_BY_SPORT.v6; box.mode = 'free'; box.nGames = 3;
        box.allowed = ['mb1li'];
        /* 20명 · 12자리 · 12경기 — 몫은 약 7경기, 9경기만 있던 사람은 약 5.4경기 */
        let sum = 0;
        for (let k = 0; k < 4; k++) {
            box.stat = {}; box.round = 1; box.pastRounds = [];
            const s = play(roster(20, null), 4, 19);
            assert.strictEqual(s[19].play + s[19].bench, 9);
            sum += s[19].play;
            s.slice(0, 19).forEach((x) => assert.ok(x.play >= 6 && x.play <= 9, '출전 ' + x.play));
        }
        assert.ok(sum / 4 <= 6, '늦게 온 사람 평균 ' + sum / 4);
        assert.ok(sum / 4 >= 4.5, '늦게 온 사람 평균 ' + sum / 4);
    });

    test('빠진 경기가 없으면 출전 몫은 출전 수와 같다', () => {
        box.players = roster(12, null).map((p) => box.normalizePlayer(p));
        box.stat = {}; box.pastRounds = [];
        box.players.forEach((p, i) => { box.st(p.id).play = i % 2 ? 2 : 1; box.st(p.id).bench = i % 2 ? 1 : 2; });
        const sc = box.snapshot(box.players);
        box.players.forEach((p, i) => assert.strictEqual(sc[p.id].load, i % 2 ? 2 : 1));
        assert.strictEqual(sc.__avgPlay, 1.5);
    });
});

describe('9인제 자유 편성 팀 인원', () => {
    test('2~9명, 두 팀이 달라도 그 인원대로 짜고 자리는 가능 자리 안이다', () => {
        const roles = box.POS_BY_SPORT.v9;
        /* 한 자리만 하는 사람 셋씩 18명 */
        const people = [];
        for (let i = 0; i < 18; i++) people.push({ name: 'P' + i, tier: { [roles[i % 6]]: 'main' }, here: true });
        [[2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8], [9, 9], [7, 8], [2, 9]].forEach((sz) => {
            box.teamSizes = sz;
            const games = draw(box, people, { sport: 'v9' });
            assert.ok(games, sz.join(':'));
            const byId = {};
            box.players.forEach((p) => { byId[p.id] = p; });
            games.forEach((g) => {
                assert.deepStrictEqual(Array.from(g.teams, (t) => t.length), sz);
                assert.strictEqual(g.bench.length + g.teams.flat().filter((x) => !x.empty).length, 18);
                g.teams.forEach((t, k) => {
                    t.forEach((x) => assert.ok(x.empty || byId[x.id].pos.includes(x.p)));
                    const rows = box.courtRows(t, g.tpls[k], k === 0, 'v9').rows;
                    assert.strictEqual(rows.flat().length, sz[k]);
                });
            });
        });
    });

    test('적은 인원이어도 한 자리만 하는 사람이 하루 종일 쉬지 않는다', () => {
        const roles = box.POS_BY_SPORT.v9, people = [];
        for (let i = 0; i < 12; i++) people.push({ name: 'P' + i, tier: { [roles[i % 6]]: 'main' }, here: true });
        box.teamSizes = [4, 4];
        const games = draw(box, people, { sport: 'v9', nGames: 6 });
        const n = {};
        games.forEach((g) => g.teams.flat().forEach((x) => { n[x.id] = (n[x.id] || 0) + 1; }));
        box.players.forEach((p) => assert.ok(n[p.id] >= 2, p.name + ' ' + n[p.id]));
    });

    test('속공은 고른 포메이션의 속공 수를 넘지 않고, A · B · C 와 6인제에는 쓰지 않는다', () => {
        box.sport = 'v9'; box.mode = 'free'; box.teamSizes = [8, 8]; box.allowed = ['v9q1'];
        assert.ok(box.tplsFor(0).length);
        box.tplsFor(0).forEach((t) => assert.strictEqual(t.quicks, 1));
        box.mode = 'abc';
        assert.strictEqual(box.tplsFor(0)[0].size, 9);
        box.mode = 'free'; box.sport = 'v6';
        assert.ok(box.tplsFor(0)[0].size < 8);
        assert.deepStrictEqual(Array.from(box.cleanSizes([1, 20])), [9, 9]);
    });
});

describe('뽑은 배치에서 사람 바꾸기', () => {
    const ids = (t) => t.map((x) => x.id || null);
    function one() {
        box.allowed = ['mb2'];
        box.sport = 'v6'; box.POS = box.POS_BY_SPORT.v6; box.mode = 'free';
        box.players = roster(14, null).map((p) => box.normalizePlayer(p));
        const g = box.solveRound(box.players, 1)[0];
        box.current = { round: 1, games: [g], mode: 'free', sport: 'v6' };
        return g;
    }

    test('대기와 바꾸면 자리는 그대로고 사람만 바뀌며, 기록은 바꾼 배치로 쌓인다', () => {
        const g = one();
        const out = g.teams[0][2], inn = g.bench[1], other = g.bench[0].id;
        assert.ok(box.swapSeats(g, { t: 0, i: 2 }, { t: 'b', i: 1 }));
        assert.strictEqual(g.teams[0][2].id, inn.id);
        assert.strictEqual(g.teams[0][2].p, out.p);
        assert.strictEqual(g.teams[0][2].z, out.z);
        assert.deepStrictEqual(ids(g.bench), [other, out.id]);
        assert.ok(g.edited);
        box.commit();
        assert.strictEqual(box.st(inn.id).play, 1);
        assert.strictEqual(box.st(inn.id).pos[out.p], 1);
        assert.strictEqual(box.st(out.id).play, 0);
        assert.strictEqual(box.st(out.id).bench, 1);
        assert.ok(!(box.st(out.id).mates || {})[inn.id]);
    });

    test('두 팀 사람끼리 바꾸고, 대기로 빼면 빈자리가 되고 다시 채울 수 있다', () => {
        const g = one();
        const a = g.teams[0][0].id, b = g.teams[1][3].id;
        assert.ok(box.swapSeats(g, { t: 0, i: 0 }, { t: 1, i: 3 }));
        assert.strictEqual(g.teams[0][0].id, b);
        assert.strictEqual(g.teams[1][3].id, a);

        const pos = g.teams[0][1].p, gone = g.teams[0][1].id;
        assert.ok(box.swapSeats(g, { t: 0, i: 1 }, { t: 'b', i: -1 }));
        assert.ok(g.teams[0][1].empty);
        assert.deepStrictEqual(Array.from(g.need[0]), [pos]);
        assert.strictEqual(g.bench[2].id, gone);

        assert.ok(box.swapSeats(g, { t: 'b', i: 0 }, { t: 0, i: 1 }));
        assert.strictEqual(g.need[0].length, 0);
        assert.strictEqual(g.bench.length, 2);
        const all = g.teams.flat().concat(g.bench).map((x) => x.id);
        assert.strictEqual(new Set(all).size, 14);
    });

    test('같은 대기끼리 · 빈자리끼리는 아무것도 바꾸지 않는다', () => {
        const g = one();
        const was = JSON.stringify(g);
        assert.ok(!box.swapSeats(g, { t: 'b', i: 0 }, { t: 'b', i: 1 }));
        assert.strictEqual(JSON.stringify(g), was);
    });

    test('누르는 순서대로 바꾸고, 다른 경기를 누르면 새로 고른다', () => {
        const g = one();
        const x = g.teams[0][0].id, y = g.teams[1][0].id;
        box.editing = true;
        box.tapSeat('1:0:0'); box.tapSeat('0:0:0'); box.tapSeat('0:1:0');
        assert.strictEqual(g.teams[0][0].id, y);
        assert.strictEqual(g.teams[1][0].id, x);
        assert.strictEqual(box.editUndo.length, 1);
        assert.strictEqual(box.editSel, null);
    });
});

describe('도착 시각 · 하루치 한꺼번에 뽑기', () => {
    /* 14:00 시작 · 15분 경기 · 라운드 휴식 없음 → 네 라운드 */
    function setup(people, { mode = 'free', tags = false } = {}) {
        const box = makeSandbox();
        box.sport = 'v6'; box.POS = box.POS_BY_SPORT.v6; box.tactic = '5-1';
        box.mode = mode; box.prio = 'custom'; box.nGames = 3; box.flexSlots = null; box.useTags = tags;
        box.allowed = ['mb1li'];
        /* 다시 뽑기를 5초에서 끊지 않는다. 느린 CI 에서는 한 벌에 5초가 넘어, 드물게 고르지 않은 첫 벌이 그대로 나왔다 */
        box.DAY_MS = Infinity;
        box.schedule = { start: '13:00', warmup: '14:00', end: '17:00', perGame: 15, rest: 0 };
        box.stat = {}; box.round = 1; box.pastRounds = [];
        box.players = people.map((p) => box.normalizePlayer(p));
        return box;
    }
    function plan(box) {
        const pl = box.dayPlanner(box.here());
        while (!pl.step()) { /* 끝까지 */ }
        return pl.result;
    }
    const T = (main, ...sub) => Object.fromEntries([[main, 'main'], ...sub.map((x) => [x, 'sub'])]);
    const PICKUP = [T('S'), T('S'), T('S', 'OH'), T('OH'), T('OH'), T('OH'), T('OH'), T('OH'),
        T('OH', 'S', 'OP', 'MB', 'Li'), T('OH', 'OP'), T('OH', 'OP', 'MB'), T('OP'), T('OP'), T('OP'),
        T('MB'), T('MB'), T('MB'), T('Li'), T('Li'), T('Li'), T('Li', 'OP')];
    const pickup = () => PICKUP.map((tier, i) => ({ name: 'P' + i, tier, here: true, come: i === 10 ? '15:00' : null }));
    const onCourt = (g) => [].concat(...g.teams).filter((x) => !x.empty);

    test('아직 안 온 사람은 도착한 뒤 시작하는 경기부터 들어간다', () => {
        const box = setup(pickup());
        const late = box.players[10];
        assert.ok(!box.availForGame(box.players, 2, 0).includes(late), '14:45 경기에는 없다');
        assert.ok(box.availForGame(box.players, 2, 1).includes(late), '15:00 경기부터 있다');
        const games = box.solveRound(box.here(), 3);
        games.forEach((g) => {
            assert.ok(!onCourt(g).concat(g.bench).some((x) => x.id === late.id));
            assert.strictEqual(g.left.map((x) => x.id + x.late).join(), late.id + 'true');
        });
    });

    test('도착 시각은 정한 사람만 저장하고, 새 날짜로 명단을 옮길 때는 비운다', () => {
        const box = setup(pickup());
        assert.ok(!('come' in box.players[0]));
        assert.strictEqual(box.players[10].come, '15:00');
        box.addDay('2026-12-27', '', true);
        assert.ok(box.players.every((p) => !p.come));
    });

    test('26일 명단 21명: 연속 휴식 없음 · 같은 팀 최대 4번 · 출전 7경기(한 명만 6)', () => {
        const box = setup(pickup());
        const before = JSON.stringify([box.pastRounds, box.round]);
        const rounds = plan(box);
        assert.strictEqual(JSON.stringify([box.pastRounds, box.round]), before, '뽑기만으로 기록이 바뀌지 않는다');
        assert.ok(Object.values(box.stat).every((s) => !s.play && !s.bench));
        assert.strictEqual(rounds.map((R) => R.round).join(), '1,2,3,4');
        const run = {}, play = {}, pair = {};
        rounds.forEach((R) => R.games.forEach((g) => {
            const on = onCourt(g);
            const ids = on.concat(g.bench, g.left).map((x) => x.id);
            assert.strictEqual(ids.length, 21); assert.strictEqual(new Set(ids).size, 21);
            on.forEach((x) => {
                play[x.id] = (play[x.id] || 0) + 1; run[x.id] = 0;
                assert.ok(box.players.find((p) => p.id === x.id).pos.includes(x.p), '고른 자리에만 선다');
            });
            g.bench.forEach((x) => { run[x.id] = (run[x.id] || 0) + 1; assert.ok(run[x.id] < 2, '두 경기 연속 쉬지 않는다'); });
            g.teams.forEach((t) => t.forEach((a) => t.forEach((b) => {
                if (a.id < b.id) pair[a.id + b.id] = (pair[a.id + b.id] || 0) + 1;
            })));
        }));
        assert.ok(Math.max(...Object.values(pair)) <= 4);
        box.players.forEach((p, i) => {
            const n = play[p.id];
            if (i === 10) assert.strictEqual(n, 5, '늦게 온 사람은 온 만큼만');
            else assert.ok(n === 6 || n === 7, p.name + ' ' + n + '경기');
        });
        /* 144자리 = 19명 × 7 + 6 + 늦게 온 사람 5 */
        assert.strictEqual(Object.values(play).filter((n) => n === 7).length, 19);
    });

    test('확정하면 다음 라운드가 이어지고, 중간에 다시 뽑으면 남은 라운드만 나온다', () => {
        const box = setup(pickup());
        box.renderPlay = box.renderStat = () => { };   /* 화면은 여기서 보지 않는다 */
        box.current = box.joinDay(plan(box));
        const second = JSON.stringify(box.current.next[0].games);
        box.commit();
        assert.strictEqual(box.round, 2);
        assert.strictEqual(JSON.stringify(box.current.games), second);
        assert.strictEqual(box.current.next.length, 2);
        assert.ok(!('next' in box.pastRounds[0]), '확정 기록에는 뒤 라운드를 매달지 않는다');
        box.players[3].here = false;
        const rest = plan(box);
        assert.strictEqual(rest.map((R) => R.round).join(), '2,3,4');
        rest.forEach((R) => R.games.forEach((g) => assert.ok(!onCourt(g).some((x) => x.id === box.players[3].id))));
    });

    test('고정한 자리와 팀을 하루 내내 지킨다', () => {
        const people = pickup();
        people[8].pin = { v6: 'OH' }; people[8].pinTeam = 1;
        const box = setup(people);
        const id = box.players[8].id;
        let seen = 0;
        plan(box).forEach((R) => {
            assert.ok(!R.pinsRelaxed);
            R.games.forEach((g) => g.teams.forEach((t, tm) => t.forEach((x) => {
                if (x.id !== id) return;
                seen++; assert.strictEqual(x.p, 'OH'); assert.strictEqual(tm, 1);
            })));
        });
        assert.ok(seen >= 5);
    });

    test('A · B · C 고정은 코어를 섞지 않는다', () => {
        const box = setup(roster(18, (i) => [T('S'), T('OP'), T('OH'), T('OH'), T('MB'), T('Li')][i % 6]), { mode: 'abc' });
        plan(box).forEach((R) => {
            assert.strictEqual(R.mode, 'abc');
            R.games.forEach((g) => g.teams.forEach((t, tm) => {
                const core = g.cores['ABC'.indexOf(g.names[tm].slice(-1))].map((x) => x.id);
                assert.strictEqual(t.map((x) => x.id).sort().join(), core.slice().sort().join());
            }));
        });
    });

    /* 21명 · 7인 팀(MB 2 + 리베로): 팀마다 S · OP · MB · 리베로 하나씩에 OH 셋.
       OH 가 돌아가며 두 번째 MB 를 선다. 3번은 2R 이 끝나면 간다(B 팀 지정) */
    const TRIO = [T('OH', 'MB'), T('OH', 'MB'), T('MB', 'S', 'OH'), T('OH', 'MB'), T('OH', 'MB'), T('Li'), T('Li'),
        T('OH', 'MB'), T('OP'), T('MB'), T('OH', 'S', 'MB'), T('OH', 'OP', 'MB'), T('S'), T('S'), T('S'), T('OP'),
        T('OH', 'OP', 'S', 'MB'), T('OH', 'MB'), T('MB'), T('OP'), T('Li')];
    function trio(opt) {
        const box = setup(TRIO.map((tier, i) => ({ name: 'P' + i, tier, here: true,
            leave: i === 3 ? '12:10' : null, pinTeam: i === 3 ? 1 : null })), opt);
        box.allowed = ['mb2li'];
        box.schedule = { start: '10:00', warmup: '10:35', end: '13:00', perGame: 15, rest: 0 };
        return box;
    }

    test('A · B · C 하루치: 두 번째 MB 를 OH 들이 고르게 나눠 서고, 두 경기 내리 쉬는 사람이 드물다', () => {
        const box = trio({ mode: 'abc' });
        const rounds = plan(box);
        assert.strictEqual(rounds.length, 3);
        const mb = {}, run = {};
        let twice = 0;
        rounds.forEach((R) => R.games.forEach((g) => {
            g.teams.forEach((t, tm) => {
                const lent = t.filter((x) => !g.cores['ABC'.indexOf(g.names[tm].slice(-1))].some((c) => c.id === x.id));
                assert.ok(lent.length <= 1, '차출은 빈자리만큼만');
                t.forEach((x) => { if (x.p === 'MB') mb[x.id] = (mb[x.id] || 0) + 1; run[x.id] = 0; });
            });
            g.bench.forEach((x) => { run[x.id] = (run[x.id] || 0) + 1; if (run[x.id] === 2) twice++; });
        }));
        box.players.forEach((p, i) => {
            if (p.tier.OH !== 'main') return;
            const n = mb[p.id] || 0;
            assert.ok(i === 3 ? n >= 1 && n <= 2 : n >= 1 && n <= 3, p.name + ' MB ' + n + '번');
        });
        assert.ok(twice <= 2, '내리 쉰 사람 ' + twice + '명');
    });

    test('자유 편성 하루치에서도 다 해보기를 켜면 신청한 자리를 모두 선다', () => {
        const box = trio();
        box.tryAll = true;
        const games = [].concat(...plan(box).map((R) => R.games));
        assert.strictEqual(box.untriedLeft(box.players, games).map((x) => x.n + ':' + x.pos).join(), '');
    });

    /* OH 여섯이 두 번째 MB 를 도전으로 채워 준다. 나머지 OH 셋은 MB 를 안 한다 */
    function fillers() {
        const box = trio();
        let k = 0;
        box.players.forEach((p, i) => {
            if (p.tier.OH !== 'main' || i === 3) return;
            if (k++ < 6) p.tier.MB = 'want'; else delete p.tier.MB;
        });
        box.players[3].tier = { OH: 'main' };
        box.players = box.players.map(box.normalizePlayer);
        return box;
    }
    test('도전 자리는 덤으로: MB 를 채워 줘도 OH 경기가 남들보다 줄지 않는다', () => {
        const box = fillers();
        box.wantExtra = true;
        const oh = {};
        plan(box).forEach((R) => R.games.forEach((g) => onCourt(g).forEach((x) => {
            if (x.p === 'OH') oh[x.id] = (oh[x.id] || 0) + 1;
        })));
        const avg = (fill) => {
            const n = box.players.filter((p) => p.tier.OH === 'main' && (p.tier.MB === 'want') === fill).map((p) => oh[p.id] || 0);
            return n.reduce((a, b) => a + b, 0) / n.length;
        };
        /* 끄면 세 경기 차이로 벌어진다 */
        assert.ok(avg(false) - avg(true) <= 2, '채운 사람 ' + avg(true) + ' · 나머지 ' + avg(false));
    });

    test('도전 자리는 덤으로: 확정한 기록에서도 덤을 빼고, 끄면 모두 센다', () => {
        const box = fillers();
        const p = box.players.find((x) => x.tier.MB === 'want');
        Object.assign(box.st(p.id), { play: 3, bench: 1 });
        Object.assign(box.st(p.id).pos, { MB: 2, OH: 1 });
        assert.strictEqual(box.snapshot(box.players)[p.id].load, 3);
        box.wantExtra = true;
        assert.strictEqual(box.snapshot(box.players)[p.id].load, 1);
        /* 도전 자리만 고른 사람은 그대로 센다 */
        p.tier = { MB: 'want' };
        assert.strictEqual(box.snapshot(box.players)[p.id].load, 3);
    });

    test('남자겜의 성별 조건을 하루치에서도 지킨다', () => {
        const people = pickup().map((p, i) => Object.assign(p, { g: i % 3 === 0 ? 'f' : 'm', come: null }));
        const box = setup(people, { tags: true });
        box.gameKinds = ['', 'f', ''];
        const g = (x) => box.players.find((p) => p.id === x.id).g;
        plan(box).forEach((R) => {
            const G = R.games[1];
            assert.strictEqual(G.kind, 'f');
            if (G.relaxed) return;
            const n = G.teams.map((t) => t.filter((x) => g(x) === 'f').length);
            assert.strictEqual(n[0] + n[1], 7, '여자 일곱 명이 모두 뛴다');
            assert.ok(Math.abs(n[0] - n[1]) <= 1, '양 팀에 고르게');
        });
    });
});
