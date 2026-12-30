// lunchbox.js
// 도시락(Lunchbox) UI: 북마크 슬롯, 편집, 식단표(내 일정·담은 팀·추천)
// Depends on: firebase-init.js (window.firebaseDB, window.firebaseDoc, etc.)
//             club-detail.js  (window.parseScheduleSlots, window.getHourLabel, window.findClub)
//             places.js·places-week.js·places-ui.js (식단표의 내 일정과 추천)
//             window.currentUser, window.currentProfileData, window.renderProfileCard

// ═══════════════════════════════════════════
//  localStorage abstraction layer
// ═══════════════════════════════════════════

var LS_BOOKMARKS_KEY = 'nulloong_bookmarks';
var LS_CUSTOM_TEAMS_KEY = 'nulloong_custom_teams';

function getLocalBookmarks() {
    try {
        var raw = localStorage.getItem(LS_BOOKMARKS_KEY);
        if (raw) {
            var parsed = JSON.parse(raw);
            while (parsed.length < 5) parsed.push(null);
            return parsed.slice(0, 5);
        }
    } catch (e) {
        console.error('getLocalBookmarks error:', e);
    }
    return [null, null, null, null, null];
}

function setLocalBookmarks(slots) {
    try {
        var normalized = slots || [null, null, null, null, null];
        while (normalized.length < 5) normalized.push(null);
        if (normalized.length > 5) normalized = normalized.slice(0, 5);
        localStorage.setItem(LS_BOOKMARKS_KEY, JSON.stringify(normalized));
    } catch (e) {
        console.error('setLocalBookmarks error:', e);
    }
}

function getLocalCustomTeams() {
    try {
        var raw = localStorage.getItem(LS_CUSTOM_TEAMS_KEY);
        if (raw) return JSON.parse(raw);
    } catch (e) {
        console.error('getLocalCustomTeams error:', e);
    }
    return {};
}

function setLocalCustomTeams(teams) {
    try {
        localStorage.setItem(LS_CUSTOM_TEAMS_KEY, JSON.stringify(teams || {}));
    } catch (e) {
        console.error('setLocalCustomTeams error:', e);
    }
}

function getEffectiveBookmarks() {
    if (window.currentProfileData) {
        return window.currentProfileData.bookmarks || [null, null, null, null, null];
    }
    return getLocalBookmarks();
}

function getEffectiveCustomTeams() {
    if (window.currentProfileData) {
        return window.currentProfileData.customTeams || {};
    }
    return getLocalCustomTeams();
}

// ═══════════════════════════════════════════
//  Temp slots abstraction (edit mode)
// ═══════════════════════════════════════════

var localTempSlots = [null, null, null, null, null];
var localCustomTeams = {};

function getTempSlots() {
    if (window.currentProfileData) {
        return window.currentProfileData.tempSlots || [null, null, null, null, null];
    }
    return localTempSlots;
}

function setTempSlots(slots) {
    if (window.currentProfileData) {
        window.currentProfileData.tempSlots = slots;
    } else {
        localTempSlots = slots;
    }
}

// ═══════════════════════════════════════════
//  State variables
// ═══════════════════════════════════════════

var isEditMode = false;
var selectedSlotIndex = null;
var isDietPlanOpen = false;

// ═══════════════════════════════════════════
//  Slot placeholders & colors
// ═══════════════════════════════════════════

// 렌더 시점에 window.t로 현재 언어 적용 (모듈 로드 시점 고정 방지)
var slotPlaceholderKeys = ["lb_slot_rice", "lb_slot_soup", "lb_slot_side1", "lb_slot_side2", "lb_slot_side3"];

var slotColors = ["#fffde7", "#fff3e0", "#f1f8e9", "#fbe9e7", "#f3e5f5"];
var borderColors = ["#fbc02d", "#f57c00", "#689f38", "#d84315", "#8e24aa"];

// ═══════════════════════════════════════════
//  Functions
// ═══════════════════════════════════════════

window.toggleEditMode = function () {
    isEditMode = !isEditMode;
    selectedSlotIndex = null;
    renderLunchboxGrid();
    var btn = document.getElementById('lbEditBtn');
    if (isEditMode) {
        btn.classList.add('editing');
        btn.innerHTML = window.t('lb_done');
    } else {
        btn.classList.remove('editing');
        btn.innerHTML = window.t('lb_edit');
        saveLunchboxToDB();
    }
};

