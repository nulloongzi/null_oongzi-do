// tests/smoke/app.spec.js — 헤드리스 스모크: "한 바퀴 싹 돌리기" (방법론 웹 티어 3).
//
// 검증 정책:
//  · 페이지 에러(uncaught) 0 — 단, 외부 SDK(kakao/firebase CDN) 가용성에 좌우되는
//    에러는 허용목록으로 제외해 결정성 확보. 우리 코드의 오타/미정의 참조 회귀는 잡힘.
//  · 패리티 DOM: 검색·조건 칸(#filterFields)·탭·언어토글 등 핵심 UI 존재.
//  · 인터랙션: 필터시트 열기, KO↔EN 토글이 실제 DOM 텍스트를 바꾸는지.
'use strict';
/* global window, document, Image -- addInitScript·page.evaluate 콜백은 브라우저 컨텍스트에서 실행됨 */

const { test, expect } = require('@playwright/test');

// 문구 맨 앞 🍚 는 화면에서 로고 아이콘으로 바뀐다(js/i18n.js setBowlText) — 글자 비교는 그 뒤만
const noBowl = (s) => String(s).replace(/^🍚\s*/, '');

// 외부 SDK 부재/차단에서 비롯되는 에러만 허용 (우리 코드 회귀는 통과 불가)
const EXTERNAL_ERROR = /kakao|firebase|gstatic|html2canvas|qrcode|Failed to fetch|NetworkError|ERR_/i;

function collectPageErrors(page, sink) {
    page.on('pageerror', (err) => {
        if (!EXTERNAL_ERROR.test(String(err && err.message))) sink.push(err);
    });
}

test('로드: 타이틀 + 앱 자체 페이지 에러 0', async ({ page }) => {
    const errors = [];
    collectPageErrors(page, errors);
    await page.goto('/');
    // i18n이 로케일에 따라 타이틀을 KO/EN으로 바꿈 → 언어 무관 부분으로 검증
    await expect(page).toHaveTitle(/Nulloongzi-do/i);
    await page.waitForTimeout(1500); // 지연 초기화 에러 수집 여유
    expect(errors, errors.map(String).join('\n')).toEqual([]);
});

test('계측: 로컬·자동화 브라우저에서는 애널리틱스를 켜지 않는다 (track 은 no-op)', async ({ page }) => {
    // CI 스모크가 실제 GA 에 신규 사용자로 잡혀 first_visit·배너 지표를 부풀렸다(2026-09).
    await page.goto('/');
    await expect(page).toHaveTitle(/Nulloongzi-do/i);
    const state = await page.evaluate(() => ({
        analytics: !!window.firebaseAnalytics,
        trackIsFn: typeof window.track === 'function',
        propsIsFn: typeof window.setTrackUserProps === 'function'
    }));
    expect(state).toEqual({ analytics: false, trackIsFn: true, propsIsFn: true });
    // 꺼져 있어도 호출은 안전해야 한다
    await page.evaluate(() => { window.track('filter_apply', { scope: 'club' }); window.setTrackUserProps({ ui_lang: 'en' }); });
});

test('패리티 DOM: 핵심 UI 요소 존재', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#map')).toBeAttached();
    await expect(page.locator('#topSearchInput')).toBeAttached();
    await expect(page.locator('#filterFields')).toBeAttached();
    await expect(page.locator('#tabClubs')).toBeVisible();
    await expect(page.locator('#tabPickup')).toBeVisible();
    await expect(page.locator('#langToggle')).toBeHidden(); // 돋보기 안
    await page.locator('#tbSearch').click();
    await expect(page.locator('#langToggle')).toBeVisible();
    await expect(page.locator('#filterBtnIcon')).toBeVisible();
});

// 위쪽 한 줄(top-bar.js): 고객센터 · 사용설명서 · 탭 · 자리 · 검색
test('위쪽 한 줄: 순서대로 안 겹치고, 창은 하나씩 펴지고 닫힌다', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/');
    const boxes = await page.evaluate(() => ['#tbHelp', '#tbGuide', '.tab-bar', '#tbRoom', '#tbSearch'].map((s) => {
        const r = document.querySelector(s).getBoundingClientRect();
        return [r.left, r.right, r.bottom];
    }));
    boxes.forEach((b, i) => {
        expect(b[2]).toBeLessThanOrEqual(52);
        if (i) expect(b[0]).toBeGreaterThanOrEqual(boxes[i - 1][1]);
    });
    for (const id of ['tbHelp', 'tbGuide', 'tbRoom', 'tbSearch']) {
        await expect(page.locator('#' + id)).toHaveAttribute('aria-label', /\S/);
    }

    const panels = { tbHelp: '#helpPanel', tbGuide: '#guidePanel', tbSearch: '#searchPanel' };
    for (const id of Object.keys(panels)) {
        await page.locator('#' + id).click();
        await expect(page.locator(panels[id])).toBeVisible();
        await expect(page.locator('#' + id)).toHaveAttribute('aria-expanded', 'true');
        await expect(page.locator('.tb-icon[aria-expanded="true"]')).toHaveCount(1);
        for (const other of Object.values(panels)) {
            if (other !== panels[id]) await expect(page.locator(other)).toBeHidden();
        }
    }
    // 폰 뒤로가기 · Esc · 바깥 누르기 · 같은 아이콘
    await page.goBack();
    await expect(page.locator('#searchPanel')).toBeHidden();
    await page.locator('#tbHelp').click();
    await expect(page.locator('#helpPanel')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#helpPanel')).toBeHidden();
    await page.locator('#tbGuide').click();
    await expect(page.locator('#guidePanel')).toBeVisible();
    await page.mouse.click(160, 620);
    await expect(page.locator('#guidePanel')).toBeHidden();
    await page.locator('#tbSearch').click();
    await expect(page.locator('#searchPanel')).toBeVisible();
    await page.locator('#tbSearch').click();
    await expect(page.locator('#searchPanel')).toBeHidden();
});

test('사용설명서: 사용법 16편 표지가 있고 릴스로 간다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tbGuide').click();
    const books = page.locator('.gd-book');
    await expect(books).toHaveCount(16);
    const list = await books.evaluateAll((as) => as.map((a) => ({ href: a.href, target: a.target, rel: a.rel, name: a.textContent.trim() })));
    list.forEach((b) => {
        expect(b.href).toMatch(/^https:\/\/www\.instagram\.com\/reel\/[\w-]{11}\/$/);
        expect([b.target, b.rel]).toEqual(['_blank', 'noopener']);
        expect(b.name).not.toBe('');
    });
    expect(new Set(list.map((b) => b.href)).size).toBe(16);
    await expect.poll(() => books.locator('img').evaluateAll((im) => im.every((i) => i.complete && i.naturalWidth > 0))).toBe(true);
    await expect(page.locator('#instaLink')).toHaveAttribute('href', 'https://www.instagram.com/null_oongzi_do/');
});

test('고객센터 창: 보낸 글이 없으면 서버를 안 부르고, 있으면 답글을 보여 준다', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.__calls = 0;
        window.supportReceipts.mayHave = () => false;
        window.supportReceipts.fetchMine = () => {
            window.__calls++;
            return Promise.resolve([{ id: 'a', status: 'resolved', kind: 'report', target_name: '스모크팀', reply: '<b>고쳤어요</b>' }, { id: 'b', status: 'open', kind: 'inquiry', detail: '등록이 안 돼요' }]);
        };
    });
    await page.locator('#tbHelp').click();
    await expect(page.locator('#helpMsg')).toBeVisible();
    expect(await page.evaluate(() => window.__calls)).toBe(0);
    await page.locator('#tbHelp').click();
    await expect(page.locator('#helpPanel')).toBeHidden();
    await page.evaluate(() => { window.supportReceipts.mayHave = () => true; });
    await page.locator('#tbHelp').click();
    await expect(page.locator('#helpList li')).toHaveCount(2);
    await expect(page.locator('.hp-reply')).toHaveText('<b>고쳤어요</b>');
    await page.locator('#helpInquiry').click();
    await expect(page.locator('#helpPanel')).toBeHidden();
    await expect(page.locator('#reportModalOverlay')).toBeVisible();
});

test('검색 창: 검색어를 남기고 닫으면 돋보기에 점이 찍힌다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tbSearch').click();
    await expect(page.locator('#topSearchInput')).toBeFocused();
    await page.locator('#topSearchInput').fill('성남');
    await page.keyboard.press('Enter');
    await expect(page.locator('#searchPanel')).toBeHidden();
    await expect(page.locator('#searchDot')).toBeVisible();
    await page.locator('#tbSearch').click();
    await page.locator('#topSearchInput').fill('');
    await expect(page.locator('#searchDot')).toBeHidden();
});

test('인터랙션: 조건은 검색 창 안에서 펼치고, 고르는 즉시 결과 수가 바뀐다', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tbSearch').click();
    await expect(page.locator('#filterFields')).toBeHidden();
    await page.locator('#filterBtnIcon').click();
    await expect(page.locator('#filterFields')).toBeVisible();
    const chip = page.locator('#regionChips .chip').first();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.activeFilters.region)).toEqual(['서울']);
    await page.locator('#filterFoot .btn-reset').click();
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#filterShow').click();
    await expect(page.locator('#searchPanel')).toBeHidden();
});

test('인터랙션: 도시락에서 빼면 묻지 않고, 되돌릴 수 있다', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.setLocalCustomTeams({ custom_1: { id: 'custom_1', name: '우리 동네 모임', isCustom: true, schedule: [] } });
        window.setLocalBookmarks(['custom_1', null, null, null, null]);
    });
    await page.locator('#fabLunchbox').click();
    await page.locator('#lbEditBtn').click();
    await page.locator('#lunchboxGrid .lb-del-btn').first().click();
    await expect(page.locator('.nz-dialog-overlay')).toHaveCount(0);
    await expect(page.locator('#lunchboxGrid .lb-del-btn')).toHaveCount(0);
    await page.locator('#lbEditBtn').click(); // 편집을 끝낸 뒤에 되돌려도 저장까지 돌아온다
    await page.locator('.nz-toast-action').click();
    await expect(page.locator('#lunchboxGrid')).toContainText('우리 동네 모임');
    expect(await page.evaluate(() => window.getLocalBookmarks()[0])).toBe('custom_1');
    await page.evaluate(() => { window.closeLunchbox(); });
    await expect(page.locator('#lunchboxOverlay')).toBeHidden(); // 버튼으로 들어간 뒤 사라진다
});

// 카카오/네이버는 리다이렉트 로그인 → 복귀 후 토큰 교환 구간이 비어 보이면 안 된다.
// 외부 SDK를 차단해 결정적으로 만들고, 토큰 교환은 끝나지 않는 Promise로 흉내낸다.
async function stubSlowTokenExchange(page) {
    await page.route('**', (route) => {
        const url = route.request().url();
        return url.startsWith('http://localhost:4173') ? route.continue() : route.abort();
    });
    await page.addInitScript(() => {
        window.firebaseCallable = function () {
            return function () { return new Promise(function () {}); };
        };
    });
}

