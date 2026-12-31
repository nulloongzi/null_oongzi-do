// registration.js
// In-app team registration with Firebase Storage photo upload
// Depends on: firebase-init.js, map-core.js (window.map, window.allClubs, window.refreshMarkers, window.initMarkers, window.clusterer, window.markers)

window.selectedCoords = null;
window.editingClubId = null; // 편집 모드: club.id 설정 시 submitRegistration이 수정 경로로 분기
window._regResumePending = false; // 로그인 게이트: 로그인 후 자동 재제출 대기 플래그

// ── 폼 상단 배너 — 칸 하나에 묶이지 않는 흐름 안내(주소를 못 찾아 지도로 넘어감, 저장 실패 등).
// 칸의 입력 실수는 그 칸 아래에 쓴다(window.fieldError, js/field-error.js).
window.showRegError = function (msg) {
    var box = document.getElementById('regError');
    if (!box) { window.showToast(msg); return; } // 폴백
    box.textContent = msg;
    box.style.display = 'block';
    var body = box.parentElement;
    if (body && typeof body.scrollTo === 'function') { body.scrollTo({ top: 0, behavior: window.calmMotion() ? 'auto' : 'smooth' }); }
    else if (body) { body.scrollTop = 0; }
};

window.clearRegError = function () {
    var box = document.getElementById('regError');
    if (box) { box.textContent = ''; box.style.display = 'none'; }
    // 필수 필드 하이라이트 해제
    ['regName', 'regAddress'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.classList.remove('reg-invalid');
    });
    var chips = document.getElementById('regTargetChips');
    if (chips) chips.classList.remove('reg-invalid');
    if (window.clearFieldErrors) window.clearFieldErrors('regModalOverlay');
};

window.generateTimeOptions = function () {
    var options = '';
    for (var i = 6; i <= 23; i++) {
        var hour = i < 10 ? '0' + i : '' + i;
        options += '<option value="' + hour + ':00">' + hour + ':00</option>';
        options += '<option value="' + hour + ':30">' + hour + ':30</option>';
    }
    return options;
};

// 운동시간 "블록": 한 시간대(시작~종료)에 여러 요일을 칩으로 선택.
// 저장 시 선택 요일마다 schedule_raw 엔트리로 전개됨(getScheduleData 참고).
// prefill = { days:['월','수'], start:'19:00', end:'22:00' }
window.addScheduleBlock = function (prefill, containerId) {
    prefill = prefill || {};
    var container = document.getElementById(containerId || 'scheduleContainer');
    var block = document.createElement('div');
    block.className = 'sched-block';

    var days = ['월', '화', '수', '목', '금', '토', '일'];
    var dayKey = { '월': 'd_mon', '화': 'd_tue', '수': 'd_wed', '목': 'd_thu', '금': 'd_fri', '토': 'd_sat', '일': 'd_sun' };
    var selectedDays = prefill.days || [];
    var chipsHtml = days.map(function (d) {
        var sel = selectedDays.indexOf(d) !== -1 ? ' selected' : '';
        return '<div class="chip sched-day-chip' + sel + '" data-day="' + d + '" data-i18n="' + dayKey[d] + '" onclick="toggleRegChip(this)">' + window.i18nDay(d) + '</div>';
    }).join('');

    var timeOpts = window.generateTimeOptions();
    var startVal = prefill.start || '19:00';
    var endVal = prefill.end || '22:00';
    var startOpts = timeOpts.replace('"' + startVal + '"', '"' + startVal + '" selected');
    var endOpts = timeOpts.replace('"' + endVal + '"', '"' + endVal + '" selected');

    block.innerHTML =
        '<div class="sched-day-chips">' + chipsHtml + '</div>' +
        '<div class="sched-time-row">' +
            '<select class="sched-start">' + startOpts + '</select>' +
            '<span class="sched-tilde">~</span>' +
            '<select class="sched-end">' + endOpts + '</select>' +
            '<button type="button" class="sched-block-del" onclick="this.closest(\'.sched-block\').remove()" title="삭제">🗑</button>' +
        '</div>';

    container.appendChild(block);
};
// 하위호환 별칭 (기존 호출부 대비)
window.addScheduleRow = window.addScheduleBlock;

window.getScheduleData = function (containerId) {
    var container = document.getElementById(containerId || 'scheduleContainer');
    if (!container) return { raw: [], text: '' };
    var rawList = [];
    var textParts = [];

    var blocks = container.children;
    for (var b = 0; b < blocks.length; b++) {
        var block = blocks[b];
        var startEl = block.querySelector('.sched-start');
        var endEl = block.querySelector('.sched-end');
        if (!startEl || !endEl) continue;
        var start = startEl.value;
        var end = endEl.value;
        // 선택된 요일 칩마다 한 엔트리로 전개 (요일 0개 블록은 무시)
        var chips = block.querySelectorAll('.sched-day-chip.selected');
        for (var c = 0; c < chips.length; c++) {
            var day = chips[c].getAttribute('data-day');
            rawList.push({ day: day, start: start, end: end });
            textParts.push(day + ' ' + start + '~' + end);
        }
    }

    return {
        raw: rawList,
        text: textParts.join(', ')
    };
};

// ── 대상(target) 칩 입력 ──
// 저장 포맷은 기존과 동일한 쉼표결합 한글 문자열 → 필터·기존 데이터와 하위호환.
window.toggleRegChip = function (el) {
    el.classList.toggle('selected');
};