window.toggleDietPlan = function () {
    isDietPlanOpen = !isDietPlanOpen;
    var container = document.getElementById('dietPlanContainer');
    var btn = document.getElementById('dietToggleBtn');
    if (isDietPlanOpen) {
        renderCombinedSchedule();
        container.style.height = '420px';
        container.classList.add('open');
        btn.innerText = window.t('lb_diet_collapse');
    } else {
        container.style.height = '0';
        container.classList.remove('open');
        btn.innerText = window.t('lb_diet');
    }
};

window.addCustomTeam = async function () {
    // 이름·시간을 팝업 하나에서 받는다(예전엔 prompt 두 번)
    var v = await window.nzPrompt({
        title: window.t('lb_add_title'),
        fields: [
            { name: 'name', label: window.t('lb_add_name_label'), value: window.t('lb_add_default'), select: true },
            { name: 'time', label: window.t('lb_add_time_label'), placeholder: window.t('lb_time_default') }
        ],
        confirm: window.t('lb_add_btn'),
        validate: function (x) {
            var e = {};
            if (!x.name) e.name = window.t('lb_add_name_empty');
            if (!x.time) e.time = window.t('lb_add_time_empty');
            return (e.name || e.time) ? e : null;
        }
    });
    if (!v) return;
    var name = v.name;
    var schedule = v.time;

    var newId = "custom_" + Date.now();
    var newTeam = {
        id: newId,
        name: name,
        schedule: schedule,
        schedule_raw: schedule,
        isCustom: true,
        target: window.t('lb_custom_target'),
        address: window.t('lb_custom_addr'),
        lat: null,
        lng: null
    };

    if (window.currentProfileData) {
        if (!window.currentProfileData.customTeams) window.currentProfileData.customTeams = {};
        window.currentProfileData.customTeams[newId] = newTeam;
    } else {
        var teams = getLocalCustomTeams();
        teams[newId] = newTeam;
        setLocalCustomTeams(teams);
        localCustomTeams = teams;
    }

    await window.bookmarkTeam(newId);
};

// 내 일정(js/places-week.js)을 고치고 식단표로 돌아온다
function backToDiet() { window.openLunchbox(true); }
window.openLunchboxWeek = function () {
    window.closeLunchbox();
    window.openMyWeek(backToDiet);
};
function openDietDay(day) {
    if (window.track) window.track('diet_day');
    window.closeLunchbox();
    window.openPlaces(day, backToDiet);
}

function saveLunchboxToDB() {
    var slots = getTempSlots();
    var bookmarks = getEffectiveBookmarks();
    slots = slots || bookmarks || [null, null, null, null, null];
    while (slots.length < 5) slots.push(null);
    if (slots.length > 5) slots = slots.slice(0, 5);

    if (window.currentProfileData) {
        // [Optimistic UI] 즉시 로컬 메모리에 반영
        window.currentProfileData.bookmarks = slots;
        if (typeof window.renderProfileCard === 'function') window.renderProfileCard();
        if (isDietPlanOpen) renderCombinedSchedule();

        // Firestore 비동기 저장 (private 서브컬렉션)
        if (window.currentUser && window.firebaseDB && window.userPrivateRef) {
            window.userPrivateRef(window.currentUser.uid).set({
                bookmarks: slots,
                customTeams: window.currentProfileData.customTeams || {}
            }, { merge: true }).catch(function (e) { console.error("Firebase save failed, but UI applied:", e); });
            // 밥친구에게 보이는 사본도 맞춘다 (js/friends-share.js)
            if (window.syncFriendShare) window.syncFriendShare();
        }
    } else {
        // localStorage fallback
        setLocalBookmarks(slots);
        if (isDietPlanOpen) renderCombinedSchedule();
    }
}

