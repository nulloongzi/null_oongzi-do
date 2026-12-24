// tests/smoke/anchigi.spec.js — 안치기(anchigi.html) 헤드리스 스모크.
//
// tests/anchigi-solver.test.js 가 솔버·명단 모델을 vm 샌드박스에서 검증한다면,
// 여기서는 그 위의 화면을 실제 브라우저에서 한 바퀴 돌린다. 렌더가 깨지거나
// 버튼이 엉뚱한 걸 부르는 회귀는 여기서만 잡힌다.
//
// 검증:
//  · 페이지 에러 0 (안치기는 외부 SDK를 쓰지 않아 예외 허용이 필요 없다)
//  · 명단: 여러 명 붙여넣기, '어디든' 배지, 자리 칩 순환, 고정(📌)
//  · 배치: 뽑기 → 경기 탭 하나씩 · 하단 고정 바 · 간단히 보기
//  · 인원이 모자라면 막지 않고 빈 자리를 (필요)로 표시
//  · 6인제 5-1 / 6-2, 9인제 포메이션(속공 수)별 자리 이름
//  · 확정 → 기록 · 지난 라운드
//  · 날짜별 안치기 · 뽑아 둔 배치 저장 · 이름 바꾸기 · ☕ 첫 경기 쉬기
'use strict';
/* global window, navigator */

const { test, expect } = require('@playwright/test');

// 안치기는 '지금 시각에 해당하는 경기'를 자동으로 고른다(anchigi.html currentGameIndex —
// 브라우저 현지 시각 vs 일정. 기본 일정은 14:00 부터 15분 경기). 벽시계 그대로 두면
// 14:15~14:30 에 돌린 CI 가 '경기 2'를 보고 실패했다(2026-09-29). 모든 경기 시간 밖인
// 오전 9시로 Date 만 고정한다 — 타이머는 그대로 흐른다(setFixedTime).
test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-01-01T09:00:00'));
});

// 정적 서버가 안 주는 것(파비콘 등)의 404 는 우리 코드 문제가 아니다.
const RESOURCE_404 = /Failed to load resource|favicon/i;

/** 안치기는 외부 SDK를 안 쓴다 — 그 외 에러는 전부 회귀로 본다. */
function collectPageErrors(page, sink) {
    page.on('pageerror', (err) => sink.push(err));
    page.on('console', (m) => {
        if (m.type() === 'error' && !RESOURCE_404.test(m.text())) {
            sink.push(new Error(m.text()));
        }
    });
}

/** 명단 탭에서 이름만 붙여넣어 n명 추가한다(자리는 '어디든'). */
async function seedRoster(page, n) {
    await page.click('.tab[data-t="1"]');
    const names = Array.from({ length: n }, (_, i) => `선수${i + 1}`).join('\n');
    await page.fill('#bulkTa', names);
    await page.click('#bulkAdd');
    await expect(page.locator('.prow')).toHaveCount(n);
}

/** 설정 카드(접이식)를 펼친다. 결과가 있으면 접혀 있다. */
async function openSettings(page) {
    const card = page.locator('#p0 > details.fold-card').nth(1);
    if (!(await card.evaluate((e) => e.open))) {
        await card.locator('> summary').click();
    }
    await expect(card.locator('#sport')).toBeVisible();
}

/** 뽑고 결과가 나올 때까지 기다린다. */
async function draw(page) {
    await page.click('#go');
    await expect(page.locator('.action-bar')).toBeVisible({ timeout: 20_000 });
}

test.use({ viewport: { width: 412, height: 900 } });

test('로드: 탭 4개 + 페이지 에러 0', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto('/anchigi.html');
    await expect(page.locator('.tab[data-t]')).toHaveCount(4);
    await expect(page.locator('.intro-card')).toBeVisible(); // 명단이 비면 온보딩
    await page.waitForTimeout(800);
    expect(errors, errors.map(String).join('\n')).toEqual([]);
});