window.getRegTargetValue = function () {
    var chips = document.querySelectorAll('#regTargetChips .reg-target-chip.selected');
    var vals = Array.prototype.map.call(chips, function (c) { return c.getAttribute('data-val'); });
    var base = vals.join(', ');
    var noteEl = document.getElementById('regTargetNote');
    var note = noteEl ? noteEl.value.trim() : '';
    if (note) base += (base ? ' (' + note + ')' : note);
    return base;
};

// 기존 target 문자열 → 칩 프리셀렉트 (부분일치). 잔여 표현은 메모로 복원 못 하므로 비움.
// schedule 텍스트 → 폼 블록. schedule_raw 가 없는 문서(구글시트 접수분)용.
//
// club-detail.js 의 parseScheduleSlots 를 그대로 쓴다 — 상세 시간표가 보여주는
// 것과 폼이 보여주는 것이 어긋나면 안 된다. 같은 (시작~종료)끼리 묶어 한
// 블록에 여러 요일 칩으로 복원한다(schedule_raw 경로와 같은 모양).
window.scheduleBlocksFromText = function (text) {
    if (!text || !window.parseScheduleSlots) return [];
    var map = window.parseScheduleSlots(text);
    var DAYS = ['월', '화', '수', '목', '금', '토', '일'];
    function hhmm(h, m) {
        return (h < 10 ? '0' + h : '' + h) + ':' + (m < 10 ? '0' + m : '' + m);
    }
    var groups = [], index = {};
    DAYS.forEach(function (day) {
        (map[day] || []).forEach(function (d) { // 하루 두 타임도 그대로 되살린다
            var start = hhmm(d.startH, d.startM || 0);
            var end = hhmm(d.endH, d.endM || 0);
            var key = start + '|' + end;
            if (!Object.prototype.hasOwnProperty.call(index, key)) {
                index[key] = groups.length;
                groups.push({ start: start, end: end, days: [] });
            }
            groups[index[key]].days.push(day);
        });
    });
    return groups;
};

// 저장된 target 문자열을 칩 + 메모로 되돌린다.
//
// getRegTargetValue 는 `성인, 대학생 (구력 1년 이상)` 처럼 합쳐서 저장한다.
// 예전엔 복원할 때 칩만 고르고 메모칸은 무조건 비웠는데, 그러면 수정하러
// 들어온 사람이 기타란을 다시 쳐야 했고 — 더 나쁘게는 **그대로 저장하면
// 괄호 안이 소리 없이 사라졌다.**
//
// 괄호가 없어도 칩으로 설명되지 않는 글자가 남으면(칩 도입 전 자유입력분,
// 예: `성인 남녀`) 그걸 메모로 살린다. 버리는 것보다 낫다.
window.parseTargetValue = function (targetStr, knownValues) {
    var s = String(targetStr == null ? '' : targetStr).trim();
    var known = knownValues || [];
    var note = '';
    var base = s;

    var m = s.match(/^([\s\S]*?)\s*\(([^()]*)\)\s*$/);
    if (m) { base = m[1]; note = m[2].trim(); }

    var chips = known.filter(function (v) { return base.indexOf(v) !== -1; });

    if (!m) {
        // 괄호가 없을 때만 잔여 검사 — 괄호가 있으면 메모는 이미 그 안에 있다.
        var leftover = base;
        chips.forEach(function (v) { leftover = leftover.split(v).join(' '); });
        leftover = leftover.replace(/[,·/]+/g, ' ').trim();
        if (leftover) note = leftover;
    }
    return { chips: chips, note: note };
};

window.setRegTargetValue = function (targetStr) {
    var chipEls = document.querySelectorAll('#regTargetChips .reg-target-chip');
    var known = Array.prototype.map.call(chipEls, function (c) {
        return c.getAttribute('data-val');
    });
    var parsed = window.parseTargetValue(targetStr, known);
    Array.prototype.forEach.call(chipEls, function (c) {
        c.classList.toggle('selected', parsed.chips.indexOf(c.getAttribute('data-val')) !== -1);
    });
    var noteEl = document.getElementById('regTargetNote');
    if (noteEl) noteEl.value = parsed.note;
};