window.bookmarkTeam = async function (teamId) {
    try {
        var slots = getEffectiveBookmarks();
        while (slots.length < 5) slots.push(null);

        if (slots.includes(teamId)) { window.showToast(window.t('lb_already')); return; }

        var emptyIndex = slots.findIndex(function (item) { return item === null; });
        if (emptyIndex === -1) { window.showToast(window.t('lb_full')); return; }

        slots[emptyIndex] = teamId;

        if (window.track) window.track('add_bookmark', { club_id: teamId });

        if (window.currentProfileData) {
            // [Optimistic UI] 즉시 로컬 메모리에 반영
            window.currentProfileData.bookmarks = slots;

            var team = window.findClub(teamId);
            var msg = team && team.isCustom ? window.t('lb_added_custom') : window.t('lb_added_team');
            window.showToast(msg);

            if (typeof window.renderProfileCard === 'function') window.renderProfileCard();

            // Firestore 비동기 저장 (private 서브컬렉션)
            if (window.currentUser && window.firebaseDB && window.userPrivateRef) {
                window.userPrivateRef(window.currentUser.uid).set({
                    bookmarks: slots,
                    customTeams: window.currentProfileData.customTeams || {}
                }, { merge: true }).catch(function (e) { console.error("Firebase update failed, but optimistic UI applied:", e); });
                if (window.syncFriendShare) window.syncFriendShare();
            }
        } else {
            // localStorage fallback
            setLocalBookmarks(slots);
            var team2 = window.findClub(teamId);
            var msg2 = team2 && team2.isCustom ? window.t('lb_added_custom') : window.t('lb_added_team');
            window.showToast(msg2);
        }

        // 도시락 오버레이가 열려 있으면 tempSlots에도 반영
        var overlay = document.getElementById('lunchboxOverlay');
        if (overlay && overlay.style.display === 'flex') {
            var tempSlots = getTempSlots();
            if (!tempSlots || tempSlots.every(function (s) { return s === null; })) {
                tempSlots = [null, null, null, null, null];
            }
            tempSlots[emptyIndex] = teamId;
            setTempSlots(tempSlots);
            renderLunchboxGrid();
            if (isDietPlanOpen) renderCombinedSchedule();
        }

    } catch (e) { console.warn('도시락 담기 실패:', e); window.showToast(window.t('lb_bookmark_fail')); }
};

// diet = 식단표를 펼친 채로(내 일정·하루 지도에서 돌아올 때)
window.openLunchbox = function (diet) {
    var overlay = document.getElementById('lunchboxOverlay');
    isEditMode = false;
    document.getElementById('lbEditBtn').innerHTML = window.t('lb_edit');
    document.getElementById('lbEditBtn').classList.remove('editing');

    isDietPlanOpen = false;
    var dietContainer = document.getElementById('dietPlanContainer');
    dietContainer.style.height = '0';
    dietContainer.classList.remove('open');
    document.getElementById('dietToggleBtn').innerText = window.t('lb_diet');

    var saved = getEffectiveBookmarks();
    var normalized = [null, null, null, null, null];
    for (var i = 0; i < 5; i++) {
        if (i < saved.length) normalized[i] = saved[i];
    }

    setTempSlots(normalized);
    renderLunchboxGrid();
    overlay.style.display = 'flex';
    window.popIn(overlay, 'fabLunchbox');
    if (window.backNav) window.backNav.open('lunchbox', hideLunchbox); // 폰 뒤로가기로 닫기
    if (diet) window.toggleDietPlan();
};

function renderLunchboxGrid() {
    var grid = document.getElementById('lunchboxGrid');
    grid.innerHTML = "";
    var slots = getTempSlots();

    for (var i = 0; i < 5; i++) {
        var teamId = slots[i];
        var div = document.createElement('div');
        div.className = 'lb-cell slot-' + i;

        if (selectedSlotIndex === i) div.classList.add('selected');

        if (teamId !== null) {
            var team = window.findClub(teamId);
            if (team) {
                var displayName = team.isCustom ? "🍙 " + team.name : team.name;
                // XSS 방지: team.name을 textContent로
                var nameSpan = document.createElement('span');
                nameSpan.textContent = displayName;
                div.appendChild(nameSpan);
                div.classList.add('filled');
                appendFriendEye(div, teamId);

                if (isEditMode) {
                    var delBtn = document.createElement('div');
                    delBtn.className = 'lb-del-btn';
                    delBtn.innerText = '✕';
                    (function (idx) {
                        delBtn.addEventListener('click', function (e) {
                            e.stopPropagation();
                            deleteSlot(idx);
                        });
                        div.onclick = function () { handleSlotClick(idx); };
                    })(i);
                    div.appendChild(delBtn);
                } else {
                    (function (t) {
                        div.onclick = function () {
                            // 도시락을 닫고 상세를 연다 — 뒤로가기 칸은 상세가 이어받는다(js/back-nav.js)
                            window.closeLunchbox();
                            window.openClubDetail(t.id);
                        };
                    })(team);
                }
            } else {
                // 삭제된 팀 처리
                div.innerHTML = '<span></span>';
                div.firstChild.textContent = window.t('lb_deleted_team');
                div.classList.add('filled');
                if (isEditMode) {
                    var delBtn2 = document.createElement('div');
                    delBtn2.className = 'lb-del-btn';
                    delBtn2.innerText = '✕';
                    (function (idx) {
                        delBtn2.addEventListener('click', function (e) {
                            e.stopPropagation();
                            deleteSlot(idx);
                        });
                    })(i);
                    div.appendChild(delBtn2);
                }
            }
        } else {
            div.innerHTML = '<span class="lb-placeholder">' + window.t(slotPlaceholderKeys[i]) + '</span>';
            div.classList.add('empty');
            if (isEditMode) {
                (function (idx) {
                    div.onclick = function () { handleSlotClick(idx); };
                })(i);
            }
        }
        grid.appendChild(div);
    }
}
window.renderLunchboxGrid = renderLunchboxGrid;