test('명단: 붙여넣기로 여러 명 + 자리 미지정은 어디든', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    // 자리를 안 골랐으니 전원 '어디든'
    await expect(page.locator('.flexbadge')).toHaveCount(12);

    // 첫 칩을 누르면 주 자리가 되고 배지가 사라진다
    const first = page.locator('.prow').first();
    await first.locator('.ptoggle button').first().click();
    await expect(first.locator('.flexbadge')).toHaveCount(0);
    await expect(first.locator('.ptoggle button').first()).toHaveAttribute('data-tier', 'main');

    // 📌 고정 — 주 자리에 걸린다
    await first.locator('[data-dlg="more"]').click();
    const pin = page.getByRole('switch', { name: /주 자리로 고정/ });
    await pin.click();
    await expect(pin).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(first.locator('.flag')).toHaveText('📌');

    // 다른 자리를 길게 누르면 그 자리가 주로, 원래 주는 가능으로
    await first.locator('.ptoggle button').nth(1).click({ delay: 600 });
    await expect(first.locator('.ptoggle button').nth(1)).toHaveAttribute('data-tier', 'main');
    await expect(first.locator('.ptoggle button').first()).toHaveAttribute('data-tier', 'sub');
});

test('배치: 경기 하나씩 + 하단 고정 바 + 간단히 보기', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);

    // 경기 탭 셋에 코트는 한 장
    await expect(page.locator('#gsel button')).toHaveCount(3);
    await expect(page.locator('.game')).toHaveCount(1);
    await expect(page.locator('.game .game-title')).toContainText('경기 1');

    // 2경기로 전환
    await page.locator('#gsel button[data-g="1"]').click();
    await expect(page.locator('.game .game-title')).toContainText('경기 2');

    // 간단히 보기는 세 경기를 한눈에
    await page.locator('#view button[data-v="list"]').click();
    await expect(page.locator('.game')).toHaveCount(3);
    await expect(page.locator('.court')).toHaveCount(0);
    await expect(page.locator('.lineup-list .tline')).toHaveCount(6);

    // 하단 고정 바는 배치 탭에서만
    await page.click('.tab[data-t="1"]');
    await expect(page.locator('.action-bar')).toHaveCount(0);
    await page.click('.tab[data-t="0"]');
    await expect(page.locator('.action-bar')).toBeVisible();

    expect(errors, errors.map(String).join('\n')).toEqual([]);
});

test('인원이 모자라면 막지 않고 빈 자리를 (필요)로 남긴다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 9);            // 6인제 한 경기는 12명
    await page.click('.tab[data-t="0"]');
    await expect(page.locator('.msg.info')).toContainText('빈 자리');
    await draw(page);

    const need = page.locator('.cell.need');
    await expect(need.first()).toBeVisible();
    await expect(need.first()).toContainText('(필요)');
    // 빈자리는 두 팀에 고르게 — 한쪽만 텅 비지 않는다
    const perSide = await page.locator('.side').evaluateAll(
        (sides) => sides.map((s) => s.querySelectorAll('.cell.need').length)
    );
    expect(Math.abs(perSide[0] - perSide[1])).toBeLessThanOrEqual(2);
});

test('6인제 6-2: 코트에 세터가 둘, 하나는 OP 자리', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await openSettings(page);
    await page.click('#tactic button[data-tc="6-2"]');
    await draw(page);

    const setters = page.locator('.side').first().locator('.pos.S');
    await expect(setters).toHaveCount(2);
    await expect(page.locator('.side').first()).toContainText('S · OP');
});