test('소셜 로그인 복귀(?code=&state=): 로그인 중 안내가 뜬다', async ({ page }) => {
    await stubSlowTokenExchange(page);
    await page.goto('/?code=dummy&state=kakao_dummy');
    await expect(page.locator('#authLoadingOverlay')).toBeVisible();
    await expect(page.locator('#authLoadingTitle')).not.toBeEmpty();
    // 제공자별 반투명 효과 테마가 state 접두사로 결정되는지
    await expect(page.locator('html')).toHaveClass(/auth-theme-kakao/);
});

test('일반 방문에는 로그인 안내가 뜨지 않는다', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#authLoadingOverlay')).toBeHidden();
});

test('소셜 로그인 취소(?error=): 안내를 내리고 URL을 정리한다', async ({ page }) => {
    await stubSlowTokenExchange(page);
    await page.goto('/?error=access_denied&state=naver_dummy');
    await expect(page.locator('#authLoadingOverlay')).toBeHidden();
    await expect.poll(() => page.url()).not.toContain('error=');
});

test('인터랙션: KO↔EN 언어 토글이 DOM 텍스트를 바꿈', async ({ page }) => {
    await page.goto('/');
    const tab = page.locator('#tabClubs');
    const before = (await tab.textContent()).trim();
    await page.locator('#tbSearch').click();
    await page.locator('#langToggle').click();
    await expect(tab).not.toHaveText(before, { timeout: 3000 });
    // 원복 (localStorage 저장 동작 확인 겸)
    await page.locator('#langToggle').click();
    await expect(tab).toHaveText(before, { timeout: 3000 });
});

// 픽업 탭 크롬 스왑 — 목록이 하단 46vh를 차지하므로 그 위에 뜨던 FAB을 정리한다.
// 도시락(🍱)·네임카드(🍚)는 로그인 기능이고 픽업은 무로그인 발견 wedge라 숨긴다.
// 등록 FAB은 동호회(팀등록) ↔ 픽업(픽업등록) 으로 같은 자리를 물려받는다.
test('픽업 탭: 로그인 전용 FAB 숨김 + 등록 FAB 스왑', async ({ page }) => {
    await page.goto('/');

    // 동호회(기본) 상태
    await expect(page.locator('#fabLunchbox')).toBeVisible();
    await expect(page.locator('#fabProfile')).toBeVisible();
    await expect(page.locator('#fabClubRegister')).toBeVisible();
    await expect(page.locator('#fabPickupCreate')).toBeHidden();
    await expect(page.locator('#fabAnchigi')).toBeHidden();

    await page.locator('#tabPickup').click();

    // 픽업 상태: 로그인 FAB 사라지고 등록 FAB이 바뀐다
    await expect(page.locator('#fabLunchbox')).toBeHidden();
    await expect(page.locator('#fabProfile')).toBeHidden();
    await expect(page.locator('#fabClubRegister')).toBeHidden();
    await expect(page.locator('#fabPickupCreate')).toBeVisible();
    // 안치기 입구(🏐)는 픽업 탭 왼쪽에 — 앱과 같다
    await expect(page.locator('#fabAnchigi')).toBeVisible();
    // 지도 조작인 내 위치는 남고, 목록 패널이 뜬다
    await expect(page.locator('#pickupListPanel')).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/pickup-mode/);

    // 동호회로 돌아오면 원상복구 (스왑이 단방향이면 여기서 깨진다)
    await page.locator('#tabClubs').click();
    await expect(page.locator('#fabLunchbox')).toBeVisible();
    await expect(page.locator('#fabProfile')).toBeVisible();
    await expect(page.locator('#fabClubRegister')).toBeVisible();
    await expect(page.locator('#fabPickupCreate')).toBeHidden();
    await expect(page.locator('#fabAnchigi')).toBeHidden();
    await expect(page.locator('body')).not.toHaveClass(/pickup-mode/);
});

// 헤더 과밀 회귀 방지: 필터 3종은 한 줄(.pl-filters), 등록 버튼은 헤더에 없어야 한다.
test('픽업 목록 헤더: 필터 한 줄 + 등록 버튼은 헤더 밖', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tabPickup').click();

    const filters = page.locator('.pl-filters');
    await expect(filters).toBeVisible();
    await expect(filters.locator('#pkRegionFilter')).toBeVisible();
    await expect(filters.locator('#pkLevelFilter')).toBeVisible();
    await expect(filters.locator('#pkEnFilter')).toBeVisible();

    // 등록은 FAB으로 빠졌으므로 헤더 안에 버튼이 남아 있으면 안 된다
    await expect(page.locator('.pl-header .pl-host-btn')).toHaveCount(0);
});

// 상세는 별도 시트가 아니라 목록 패널의 모드(.detail)여야 한다 — 크기·모서리가 다른
// 두 장(목록 46vh + 상세 시트 82vh)이 겹쳐 보이던 회귀 방지.
test('픽업 상세: 목록 패널이 그대로 정보창이 된다 (별도 시트 없음)', async ({ page }) => {
    await page.goto('/');
    await page.locator('#tabPickup').click();
    const panel = page.locator('#pickupListPanel');
    await expect(panel).toBeVisible();
    await expect(page.locator('#pickupSheet')).toHaveCount(0); // 옛 상세 시트는 없어야 한다

    // 네트워크 데이터에 기대지 않도록 메모리 캐시에 가짜 스팟을 넣고 바로 연다
    await page.evaluate(() => {
        window.pickupGames.push({
            id: 'smoke-spot', title: '스모크 크루', sport: '6s', level: 'any',
            region: '서울', address: '서울 광진구', insta: 'smoke_crew'
        });
        window.openPickupDetail('smoke-spot');
    });

    // 상세 모드: 같은 패널이 커지고 목록 헤더 대신 뒤로가기 + 상세 내용
    await expect(panel).toHaveClass(/detail/);
    await expect(page.locator('body')).toHaveClass(/pickup-detail/);
    await expect(page.locator('#plBackBtn')).toBeVisible();
    await expect(page.locator('#pickupSheetContent .ps-title')).toHaveText('스모크 크루');
    await expect(panel.locator('.pl-header')).toBeHidden();
    await expect(page.locator('.fab-group')).toBeHidden(); // 72vh 위로 못 올리므로 숨김

    // 뒤로가기: 목록 모드 복귀
    await page.locator('#plBackBtn').click();
    await expect(panel).not.toHaveClass(/detail/);
    await expect(panel.locator('.pl-header')).toBeVisible();
    await expect(page.locator('#pickupSheetContent')).toBeHidden();
    await expect(page.locator('.fab-group')).toBeVisible();
});

// guidelines.html 이 '7일 내 확인'과 '6개월 점검'을 약속했는데 화면에 창구·표시가 없으면
// 문서만 있는 약속이 된다. 상세에 신고 링크와 최종 확인일이 실제로 뜨는지 지킨다.
test('데이터 신뢰도: 상세에 최종 확인일 + 신고 버튼', async ({ page }) => {
    await page.goto('/');

    // 정책 3종이 고객센터 창에서 도달 가능한지 (그전엔 직접 URL로만 열렸다)
    await page.locator('#tbHelp').click();
    const policy = page.locator('#helpPanel .hp-policy');
    await expect(policy).toBeVisible();
    await expect(policy.locator('a[href="terms.html"]')).toBeVisible();
    await expect(policy.locator('a[href="guidelines.html"]')).toBeVisible();
    await expect(policy.locator('a[href="privacy.html"]')).toBeVisible();

    // 상세 신뢰도 블록: 오래된 항목이면 '확인 필요'가 함께 뜬다
    const trust = await page.evaluate(() => {
        const host = document.getElementById('clubDataTrust');
        const old = new Date();
        old.setFullYear(old.getFullYear() - 2);
        window.renderDataTrust(host, {
            id: 'smoke-club', name: '스모크 클럽',
            metadata: { updated_at: old }
        }, 'club');
        return {
            line: host.querySelector('.dt-line').textContent,
            stale: !!host.querySelector('.dt-line.dt-stale'),
            // 링크가 아니라 버튼이어야 한다 — 메일앱으로 이탈하지 않고 인앱 접수
            isButton: host.querySelector('.dt-report').tagName
        };
    });
    expect(trust.stale).toBe(true);      // 2년 전 = 6개월 기준 초과
    expect(trust.isButton).toBe('BUTTON');
    // 문구는 KO/EN 로케일에 따라 달라지므로 언어 무관한 부분으로 검증한다
    expect(trust.line).toContain('⚠️');
    expect(trust.line).toMatch(/\d{4}\.\d{1,2}\.\d{1,2}/);
});

// 신고는 mailto가 아니라 인앱 모달이어야 한다(모바일 메일앱 전환 = 이탈).
// 사유 없이 제출하면 막히는지까지 — 사유 enum 은 firestore.rules 가 강제하므로
// 클라이언트가 빈 값을 올려보내면 규칙에서 조용히 거부된다.
test('신고: 인앱 모달이 열리고 사유 없이 보내면 막는다', async ({ page }) => {
    await page.goto('/');

    await page.evaluate(() => {
        window.renderDataTrust(
            document.getElementById('clubDataTrust'),
            { id: 'smoke-club', name: '스모크 클럽', metadata: { updated_at: new Date() } },
            'club'
        );
        document.querySelector('#clubDataTrust .dt-report').click();
    });

    const overlay = page.locator('#reportModalOverlay');
    await expect(overlay).toBeVisible();
    await expect(page.locator('#reportTarget')).toHaveText('스모크 클럽'); // 대상이 프리필돼야 확인이 빠르다

    // 사유 미선택 제출 → 에러 안내, 모달 유지
    await page.locator('#reportSubmitBtn').click();
    await expect(page.locator('#reportError')).toBeVisible();
    await expect(overlay).toBeVisible();

    // 사유 선택하면 에러가 사라진다
    await page.locator('#reportReasonChips .rp-reason-chip[data-val="wrong_info"]').click();
    await expect(page.locator('#reportError')).toBeHidden();

    await page.locator('.report-modal .reg-modal-close').click();
    await expect(overlay).toBeHidden();
});