// 밥친구에게 보이기(눈 스위치). 로그인했을 때만. 편집 모드에서만 바꿀 수 있고,
// 숨긴 칸은 평소에도 빗금 + 작은 눈 표시로 남아 나에게는 계속 보인다.
// 설정 하나로 모든 밥친구에게 같게 — js/friends-share.js.
var EYE_ON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>';
var EYE_OFF = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 13.5l11-11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
function appendFriendEye(div, teamId) {
    if (!window.currentProfileData || !window.isFriendHidden) return;
    var hidden = window.isFriendHidden(teamId);
    if (hidden) div.classList.add('fr-hidden');
    if (!isEditMode && !hidden) return;
    var eye = document.createElement(isEditMode ? 'button' : 'span');
    eye.className = 'lb-eye' + (hidden ? ' off' : '');
    eye.innerHTML = hidden ? EYE_OFF : EYE_ON;   // 고정 SVG — 사용자 입력 아님
    eye.setAttribute('aria-label', window.t(hidden ? 'lb_eye_off' : 'lb_eye_on'));
    eye.title = window.t(hidden ? 'lb_eye_off' : 'lb_eye_on');
    if (isEditMode) {
        eye.type = 'button';
        eye.addEventListener('click', function (e) {
            e.stopPropagation();
            window.setFriendHidden(teamId, !hidden).then(renderLunchboxGrid, renderLunchboxGrid);   // 실패하면 되돌린 상태로
            renderLunchboxGrid();
        });
    }
    div.appendChild(eye);
}

function dietButton(cls, label, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
}
function dietTime(evt) { return window.i18nDay(evt.day) + ' ' + window.placeClock(evt.start) + '~' + window.placeClock(evt.end); }
// 내 일정: 장소 그림만. 누르면 고친다
function mineBlock(evt, list) {
    var spot = list[evt.row.place], name = spot ? spot.name : '';
    var b = dietButton('diet-mine', [name || window.t('wk_title'), dietTime(evt)].join(' '), window.openLunchboxWeek);
    if (spot) b.appendChild(window.placeIcon(spot.name));
    return b;
}
// 추천: 그 시간에 갈 수 있는 곳의 수. 누르면 그 요일의 지도
function cellBlock(evt) {
    var b = dietButton('diet-cell', dietTime(evt) + ' ' + window.tf('pl_found', { n: evt.count }), function () { openDietDay(evt.day); });
    b.textContent = evt.count;
    return b;
}