test('9인제: 포메이션 셋 + 자리 이름이 코트에 나온다', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto('/anchigi.html');
    await seedRoster(page, 18);
    await page.click('.tab[data-t="0"]');
    await openSettings(page);
    await page.click('#sport button[data-s="v9"]');

    // 속공 1 · 2 · 3 세 가지
    await openSettings(page);
    await expect(page.locator('#form button')).toHaveCount(3);
    // 속공 2(3-4-2)만 남긴다
    await page.click('#form button[data-id="v9q1"]');
    await openSettings(page);
    await page.click('#form button[data-id="v9q3"]');
    await draw(page);

    const side = page.locator('.side').first();
    await expect(side.locator('.cell')).toHaveCount(9);
    await expect(side).toContainText('앞속공');
    await expect(side).toContainText('빽차');
    await expect(side).toContainText('센터백');
    // 속공 2 · 3 에는 수비 전환 메모가 붙는다
    await expect(page.locator('.game')).toContainText('뒤로 빠져');

    expect(errors, errors.map(String).join('\n')).toEqual([]);
});

test('확정: 기록에 쌓이고 지난 라운드로 넘어간다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await page.locator('.action-bar #fix').click();

    // 결과가 비워지고 지난 라운드가 생긴다
    await expect(page.locator('.action-bar')).toHaveCount(0);
    await expect(page.locator('.past-round')).toHaveCount(1);
    await expect(page.locator('#go')).toContainText('2R');

    // 기록 탭에 출전이 쌓인다
    await page.click('.tab[data-t="2"]');
    await expect(page.locator('#p2 tbody tr')).toHaveCount(12);
    const played = await page.locator('#p2 tbody tr td:nth-child(2)').allInnerTexts();
    expect(played.every((x) => Number(x) > 0)).toBe(true);

    // 경기마다 뛴 자리 · 휴식이 칸으로 — 자리 칩 수가 출전 수와 같다
    await expect(page.locator('#p2 .rec th.g')).toHaveText(['1-1', '1-2', '1-3']);
    const chips = await page.locator('#p2 .rec tbody tr').evaluateAll((trs) => trs.map((tr) => tr.querySelectorAll('.g .pos').length));
    expect(chips).toEqual(played.map(Number));
});

test('기록: 경기별 배치가 없는 옛 저장본은 합계만 보여준다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await page.locator('.action-bar #fix').click();
    await page.evaluate(() => { window.pastRounds = []; window.renderStat(); });
    await page.click('.tab[data-t="2"]');
    await expect(page.locator('#p2 .rec')).toHaveCount(0);
    await expect(page.locator('#p2 tbody tr')).toHaveCount(12);
});

test('날짜별: 새 날짜는 명단·기록이 따로, 돌아가면 그대로', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await page.locator('.action-bar #fix').click();
    const firstDay = await page.locator('#daySel').inputValue();

    // ＋ 새 날짜 — 명단은 비우고 시작
    await page.click('#dayNew');
    await page.click('#dfSave');
    await expect(page.locator('#dfErr')).toBeVisible();          // 날짜를 안 고르면 막는다
    await page.fill('#dfDate', '2026-12-27');
    await page.fill('#dfTitle', '연말 픽업');
    await page.click('#dfSave');
    await expect(page.locator('#daySel option')).toHaveCount(2);
    await expect(page.locator('#daySel option:checked')).toContainText('연말 픽업');
    await expect(page.locator('#goRoster')).toBeVisible();        // 빈 명단 안내

    // 원래 날짜로 — 명단 · 지난 라운드가 그대로
    await page.selectOption('#daySel', firstDay);
    await expect(page.locator('.past-round')).toHaveCount(1);
    await expect(page.locator('#go')).toContainText('2R');

    // 새로고침해도 연 날짜가 이어진다
    await page.reload();
    await expect(page.locator('#daySel')).toHaveValue(firstDay);
    expect(errors, errors.map(String).join('\n')).toEqual([]);
});

test('뽑아 둔 배치는 새로고침해도 남는다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    const before = await page.locator('.game').first().innerText();
    await page.reload();
    await expect(page.locator('.action-bar')).toBeVisible();
    expect(await page.locator('.game').first().innerText()).toBe(before);
});