// 포장하기 — html2canvas(DOM 복제 + transform:scale) 경로를 canvas 직접 렌더로 갈아탔다.
// 회귀 지점 셋: 규격이 정확한가, 화면과 같은 도시락 그리드를 쓰는가,
// 빈 칸에 입력 유도 문구("담아주세요")가 새어 나가지 않는가.
test('포장하기: 네임카드·식단표 두 장이 9:16 으로 렌더된다', async ({ page }) => {
    await page.goto('/');

    const out = await page.evaluate(async () => {
        window.currentProfileData = {
            full_nickname: '현미밥-a3z', nickname: '현미밥',
            created_at: new Date('2026-01-19'),
            bookmarks: ['t0', null, 't2', null, null]
        };
        const clubs = {
            t0: { id: 't0', name: 'GVT 배구클럽', schedule: '화 19:00-21:00' },
            t2: { id: 't2', name: '월요 리시브반', schedule: '월 20:00-22:00' }
        };
        window.findClub = (id) => clubs[id] || null;

        const d = window.buildMyCardData();
        const sizeOf = (url) => new Promise((res) => {
            const i = new Image();
            i.onload = () => res([i.naturalWidth, i.naturalHeight]);
            i.src = url;
        });
        const card = await sizeOf(await window.renderMyCard(d, 'card'));
        const diet = await sizeOf(await window.renderMyCard(d, 'diet'));
        return { card, diet, slots: d.slots, events: d.events.length, bg: d.bgColor, dex: d.dex.count, no: d.dex.mine.no };
    });

    expect(out.card).toEqual([1080, 1920]);             // 9:16 — 둘 다 스토리 규격
    expect(out.diet).toEqual([1080, 1920]);
    expect(out.dex).toBe(1);                            // 밥친구 없이 나 혼자 = 혼밥
    expect(out.no).toBe(1);                             // 현미밥 = 밥도감 No.01
    // 슬롯 순서는 화면 UI와 같다: 0=밥 1=국 2~4=반찬
    expect(out.slots[0]).toBe('GVT 배구클럽');
    expect(out.slots[2]).toBe('월요 리시브반');
    expect(out.slots[1]).toBeNull();
    expect(out.events).toBe(2);                          // 두 팀의 일정이 잡힌다
    expect(out.bg).toBe('#FFF9C4');                      // 화면 네임카드와 같은 밥 색
});

test('포장하기: 빈 칸 라벨에 입력 유도 문구가 없다', async ({ page }) => {
    await page.goto('/');
    const labels = await page.evaluate(() =>
        ['mc_rice', 'mc_soup', 'mc_side1', 'mc_side2', 'mc_side3'].map((k) => window.t(k))
    );
    // 화면 UI 의 "밥을 담아주세요🍚" 같은 명령형은 공유물에 나가면 안 된다.
    for (const l of labels) {
        expect(l).not.toContain('담아');
        expect(l).not.toMatch(/Add /);
    }
    // 도시락통다움을 주는 키워드·이모지는 남아 있어야 한다
    expect(labels.join(' ')).toMatch(/🍚/);
    expect(labels.join(' ')).toMatch(/🥘/);
});

// html2canvas 를 완전히 걷어냈다. 다시 스며들면 DOM 복제 경로가 부활한 것이다.
test('포장하기: html2canvas 의존이 없다', async ({ page }) => {
    await page.goto('/');
    const has = await page.evaluate(() => typeof window.html2canvas !== 'undefined');
    expect(has).toBe(false);
});

// 밥친구(1단계): 🍚 팝업 두 장 + 도트 + 버블 배지. Firebase 없이 상태를 직접 넣어 화면 배선만 본다.
test('밥친구: 로그인 전엔 한 장, 로그인하면 두 장 + 받은 신청 신호', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => window.toggleProfileCard());
    // 도트가 숨은(로그아웃) 팝업도 세로 가운데 — auto 마진 가운데 정렬 회귀
    {
        const box = await page.locator('#pcPager').boundingBox();
        const vh = page.viewportSize().height;
        expect(Math.abs(box.y + box.height / 2 - vh / 2)).toBeLessThan(60);
    }
    await expect(page.locator('#pcDots')).toBeHidden();
    await expect(page.locator('#friendsCard')).toBeHidden();
    await page.evaluate(() => window.toggleProfileCard());

    await page.evaluate(() => {
        const s = window.friendState;
        s.uid = 'me'; s.loaded = true;
        s.profiles = { b: { name: '보리밥-k2', color: '#FFF59D' }, c: { name: '팥밥-q7', color: '#F8BBD0' } };
        s.incoming = [{ id: 'b_me', other: 'b', doc: { status: 'pending' } }];
        s.friends = [{ id: 'c_me', other: 'c', doc: { status: 'accepted' } }];
        window.localStorage.removeItem('nurungji_seen_friend_req');
        window.renderFriendsPage();
        window.toggleProfileCard();
    });

    // 버블 배지 = 받은 신청 수
    await expect(page.locator('#fabProfile .fab-badge')).toHaveText('1');
    // 도트 두 개, 첫 장이 켜짐, 둘째 점은 새 소식으로 빛남
    const dots = page.locator('#pcDots .pc-dot');
    await expect(page.locator('#pcDots')).toBeVisible();
    await expect(dots.nth(0)).toHaveClass(/on/);
    await expect(dots.nth(1)).toHaveClass(/sig/);

    // 둘째 장으로 넘기면 신청·친구가 보이고 신호는 꺼진다
    await dots.nth(1).click();
    await expect(page.locator('#friendsCard .fr-req')).toContainText('보리밥-k2');
    await expect(page.locator('#friendsCard .fr-row')).toContainText('팥밥-q7');
    await expect(dots.nth(1)).toHaveClass(/on/);
    await expect(dots.nth(1)).not.toHaveClass(/sig/);

    // 추가 화면: 형식 밖 코드는 바로 안내
    await page.locator('#friendsCard .fr-add-top').click();
    await page.locator('#frCodeInput').fill('abc');
    await page.locator('#friendsCard .fr-form button[type="submit"]').click();
    await expect(page.locator('#frLookupResult')).toContainText(/6자리|6 letters/);

    // 다시 열면 첫 장부터
    await page.evaluate(() => { window.toggleProfileCard(); window.toggleProfileCard(); });
    await expect(dots.nth(0)).toHaveClass(/on/);
});

// 공유 카드: 실제 폰트로 측정해도(단위 테스트는 mock 측정) 아주 긴 내용이 QR 스텁을 덮지 않는다.
// 칩이 줄 예산 밖에 있어서 태그가 많으면 넘치던 적이 있다 — 앱 테스트가 먼저 잡았다.
test('공유 카드: 긴 내용도 QR 스텁을 덮지 않는다 (두 규격, 실측)', async ({ page }) => {
    await page.goto('/');
    const out = await page.evaluate(async () => {
        await document.fonts.ready;
        const long = {
            title: '가'.repeat(120), url: 'https://do.nulloongzi.com/?spot=x',
            tags: Array.from({ length: 12 }, (_, i) => ({ t: '태그' + i + ' 가나다라마바사' })),
            thisWeek: '나'.repeat(300), schedule: '다'.repeat(300), fee: '라'.repeat(300),
            venue: '마'.repeat(100), address: '서울 송파구 ' + '바'.repeat(200)
        };
        return ['story', 'feed'].map((f) => {
            const L = window.spotCardLayout(long, f);
            return { f, cardBottom: L.card.y + L.card.h, limit: L.stubTop - window.SHARE_CARD.GAP };
        });
    });
    for (const r of out) expect(r.cardBottom, r.f).toBeLessThanOrEqual(r.limit + 0.01);
});

// 포장하기: 미리보기 위 카드 칩(앱 share_image_screen 과 같은 두 칸). 기본은 네임카드,
// 식단표 칩을 누르면 그 자리에서 다시 그린다. 둘 다 9:16.
test('포장하기: 카드 칩으로 네임카드 ↔ 식단표를 바꾼다', async ({ page }) => {
    await page.goto('/');
    let dialogs = 0;
    page.on('dialog', (d) => { dialogs++; d.dismiss(); });
    await page.evaluate(() => {
        window.currentProfileData = { full_nickname: '현미밥-a3z', nickname: '현미밥', bookmarks: [null, null, null, null, null] };
        window.findClub = () => null;
        window.showShareOptions();
    });
    const shape = page.locator('#previewShape');
    await expect(shape).toBeVisible();
    await expect(shape.locator('[data-shape="card"]')).toHaveClass(/selected/);
    const src = () => page.evaluate(() => { const i = document.querySelector('#previewImgBox img'); return i ? i.src.length : 0; });
    const size = () => page.evaluate(() => new Promise((res) => {
        const i = document.querySelector('#previewImgBox img');
        const done = () => res([i.naturalWidth, i.naturalHeight]);
        if (i.complete && i.naturalWidth) done(); else i.onload = done;
    }));
    await expect(page.locator('#previewImgBox img')).toHaveCount(1);
    expect(await size()).toEqual([1080, 1920]);
    const before = await src();

    await shape.locator('[data-shape="diet"]').click();
    await expect(shape.locator('[data-shape="diet"]')).toHaveClass(/selected/);
    await expect(shape.locator('[data-shape="card"]')).not.toHaveClass(/selected/);
    await expect.poll(src).not.toBe(before);             // 다른 그림으로 다시 그렸다
    expect(await size()).toEqual([1080, 1920]);
    expect(dialogs).toBe(0);                             // confirm 창이 뜨지 않는다
    await expect(page.locator('#previewFriends')).toHaveCount(0);   // '밥친구 포함' 스위치는 없어졌다

    // 닫으면 칩도 숨는다 — 팀·픽업 카드 미리보기에는 형태 선택이 없다
    await page.evaluate(() => window.closePreview());
    await expect(shape).toBeHidden();
});

// 밥친구 2단계: 첫 친구 때 '보일 팀' 확인 → 친구 상세에서 식단표 겹쳐 보기 → 도시락 눈 스위치.
// Firebase 없이 상태·친구 사본을 직접 넣어 화면 배선만 본다(숨긴 팀이 사본에 안 들어가는 건 단위 테스트).
test('밥친구 2단계: 보일 팀 확인 · 겹쳐 보기 · 눈 스위치', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.currentProfileData = {
            full_nickname: '현미밥-a3k', nickname: '현미밥', created_at: new Date('2026-07-01'),
            bookmarks: ['t1', 'custom_1', null, null, null],
            customTeams: { custom_1: { id: 'custom_1', name: '회사팀', schedule: '수 19:00-21:00', isCustom: true } }
        };
        const clubs = { t1: { id: 't1', name: '잠실 배구회', schedule: '토 19:00-22:00' }, t2: { id: 't2', name: '송파 토요 픽업', schedule: '토 14:00-17:00' } };
        const orig = window.findClub;
        window.findClub = (id) => clubs[id] || (window.currentProfileData.customTeams[id]) || (orig && orig(id));
        window.confirmFriendShare = (hidden) => { window._confirmed = hidden; window.currentProfileData.friend_share_ok = true; window.currentProfileData.friend_hidden = hidden; return Promise.resolve(); };
        window.setFriendHidden = (id, h) => { window._hid = [id, h]; return Promise.resolve(); };
        window.loadFriendLunchbox = () => Promise.resolve({ status: 'ok', updatedMs: 1, teams: [{ id: 't2', name: '송파 토요 픽업', schedule: '토 14:00-17:00', slot: 0 }] });
        const s = window.friendState;
        s.uid = 'me'; s.loaded = true;
        s.profiles = { c: { name: '팥밥-q7', color: '#F8BBD0' } };
        s.friends = [{ id: 'c_me', other: 'c', doc: { status: 'accepted' } }];
        window.updateProfileUI(true);
        window.renderFriendsPage();
        window.toggleProfileCard();
    });
    await page.locator('#pcDots .pc-dot').nth(1).click();

    // 확인 카드: 도시락 팀이 체크된 채로. 회사팀을 끄고 확인 → 숨긴 목록으로 넘어간다
    const confirm = page.locator('#friendsCard .fr-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm.locator('input[type=checkbox]')).toHaveCount(2);
    await confirm.locator('label', { hasText: '회사팀' }).locator('input').uncheck();
    await confirm.locator('button').click();
    await expect.poll(() => page.evaluate(() => window._confirmed)).toEqual(['custom_1']);
    await expect(page.locator('#friendsCard .fr-confirm')).toHaveCount(0);
    await expect(page.locator('#friendsCard .fr-vis')).toBeVisible();

    // 친구 상세: 친구 도시락 칩 + 겹쳐 보기(친구 칸 채움 · 내 칸 점선)
    await page.locator('#friendsCard .fr-row', { hasText: '팥밥-q7' }).click();
    await expect(page.locator('#friendsCard .fr-chip')).toContainText('송파 토요 픽업');
    await expect(page.locator('#friendsCard .fr-tt-blk.fr')).toHaveCount(1);
    await expect(page.locator('#friendsCard .fr-tt-blk.me')).toHaveCount(2);   // 토 잠실 + 수 회사팀

    // 도시락 편집: 채운 칸마다 눈 스위치
    await page.evaluate(() => { window.toggleProfileCard(); window.openLunchbox(); window.toggleEditMode(); });
    const eyes = page.locator('#lunchboxGrid .lb-eye');
    await expect(eyes).toHaveCount(2);
    await eyes.first().click();
    await expect.poll(() => page.evaluate(() => window._hid)).toEqual(['t1', true]);
});