function renderCombinedSchedule() {
    var container = document.getElementById('dietPlanBody');
    container.innerHTML = '';

    var slots = getTempSlots();
    var allEvents = [];
    var DAYS = window.PLACE_DAYS;

    // 세 겹: 내 일정(회색) · 담은 팀과 직접 추가한 운동(칸 색) · 갈 수 있는 곳의 수(연한 칸). 시각은 분
    slots.forEach(function (teamId, idx) {
        var team = teamId !== null && window.findClub(teamId);
        if (!team) return;
        var map = window.parseScheduleSlots(team.schedule); // 하루 두 타임이면 둘 다
        DAYS.forEach(function (day) {
            (map[day] || []).forEach(function (s) {
                var start = s.startH * 60 + s.startM, end = s.endH * 60 + s.endM;
                allEvents.push({
                    kind: 'team', day: day, start: start, end: end > start ? end : 1440,
                    teamName: team.name, slotIdx: idx, isCustom: team.isCustom
                });
            });
        });
    });
    // 내 일정이 있으면 오늘부터 7일(비는 날은 빠진다), 없으면 늘 월~일
    var places = window.loadPlaces(), me = places.me && window.placeMeNow(places.me), week = window.placeWeek();
    var hasMine = !!me && places.me.rows.some(function (r) { return r.days.length; });
    if (me) week.forEach(function (w) {
        var day = w.day;
        if (window.placePlayOn(places.me, w) && places.list.length) {
            var found = window.findForDay(window.clubs, window.pickupGames, {
                list: places.list, me: me, day: day, mode: places.mode, parse: window.parseScheduleSlots
            });
            window.placeCells(found, allEvents.filter(function (e) { return e.day === day; })).forEach(function (c) {
                allEvents.push({ kind: 'cell', day: day, start: c.start, end: c.end, count: c.count });
            });
        }
        window.placeBusy(me.rows, day).forEach(function (b) {
            allEvents.push({ kind: 'mine', day: day, start: b.start, end: b.end, row: b.row });
        });
    });

    var minH = 18, maxH = 22;
    if (allEvents.length) {
        minH = Math.min.apply(null, allEvents.map(function (e) { return e.start / 60; }));
        maxH = Math.max.apply(null, allEvents.map(function (e) { return e.end / 60; }));
    }
    var displayStart = Math.max(6, Math.floor(minH) - 1);
    var displayEnd = Math.min(24, Math.ceil(maxH) + 1);
    var totalHours = displayEnd - displayStart;

    var availableHeight = 300;
    var calculatedHeight = availableHeight / totalHours;
    var ROW_HEIGHT = Math.max(hasMine ? 20 : 30, calculatedHeight); // 내 일정이 깔리면 하루가 길다. 아침부터 밤까지 한눈에

    // 보이는 시간 안으로 잘라 놓는다. 모두 밖이면 그리지 않는다
    function place(box, evt) {
        var top = Math.max(evt.start / 60, displayStart), end = Math.min(evt.end / 60, displayEnd);
        if (end <= top) return false;
        box.style.top = (top - displayStart) * ROW_HEIGHT + 'px';
        box.style.height = Math.max((end - top) * ROW_HEIGHT - 2, 20) + 'px';
        return true;
    }

    var days = hasMine ? week.map(function (w) { return w.day; }) : DAYS;
    var headerRow = document.createElement('div');
    headerRow.className = 'diet-header-row';
    headerRow.innerHTML = '<div class="diet-time-col header-corner"></div>';
    days.forEach(function (d, i) {
        headerRow.innerHTML += '<div class="diet-day-col header">' + window.i18nDay(d) +
            (hasMine ? '<small>' + +week[i].date.slice(5, 7) + '/' + +week[i].date.slice(8) + '</small>' : '') + '</div>';
    });
    container.appendChild(headerRow);

    var bodyWrapper = document.createElement('div');
    bodyWrapper.className = 'diet-body-wrapper';

    var totalContentHeight = totalHours * ROW_HEIGHT;

    var timeCol = document.createElement('div');
    timeCol.className = 'diet-time-col';
    timeCol.style.height = totalContentHeight + 'px';

    for (var h = displayStart; h < displayEnd; h++) {
        var label = document.createElement('div');
        label.className = 'diet-time-label';
        label.style.height = ROW_HEIGHT + 'px';
        label.innerText = window.getHourLabel(h);
        timeCol.appendChild(label);
    }
    bodyWrapper.appendChild(timeCol);

    days.forEach(function (day) {
        var dayCol = document.createElement('div');
        dayCol.className = 'diet-day-col';
        dayCol.style.height = totalContentHeight + 'px';

        for (var h2 = displayStart; h2 < displayEnd; h2++) {
            var line = document.createElement('div');
            line.className = 'diet-grid-line';
            line.style.height = ROW_HEIGHT + 'px';
            dayCol.appendChild(line);
        }

        // 내 일정은 바탕에, 담은 팀과 추천은 그 위에
        allEvents.filter(function (e) { return e.day === day && e.kind !== 'team'; }).forEach(function (evt) {
            var box = evt.kind === 'mine' ? mineBlock(evt, places.list) : cellBlock(evt);
            if (place(box, evt)) dayCol.appendChild(box);
        });

        var dayEvents = allEvents.filter(function (e) { return e.day === day && e.kind === 'team'; }).sort(function (a, b) { return a.start - b.start; });

        dayEvents.forEach(function (evt, i) {
            var indent = 0;
            for (var j = 0; j < i; j++) {
                var prev = dayEvents[j];
                if (evt.start < prev.end && evt.end > prev.start) {
                    indent++;
                }
            }
            if (indent > 2) indent = 0;

            var eventDiv = document.createElement('div');
            eventDiv.className = 'diet-event';
            if (!place(eventDiv, evt)) return;
            eventDiv.style.left = (indent * 10) + '%';
            eventDiv.style.width = (95 - (indent * 5)) + '%';
            eventDiv.style.zIndex = indent + 2;

            eventDiv.style.backgroundColor = slotColors[evt.slotIdx];
            eventDiv.style.borderLeft = '4px solid ' + borderColors[evt.slotIdx];

            var nameDisplay = evt.isCustom ? "🍙" + evt.teamName : evt.teamName;
            // XSS 방지: teamName을 textContent로
            var titleSpan = document.createElement('span');
            titleSpan.className = 'evt-title';
            titleSpan.textContent = nameDisplay;
            eventDiv.appendChild(titleSpan);

            dayCol.appendChild(eventDiv);
        });

        bodyWrapper.appendChild(dayCol);
    });

    container.appendChild(bodyWrapper);
}
window.renderCombinedSchedule = renderCombinedSchedule;