test('이름 바꾸기 ✎: 지난 라운드 이름도 바뀐다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await page.locator('.action-bar #fix').click();

    await page.click('.tab[data-t="1"]');
    page.once('dialog', (d) => d.accept('누룽지'));
    await page.locator('.prow').first().locator('[data-dlg="more"]').click();
    await page.locator('[data-act="rename"]').click();
    await page.goBack();                                          // 폰 뒤로가기로 창만 닫힌다
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.prow').first().locator('.nm')).toHaveText('누룽지');

    await page.click('.tab[data-t="0"]');
    await page.locator('.past-round > summary').click();
    await expect(page.locator('.past-round')).toContainText('누룽지');
    await expect(page.locator('.past-round')).not.toContainText(/선수1(?!\d)/);
});

test('시계: 도착 · 퇴장을 한 창에서 정하고 명단에 물결표로 보인다', async ({ page }) => {
    await page.goto('/anchigi.html');
    await seedRoster(page, 12);
    const clock = page.locator('.prow').first().locator('[data-dlg="time"]');
    await clock.click();
    await page.fill('[data-k="come"]', '15:00');
    await expect(clock).toContainText('15:00~');
    await page.fill('[data-k="leave"]', '16:30');
    await expect(clock).toContainText('15:00~16:30');
    await page.click('[data-clear="come"]');
    await expect(clock).toHaveText('~16:30');
    await page.click('[data-clear="leave"]');
    await expect(clock).toHaveText('');
});

test('☕ 첫 경기 쉬기: 첫 경기 대기에 ☕ 로 뜬다', async ({ page }) => {
    await page.goto('/anchigi.html');
    // 13명이면 A · B · C 가 6 · 6 · 1 — ☕ 한 명이 C 코어로 가 첫 경기(A vs B)를 쉰다
    await seedRoster(page, 13);
    await page.locator('.prow').first().locator('[data-dlg="more"]').click();
    await page.getByRole('switch', { name: /첫 경기 쉼/ }).click();
    await page.keyboard.press('Escape');
    await expect(page.locator('.prow').first().locator('.flag')).toHaveText('☕');
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await expect(page.locator('.game .bench').first()).toContainText('☕ 선수1');
});

test('이미지로 저장: 누적표 + 라운드마다 한 장, 저장 · 보내기 · 뒤로가기', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    // 폰처럼 파일 공유가 되는 브라우저를 흉내 낸다
    await page.addInitScript(() => {
        window.sharedFiles = [];
        navigator.canShare = () => true;
        navigator.share = (d) => { window.sharedFiles = d.files.map((f) => f.name); return Promise.resolve(); };
    });
    await page.goto('/anchigi.html');
    await seedRoster(page, 14);
    await page.click('.tab[data-t="0"]');
    await draw(page);
    await page.locator('.action-bar #fix').click();
    // 확정만 하고 아직 안 뽑았어도 지난 라운드를 저장할 수 있다
    await expect(page.locator('#p0 .img-btn')).toHaveCount(1);
    await draw(page);
    await expect(page.locator('#p0 .img-btn')).toHaveCount(1);

    await page.click('#p0 .img-btn');
    await expect(page.locator('.img-pick button')).toHaveText(['누적표', '1R', '2R']);
    await page.locator('.img-pick button').nth(2).click();
    await expect.poll(() => page.locator('.img-view img').evaluate((i) => i.naturalHeight > i.naturalWidth)).toBe(true);

    const [file] = await Promise.all([page.waitForEvent('download'), page.click('.img-acts [data-a="one"]')]);
    expect(file.suggestedFilename()).toMatch(/^anchigi-\d{4}-\d\d-\d\d-2R\.png$/);
    await page.click('.img-acts [data-a="all"]');
    expect(await page.evaluate(() => window.sharedFiles.length)).toBe(3);

    // 뒤로가기는 페이지를 떠나지 않고 창만 닫는다
    await page.goBack();
    await expect(page.locator('.img-dlg')).toHaveCount(0);
    await expect(page.locator('.action-bar')).toBeVisible();
    expect(errors, errors.map(String).join('\n')).toEqual([]);
});