test('밥친구 3단계: 합석 줄 · 합석 단계 · 🍚 버블', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.currentProfileData = {
            full_nickname: '현미밥-a3k', nickname: '현미밥', created_at: new Date('2026-07-01'),
            bookmarks: ['t1', 't3', 't4', null, null], customTeams: {},
            friend_share_ok: true, friend_hidden: ['t4']
        };
        const clubs = {
            t1: { id: 't1', name: '잠실 배구회', schedule: '토 19:00-22:00' },
            t3: { id: 't3', name: '강동 화요반', schedule: '화 20:00-22:00' },
            t4: { id: 't4', name: '숨긴 팀', schedule: '목 20:00-22:00' },
            t5: { id: 't5', name: '다른 팀', schedule: '토 19:00-22:00' }
        };
        const orig = window.findClub;
        window.findClub = (id) => clubs[id] || (orig && orig(id));
        const lb = {
            c: { status: 'ok', updatedMs: 1, teams: ['t1', 't3', 't4'].map((id, i) => ({ id, name: clubs[id].name, schedule: clubs[id].schedule, slot: i })) },
            d: { status: 'ok', updatedMs: 1, teams: [{ id: 't5', name: '다른 팀', schedule: clubs.t5.schedule, slot: 0 }] }
        };
        window.peekFriendLunchbox = (o) => lb[o];
        window.loadFriendLunchbox = (o) => Promise.resolve(lb[o]);
        const s = window.friendState;
        s.uid = 'me'; s.loaded = true;
        s.profiles = { c: { name: '팥밥-q7', color: '#F8BBD0' }, d: { name: '흑미밥-z9', color: '#FFF176' } };
        s.friends = [
            { id: 'd_me', other: 'd', doc: { status: 'accepted' } },
            { id: 'c_me', other: 'c', doc: { status: 'accepted' } }
        ];
        window.updateProfileUI(true);
        window.renderFriendsPage();
    });

    // 🍚 버블: 처음 합석하게 된 친구(같은 팀 2개 → 한 그릇)가 있으면 단계 색 테두리 + 둘째 도트 신호.
    // 숨긴 목요일 팀은 세지 않는다. 움직이는 효과(김)는 없다.
    const fab = page.locator('#fabProfile');
    await expect(fab).toHaveClass(/fab-warm/);
    await expect(fab).toHaveClass(/warm-2/);
    await expect(fab.locator('.fab-steam, i')).toHaveCount(0);

    await page.evaluate(() => window.toggleProfileCard());
    await expect(page.locator('#pcDots .pc-dot').nth(1)).toHaveClass(/sig/);
    await page.locator('#pcDots .pc-dot').nth(1).click();
    // 밥친구 장을 봤으면 알림은 꺼진다 — 같은 친구로는 다시 뜨지 않는다(처음 한 번만)
    await expect(fab).not.toHaveClass(/fab-warm/);
    await page.evaluate(() => window.renderFriendsPage());
    await expect(fab).not.toHaveClass(/fab-warm/);
    // 이번 주 합석 줄에는 합석하는 친구만, 목록은 합석 많은 순
    const strip = page.locator('#friendsCard .fr-meal-strip .fr-meal');
    await expect(strip).toHaveCount(1);
    await expect(strip.first()).toContainText('팥밥-q7');
    // 같은 팀 2개(잠실·강동) → 한 그릇: 밥그릇이 2/3 차오른 아바타
    const mark = strip.first().locator('.fr-av.warm-2 .fr-av-mark');
    await expect(mark).toHaveCount(1);
    // 단색 로고가 아래부터 2/3(67%) 단계 색으로 차오른다
    expect(await mark.evaluate((e) => e.style.background)).toContain('67%');
    // 효과 없이 단계 색 테두리만
    await expect(strip.first().locator('.fr-steam, .fr-crumb')).toHaveCount(0);
    const anim = await strip.first().locator('.fr-av').evaluate((e) => window.getComputedStyle(e).animationName);
    expect(anim).toBe('none');
    const golden = await page.evaluate(() => window.t('fr_warm_2'));
    await expect(page.locator('#friendsCard .fr-row').first()).toContainText(golden);

    // 상세: 겹쳐 보기 위에 합석 칸 두 개
    await page.locator('#friendsCard .fr-row', { hasText: '팥밥-q7' }).click();
    await expect(page.locator('#friendsCard .fr-tt-blk.gs')).toHaveCount(2);
    const tag = await page.evaluate(() => window.tf('fr_meal_tier', { tier: window.t('fr_warm_2'), n: 2 }));
    await expect(page.locator('#friendsCard .fr-warm-tag')).toHaveText(tag);

    // 전부 숨기기로 바꾸면 합석도 없다 (서로 공개한 팀끼리만)
    await page.evaluate(() => { window.currentProfileData.friend_hide_all = true; window.syncFriendsBadge(); });
    expect(await page.evaluate(() => window.friendMeal('c').n)).toBe(0);
    await expect(fab).not.toHaveClass(/fab-warm/);
});
// 밥친구 4단계: 포장하기 '밥친구 포함' 스위치. 합석 친구가 없으면 잠기고, 있으면 켜서 다시 그린다.
// 같은 상태로 친구 상세의 합석 목록(글)도 본다.
test('밥친구 4단계: 포장하기 밥도감 · 합석 목록', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.currentProfileData = {
            full_nickname: '현미밥-a3k', nickname: '현미밥', created_at: new Date('2026-07-01'),
            bookmarks: ['t1', 't3', null, null, null], customTeams: {}, friend_share_ok: true, friend_hidden: []
        };
        const clubs = {
            t1: { id: 't1', name: '잠실 배구회', schedule: '토 19:00-22:00' },
            t3: { id: 't3', name: '강동 화요반', schedule: '화 20:00-22:00' }
        };
        const orig = window.findClub;
        window.findClub = (id) => clubs[id] || (orig && orig(id));
        window._lb = {};
        window.peekFriendLunchbox = (o) => window._lb[o];
        window.loadFriendLunchbox = (o) => Promise.resolve(window._lb[o] || { status: 'none', teams: [] });
        const s = window.friendState;
        s.uid = 'me'; s.loaded = true;
        s.profiles = { c: { name: '팥밥-q7', color: '#F8BBD0' }, d: { name: '흑미밥-z9', color: '#FFF176' } };
        s.friends = [{ id: 'c_me', other: 'c', doc: { status: 'accepted' } }, { id: 'd_me', other: 'd', doc: { status: 'accepted' } }];
        window.updateProfileUI(true);
        window.renderFriendsPage();
        window.showShareOptions();
    });
    // 밥도감: 나(현미밥) + 밥친구 전체의 밥 종류. 도감 밖 이름(팥밥)은 세지 않는다.
    // 합석 여부·'식단표 전부 숨기기'와 상관없이 밥 종류만 나간다 — 친구 이름·팀·일정은 카드에 없다.
    await expect(page.locator('#previewImgBox img')).toHaveCount(1);
    const dex = await page.evaluate(async () => {
        const rices = await window.loadFriendRices();
        const d = window.buildMyCardData(rices);
        const l = window.myCardLayout(d, 'card');
        return {
            rices, count: d.dex.count, lv: d.dex.stage.lv, owned: Object.keys(d.dex.owned).sort(),
            dexBot: l.dex.y + l.dex.h, limit: l.stubTop - window.SHARE_CARD.GAP, bento: l.bento.h,
            idTop: l.identity.y, headBot: l.fmt.top + window.SHARE_CARD.HEADER_H
        };
    });
    expect(dex.rices).toEqual(['팥밥', '흑미밥']);
    expect(dex.count).toBe(2);
    expect(dex.lv).toBe(2);                                  // 밥상
    expect(dex.owned).toEqual(['현미밥', '흑미밥']);
    // 실제 폰트로 배치해도 밥도감이 스텁 위에 붙고 도시락통은 최소치 이상, 신원은 머리글 아래
    expect(dex.dexBot).toBeLessThanOrEqual(dex.limit + 0.01);
    expect(dex.bento).toBeGreaterThanOrEqual(280);
    expect(dex.idTop).toBeGreaterThanOrEqual(dex.headBot);
    await page.evaluate(() => window.closePreview());

    // 합석 친구(c)의 보일 팀 사본. 전부 숨긴 친구(d)는 합석 목록에도 없다.
    await page.evaluate(() => {
        window._lb.c = { status: 'ok', updatedMs: 1, teams: [{ id: 't1', name: '잠실 배구회', schedule: '토 19:00-22:00', slot: 0 }, { id: 't3', name: '강동 화요반', schedule: '화 20:00-22:00', slot: 1 }] };
        window._lb.d = { status: 'hidden', updatedMs: 1, teams: [] };
    });

    // 친구 상세: 겹쳐 보기 아래 합석 목록을 글로 (요일 → 시각 순)
    await page.evaluate(() => { window.toggleProfileCard(); window.renderFriendsPage(); });
    await page.locator('#pcDots .pc-dot').nth(1).click();
    await expect(page.locator('#friendsCard .fr-meal-hint')).toBeVisible();
    await page.locator('#friendsCard .fr-row', { hasText: '팥밥-q7' }).click();
    const sess = page.locator('#friendsCard .fr-sess');
    await expect(sess).toHaveCount(2);
    await expect(sess.nth(0).locator('b')).toHaveText(/20–22$/);   // 화
    await expect(sess.nth(0).locator('span')).toHaveText('강동 화요반');
    await expect(sess.nth(1).locator('span')).toHaveText('잠실 배구회');
});