// 공유(포장하기)가 화면과 '같은' 도시락을 그리도록 슬롯을 노출한다.
// 편집 중이면 tempSlots, 아니면 저장된 북마크 — 화면 렌더와 같은 기준.
window.getShareSlots = function () {
    var t = getTempSlots();
    var hasTemp = t && t.some(function (v) { return v != null; });
    return (hasTemp ? t : getEffectiveBookmarks()) || [null, null, null, null, null];
};

function handleSlotClick(index) {
    var tempSlots = getTempSlots();
    if (selectedSlotIndex === null) {
        selectedSlotIndex = index;
    } else {
        if (selectedSlotIndex !== index) {
            var temp = tempSlots[selectedSlotIndex];
            tempSlots[selectedSlotIndex] = tempSlots[index];
            tempSlots[index] = temp;
            setTempSlots(tempSlots);
        }
        selectedSlotIndex = null;
    }
    renderLunchboxGrid();
    if (isDietPlanOpen) renderCombinedSchedule();
}

// 묻지 않고 바로 빼고, 되돌릴 기회를 준다
function deleteSlot(index) {
    var slots = getTempSlots(), taken = slots[index];
    if (window.track) window.track('remove_bookmark'); // 앱 패리티 W4
    slots[index] = null;
    putSlots(slots);
    window.showToast(window.t('lb_removed'), {
        ms: 5000,
        action: window.t('undo'),
        onAction: function () {
            var now = getTempSlots();
            var at = now[index] === null ? index : now.indexOf(null); // 그새 자리를 옮겼으면 빈칸으로
            if (at < 0) return;
            now[at] = taken;
            setTempSlots(now);
            if (!isEditMode) saveLunchboxToDB();
            putSlots(now);
        }
    });
}
function putSlots(slots) {
    setTempSlots(slots);
    renderLunchboxGrid();
    if (isDietPlanOpen) renderCombinedSchedule();
}

// 뒤로가기로 닫힐 때(back-nav 가 칸을 이미 뺐다)
function hideLunchbox() {
    if (isEditMode) saveLunchboxToDB();
    window.hideToast(); // 닫은 뒤의 되돌리기는 엉뚱한 칸을 건드릴 수 있다
    window.popOut(document.getElementById('lunchboxOverlay'), 'fabLunchbox');
}

window.closeLunchbox = function () {
    hideLunchbox();
    if (window.backNav) window.backNav.closed('lunchbox');
};

// 언어 전환 시 도시락 오버레이가 열려 있으면 슬롯/식단표 재렌더링
document.addEventListener('nurungji:langchange', function () {
    var overlay = document.getElementById('lunchboxOverlay');
    if (!overlay || overlay.style.display !== 'flex') return;
    var editBtn = document.getElementById('lbEditBtn');
    if (editBtn) editBtn.innerHTML = isEditMode ? window.t('lb_done') : window.t('lb_edit');
    var dietBtn = document.getElementById('dietToggleBtn');
    if (dietBtn) dietBtn.innerText = isDietPlanOpen ? window.t('lb_diet_collapse') : window.t('lb_diet');
    renderLunchboxGrid();
    if (isDietPlanOpen) renderCombinedSchedule();
});