window.openRegistrationModal = function () {
    try {
        // 편집 모드 초기화 (이전 openEditModal 흔적 제거)
        window.editingClubId = null;
        if (window.clearRegError) window.clearRegError();
        // 선택 정보 섹션은 신규 등록 시 접힌 상태로 시작 (체감 길이 축소)
        var optDetails = document.getElementById('regOptional');
        if (optDetails) optDetails.open = false;
        var submitBtn = document.getElementById('regSubmitBtn');
        if (submitBtn) submitBtn.innerText = window.t('reg_submit');
        window.setRegTargetValue(''); // 칩/메모 초기화
        window.setReelInputLocked(document.getElementById('regReel'), false); // 숨김 팀 편집 흔적 해제
        document.getElementById('regModalTitle').innerText = window.t('reg_title');
        // 관리자 전용 필드는 신규 등록 시에는 숨김
        var ownerGroup = document.getElementById('adminOwnerGroup');
        if (ownerGroup) ownerGroup.style.display = 'none';

        var schedContainer = document.getElementById('scheduleContainer');
        if (schedContainer && schedContainer.children.length === 0) {
            window.addScheduleBlock();
        }

        document.getElementById('regModalOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('register', window.closeRegistrationModal); // 폰 뒤로가기로 닫기
        if (window.track) window.track('registration_open', { mode: 'create' });
        console.log('Successfully opened registration modal');
    } catch (e) {
        console.error('Error opening registration modal:', e);
    }
};

// 뒤로가기로 닫힐 때도 이걸 부른다(back-nav 가 칸을 이미 뺐으면 closed 는 아무것도 안 한다)
window.closeRegistrationModal = function () {
    if (window.backNav) window.backNav.closed('register');
    document.getElementById('regModalOverlay').style.display = 'none';
    window.editingClubId = null; // 편집 모드 초기화
    window.selectedCoords = null;
    window._regResumePending = false; // 로그인 게이트 대기 해제
    if (window.clearRegError) window.clearRegError();
};

// 편집 모달 열기: 기존 등록 폼에 값 미리 채우고, submit 시 update 경로로 분기
window.openEditModal = function (club) {
    if (!club) return;
    if (!window.canModifyClub || !window.canModifyClub(club)) {
        window.showToast(window.t('reg_no_edit_perm'));
        return;
    }
    try {
        if (window.clearRegError) window.clearRegError();
        // 편집 시에는 기존 값 확인/수정을 위해 선택 정보 섹션을 펼쳐둠
        var optDetails = document.getElementById('regOptional');
        if (optDetails) optDetails.open = true;
        // 제목과 버튼 라벨 변경
        var titleEl = document.getElementById('regModalTitle');
        if (titleEl) titleEl.innerText = window.t('reg_edit_title');
        var submitBtn = document.getElementById('regSubmitBtn');
        if (submitBtn) submitBtn.innerText = window.t('reg_edit_submit');

        // 편집 대상 id 설정
        window.editingClubId = club.id;
        // 기존 좌표 프리필(앱과 동일): 주소를 안 고치면 재지오코딩 없이 피커로 찍은 핀을 보존한다.
        // 주소 입력을 직접 수정하면 regAddress의 oninput이 selectedCoords를 리셋해 새 주소로 재지오코딩된다.
        window.selectedCoords =
            (club.coordinates && club.coordinates.lat != null && club.coordinates.lng != null)
                ? { lat: club.coordinates.lat, lng: club.coordinates.lng }
                : null;

        // 기본 필드 채우기
        document.getElementById('regName').value = club.name || '';
        window.setRegTargetValue(club.target || '');
        var noAddr = window.isPinPlaceholder(club.address);
        document.getElementById('regAddress').value = noAddr ? '' : (club.address || '');
        if (noAddr && window.selectedCoords) window.fillPinAddress('regAddress', window.selectedCoords);
        // 이미 '대략만'인 팀은 체크가 켜진 채로 열려야 한다. 꺼진 채로 열리면
        // 다른 항목만 고쳐 저장해도 정확한 위치로 되돌아간다.
        var areaEl = document.getElementById('regAreaOnly');
        if (areaEl) areaEl.checked = window.isAreaOnly(club);
        document.getElementById('regPrice').value = club.price || '';
        // insta/link는 평탄화된 값이 있을 수 있고, contact 중첩 객체에 있을 수도 있음
        var insta = club.insta || (club.contact && club.contact.insta) || '';
        var link = club.link || (club.contact && club.contact.link) || '';
        document.getElementById('regInsta').value = insta;
        document.getElementById('regLink').value = link;
        document.getElementById('regReel').value =
            (club.insta_reels && club.insta_reels.length ? club.insta_reels
                : (club.insta_reel ? [club.insta_reel] : [])).join('\n');
        // 운영자가 릴스를 숨긴 팀은 입력칸을 잠근다. 로드 때 릴스를 걷어냈으므로 운영자에게도
        // 빈 칸이다 — 열어두면 저장 한 번에 숨긴 원본이 지워진다. 해제는 콘솔에서 reels_hidden 을 끈다.
        window.setReelInputLocked(document.getElementById('regReel'), club.reels_hidden === true);

        // 관리자 전용: 소유자 지정 필드
        var ownerGroup = document.getElementById('adminOwnerGroup');
        var ownerInput = document.getElementById('regOwnerEmail');
        if (ownerGroup && ownerInput) {
            if (window.isAdmin) {
                ownerGroup.style.display = 'block';
                ownerInput.value = ''; // 기본 비움 (미변경)
                // 현재 소유자의 닉네임으로 힌트 표시 (이메일은 비공개 서브컬렉션으로 이동됨)
                if (club.registered_by) {
                    window.firebaseDB.collection('users').doc(club.registered_by).get()
                        .then(function (d) {
                            if (d.exists) {
                                var nick = d.data().full_nickname || d.data().nickname || club.registered_by;
                                ownerInput.placeholder = window.tf('reg_owner_hint', { nick: nick });
                            }
                        }).catch(function () { /* ignore */ });
                } else {
                    ownerInput.placeholder = window.t('reg_owner_none');
                }
            } else {
                ownerGroup.style.display = 'none';
            }
        }

        // 스케줄 블록 재구성: 같은 (시작~종료) 시간대끼리 묶어 한 블록에 여러 요일 칩으로 복원
        var sc = document.getElementById('scheduleContainer');
        if (sc) sc.innerHTML = '';
        if (Array.isArray(club.schedule_raw) && club.schedule_raw.length > 0) {
            var groups = []; // [{start, end, days:[]}], 출현순 유지
            var groupIndex = {};
            club.schedule_raw.forEach(function (row) {
                if (!row || !row.start || !row.end || !row.day) return;
                var key = row.start + '|' + row.end;
                if (!groupIndex.hasOwnProperty(key)) {
                    groupIndex[key] = groups.length;
                    groups.push({ start: row.start, end: row.end, days: [] });
                }
                var g = groups[groupIndex[key]];
                if (g.days.indexOf(row.day) === -1) g.days.push(row.day);
            });
            if (groups.length === 0) {
                window.addScheduleBlock();
            } else {
                groups.forEach(function (g) {
                    window.addScheduleBlock({ days: g.days, start: g.start, end: g.end });
                });
            }
        } else {
            // schedule_raw 가 없는 문서 — 구글시트로 접수된 초기 팀들이 그렇다.
            // 예전엔 여기서 빈 블록만 띄워서, 수정하러 온 사람이 멀쩡히 저장돼
            // 있던 운동 시간을 처음부터 다시 입력해야 했다(화면엔 시간표가
            // 보이는데 폼만 비어 있으니 더 헷갈린다). 텍스트를 파싱해 되살린다.
            var restored = window.scheduleBlocksFromText
                ? window.scheduleBlocksFromText(club.schedule) : [];
            if (restored.length) {
                restored.forEach(function (g) { window.addScheduleBlock(g); });
            } else {
                window.addScheduleBlock();
            }
        }

        document.getElementById('regModalOverlay').style.display = 'flex';
        if (window.backNav) window.backNav.open('register', window.closeRegistrationModal);
    } catch (e) {
        console.error('Error opening edit modal:', e);
    }
};

function generateId() {
    // 암호학적 난수 기반 12자 id (Math.random 충돌·추측 위험 제거)
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var crypto = window.crypto || window.msCrypto;
    if (crypto && crypto.getRandomValues) {
        var arr = new Uint8Array(12);
        crypto.getRandomValues(arr);
        var s = '';
        for (var i = 0; i < arr.length; i++) s += chars.charAt(arr[i] % 36);
        return s;
    }
    // 폴백 (구형 브라우저)
    return Math.random().toString(36).substring(2, 14);
}

// 주소 → 좌표. 주소로 못 찾으면 **장소 이름**으로 한 번 더 찾는다.
//
// addressSearch 는 주소만 안다. 그런데 이 폼의 주소칸에는 '석관중', '잠실학생체육관'
// 처럼 체육관·학교 이름이 들어오는 게 자연스럽다 — 동호회는 "어느 체육관에서
// 하느냐"로 기억되기 때문이다. 그때 addressSearch 는 0건을 돌려주고, 사용자는
// 멀쩡한 입력을 해놓고도 지도에서 핀을 직접 찍어야 했다.
//
// keywordSearch 는 index.html 이 이미 libraries=services 로 불러오고 있어
// 추가 로딩이 없다. 주소 문자열도 함께 처리하므로 주소 검색 실패분도 일부 건진다.
// 실패 시 GEOCODE_FAIL 로 throw — 호출부는 지도 피커로 폴백한다.
// opts.quiet: 등록 계측을 남기지 않는다(내 장소)
window.geocodeOrPlace = function (address, opts) {
    return new Promise(function (resolve, reject) {
        var svc = kakao.maps.services;
        function ok(r) { return { lat: parseFloat(r.y), lng: parseFloat(r.x) }; }

        // 장소 검색은 좁은 질의부터 넓은 질의까지 차례로 시도한다. 예전엔 입력을
        // 통째로 한 번만 던지고 0건이면 포기해서, "광남초등학교 체육관" 처럼
        // 시설 종류가 뒤에 붙은 흔한 표기가 그대로 실패했다(지도에서 핀을 직접 찍어야 했다).
        var variants = window.placeQueryVariants(address);
        function tryPlace(i) {
            if (i >= variants.length) { reject(new Error('GEOCODE_FAIL')); return; }
            new svc.Places().keywordSearch(variants[i], function (places, pStatus) {
                if (pStatus === svc.Status.OK && places[0]) {
                    if (window.track && !(opts && opts.quiet)) {
                        window.track('registration_geocode_place_hit', { variant: i });
                    }
                    var pl = places[0];
                    // 무엇에 매칭됐는지 함께 돌려준다 — 확인 화면이 "광남초등학교로
                    // 찾았어요" 라고 말해줘야 사용자가 맞는지 판단할 수 있다.
                    resolve(Object.assign(ok(pl), {
                        source: 'place',
                        placeName: pl.place_name || '',
                        roadAddress: pl.road_address_name || pl.address_name || ''
                    }));
                } else {
                    tryPlace(i + 1);
                }
            });
        }

        new svc.Geocoder().addressSearch(address, function (result, status) {
            if (status === svc.Status.OK && result[0]) {
                var r = result[0];
                resolve(Object.assign(ok(r), {
                    source: 'address',
                    placeName: '',
                    roadAddress: (r.road_address && r.road_address.address_name) || r.address_name || ''
                }));
                return;
            }
            tryPlace(0);
        });
    });
};

// 뭉갠 좌표 → 시군구 라벨. 주소 문자열에서 행정구역을 못 찾았을 때만 쓴다.
// 이미 격자로 반올림한 좌표를 넘기므로, 이 호출이 정확한 위치를 흘리지 않는다.
window.reverseAreaLabel = function (coords) {
    return new Promise(function (resolve) {
        if (!window.kakao || !kakao.maps || !kakao.maps.services) { resolve(''); return; }
        try {
            new kakao.maps.services.Geocoder().coord2Address(
                coords.lng, coords.lat, function (result, status) {
                    if (status !== kakao.maps.services.Status.OK || !result[0]) { resolve(''); return; }
                    var a = result[0].road_address || result[0].address;
                    resolve(a ? window.areaLabel(a.address_name) : '');
                });
        } catch (e) { resolve(''); }
    });
};

// ── Map picker ──

// 지도 picker 사용 중에도 편집 모드 상태를 보존하기 위해, 모달 닫기/재열기 대신
// overlay visibility만 토글. opts로 복귀 오버레이/주소 입력칸을 받아 동호회·픽업 공용.
window.startMapPicker = function (opts) {
    opts = opts || {};
    window._mpReturn = opts.overlay || 'regModalOverlay';
    window._mpInput = opts.input || 'regAddress';
    // 확인 모드: 지오코딩 결과가 맞는지 보여주고 고칠 기회를 준다.
    // 일반 모드(지도에서 찾기)와 달리 주소칸을 덮어쓰지 않는다 — 사용자가 적은
    // '광남초등학교 체육관' 이 팀을 찾는 사람들의 검색어이기도 하다.
    window._mpConfirmMode = !!opts.confirm;
    window._mpResolve = opts.resolve || null;

    var panel = document.getElementById('mpConfirmPanel');
    if (panel) panel.style.display = window._mpConfirmMode ? 'block' : 'none';
    var btn = document.getElementById('mpConfirmBtn');
    if (btn) btn.textContent = window.t(window._mpConfirmMode ? 'mp_confirm_here' : 'mp_confirm');

    if (window._mpConfirmMode && opts.center && window.map) {
        window.map.setCenter(new kakao.maps.LatLng(opts.center.lat, opts.center.lng));
        // 건물 한 채를 구분할 수 있는 배율까지 당긴다. 멀리서 보면 '맞다'고
        // 눌러버리기 쉽고, 그게 지금 문제의 원인이다.
        if (window.map.getLevel() > 3) window.map.setLevel(3);
    }

    document.getElementById(window._mpReturn).style.display = 'none';
    document.getElementById('mapPickerOverlay').style.display = 'block';
    // 뒤로가기는 폼이 아니라 지도 고르기만 끝낸다(취소와 같음)
    if (window.backNav) window.backNav.open('mapPicker', function () { finishMapPicker({ ok: false }); });
};

// 지오코딩 결과를 지도에 보여주고 확인받는다. 사용자가 옮겼으면 옮긴 좌표를 준다.
window.confirmLocationOnMap = function (coords, meta) {
    return new Promise(function (resolve) {
        var lines = [];
        if (meta && meta.placeName) lines.push(window.tf('mp_matched_place', { name: meta.placeName }));
        if (meta && meta.roadAddress) lines.push(window.tf('mp_matched_addr', { addr: meta.roadAddress }));
        var el = document.getElementById('mpMatched');
        if (el) el.textContent = lines.join(' · ');
        window.startMapPicker({ confirm: true, center: coords, resolve: resolve });
    });
};

// 좌표로 찾은 주소 한 줄: 도로명, 없으면 지번. 카카오는 도로명 앞을 '충청남도'처럼 길게 주는데
// 지역 필터는 '충남'으로 시작하는지를 보므로 짧은 이름으로 맞춘다.
// 서버 functions/lib/place-search.js pinAddress 와 같은 규칙.
window.pinAddress = function (doc) {
    var a = doc && (doc.road_address || doc.address);
    if (!a || !a.address_name) return '';
    return a.region_1depth_name ? a.address_name.replace(/^\S+/, a.region_1depth_name) : a.address_name;
};

// 예전에 핀 주소를 못 읽었을 때 주소칸에 넣던 문구. 주소가 아니므로 빈칸으로 본다.
window.isPinPlaceholder = function (address) {
    return ['지도에서 선택된 위치', 'Location picked on map'].indexOf(String(address || '').trim()) !== -1;
};

// 핀 위치의 주소를 읽어 주소칸을 채운다. 못 읽으면 한 번 더 묻고, 그래도 안 되면 안내 문구를
// 주소인 척 넣지 않고 직접 적어 달라고 한다. 이때 적는 주소는 핀을 지우지 않는다(addressTyped).
window.fillPinAddress = function (inputId, coords, done) {
    var input = document.getElementById(inputId);
    var before = input.value;
    function ask(retry) {
        new kakao.maps.services.Geocoder().coord2Address(coords.lng, coords.lat, function (result, status) {
            var St = kakao.maps.services.Status;
            if (status !== St.OK && status !== St.ZERO_RESULT && retry) { ask(false); return; }
            var addr = status === St.OK ? window.pinAddress(result[0]) : '';
            // 묻는 사이 창을 닫았거나 다른 핀을 골랐으면 늦은 답은 버린다
            var stale = window.selectedCoords !== coords || input.value !== before;
            if (!stale && addr) input.value = addr;
            if (done) done();
            if (!stale && !addr) {
                window._typedPin = coords;
                if (window.track) window.track('registration_pin_address_fail');
                window.fieldError(inputId, window.t('reg_pin_no_addr'));
            }
        });
    }
    ask(true);
};

// 주소칸을 직접 고치면 옛 좌표를 버리고 새 주소로 다시 찾는다. 다만 핀 주소를 못 읽어
// 사람이 대신 적는 중이면 방금 찍은 핀을 지킨다.
window.addressTyped = function () {
    if (window.selectedCoords && window._typedPin === window.selectedCoords) return;
    window.selectedCoords = null;
};

function finishMapPicker(result) {
    var resolve = window._mpResolve;
    if (window.backNav) window.backNav.closed('mapPicker');
    window._mpConfirmMode = false;
    window._mpResolve = null;
    document.getElementById('mapPickerOverlay').style.display = 'none';
    document.getElementById(window._mpReturn || 'regModalOverlay').style.display = 'flex';
    if (resolve) resolve(result);
}

window.cancelMapPicker = function () {
    finishMapPicker({ ok: false });
};

window.confirmMapPicker = function () {
    if (!window.map) return;
    var center = window.map.getCenter();
    var coords = { lat: center.getLat(), lng: center.getLng() };
    window.selectedCoords = coords;

    // 확인 모드에서는 주소칸을 그대로 둔다. 사용자가 적은 표현이 곧 검색어이고,
    // 여기서 도로명으로 갈아끼우면 '내가 쓴 게 왜 바뀌었지' 가 된다.
    if (window._mpConfirmMode) {
        finishMapPicker({ ok: true, coords: coords });
        return;
    }

    window.fillPinAddress(window._mpInput || 'regAddress', coords, function () {
        finishMapPicker({ ok: true, coords: coords });
    });
};

// ── Submit registration ──

window.submitRegistration = async function () {
    if (window.clearRegError) window.clearRegError();

    if (!window.currentUser) {
        // 로그인 게이트: 폼 내용을 버리지 않고 로그인 유도 → 로그인 성공 시 자동 재제출.
        if (window.track) window.track('registration_login_gate');
        window._regResumePending = true;
        document.getElementById('regModalOverlay').style.display = 'none';
        var hint = document.getElementById('regLoginHint');
        if (hint) hint.style.display = 'block';
        if (window.showProfileCard) window.showProfileCard(false);
        else document.getElementById('profileOverlay').style.display = 'flex';
        return;
    }

    // 편집 모드 여부를 진입 시점에 즉시 캡처 (async 흐름 중 변경 방지)
    var __capturedEditingClubId = window.editingClubId;

    var name = document.getElementById('regName').value.trim();
    var target = window.getRegTargetValue();
    var address = document.getElementById('regAddress').value.trim();

    if (!name || !target || !address) {
        // 비어 있는 칸마다 그 칸 아래에 이유를 적고, 첫 칸으로 데려간다
        var missing = [];
        if (!name) missing.push(['regName', 'reg_err_name']);
        if (!target) missing.push(['regTargetChips', 'reg_err_target']);
        if (!address) missing.push(['regAddress', 'reg_err_addr']);
        missing.forEach(function (m, i) { window.fieldError(m[0], window.t(m[1]), { focus: i === 0 }); });
        return;
    }

    var scheduleData = window.getScheduleData();
    var schedule = scheduleData.text;
    var schedule_raw = scheduleData.raw;
    var price = document.getElementById('regPrice').value.trim();
    var insta = document.getElementById('regInsta').value.trim();
    var link = document.getElementById('regLink').value.trim();
    // 멀티 릴스(앱 패리티): 한 줄에 하나, 각각 permalink 검증. reel=첫 항목(웹 호환 단일).
    // 잠긴 칸(운영자가 숨긴 팀)은 릴스 필드를 보내지 않는다.
    var reelEl = document.getElementById('regReel');
    var reelsLocked = !!reelEl.disabled;
    var reelResult = window.collectReelLines(reelsLocked ? '' : reelEl.value);
    if (reelResult.error) {
        window.fieldError('regReel', reelResult.error === 'too_many'
            ? window.tf('reels_too_many', { max: window.MAX_REELS })
            : window.t('insta_reel_invalid'));
        return;
    }
    var reels = reelResult.reels;
    var reel = reels.length ? reels[0] : '';

    // 길이 가드 (DoS · 도큐먼트 비대화 방지)
    if (name.length > 60) { window.fieldError('regName', window.t('reg_name_max')); return; }
    if (target.length > 80) { window.fieldError('regTargetChips', window.t('reg_target_max')); return; }
    if (address.length > 200) { window.fieldError('regAddress', window.t('reg_addr_max')); return; }
    if (price.length > 100) { window.fieldError('regPrice', window.t('reg_price_max')); return; }

    // insta 핸들 검증: 빈 값은 허용, 입력했으면 형식 통과해야 함
    if (insta) {
        var safeInsta = window.sanitizeInstaHandle(insta);
        if (!safeInsta) {
            window.fieldError('regInsta', window.t('reg_insta_invalid'));
            return;
        }
        insta = safeInsta;
    }

    // link 검증: 빈 값은 허용, 입력했으면 http(s) 스킴이어야 함
    if (link) {
        var safeLink = window.sanitizeUrl(link);
        if (safeLink === '#' || !safeLink) {
            window.fieldError('regLink', window.t('reg_link_invalid'));
            return;
        }
        link = safeLink;
    }

    // 릴스/게시물 링크 검증: 빈 값 허용, 입력했으면 공개 인스타 permalink여야 함
    // (릴스 검증은 위 멀티 릴스 루프에서 완료)

    var btn = document.getElementById('regSubmitBtn');
    btn.innerText = window.t('processing');
    btn.disabled = true;

    try {
        // Geocode address to coordinates
        //
        // selectedCoords 가 비어 있다 = 이번 제출에서 새로 지오코딩한다는 뜻이다
        // (주소칸 oninput 이 값을 지운다). 그때만 확인 단계를 거친다 — 지도에서
        // 이미 찍었거나, 주소를 안 건드린 수정에는 군더더기를 붙이지 않는다.
        var coords;
        var needsConfirm = !window.selectedCoords;
        if (window.selectedCoords) {
            coords = window.selectedCoords;
        } else {
            try {
                coords = await window.geocodeOrPlace(address);
            } catch (geoErr) {
                // 지오코딩 실패 → 하드 블록 대신 지도 피커로 폴백 유도.
                // 피커에서 위치 확정 시 selectedCoords가 채워지고 주소칸도 갱신되어,
                // 다시 '등록하기'를 누르면 지오코딩 없이 그대로 진행된다.
                if (window.track) window.track('registration_geocode_fail');
                btn.innerText = window.t('reg_submit');
                btn.disabled = false;
                window.showRegError(window.t('reg_addr_geocode_fallback'));
                window.startMapPicker();
                return;
            }
        }

        // 찾은 위치를 보여주고 확인받는다. 예전엔 조용히 저장해서, 같은 이름의
        // 학교가 여러 개이거나 시설어를 뗀 질의가 다른 동네를 집어도 아무도
        // 몰랐다 — 틀린 좌표는 나중에 신고로 돌아온다.
        if (needsConfirm) {
            btn.innerText = window.t('reg_submit');
            btn.disabled = false;
            var picked = await window.confirmLocationOnMap(coords, coords);
            if (!picked.ok) return;   // 취소 → 폼으로 돌아간다(입력은 그대로)
            coords = picked.coords;   // 사용자가 옮겼을 수 있다
            btn.innerText = window.t('processing');
            btn.disabled = true;
        }

        // ── 위치 공개 수준 ──
        // '대략만'을 골랐으면 **여기서** 값을 뭉갠다. 화면에서만 흐리는 건 소용이
        // 없다 — clubs 는 allow read: if true 라 Firestore 를 직접 읽으면 정확한
        // 값이 그대로 나온다. 원본 주소는 브라우저 밖으로 나가지 않는다.
        var areaOnlyEl = document.getElementById('regAreaOnly');
        var areaOnly = !!(areaOnlyEl && areaOnlyEl.checked);
        if (areaOnly) {
            coords = {
                lat: window.roundToAreaGrid(coords.lat),
                lng: window.roundToAreaGrid(coords.lng)
            };
            var label = window.areaLabel(address);
            if (!label) {
                // "하남종합운동장국민체육센터" 처럼 주소가 아예 없는 입력. 뭉갠
                // 좌표를 거꾸로 물어 시군구를 얻는다. 그마저 실패하면 저장을
                // 멈춘다 — 라벨이 없다고 원문을 그대로 두면 흐리려던 게 무의미해진다.
                label = await window.reverseAreaLabel(coords);
            }
            if (!label) {
                btn.innerText = window.t('reg_submit');
                btn.disabled = false;
                window.showRegError(window.t('reg_area_label_fail'));
                return;
            }
            address = label;
        }

        var isEditing = !!__capturedEditingClubId;
        var clubId = isEditing ? __capturedEditingClubId : generateId();

        if (isEditing) {
            // 편집 모드: 소유자/관리자 필드만 업데이트, metadata/is_verified/registered_by 보존
            var updatePayload = {
                name: name,
                target: target,
                address: address,
                coordinates: coords,
                location_precision: areaOnly ? 'area' : 'exact',
                schedule: schedule,
                schedule_raw: schedule_raw,
                price: price,
                contact: { insta: insta, link: link },
                insta_reel: reel,
                insta_reels: reels,
                "metadata.updated_at": window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date(),
                // 소유자가 폼을 저장한 것 = 정보가 지금도 맞다고 확인한 것.
                // guidelines.html 2-3 의 '최종 확인일'이 이 값이다.
                last_verified_at: window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date()
            };
            if (reelsLocked) {
                delete updatePayload.insta_reel;
                delete updatePayload.insta_reels;
            }

            // 관리자 전용: 소유자 지정. users.email이 비공개 서브컬렉션으로
            // 옮겨졌으므로 Cloud Function adminReassignOwner(onCall)를 호출하여
            // Admin SDK로 email→uid 조회 + clubs.registered_by 업데이트한다.
            var newOwnerUid = null;
            if (window.isAdmin) {
                var ownerEmailEl = document.getElementById('regOwnerEmail');
                var ownerEmail = ownerEmailEl ? ownerEmailEl.value.trim().toLowerCase() : '';
                if (ownerEmail) {
                    var reassign = window.firebaseCallable && window.firebaseCallable('adminReassignOwner');
                    if (!reassign) {
                        throw new Error(window.t('reg_cf_uninit'));
                    }
                    try {
                        var result = await reassign({ clubId: clubId, email: ownerEmail });
                        newOwnerUid = result && result.data && result.data.uid;
                    } catch (e) {
                        var msg = (e && e.message) ? e.message : window.t('reg_owner_fail');
                        throw new Error(msg);
                    }
                }
            }

            // adminReassignOwner이 이미 registered_by를 갱신했으므로 update payload에서는 제외.
            await window.firebaseDB.collection("clubs").doc(clubId).update(updatePayload);

            window.showToast(window.t('reg_updated'));

            // 메모리 내 객체 업데이트 (lat/lng 평탄화 포함)
            var existing = window.allClubs.find(function (c) { return String(c.id) === String(clubId); });
            if (existing) {
                existing.name = name;
                existing.target = target;
                existing.address = address;
                existing.coordinates = coords;
                existing.lat = coords.lat;
                existing.lng = coords.lng;
                existing.schedule = schedule;
                existing.schedule_raw = schedule_raw;
                existing.price = price;
                existing.contact = { insta: insta, link: link };
                existing.insta = insta;
                existing.link = link;
                if (!reelsLocked) {
                    existing.insta_reel = reel;
                    existing.insta_reels = reels;
                }
                // adminReassignOwner 는 관리자 명단도 새 소유자 한 명으로 바꾼다.
                if (newOwnerUid) {
                    existing.registered_by = newOwnerUid;
                    existing.admins = [newOwnerUid];
                }
            }
        } else {
            // 신규 등록 모드
            var newClub = {
                id: clubId,
                name: name,
                target: target,
                is_verified: false,
                registered_by: window.currentUser.uid,
                address: address,
                coordinates: coords,
                location_precision: areaOnly ? 'area' : 'exact',
                schedule: schedule,
                schedule_raw: schedule_raw,
                price: price,
                contact: { insta: insta, link: link },
                insta_reel: reel,
                insta_reels: reels,
                // 급구는 인증된 팀만 켤 수 있다(규칙이 새 팀의 급구 켜기를 거부) — 꺼진 채로 시작
                is_urgent: false,
                urgent_msg: "",
                last_verified_at: window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date(),
                data_status: "active", // active | needs_check | dormant (관리자가 조정)
                metadata: {
                    created_at: window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date(),
                    updated_at: window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date(),
                    status: "approved",
                    submitted_by: window.currentUser.uid
                }
            };

            if (window.firebaseSetDoc && window.firebaseDoc && window.firebaseDB) {
                await window.firebaseSetDoc(window.firebaseDoc(window.firebaseDB, "clubs", newClub.id), newClub);
            } else if (window.firebaseAddDoc && window.firebaseDB) {
                await window.firebaseAddDoc(window.firebaseCollection(window.firebaseDB, "clubs"), newClub);
            } else {
                console.error("Firebase DB is not initialized properly");
            }

            window.showToast(window.t('reg_registered'));

            // Update frontend: add to map
            newClub.lat = coords.lat;
            newClub.lng = coords.lng;
            newClub.insta = insta;
            newClub.link = link;
            newClub.insta_reel = reel;
            newClub.insta_reels = reels;
            window.clubs.push(newClub);
            window.allClubs.push(newClub);
        }

        // Re-render markers (수정/등록 모두) — initMarkers 가 이전 마커·라벨·원을 먼저 걷는다
        if (window.initMarkers) window.initMarkers();
        if (window.refreshThisWeek) window.refreshThisWeek(); // 일정이 바뀌었을 수 있다

        if (window.track) window.track('club_register', { mode: isEditing ? 'edit' : 'create' });

        window.closeRegistrationModal();

        // Clear form fields
        var fieldIds = ['regName', 'regAddress', 'regPrice', 'regInsta', 'regLink', 'regReel'];
        for (var f = 0; f < fieldIds.length; f++) {
            var el = document.getElementById(fieldIds[f]);
            if (el) el.value = '';
        }
        window.setRegTargetValue(''); // 대상 칩/메모 초기화
        window.selectedCoords = null;
        document.getElementById('scheduleContainer').innerHTML = '';
        window.addScheduleBlock();

    } catch (error) {
        console.error(error);
        window.showRegError(window.t('reg_error')); // 원문은 console 로
    } finally {
        btn.innerText = window.t('reg_submit');
        btn.disabled = false;
    }
};

// ── 로그인 게이트 자동 재개 ──
// setupAuthListener가 실제 로그인 성공 직후 호출한다. 로그인 게이트로 중단됐던
// 등록을 폼 내용 그대로 이어서 자동 재제출한다. 사용자가 로그인 없이 오버레이를
// 닫으면 toggleProfileCard가 폼을 복원하고 이 플래그를 해제한다.
window.resumePendingRegistration = function () {
    if (!window._regResumePending) return;
    window._regResumePending = false;
    var hint = document.getElementById('regLoginHint');
    if (hint) hint.style.display = 'none';
    var prof = document.getElementById('profileOverlay');
    if (prof) prof.style.display = 'none';
    document.getElementById('regModalOverlay').style.display = 'flex';
    if (window.backNav) window.backNav.open('register', window.closeRegistrationModal);
    window.submitRegistration();
};