// 로그인 복귀 전용 주소: 쿼리를 그대로 들고 루트로 넘긴다(루트의 social-auth.js 가 처리).
// 앱이 루트를 App Link 로 열기 때문에 제공자는 이 주소로 돌려보낸다 — docs: auth/callback/index.html
test('로그인 복귀 주소(/auth/callback/)는 쿼리를 들고 루트로 넘긴다', async ({ page }) => {
    await page.goto('/auth/callback/?error=access_denied&state=naver_smoke');
    await expect.poll(() => new URL(page.url()).pathname).toBe('/');
    // 루트가 ?error=&state= 를 받아 처리하고 주소를 정리한다(취소 안내 후 쿼리 제거)
    page.on('dialog', (d) => d.dismiss());
    await expect.poll(() => new URL(page.url()).search).toBe('');
});

// 로그인 시작: 두 제공자 모두 복귀 주소가 /auth/callback/ 이어야 한다(루트면 앱이 가로챈다).
test('소셜 로그인은 /auth/callback/ 으로 돌아오도록 요청한다', async ({ page }) => {
    await page.goto('/');
    const seen = [];
    await page.route(/^https:\/\/(nid\.naver\.com|kauth\.kakao\.com)\//, (route) => {
        seen.push(route.request().url());
        route.fulfill({ status: 200, contentType: 'text/html', body: 'stub' });
    });
    for (const fn of ['loginWithNaver', 'loginWithKakao']) {
        await page.evaluate((f) => window[f](), fn);
        await expect.poll(() => seen.length).toBeGreaterThan(fn === 'loginWithNaver' ? 0 : 1);
        await page.goto('/');
    }
    for (const u of seen) {
        expect(new URL(u).searchParams.get('redirect_uri')).toBe('http://localhost:4173/auth/callback/');
    }
});

// 급구는 운동 한 번에 묶인다: 시간표에서 다가오는 운동 칩(3개) + '다른 날'. 문구 검사는
// 서버와 같은 규칙으로 칸 아래에 먼저 알리고, 통과하면 postUrgent 로만 올린다(직접 쓰기 X).
test('급구 폼: 운동 칩 · 문구 검사 · postUrgent 호출 · 여기 자리 있어요? 띠', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.currentUser = { uid: 'm1' };
        window.isAdmin = false;
        if (!window.canModifyClub) window.canModifyClub = () => true;
        window.initMarkers = function () {};   // 지도 SDK 없이 돈다
        window.__ugCalls = [];
        window.firebaseCallable = function (name) {
            return function (data) { window.__ugCalls.push({ name, data }); return Promise.resolve({ data: { status: 'ok', until: data.until } }); };
        };
        const club = {
            id: 'smoke-urg', name: '스모크급구', is_verified: true, admins: ['m1'],
            schedule: '월화수목금토일 19:00~21:00', address: '서울 광진구', target: '성인'
        };
        window.clubs.push(club);
        window.openUrgentForm(club);
    });
    const chips = page.locator('#ugSessions .chip');
    await expect(chips).toHaveCount(4);                      // 다가오는 운동 3 + 다른 날
    await expect(chips.nth(0)).toHaveClass(/selected/);
    await expect(chips.nth(0)).toHaveText(/\d{1,2}\/\d{1,2} 19:00[~–]21:00$/);
    await expect(page.locator('#ugOtherBox')).toBeHidden();
    await chips.nth(3).click();
    await expect(page.locator('#ugOtherBox')).toBeVisible();
    await chips.nth(0).click();

    // 전화번호는 칸 아래에서 막고 서버를 부르지 않는다
    await page.locator('#ugMsg').fill('010-1234-5678 로 연락');
    await page.locator('#ugSubmit').click();
    await expect(page.locator('#ugMsg')).toHaveClass(/field-invalid/);
    expect(await page.evaluate(() => window.__ugCalls.length)).toBe(0);

    await page.locator('#ugMsg').fill('  센터 1명  ');
    await page.locator('#ugSubmit').click();
    await expect(page.locator('#urgentFormOverlay')).toBeHidden();
    const call = await page.evaluate(() => window.__ugCalls[0]);
    expect(call.name).toBe('postUrgent');
    expect(call.data.clubId).toBe('smoke-urg');
    expect(call.data.msg).toBe('센터 1명');
    expect(call.data.until).toBeGreaterThan(Date.now());

    // 올라간 급구는 '여기 자리 있어요?' 띠에 뜬다(예전 급구 티커 자리)
    await expect(page.locator('#thisWeekStrip')).toBeVisible();
    await expect(page.locator('#twStripRoll')).toContainText('스모크급구');
    await expect(page.locator('#twStripRoll')).toContainText('센터 1명');
});

// 🍚 여기 자리 있어요? — 띠(갈 곳 수 + 다가오는 줄) → 시트(종류·날짜 칩, 날짜별 줄) →
// 줄 누르면 상세, '연락하기'는 contact_click {via:'this_week', flag}.
test('여기 자리 있어요?: 띠 · 시트 칩 · 줄 → 상세 · 연락 계측 (폰 폭)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto('/');
    await page.evaluate(() => {
        window.__tracks = [];
        window.track = function (name, params) { window.__tracks.push({ name, params }); };
        window.__opened = [];
        window.openClubDetail = function (id) { window.__opened.push(['club', id]); };
        window.openPickupDetail = function (id) { window.__opened.push(['pickup', id]); };
        window.switchTab = function (tab) { window.currentTab = tab; };
        // 연락 링크는 새 창을 열지 않게(계측만 본다)
        document.addEventListener('click', (e) => { if (e.target.closest('.tw-contact')) e.preventDefault(); }, true);
        const now = Date.now();
        const inDays = (n, h) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, h, 0).getTime(); };
        window.clubs = [
            { id: 'tw-guest', name: '스모크급구팀', address: '서울 광진구 능동로', insta: 'tw_guest',
              schedule: '월화수목금토일 19:00~21:00',
              is_urgent: true, urgent_msg: '레프트 1명', urgent_until: { toMillis: () => inDays(1, 21) } },
            { id: 'tw-drop', name: '스모크맛보기팀', address: '경기 성남시 분당구', link: 'https://example.org/join',
              schedule: '월화수목금토일 10:00~12:00', is_recruiting: true, recruit_drop_in: true, recruit_msg: '초보 환영' }
        ];
        window.allClubs = window.clubs;
        window.pickupGames = [{ id: 'tw-spot', title: '스모크픽업크루', venue_name: '뚝섬 체육관',
            schedule: '월화수목금토일 20:00~22:00', contact_link: 'https://open.example.org/room' }];
        window.refreshThisWeek();
    });
    const strip = page.locator('#thisWeekStrip');
    await expect(strip).toBeVisible();
    await expect(strip).toHaveAttribute('aria-label', await page.evaluate(() => window.tf('tw_entry', { n: 3 })));
    await expect(page.locator('#twStripRoll')).not.toBeEmpty();
    // 확성기: 띠를 접으면 곳 수 배지, 다시 누르면 띠. 다른 창을 닫으면 띠가 돌아온다
    await expect(page.locator('#twBadge')).toBeHidden();
    await page.locator('#tbRoom').click();
    await expect(strip).toBeHidden();
    await expect(page.locator('#twBadge')).toHaveText('3');
    await page.locator('#tbRoom').click();
    await expect(strip).toBeVisible();
    await page.locator('#tbGuide').click();
    await expect(strip).toBeHidden();
    await page.locator('#tbGuide').click();
    await expect(strip).toBeVisible();

    await strip.click();
    const sheet = page.locator('#thisWeekOverlay');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#twKindChips .chip')).toHaveCount(3);
    expect(await page.locator('#twDayChips .chip').count()).toBeGreaterThanOrEqual(8); // 7일 전체 + 7일
    const rows = page.locator('#twBody .tw-row');
    // 급구 1 + 맛보기 3 + 픽업 3
    await expect(rows).toHaveCount(7);
    await expect(page.locator('#twBody .tw-kind-guest .tw-row-time')).toHaveText(/19:00.21:00/);

    // 폰 폭: 시트·줄이 가로로 넘치지 않는다
    const overflow = await page.evaluate(() => {
        const sh = document.querySelector('.tw-sheet');
        const r = sh.getBoundingClientRect();
        const rowOver = [...document.querySelectorAll('.tw-row')].some((x) => x.scrollWidth > x.clientWidth + 1);
        return { right: r.right, vw: window.innerWidth, rowOver, docOver: document.documentElement.scrollWidth > window.innerWidth };
    });
    expect(overflow.right).toBeLessThanOrEqual(overflow.vw);
    expect(overflow.rowOver).toBe(false);
    expect(overflow.docOver).toBe(false);

    // 종류 칩: 픽업 끄기 → 픽업 줄이 빠진다
    await page.locator('#twKindChips .chip').nth(2).click();
    await expect(rows).toHaveCount(4);
    await expect(page.locator('#twBody .tw-kind-pickup')).toHaveCount(0);
    // 날짜 칩: 내일 하루 → 그날 것만(급구 + 맛보기 1)
    await page.locator('#twDayChips .chip').nth(2).click();
    await expect(rows).toHaveCount(2);
    await page.locator('#twDayChips .chip').nth(0).click();
    await expect(rows).toHaveCount(4);

    // 연락하기: 상세의 첫 연락과 같은 곳 + via/flag
    const guestContact = page.locator('#twBody .tw-kind-guest .tw-contact');
    await expect(guestContact).toHaveAttribute('href', 'https://instagram.com/tw_guest');
    await guestContact.click();
    await expect(sheet).toBeVisible(); // 연락은 줄 누르기(상세 열기)와 따로
    const dropContact = page.locator('#twBody .tw-kind-drop_in .tw-contact').first();
    await expect(dropContact).toHaveAttribute('href', 'https://example.org/join');
    await dropContact.click();
    const tracks = await page.evaluate(() => window.__tracks.filter((t) => t.name === 'contact_click').map((t) => t.params));
    expect(tracks).toEqual([
        { channel: 'instagram', club_id: 'tw-guest', source: 'club', via: 'this_week', flag: 'guest' },
        { channel: 'link', club_id: 'tw-drop', source: 'club', via: 'this_week', flag: 'drop_in' }
    ]);

    // 줄 누르기 → 시트 닫고 상세
    await page.locator('#twBody .tw-kind-guest').click();
    await expect(sheet).toBeHidden();
    expect(await page.evaluate(() => window.__opened)).toEqual([['club', 'tw-guest']]);

    // 픽업 줄 → 픽업 탭으로 옮겨 픽업 상세. 픽업 연락은 단톡 링크 + flag 'pickup'
    await strip.click();
    await page.locator('#twBody .tw-kind-pickup .tw-contact').first().click();
    await page.locator('#twBody .tw-kind-pickup').first().click();
    expect(await page.evaluate(() => [window.currentTab, window.__opened[1]])).toEqual(['pickup', ['pickup', 'tw-spot']]);
    const last = await page.evaluate(() => window.__tracks.filter((t) => t.name === 'contact_click').pop().params);
    expect(last).toEqual({ channel: 'link', id: 'tw-spot', source: 'pickup', via: 'this_week', flag: 'pickup' });

    // 갈 곳이 없으면 띠가 사라진다(다시 불러도 같은 결과)
    await page.evaluate(() => { window.clubs = []; window.pickupGames = []; window.refreshThisWeek(); window.refreshThisWeek(); });
    await expect(strip).toBeHidden();
});

