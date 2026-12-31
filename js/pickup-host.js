// pickup-host.js
// 픽업 스팟 등록/수정 모달 + 제출(주소 지오코딩). 누구나 등록(무로그인=익명 인증).
// 결제/정원 없음 — 보통 일정·게임비 정보(텍스트)·단톡 링크·"이번주" 메모만.
// Depends on: pickup-data.js, i18n.js, dom-utils.js (window.sanitizeUrl), kakao services

(function () {
    window.editingPickupId = null;

    // 선택한 레벨의 한 줄 설명을 폼에 띄운다 — 크루가 자기 레벨을 제대로 고르게 하는 장치.
    window.syncPkLevelDesc = function () {
        var box = document.getElementById('pkLevelDesc');
        if (!box) return;
        var sel = document.querySelector('#pkLevelChips .pk-chip.selected');
        var val = sel ? sel.getAttribute('data-val') : 'any';
        box.textContent = window.t('pk_lv_' + val + '_desc', '');
    };

    // 단일선택 칩 (종목/레벨)
    window.pkSelectChip = function (el) {
        el.parentElement.querySelectorAll('.pk-chip').forEach(function (c) { c.classList.remove('selected'); });
        el.classList.add('selected');
        if (el.parentElement.id === 'pkLevelChips') window.syncPkLevelDesc();
    };
    function selectedVal(id, fb) { var el = document.querySelector('#' + id + ' .pk-chip.selected'); return el ? el.getAttribute('data-val') : fb; }
    function selectChipByVal(id, val) { document.querySelectorAll('#' + id + ' .pk-chip').forEach(function (c) { c.classList.toggle('selected', c.getAttribute('data-val') === val); }); }
    function setVal(id, v) { var el = document.getElementById(id); if (el) el.value = (v == null ? '' : v); }
    function getVal(id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; }

    // 유효기간 프리셋 → Date|null (B: 자동 만료)
    function computeExpireAt(preset) {
        var now = new Date();
        if (preset === 'always') return null;
        if (preset === 'weekend') {
            var s = new Date(now); var day = s.getDay();          // 0=일
            s.setDate(s.getDate() + (day === 0 ? 0 : 7 - day));   // 다가오는 일요일
            s.setHours(23, 59, 59, 0);
            if (s.getTime() < now.getTime()) s.setDate(s.getDate() + 7);
            return s;
        }
        var m = new Date(now);
        m.setMonth(m.getMonth() + (preset === '3m' ? 3 : 1));     // 기본 1개월
        return m;
    }

    var TEXT_FIELDS = ['pkTitle', 'pkVenue', 'pkAddress', 'pkSchedule', 'pkThisWeek', 'pkFee', 'pkContact', 'pkInsta', 'pkNotes', 'pkReel'];

    // 지역 칩: 단일선택이되 "선택 안 함"도 허용(다시 누르면 해제) → 지역 미지정 크루도 등록 가능.
    window.pkToggleRegionChip = function (el) {
        var wasOn = el.classList.contains('selected');
        el.parentElement.querySelectorAll('.pk-chip').forEach(function (c) { c.classList.remove('selected'); });
        if (!wasOn) el.classList.add('selected');
    };
    function selectedRegion() {
        var el = document.querySelector('#pkRegionChips .pk-chip.selected');
        return el ? el.getAttribute('data-val') : '';
    }
    function selectRegion(val) {
        document.querySelectorAll('#pkRegionChips .pk-chip').forEach(function (c) {
            c.classList.toggle('selected', !!val && c.getAttribute('data-val') === val);
        });
    }

    // 관리자 전용 "대신 등록" 행 — 공개 정보로 남의 크루를 올릴 때만 쓴다.
    // 일반 사용자에겐 아예 보이지 않는다(본인 등록에 이 개념이 필요 없다).
    function syncCuratedRow(on) {
        var row = document.getElementById('pkCuratedRow');
        if (row) row.style.display = window.isAdmin ? '' : 'none';
        var chip = document.getElementById('pkCuratedChip');
        if (chip) chip.classList.toggle('selected', !!on);
    }

    window.openPickupCreateModal = function () {
        window.editingPickupId = null;
        document.getElementById('pkModalTitle').innerText = window.t('pk_create_title');
        document.getElementById('pkSubmitBtn').innerText = window.t('pk_create_submit');
        TEXT_FIELDS.forEach(function (id) { setVal(id, ''); });
        if (window.clearFieldErrors) window.clearFieldErrors('pkModalOverlay'); // 지난번 칸 오류 표시 지우기
        window.setReelInputLocked(document.getElementById('pkReel'), false); // 숨김 스팟 편집 흔적 해제
        selectChipByVal('pkSportChips', '6s');
        selectChipByVal('pkLevelChips', 'any');
        selectChipByVal('pkExpireChips', '1m');
        selectRegion('');
        syncCuratedRow(false);
        window.syncPkLevelDesc();
        var bc = document.getElementById('pkBeginnerChip'); if (bc) bc.classList.remove('selected');
        var ec = document.getElementById('pkEnglishChip'); if (ec) ec.classList.remove('selected');
        window.selectedCoords = null;
        var sc = document.getElementById('pkScheduleContainer');
        if (sc) { sc.innerHTML = ''; window.addScheduleBlock(null, 'pkScheduleContainer'); }
        document.getElementById('pkModalOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('pickupForm', window.closePickupModal); // 폰 뒤로가기로 닫기
    };

    window.openPickupEditModal = function (spot) {
        if (window.clearFieldErrors) window.clearFieldErrors('pkModalOverlay');
        if (!spot || !window.canModifyPickup(spot)) { window.showToast(window.t('reg_no_edit_perm')); return; }
        window.editingPickupId = spot.id;
        document.getElementById('pkModalTitle').innerText = window.t('pk_edit_title');
        document.getElementById('pkSubmitBtn').innerText = window.t('pk_save_submit');
        setVal('pkTitle', spot.title);
        setVal('pkVenue', spot.venue_name);
        var noAddr = window.isPinPlaceholder(spot.address);
        setVal('pkAddress', noAddr ? '' : spot.address);
        setVal('pkSchedule', spot.schedule_text);
        setVal('pkThisWeek', spot.this_week);
        setVal('pkFee', spot.fee_info);
        setVal('pkContact', spot.contact_link);
        setVal('pkInsta', spot.insta);
        setVal('pkNotes', spot.notes);
        setVal('pkReel',
            (spot.insta_reels && spot.insta_reels.length ? spot.insta_reels
                : (spot.insta_reel ? [spot.insta_reel] : [])).join('\n'));
        // 운영자가 릴스를 숨긴 스팟은 입력칸을 잠근다(로드 때 걷어내서 칸이 비어 있다 — 저장하면 원본이 지워진다).
        window.setReelInputLocked(document.getElementById('pkReel'), spot.reels_hidden === true);
        selectChipByVal('pkSportChips', spot.sport || '6s');
        selectChipByVal('pkLevelChips', spot.level || 'any');
        selectChipByVal('pkExpireChips', spot.expire_at ? '1m' : 'always');
        selectRegion(spot.region || '');
        syncCuratedRow(spot.source === 'curated');
        window.syncPkLevelDesc();
        var bc = document.getElementById('pkBeginnerChip'); if (bc) bc.classList.toggle('selected', !!spot.beginner_friendly);
        var ec = document.getElementById('pkEnglishChip'); if (ec) ec.classList.toggle('selected', !!spot.english_ok);
        // 기존 좌표 프리필(앱과 동일): 주소를 안 고치면 재지오코딩 없이 지도 피커 좌표를 보존한다.
        // 지도로만 등록한(주소 없는) 스팟을 재저장할 때 핀이 사라지던 문제 수정.
        // 주소 입력을 직접 수정하면 pkAddress의 oninput이 selectedCoords를 리셋해 새 주소로 재지오코딩된다.
        window.selectedCoords =
            (spot.coordinates && spot.coordinates.lat != null && spot.coordinates.lng != null)
                ? { lat: spot.coordinates.lat, lng: spot.coordinates.lng }
                : null;
        if (noAddr && window.selectedCoords) window.fillPinAddress('pkAddress', window.selectedCoords);

        // 구조화 일정 복원: 같은 (시작~종료) 시간대끼리 묶어 한 블록에 여러 요일 칩으로 (동호회 편집과 동일)
        var sc = document.getElementById('pkScheduleContainer');
        if (sc) sc.innerHTML = '';
        if (Array.isArray(spot.schedule_raw) && spot.schedule_raw.length > 0) {
            var groups = [], gi = {};
            spot.schedule_raw.forEach(function (row) {
                if (!row || !row.start || !row.end || !row.day) return;
                var key = row.start + '|' + row.end;
                if (!gi.hasOwnProperty(key)) { gi[key] = groups.length; groups.push({ start: row.start, end: row.end, days: [] }); }
                if (groups[gi[key]].days.indexOf(row.day) === -1) groups[gi[key]].days.push(row.day);
            });
            if (groups.length === 0) window.addScheduleBlock(null, 'pkScheduleContainer');
            else groups.forEach(function (g) { window.addScheduleBlock({ days: g.days, start: g.start, end: g.end }, 'pkScheduleContainer'); });
        } else {
            window.addScheduleBlock(null, 'pkScheduleContainer');
        }
        document.getElementById('pkModalOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('pickupForm', window.closePickupModal); // 폰 뒤로가기로 닫기
    };

    // 뒤로가기로 닫힐 때도 이걸 부른다(칸이 이미 빠졌으면 closed 는 아무것도 안 한다)
    window.closePickupModal = function () {
        if (window.backNav) window.backNav.closed('pickupForm');
        document.getElementById('pkModalOverlay').style.display = 'none';
        window.editingPickupId = null;
        window.selectedCoords = null;
    };

    // 주소 → 좌표. registration.js 의 geocodeOrPlace 와 같은 규칙(주소 실패 시 장소명).
    // 픽업 크루는 "잠실학생체육관 토요 픽업"처럼 **체육관 이름으로** 굴러가서
    // 주소칸에 장소명이 들어올 확률이 동호회보다 오히려 높다.
    function geocode(address) {
        return window.geocodeOrPlace(address).catch(function () {
            throw new Error(window.t('reg_addr_notfound'));
        });
    }

    window.submitPickupGame = async function () {
        if (window.clearFieldErrors) window.clearFieldErrors('pkModalOverlay'); // 다시 누르면 지난 표시부터 지운다
        var capturedEditId = window.editingPickupId;
        var title = getVal('pkTitle');
        var address = getVal('pkAddress');
        // 주소는 선택 — 장소가 유동적인 크루(인스타로만 굴러가는 모임)를 막지 않는다.
        // 주소 없이 등록하면 지도 마커 없이 목록에만 뜬다.
        if (!title) { window.fieldError('pkTitle', window.t('pk_req_fields')); return; }

        // 링크 검증 (선택): 단톡/Meetup 등 http(s)만
        var contact = getVal('pkContact');
        if (contact) {
            var sc = window.sanitizeUrl(contact);
            if (!sc || sc === '#') { window.fieldError('pkContact', window.t('reg_link_invalid')); return; }
            contact = sc;
        }

        // 인스타 핸들 (선택): 외국인에게 건네는 주 연락처. 동호회 등록과 동일 검증 재사용.
        var insta = getVal('pkInsta');
        if (insta) {
            var si = window.sanitizeInstaHandle(insta);
            if (!si) { window.fieldError('pkInsta', window.t('reg_insta_invalid')); return; }
            insta = si;
        }

        // 릴스/게시물 링크 (선택): 공개 인스타 permalink만
        // 멀티 릴스(앱 패리티): 한 줄에 하나, 각각 검증. reel=첫 항목(단일 호환).
        // 잠긴 칸(운영자가 숨긴 스팟)은 릴스 필드를 보내지 않는다.
        var reelEl = document.getElementById('pkReel');
        var reelsLocked = !!(reelEl && reelEl.disabled);
        var reelResult = window.collectReelLines(reelsLocked ? '' : getVal('pkReel'));
        if (reelResult.error) {
            window.fieldError('pkReel', reelResult.error === 'too_many'
                ? window.tf('reels_too_many', { max: window.MAX_REELS })
                : window.t('insta_reel_invalid'));
            return;
        }
        var reels = reelResult.reels;
        var reel = reels.length ? reels[0] : '';

        var beginnerChip = document.getElementById('pkBeginnerChip');
        var englishChip = document.getElementById('pkEnglishChip');
        var sd = window.getScheduleData('pkScheduleContainer'); // 구조화 일정 → {raw, text}
        var fields = {
            title: title,
            sport: selectedVal('pkSportChips', '6s'),
            level: selectedVal('pkLevelChips', 'any'),
            beginner_friendly: !!(beginnerChip && beginnerChip.classList.contains('selected')),
            english_ok: !!(englishChip && englishChip.classList.contains('selected')),
            venue_name: getVal('pkVenue'),
            address: address,
            region: selectedRegion(),
            schedule: sd.text,
            schedule_raw: sd.raw,
            schedule_text: getVal('pkSchedule'),
            fee_info: getVal('pkFee'),
            contact_link: contact,
            this_week: getVal('pkThisWeek'),
            insta: insta,
            insta_reel: reel,
            insta_reels: reels,
            notes: getVal('pkNotes'),
            expire_at: computeExpireAt(selectedVal('pkExpireChips', '1m'))
        };
        if (reelsLocked) {
            delete fields.insta_reel;
            delete fields.insta_reels;
        }

        // source는 관리자만 건드린다. 일반 사용자가 남의 curated 항목을 수정할 때
        // 이 키를 보내면 표시가 지워져 삭제요청 통로가 사라지므로, 아예 넣지 않는다.
        if (window.isAdmin) {
            var cc = document.getElementById('pkCuratedChip');
            fields.source = (cc && cc.classList.contains('selected')) ? 'curated' : '';
        }

        var btn = document.getElementById('pkSubmitBtn');
        var orig = btn.innerText;
        btn.disabled = true;
        btn.innerText = window.t('processing');
        try {
            // 지도에서 찍었으면 그 좌표, 아니면 주소 지오코딩.
            // 주소가 없거나 지오코딩이 실패해도 등록은 진행한다 — 좌표 없는 크루는 목록에만 뜬다.
            if (window.selectedCoords) {
                fields.coordinates = window.selectedCoords;
            } else if (address) {
                fields.coordinates = await geocode(address).catch(function () { return null; });
            } else {
                fields.coordinates = null;
            }
            if (capturedEditId) {
                await window.updatePickupGame(capturedEditId, fields);
                window.showToast(window.t('pk_updated'));
            } else {
                await window.createPickupGame(fields); // 무로그인 시 내부에서 익명 인증
                window.showToast(window.t('pk_created'));
            }
            window.closePickupModal();
            if (window.currentTab === 'pickup' && window.loadPickupGames) {
                await window.loadPickupGames();
                if (window.renderPickupMarkers) window.renderPickupMarkers();
                if (window.renderPickupList) window.renderPickupList();
                if (window.refreshThisWeek) window.refreshThisWeek();
            }
            if (window.track) window.track('pickup_create', { mode: capturedEditId ? 'edit' : 'create' });
        } catch (e) {
            console.error(e);
            console.warn('픽업 저장 실패:', e); window.showToast(window.t('pk_create_err'));
        } finally {
            btn.disabled = false;
            btn.innerText = orig;
        }
    };
})();