// 🍚 식구 모집 폼: 문구(선택) + 🥄 맛보기 체크 + 자동 꺼짐 안내. 켜기·수정은 늘 recruit_at 서버 시각,
// 끄기는 is_recruiting 하나만.
test('식구 모집 폼: 문구 검사 · 맛보기 체크 · 저장 · 수정 · 마감', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
        window.currentUser = { uid: 'm1' };
        window.isAdmin = false;
        window.canModifyClub = () => true;
        window.initMarkers = function () {};   // 지도 SDK 없이 돈다
        window.__writes = [];
        window.firebaseServerTimestamp = () => 'SERVER_TS';
        window.firebaseDB = {
            collection: (c) => ({ doc: (id) => ({ update: (data) => { window.__writes.push({ c, id, data }); return Promise.resolve(); } }) })
        };
        const club = { id: 'smoke-rc', name: '스모크식구팀', address: '서울 성북구', schedule: '월화수목금토일 19:00~21:00', admins: ['m1'] };
        window.clubs = [club];
        window.allClubs = window.clubs;
        window.pickupGames = [];
        window.__club = club;
        window.openRecruitForm(club);
    });
    const t = (k) => page.evaluate((key) => window.t(key), k);
    await expect(page.locator('#recruitFormOverlay')).toBeVisible();
    await expect(page.locator('#rcTitle')).toHaveText(noBowl(await t('rc_on')));
    await expect(page.locator('#rcTitle img.nz-bowl-ic')).toHaveCount(1);
    await expect(page.locator('#rcDropInLabel')).toHaveText(await t('rc_drop_in_ask'));
    await expect(page.locator('#rcAutoOff')).toHaveText(await t('rc_auto_off'));
    await expect(page.locator('#rcDropIn')).not.toBeChecked();

    // 링크는 칸 아래에서 막고 쓰지 않는다
    await page.locator('#rcMsg').fill('open.kakao.com/o/abc');
    await page.locator('#rcSubmit').click();
    await expect(page.locator('#rcMsg')).toHaveClass(/field-invalid/);
    expect(await page.evaluate(() => window.__writes.length)).toBe(0);

    await page.locator('#rcMsg').fill('  20대 여성  ');
    await page.locator('#rcDropIn').check();
    await page.locator('#rcSubmit').click();
    await expect(page.locator('#recruitFormOverlay')).toBeHidden();
    expect(await page.evaluate(() => window.__writes[0])).toEqual({
        c: 'clubs', id: 'smoke-rc',
        data: { is_recruiting: true, recruit_msg: '20대 여성', recruit_drop_in: true, recruit_at: 'SERVER_TS' }
    });
    // 맛보기 팀은 '여기 자리 있어요?' 띠에 들어간다
    await expect(page.locator('#thisWeekStrip')).toBeVisible();
    await expect(page.locator('#twStripRoll')).toContainText('스모크식구팀');

    // 켜진 채 다시 열면 '식구 모집 수정' + 채운 값. (닫을 때 뒤로가기 칸을 비우는 history.go 가
    // 끝난 뒤에 연다 — 사람 손으로는 그보다 빨리 다시 열 수 없다)
    await page.waitForTimeout(300);
    await page.evaluate(() => window.openRecruitForm(window.__club));
    await expect(page.locator('#rcTitle')).toHaveText(await t('rc_edit'));
    await expect(page.locator('#rcSubmit')).toHaveText(await t('rc_save'));
    await expect(page.locator('#rcMsg')).toHaveValue('20대 여성');
    await expect(page.locator('#rcDropIn')).toBeChecked();
    await page.locator('#rcDropIn').uncheck();
    await page.locator('#rcSubmit').click();
    await expect(page.locator('#recruitFormOverlay')).toBeHidden();
    expect(await page.evaluate(() => window.__writes[1].data)).toEqual(
        { is_recruiting: true, recruit_msg: '20대 여성', recruit_drop_in: false, recruit_at: 'SERVER_TS' });
    await expect(page.locator('#thisWeekStrip')).toBeHidden(); // 맛보기를 끄면 빠진다

    // 마감: is_recruiting 하나만
    await page.evaluate(() => window.closeClubRecruiting(window.__club));
    await expect.poll(() => page.evaluate(() => window.__writes.length)).toBe(3);
    expect(await page.evaluate(() => window.__writes[2].data)).toEqual({ is_recruiting: false });
});

// 인증 신청 칸은 미인증 팀의 '관리자'(admins)에게 — 처음 등록한 사람만이 아니다.
// 관리자 신청으로 들어온 공동 관리자도 인증을 신청할 수 있어야 하고, 관리자에서 빠진
// 등록자에게는 더 이상 보이지 않아야 한다. 운영자는 바로 인증할 수 있어 뺀다.
test('인증 신청 칸: 공동 관리자에게 보이고, 빠진 등록자·운영자에겐 안 보인다', async ({ page }) => {
    await page.goto('/');
    const shown = await page.evaluate(async () => {
        window.initMarkers = function () {};
        window.firebaseDB = {
            collection: () => ({ where: () => ({ limit: () => ({ get: () => Promise.resolve({ empty: true, docs: [], forEach() {} }) }) }) })
        };
        window.clubs.push({
            id: 'smoke-vf', name: '스모크인증', is_verified: false,
            registered_by: 'owner', admins: ['co1', 'co2'], address: '서울 마포구'
        });
        const out = {};
        for (const [who, uid, op] of [['co2', 'co2', false], ['owner', 'owner', false], ['op', 'op1', true]]) {
            window.currentUser = { uid, isAnonymous: false };
            window.isAdmin = op;
            window.openClubDetail('smoke-vf', { silent: true });
            await new Promise((r) => setTimeout(r, 50));
            out[who] = !!document.querySelector('#verifyStatusArea #btnRequestVerify');
        }
        return out;
    });
    expect(shown.co2).toBe(true);     // 공동 관리자
    expect(shown.owner).toBe(false);  // admins 에 없는 처음 등록자
    expect(shown.op).toBe(false);     // 운영자(admins 에 없음)
});

test('릴스 미리보기: 라벨을 길게 누르면 열리고, 커버에서 브라우저 이미지 메뉴가 뜨지 않는다', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    await page.goto('/');
    await page.evaluate(() => {
        window._menus = [];
        window.addEventListener('contextmenu', (e) => window._menus.push({ tag: e.target.tagName, blocked: e.defaultPrevented }));
        const el = window.buildClubLabelEl({
            id: 'peek1', name: '길게팀', insta_reels: ['https://www.instagram.com/reel/ABC123/'],
            insta_reel_covers: { ABC123: '/logo.png' }
        }, false);
        el.id = 'peekLabel';
        el.style.cssText = 'position:fixed;left:150px;top:400px;z-index:800;';
        document.body.appendChild(el);
    });
    const cdp = await ctx.newCDPSession(page);
    const b = await page.locator('#peekLabel').boundingBox();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }] });
    const cover = page.locator('img[src="/logo.png"][referrerpolicy="no-referrer"]');
    await expect(cover).toBeVisible();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // 헤드리스 크롬은 터치 길게 누르기로 contextmenu 를 내지 않아, 같은 이벤트를 내는 우클릭으로 본다.
    const c = await cover.boundingBox();
    await page.mouse.click(c.x + c.width / 2, c.y + c.height / 4, { button: 'right' });
    const menus = await page.evaluate(() => window._menus);
    expect(menus.length).toBe(1);
    expect(menus.filter((m) => !m.blocked || m.tag === 'IMG')).toEqual([]);
    await ctx.close();
});

test('내 장소: 담으면 지도에 핀과 경로, 핀을 누르면 들러 가는 길로 바뀐다. 장소는 기기에만', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.evaluate(() => {
        const clubs = [
            { id: 'a', name: '강남 배구단', address: '서울 강남구 역삼로 1', schedule: '화 19:00~22:00, 목 19:00~22:00', lat: 37.50, lng: 127.04, target: '성인' },
            { id: 'b', name: '분당 스파이크', address: '경기 성남시 분당구', schedule: '토 14:00~17:00', lat: 37.41, lng: 127.08, target: '성인' }
        ];
        // 장소를 고르는 사이 늦게 온 실제 팀·픽업 목록이 덮지 않게 못 박는다
        const fix = (k, list) => Object.defineProperty(window, k, { get: () => list, set() {}, configurable: true });
        ['clubs', 'allClubs'].forEach((k) => fix(k, clubs));
        fix('pickupGames', [{ id: 'p', title: '잠실 픽업', address: '서울 송파구 올림픽로', schedule: '일 10:00~13:00', lat: 37.5133, lng: 127.1001 }]);
        window.__track = [];
        window.track = (n, p) => window.__track.push([n, p]);
        const spots = {
            강남역: { name: '강남역', road: '서울 강남구 강남대로 396', jibun: '서울 강남구 역삼동 858', lat: 37.4979, lng: 127.0276 },
            수원역: { name: '수원역', road: '경기 수원시 팔달구', jibun: '', lat: 37.2659, lng: 127.0001 }
        };
        window.searchPlaces = (q) => q === '끊김' ? Promise.reject(new Error('SEARCH_ERROR')) : Promise.resolve(spots[q] ? [spots[q]] : []);
        window.openClubDetail = (id) => { window.__opened = id; };
        // 카카오 없이 그리기만 받아 적는 지도
        function Shape(o) { Object.assign(this, o); this.setMap(o.map); }
        Shape.prototype.setMap = function (m) {
            window.__lines = window.__lines.filter((l) => l !== this);
            if (this.path && m) window.__lines.push(this);
            if (this.content && this.content.remove) { if (m) document.getElementById('map').appendChild(this.content); else this.content.remove(); }
        };
        Shape.prototype.setZIndex = function () {};
        window.__lines = [];
        const LatLng = function (a, b) { this.lat = a; this.lng = b; };
        LatLng.prototype.getLat = function () { return this.lat; };
        LatLng.prototype.getLng = function () { return this.lng; };
        window.__at = new LatLng(37.5, 127);
        window.map = {
            setBounds() {}, setLevel() {}, getLevel: () => 7, setCenter(c) { window.__at = c; },
            getProjection: () => ({ coordsFromContainerPoint: () => window.__at })
        };
        const on = window.__on = [];
        window.kakao = { maps: {
            LatLng, Point: function () {}, event: {
                addListener: (m, n, f) => on.push(f), removeListener: (m, n, f) => on.splice(on.indexOf(f), 1)
            },
            services: { Status: { OK: 'OK' }, Geocoder: function () { this.coord2Address = (x, y, f) => f([{ address: { address_name: '서울 강남구 역삼동 1' } }], 'OK'); } },
            LatLngBounds: function () { this.extend = () => {}; }, Polyline: Shape, CustomOverlay: Shape
        } };
        window.clearClubMarkers = window.initMarkers = window.applyFilters = () => {};
        // 서버 경로: 바로 40분, 들르면 55분
        window.__asked = [];
        window.ensureUid = () => Promise.resolve('u');
        window.firebaseCallable = () => (q) => {
            window.__asked.push(q);
            if (window.__down) return Promise.reject(new Error('unavailable'));
            const path = [q.from, q.via, q.to].filter(Boolean).map((p) => [p.lng, p.lat]);
            return Promise.resolve({ data: { seconds: q.via ? 3300 : 2400, segs: [{ kind: 'car', name: '', path }] } });
        };
    });
    await page.locator('#tbSearch').click();
    await page.locator('#plOpen').click();
    await expect(page.locator('#plQuery')).toBeVisible();
    await expect(page.locator('#searchPanel')).toBeHidden();
    await expect(page.locator('#plMine li')).toHaveCount(2); // 집 추가 · 회사 추가

    // 없거나 검색이 안 되면 그 자리에서 알리고 지도에서 고르기를 남긴다
    await page.locator('#plMine .pl-row').nth(1).click(); // 회사 추가
    await expect(page.locator('#plQuery')).toBeFocused();
    await page.locator('#plQuery').fill('없는곳');
    await expect(page.locator('#plSay')).toContainText('없는곳');
    await expect(page.locator('#plMap')).toBeVisible();
    await page.locator('#plQuery').fill('끊김');
    await expect(page.locator('#plSay')).toHaveText(await page.evaluate(() => window.t('pl_find_fail')));

    // 고르면 지도에서 확인하고, 옮기면 주소가 따라 바뀐다. 뒤로가기는 찾던 자리로
    await page.locator('#plQuery').fill('강남역');
    await page.locator('#plHits .pl-row').click();
    await expect(page.locator('#spName')).toHaveText('강남역');
    await expect(page.locator('#plNames .selected')).toHaveText(await page.evaluate(() => window.t('pl_n_work')));
    await page.evaluate(() => { window.__at = new window.kakao.maps.LatLng(37.51, 127.03); window.__on.forEach((f) => f()); });
    await expect(page.locator('#spName')).toHaveText('서울 강남구 역삼동 1');
    await page.goBack();
    await expect(page.locator('#placeSpot')).toBeHidden();
    await page.locator('#plHits .pl-row').click();
    // 이름을 직접 적기로 하고 비우면 그 칸 아래에
    await page.locator('#plNames .chip').last().click();
    await page.locator('#spSave').click();
    await expect(page.locator('#plName-err')).toBeVisible();
    await page.locator('#plNames .chip').nth(1).click();
    await page.locator('#spSave').click();

    // 처음이면 내 일정을 한 번 묻는다. 닫으면 지금까지의 화면 그대로 쓰고, 다시 묻지 않는다
    await expect(page.locator('#weekOverlay')).toBeVisible();
    await expect(page.locator('#wkRows .wk-row')).toHaveCount(1); // 회사는 평일로 채워 둔다
    await page.locator('#wkClose').click();
    await expect(page.locator('#weekOverlay')).toBeHidden();

    // 한 곳: 주변. 고르기 전에는 길이 없다
    await expect(page.locator('#placesOverlay')).toBeHidden();
    await expect(page.locator('#routePanel')).toBeVisible();
    await expect(page.locator('#tbSearch')).toBeHidden();
    await expect(page.locator('.rt-card')).toHaveCount(3); // 대중교통 60분
    await expect(page.locator('.rt-pin')).toHaveCount(3);
    expect(await page.evaluate(() => window.__asked.length)).toBe(0);
    await page.locator('#plModes button').last().click(); // 도보 60분
    await expect(page.locator('.rt-pin')).toHaveCount(1);

    // 둘째 장소 → 그곳으로 가는 길이 바로 그려진다
    await page.locator('#plEdit').click();
    await expect(page.locator('#plMine li')).toHaveCount(2); // 집 추가 · 회사
    await page.locator('#plQuery').fill('수원역');
    await page.locator('#plHits .pl-row').click();
    await expect(page.locator('#plNames .selected')).toHaveText(await page.evaluate(() => window.t('pl_n_home'))); // 비어 있는 이름을 먼저 권한다
    await page.locator('#spSave').click();
    await page.locator('#plMore').selectOption('bike'); // 더보기
    await expect(page.locator('#plMore')).toHaveClass('on');
    await page.locator('#plModes button').nth(1).click(); // 자가용
    await expect(page.locator('#plMore')).toHaveValue('');
    await page.locator('#plTime').selectOption('30');
    await expect(page.locator('#rtNow')).toContainText('40');
    await expect(page.locator('.rt-name')).toHaveText(['강남 배구단', '분당 스파이크']);
    const points = () => page.evaluate(() => window.__lines[window.__lines.length - 1].path.length);
    expect(await points()).toBe(2);

    // 핀을 누르면 그곳을 들러 간다. 다른 핀으로 옮기고, 다시 누르면 바로 가는 길
    const pin = page.locator('.rt-pin');
    await pin.nth(1).dispatchEvent('click');
    await expect(page.locator('#rtNow')).toHaveText(/분당 스파이크.*55.*15/);
    await expect(page.locator('.rt-card.on .rt-name')).toHaveText('분당 스파이크');
    expect(await points()).toBe(3);
    await expect(page.locator('.rt-card.on a')).toHaveAttribute('href', /^https:\/\/map\.kakao\.com\/link\/by\/car\/[^/]+\/[^/]+\/[^/]+$/);
    await pin.nth(0).dispatchEvent('click');
    await expect(page.locator('#rtNow')).toHaveText(/강남 배구단/);
    await expect(pin.nth(1)).toHaveAttribute('aria-pressed', 'false');
    await expect(pin.nth(1).locator('img')).toHaveAttribute('src', /light/); // 고른 곳만 진하게
    await expect(pin.nth(0).locator('img')).not.toHaveAttribute('src', /light/);
    await pin.nth(0).dispatchEvent('click');
    await expect(page.locator('#rtNow')).toContainText('40');
    expect(await points()).toBe(2);
    // 서버에는 좌표와 수단만 간다
    expect(await page.evaluate(() => window.__asked.every((q) => Object.keys(q).every((k) => ['from', 'to', 'via', 'mode'].includes(k)) && Object.keys(q.from).join() === 'lat,lng'))).toBe(true);

    // 경로를 못 받으면 직선 어림이라고 밝힌다
    await page.evaluate(() => { window.__down = true; });
    await page.locator('#plSwap').click();
    await expect(page.locator('#rtSub')).toHaveText(await page.evaluate(() => window.t('pl_straight')));
    expect(await page.evaluate(() => window.__lines[0].strokeStyle)).toBe('shortdot');
    await page.locator('#plDay').selectOption('화');
    await expect(page.locator('.rt-pin')).toHaveCount(1);

    // 가로로 넘치지 않고, 계측에 장소가 없다
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const seen = JSON.stringify(await page.evaluate(() => window.__track));
    expect(seen).toContain('places_via');
    expect(seen).not.toMatch(/37\.|강남|수원/);

    // 손잡이: 조금 내리면 제자리, 많이 쓸어내리면 닫힌다
    const pull = async (dy) => {
        const box = await page.locator('#rtHandle').boundingBox();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x, y + dy, { steps: 4 });
        await page.waitForTimeout(150);
        await page.mouse.up();
    };
    await pull(40);
    await page.waitForTimeout(400);
    await expect(page.locator('#routePanel')).toBeVisible();
    await pull(220);
    await expect(page.locator('#routePanel')).toBeHidden();
    await page.evaluate(() => window.openPlaces());
    await page.locator('#plDay').selectOption('화');

    // 팀 보기는 지도를 켠 채로, 뒤로가기는 지도를 되돌린다
    await page.locator('.rt-card-main').first().click();
    await page.locator('.rt-card-do button').click();
    expect(await page.evaluate(() => window.__opened)).toBe('a');
    await page.goBack();
    await expect(page.locator('#routePanel')).toBeHidden();
    await expect(page.locator('#tbSearch')).toBeVisible();
    await expect(page.locator('.rt-pin, .rt-end')).toHaveCount(0);

    // 다시 열어도 남아 있고, 지울 수 있다
    await page.evaluate(() => window.openPlaces());
    await page.locator('#plEdit').click();
    await page.locator('#plMine .pl-row').first().click(); // 고치기: 이름만 바꾼다
    await page.locator('#plNames .chip').last().click();
    await page.locator('#plName').fill('작업실');
    await page.locator('#spSave').click();
    await expect(page.locator('#plFrom option')).toHaveText(['작업실', await page.evaluate(() => window.t('pl_n_home'))]);
    await page.locator('#plEdit').click();
    await page.locator('#plMine .pl-del').first().click();
    await page.locator('.nz-btn-danger').click();
    await expect(page.locator('#plMine .pl-del')).toHaveCount(1);
    expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('nulloong_places')).list.length)).toBe(1);
});

test('내 일정: 일정 줄과 운동할 요일을 정하면 요일마다 시간이 맞는 팀만. 성별·일정은 기기에만', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2027, 0, 4, 8)); // 월요일. 요일 줄은 오늘부터 7일
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => window.localStorage.setItem('nulloong_places', JSON.stringify({
        list: [{ name: '집', addr: '', lat: 37.4843, lng: 126.9296 }, { name: '회사', addr: '', lat: 37.4979, lng: 127.0276 }], mode: 'transit', minutes: 60
    })));
    await page.goto('/');
    await page.evaluate(() => {
        const at = { lat: 37.4979, lng: 127.0276, address: '서울 강남구', target: '성인' };
        const clubs = [
            { id: 'ok', name: '저녁팀', schedule: '월 19:00~21:00, 수 19:00~21:00', ...at },
            { id: 'late', name: '늦는팀', schedule: '월 16:45~18:45', ...at },
            { id: 'day', name: '낮팀', schedule: '월 10:00~12:00', ...at },
            { id: 'w', name: '여자팀', schedule: '월 19:00~21:00', ...at, target: '성인, 여성전용' }
        ];
        ['clubs', 'allClubs'].forEach((k) => Object.defineProperty(window, k, { get: () => clubs, set() {}, configurable: true }));
        window.pickupGames = [];
        window.__track = [];
        window.track = (n, p) => window.__track.push([n, p]);
        window.__asked = [];
        window.ensureUid = () => Promise.resolve('u');
        window.firebaseCallable = () => (q) => {
            window.__asked.push(q);
            return (window.__hold || Promise.resolve()).then(() => ({ data: { seconds: 1800, segs: [{ kind: 'subway', name: '', path: [[127, 37.5], [127.1, 37.5]] }] } }));
        };
        window.openPlaces();
    });
    // 회사가 평일 9~17시로 채워져 있고, 요일마다 갈 수 있는 곳 수가 보인다
    const play = page.locator('#wkPlay button');
    await expect(play.nth(0)).toContainText('3');
    await page.locator('#wkGender button').nth(1).click(); // 남성
    await expect(play.nth(0)).toContainText('2');
    await play.nth(0).click();
    await play.nth(2).click();
    // 일정 줄을 더하고 지운다. 평일 묶음은 한 번에
    await page.locator('#wkAdd').click();
    await page.locator('#wkRows .wk-row').nth(1).locator('.wk-day').first().click();
    await expect(page.locator('#wkRows .wk-row').nth(1).locator('[aria-pressed="true"]')).toHaveCount(6);
    await page.locator('#wkRows .wk-del').nth(1).click();
    await page.locator('#wkSave').click();

    const days = page.locator('#plDays button');
    await expect(page.locator('#plTime')).toBeHidden();
    await expect(days).toContainText(['1/4', '1/5', '1/6', '1/7', '1/8', '1/9', '1/10']);
    await expect(days.nth(1)).toHaveClass(/rest/); // 운동할 요일만 곳의 수가 있다
    await expect(days.nth(1).locator('span')).toHaveCount(1);
    const count = (i) => days.nth(i).locator('span').nth(1);
    await days.nth(0).click();
    await expect(page.locator('.rt-name')).toHaveText(['저녁팀', '늦는팀']);
    await expect(page.locator('.rt-min').nth(1)).toHaveClass(/late/);
    await days.nth(2).click();
    await expect(page.locator('.rt-name')).toHaveText(['저녁팀']);
    // 고르면 가는 길과 오는 길을 따로 받아 도착 시각을 고친다: 17:00 + 30분
    // 길이 오기 전에는 직선을 그리지 않고 찾는 중이라고만 한다
    await page.evaluate(() => {
        window.__asked = [];
        window.__drawn = [];
        const draw = window.drawPlaceRoute;
        window.drawPlaceRoute = (route) => { window.__drawn.push(route); draw(route); };
        window.__hold = new Promise((go) => { window.__go = go; });
    });
    await page.locator('.rt-card-main').click();
    await expect(page.locator('#rtNow')).toHaveText(await page.evaluate(() => window.t('pl_loading')));
    expect(await page.evaluate(() => window.__drawn)).toEqual([null]);
    await page.evaluate(() => { window.__go(); });
    await expect(page.locator('#rtNow')).toContainText('17:30');
    await expect(page.locator('.rt-trip')).toContainText('21:30');
    expect(await page.evaluate(() => window.__asked.length)).toBe(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    // 서버와 계측에 일정·성별이 없다. 다시 열면 그대로
    const out = await page.evaluate(() => JSON.stringify([window.__asked, window.__track]));
    expect(out).not.toMatch(/gender|rows|play|17:00/);
    await page.evaluate(() => { document.getElementById('rtClose').click(); window.openPlaces(); });
    await expect(page.locator('#weekOverlay')).toBeHidden();
    await expect(count(0)).toHaveText('2');
    // 그날만 일정을 빼면(휴가·휴강) 낮에도 갈 수 있고, 다시 누르면 돌아온다. 다른 날은 그대로
    await days.nth(0).click();
    const busy = page.locator('.wk-busy');
    await busy.click();
    await expect(page.locator('.rt-name')).toHaveCount(3);
    await expect(busy).toHaveAttribute('aria-pressed', 'false');
    await expect(count(2)).toHaveText('1');
    await busy.click();
    await expect(page.locator('.rt-name')).toHaveCount(2);
    // 여러 날을 한 번에 비운다. 쉬게 된 화요일도 추천하는 날이 된다
    await page.locator('#plWeek').click();
    await page.locator('#wkOffAdd').click();
    await page.locator('#wkOff input').nth(1).fill('2027-01-05');
    await page.locator('#wkSave').click();
    await expect(count(0)).toHaveText('3');
    await expect(count(1)).toHaveText('0');
    await busy.click(); // 비는 날에도 하루만 도로 넣을 수 있다
    await expect(count(0)).toHaveText('2');
    await page.locator('#plWeek').click();
    await page.locator('#wkOff .wk-del').click();
    await page.locator('#wkSave').click();
    // 새 장소를 담으러 갔다가 다른 장소(집)를 지워도, 고치던 줄은 회사를 그대로 가리킨다
    await page.locator('#plWeek').click();
    const spot = page.locator('#wkRows select').first();
    await spot.selectOption('new');
    await page.locator('#plMine .pl-del').first().click();
    await page.locator('.nz-btn-danger').click();
    await page.locator('#plClose').click();
    await expect(spot.locator('option:checked')).toHaveText('회사');
    await page.locator('#wkSave').click();
    // 장소를 지우면 일정은 장소 없음으로 남는다
    await page.locator('#plEdit').click();
    await page.locator('#plMine .pl-del').last().click();
    await page.locator('.nz-btn-danger').click();
    expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('nulloong_places')).me.rows[0].place)).toBe(-1);
});

test('식단표: 내 일정·담은 팀·추천이 함께 보이고, 추천을 눌러 담고 돌아오면 담은 칸이 된다', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2027, 0, 4, 8)); // 월요일
    await page.setViewportSize({ width: 390, height: 844 });
    // 나가는 요청을 모두 모은다(주소와 본문). 내 일정·성별·장소 이름은 어디에도 없어야 한다
    const sent = [];
    page.on('request', (r) => sent.push(decodeURIComponent(r.url()) + ' ' + (r.postData() || '')));
    await page.addInitScript(() => {
        if (window.localStorage.getItem('nulloong_places')) return;
        window.localStorage.setItem('nulloong_places', JSON.stringify({
            list: [{ name: '집', addr: '', lat: 37.4843, lng: 126.9296 }, { name: '비밀회사', addr: '비밀주소', lat: 37.4979, lng: 127.0276 }], mode: 'transit', minutes: 60,
            me: { rows: [{ place: 1, days: ['월', '화', '수', '목', '금'], start: '09:00', end: '17:00' }], play: ['월', '수'], gender: 'm', off: [{ from: '2027-01-08', to: '2027-01-08' }] }
        }));
        window.localStorage.setItem('nulloong_custom_teams', JSON.stringify({
            custom_1: { id: 'custom_1', name: '개인운동', schedule: '수 19:00~21:00', isCustom: true }
        }));
        window.localStorage.setItem('nulloong_bookmarks', JSON.stringify(['custom_1', 'two', null, null, null]));
    });
    await page.goto('/');
    await page.evaluate(() => {
        const at = { lat: 37.4979, lng: 127.0276, address: '서울 강남구', target: '성인' };
        const clubs = [
            { id: 'a', name: '저녁팀', schedule: '월 19:00~21:00', ...at },
            { id: 'b', name: '다른팀', schedule: '월 20:00~22:00, 수 20:00~22:00', ...at },
            { id: 'two', name: '두타임팀', schedule: '일 15:00~16:30, 일 16:30~18:00', ...at }
        ];
        ['clubs', 'allClubs'].forEach((k) => Object.defineProperty(window, k, { get: () => clubs, set() {}, configurable: true }));
        window.pickupGames = [];
        window.__out = [];
        window.track = (n, p) => window.__out.push([n, p]);
        window.ensureUid = () => Promise.resolve('u');
        window.firebaseCallable = (n) => (q) => { window.__out.push([n, q]); return Promise.reject(new Error('down')); };
    });
    await page.locator('#fabLunchbox').click();
    await page.locator('#dietToggleBtn').click();
    await expect(page.locator('.diet-mine')).toHaveCount(4); // 금요일은 휴가
    await expect(page.locator('.diet-day-col.header').first()).toContainText('1/4');
    await expect(page.locator('.diet-event')).toHaveCount(3); // 직접 추가한 운동, 하루 두 타임 모두
    const cell = page.locator('.diet-cell');
    await expect(cell).toHaveText(['2']); // 월요일 저녁. 수요일 저녁은 직접 추가한 운동이 있어 권하지 않는다

    // 칸 → 그 요일의 지도 → 뒤로가기 → 펼친 식단표
    await cell.click();
    await expect(page.locator('#routePanel')).toBeVisible();
    await expect(page.locator('#plDays [aria-pressed="true"]')).toContainText('2');
    await page.locator('.rt-card-main').first().click();
    // 로그인한 사람이 담을 때 계정에 적는 것
    await page.evaluate(async () => {
        window.currentUser = { uid: 'u' };
        window.currentProfileData = { bookmarks: window.getLocalBookmarks(), customTeams: {}, friend_hidden: [] };
        window.userPrivateRef = () => ({ set: (d) => { window.__out.push(['private', d]); return Promise.resolve(); } });
        window.syncFriendShare = () => {};
        await window.bookmarkTeam('a');
        window.setLocalBookmarks(window.currentProfileData.bookmarks);
        window.currentUser = window.currentProfileData = null;
    });
    await page.goBack();
    await expect(page.locator('#routePanel')).toBeHidden();
    await expect(page.locator('#dietPlanContainer')).toHaveClass(/open/);
    await expect(page.locator('.diet-event')).toHaveCount(4);
    await expect(cell).toHaveCount(0);

    // 내 일정 단추 → 저장 → 식단표. 닫기도 같은 자리로
    await page.locator('.diet-week').click();
    await expect(page.locator('#lunchboxOverlay')).toBeHidden();
    await page.locator('#wkRows .wk-day').last().click(); // 일요일도
    await page.locator('#wkSave').click();
    await expect(page.locator('.diet-mine')).toHaveCount(5);
    await expect(page.locator('#routePanel')).toBeHidden();
    await page.locator('.diet-mine').first().click();
    await page.goBack();
    await expect(page.locator('.diet-mine')).toHaveCount(5);
    expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem('nulloong_bookmarks'))[0])).toBe('custom_1'); // 직접 추가한 것은 도시락에 그대로
    await page.goBack();
    await expect(page.locator('#lunchboxOverlay')).toBeHidden();

    const out = await page.evaluate(() => window.__out);
    expect(out.map((o) => o[0])).toEqual(expect.arrayContaining(['diet_day', 'places_find', 'placeRoute', 'private']));
    expect(Object.keys(out.find((o) => o[0] === 'private')[1]).sort()).toEqual(['bookmarks', 'customTeams']);
    expect(JSON.stringify(out) + sent.join('\n')).not.toMatch(/비밀|gender|"rows"|"play"|"off"|2027-01-08|09:00/);
});
