// friends-share.js — 밥친구 2단계: 친구에게 보이는 도시락(식단표) 공유.
//
// 비공개 도시락(users/{uid}/private/profile)을 친구에게 여는 대신, **보이기로 켠 팀만**
// 담은 사본을 users/{uid}/shared/lunchbox 에 둔다. 숨긴 팀은 처음부터 사본에 쓰지 않는다 —
// 받는 쪽 화면에서 가리는 게 아니라 데이터가 안 간다(firestore.rules 가 친구만 읽게 한다).
//
// 설정은 하나(모든 밥친구에게 같은 도시락):
//   private.friend_hidden   [팀id]   숨긴 팀 (도시락 편집의 눈 스위치)
//   private.friend_hide_all bool     식단표 전부 숨기기
//   private.friend_share_ok bool     첫 밥친구 때 '보일 팀' 확인을 마쳤나
// 확인 전에는 사본을 쓰지 않는다 — 기본이 전부 보이기라, 모르는 사이에 공개되는 일이 없게.
//
// Depends on: friends.js (friendState), lunchbox.js, club-detail.js (parseScheduleSlots),
//             data.js (findClub), i18n.js
(function () {
    // ── 순수 규칙 (tests/friends-share.test.js) ──────────────────────
    // 저장된 도시락 → 친구용 사본. 칸 순서를 지키고 빈칸·숨긴 팀은 뺀다.
    // 직접 추가한 팀은 id 가 친구에게 의미가 없으니 이름·일정만 담는다.
    function buildSharedLunchbox(bookmarks, customTeams, hidden, hideAll) {
        var out = { teams: [], custom: [], hide_all: !!hideAll };
        if (hideAll) return out;
        var hid = (hidden || []).map(String);   // 옛 숫자 id 도 문자열로 비교
        (bookmarks || []).slice(0, 5).forEach(function (id) {
            if (id == null || hid.indexOf(String(id)) !== -1) return;
            var c = customTeams && customTeams[id];
            if (c) {
                out.custom.push({
                    name: String(c.name || '').slice(0, 80),
                    schedule: String(c.schedule || '').slice(0, 600)
                });
            } else {
                out.teams.push(String(id));
            }
        });
        return out;
    }
    function sharedEqual(a, b) {
        if (!a || !b) return false;
        return JSON.stringify([a.teams, a.custom, !!a.hide_all]) === JSON.stringify([b.teams, b.custom, !!b.hide_all]);
    }
    // 팀 목록([{name, schedule}]) → 식단표 이벤트 [{day, start, end, name, slot}]
    function scheduleEvents(entries, parse) {
        parse = parse || window.parseScheduleSlots;
        var out = [];
        (entries || []).forEach(function (e, i) {
            var m = parse ? parse(e.schedule) || {} : {};
            Object.keys(m).forEach(function (day) {
                [].concat(m[day]).forEach(function (d) { // 하루 두 타임이면 둘 다
                    out.push({
                        day: day,
                        start: d.startH + (d.startM || 0) / 60,
                        end: d.endH + (d.endM || 0) / 60,
                        name: e.name,
                        slot: e.slot != null ? e.slot : i
                    });
                });
            });
        });
        return out;
    }
    // 합석: 같은 동호회(id) · 같은 요일 · 30분 이상 겹치는 시간. 직접 추가한 팀은 같은 팀인지
    // 알 수 없어서 넣지 않는다. mine/theirs 는 [{id, events:[{day,start,end}]}] — 양쪽 모두
    // 친구에게 공개한 팀이어야 한다(숨긴 팀까지 세면 두 사람의 숫자가 달라져 숨긴 팀이 드러난다).
    var MEAL_MIN_H = 0.5;
    function mealOverlaps(mine, theirs) {
        var out = [], seen = {};
        (mine || []).forEach(function (m) {
            (theirs || []).forEach(function (o) {
                if (!m.id || m.id !== o.id) return;
                (m.events || []).forEach(function (a) {
                    (o.events || []).forEach(function (b) {
                        if (a.day !== b.day) return;
                        var s = Math.max(a.start, b.start), e = Math.min(a.end, b.end);
                        if (e - s < MEAL_MIN_H) return;
                        var k = m.id + '|' + a.day + '|' + s + '|' + e;
                        if (seen[k]) return;
                        seen[k] = 1;
                        out.push({ id: m.id, day: a.day, start: s, end: e });
                    });
                });
            });
        });
        return out;
    }
    // 합석 단계: 같이 다니는 팀 수 → 1 한 숟갈 · 2 한 그릇 · 3 한솥밥(3팀 이상).
    // 한 주 횟수로 세지 않는다 — 주 3회 하는 팀 하나를 같이 다니는 것도 팀 하나다.
    function warmthTier(teams) { return teams >= 3 ? 3 : teams >= 2 ? 2 : teams >= 1 ? 1 : 0; }
    // 합석 칸 목록 → 같이 다니는 팀 수(동호회 id 중복 제거)
    function mealTeams(overlaps) {
        var ids = [];
        (overlaps || []).forEach(function (o) { if (ids.indexOf(o.id) === -1) ids.push(o.id); });
        return ids.length;
    }
    // 포장하기 카드에 넣을 밥친구: 합석 있는 친구만, 전부 숨긴 친구는 빼고, 같은 팀 많은 순(같으면 이름순) 최대 max.
    // n 은 같이 다니는 팀 수다.
    function pickCardFriends(entries, max) {
        return (entries || []).filter(function (f) { return f && f.n > 0 && !f.hidden; })
            .sort(function (a, b) { return (b.n - a.n) || String(a.name).localeCompare(String(b.name), 'ko'); })
            .slice(0, max || 4);
    }
    // 합석 목록 정렬(요일 → 시작 시각) · 시각 표기 "19–22" / "19:30–22"
    var DAY_ORDER = ['월', '화', '수', '목', '금', '토', '일'];
    function sortOverlaps(list) {
        return (list || []).slice().sort(function (a, b) {
            return (DAY_ORDER.indexOf(a.day) - DAY_ORDER.indexOf(b.day)) || (a.start - b.start);
        });
    }
    function fmtHour(v) {
        var h = Math.floor(v), m = Math.round((v - h) * 60);
        return m ? h + ':' + (m < 10 ? '0' : '') + m : String(h);
    }
    function fmtRange(a, b) { return fmtHour(a) + '–' + fmtHour(b); }
    window.friendSharePure = {
        buildSharedLunchbox: buildSharedLunchbox, sharedEqual: sharedEqual, scheduleEvents: scheduleEvents,
        mealOverlaps: mealOverlaps, warmthTier: warmthTier, mealTeams: mealTeams, pickCardFriends: pickCardFriends,
        sortOverlaps: sortOverlaps, fmtRange: fmtRange
    };

    function prof() { return window.currentProfileData; }
    function uid() { return window.friendState && window.friendState.uid; }
    function db() { return window.firebaseDB; }
    function sharedRef(u) { return db().collection('users').doc(u).collection('shared').doc('lunchbox'); }
    function privateSet(data) {
        var u = uid();
        if (!u || !db() || !window.userPrivateRef) return Promise.resolve();
        return window.userPrivateRef(u).set(data, { merge: true });
    }

    // ── 내 설정 ──────────────────────────────────────────────────
    window.isFriendHidden = function (id) {
        var p = prof();
        return !!(p && (p.friend_hidden || []).map(String).indexOf(String(id)) !== -1);
    };
    window.isFriendHideAll = function () { var p = prof(); return !!(p && p.friend_hide_all); };
    window.needsFriendShareConfirm = function () {
        var p = prof(), s = window.friendState;
        return !!(p && s && s.uid && s.friends.length > 0 && !p.friend_share_ok);
    };

    window.setFriendHidden = function (id, hide) {
        var p = prof();
        if (!p || !id) return Promise.resolve();
        var before = (p.friend_hidden || []).slice();
        var list = before.filter(function (x) { return String(x) !== String(id); });
        if (hide) list.push(id);
        p.friend_hidden = list;   // 낙관적으로 먼저 보여주고, 저장이 실패하면 되돌린다
        if (window.track) window.track('friend_team_visibility', { hidden: hide ? 1 : 0 });
        return privateSet({ friend_hidden: list }).then(window.syncFriendShare, function (e) { p.friend_hidden = before; throw e; });
    };
    window.setFriendHideAll = function (v) {
        var p = prof();
        if (!p) return Promise.resolve();
        var before = !!p.friend_hide_all;
        p.friend_hide_all = !!v;
        if (window.track) window.track('friend_hide_all', { on: v ? 1 : 0 });
        return privateSet({ friend_hide_all: !!v }).then(window.syncFriendShare, function (e) { p.friend_hide_all = before; throw e; });
    };
    // 첫 밥친구 때 '보일 팀' 확인. hiddenIds 는 체크를 끈 팀.
    window.confirmFriendShare = function (hiddenIds) {
        var p = prof();
        if (!p) return Promise.resolve();
        var hidden = (hiddenIds || []).slice();
        if (window.track) window.track('friend_share_confirm', { hidden: hidden.length });
        // 서버에 저장된 뒤에만 로컬 플래그를 켠다 — 실패했는데 켜져 있으면 다음 도시락 저장이 사본을 써 버린다
        return privateSet({ friend_hidden: hidden, friend_share_ok: true }).then(function () {
            p.friend_hidden = hidden;
            p.friend_share_ok = true;
            return window.syncFriendShare();
        });
    };

    // ── 사본 동기화 ─────────────────────────────────────────────
    // 도시락 저장·설정 변경 때 부른다. 내용이 같으면 쓰지 않는다 — updated_at 이 곧 '도시락 바뀜' 신호라서.
    var lastShared = null, lastLoadedFor = null;
    window.syncFriendShare = function () {
        var u = uid(), p = prof();
        if (!u || !p || !db() || !p.friend_share_ok) return Promise.resolve();
        var want = buildSharedLunchbox(p.bookmarks, p.customTeams, p.friend_hidden, p.friend_hide_all);
        var ready = lastLoadedFor === u ? Promise.resolve() : sharedRef(u).get().then(function (snap) {
            lastLoadedFor = u;
            lastShared = snap.exists ? snap.data() : null;
        }).catch(function () { lastLoadedFor = u; });
        return ready.then(function () {
            if (sharedEqual(want, lastShared)) return;
            var doc = { teams: want.teams, custom: want.custom, hide_all: want.hide_all, updated_at: window.firebaseServerTimestamp() };
            return sharedRef(u).set(doc).then(function () { lastShared = want; });
        }).then(function () {
            // 내 공개 팀이 바뀌면 합석도 바뀐다 — 🍚 버블 알림를 다시 맞춘다
            if (window.syncFriendsBadge) window.syncFriendsBadge();
        }).catch(function (e) { console.warn('밥친구 도시락 공유 실패:', e && e.message); });
    };
    window.resetFriendShareCache = function () { lastShared = null; lastLoadedFor = null; friendCache = {}; };

    // ── 친구 도시락 ─────────────────────────────────────────────
    // uid → { status: 'ok'|'none'|'hidden', teams:[{id,name,schedule,slot}], updatedMs }
    var friendCache = {};
    function toMs(t) { return t && t.toMillis ? t.toMillis() : (t && t.seconds ? t.seconds * 1000 : 0); }

    window.loadFriendLunchbox = function (other, force) {
        if (!force && friendCache[other]) return Promise.resolve(friendCache[other]);
        if (!db()) return Promise.resolve({ status: 'none', teams: [] });
        return sharedRef(other).get().then(function (snap) {
            var r;
            if (!snap.exists) r = { status: 'none', teams: [], updatedMs: 0 };
            else {
                var d = snap.data() || {};
                var teams = [];
                (d.teams || []).forEach(function (id) {
                    var c = window.findClub ? window.findClub(id) : null;
                    if (c) teams.push({ id: id, name: c.name || '', schedule: c.schedule || '' });
                });
                (d.custom || []).forEach(function (c, i) {
                    if (!c || typeof c !== 'object') return;   // 이상한 항목 하나 때문에 도시락 전체가 안 보이지 않게
                    teams.push({ id: 'custom_' + i, name: String(c.name || ''), schedule: String(c.schedule || ''), isCustom: true });
                });
                teams.forEach(function (t, i) { t.slot = i; });
                r = { status: d.hide_all ? 'hidden' : 'ok', teams: d.hide_all ? [] : teams, updatedMs: toMs(d.updated_at) };
            }
            friendCache[other] = r;
            return r;
        }).catch(function () { return { status: 'none', teams: [] }; });
    };
    window.peekFriendLunchbox = function (other) { return friendCache[other] || null; };

    // '도시락 바뀜': 친구 사본의 updated_at 이 마지막으로 본 시각보다 뒤면. 처음 보는 친구는
    // 기준만 잡는다(새 친구를 '바뀜'으로 띄우지 않는다). 기준은 이 기기에만 둔다.
    // 기기 저장 키는 계정별 — 한 기기에서 계정을 바꿔도 '본 시각'이 섞이지 않게
    function seenKey() { return 'nurungji_friend_lb_seen:' + (uid() || ''); }
    function seenMap() { try { return JSON.parse(localStorage.getItem(seenKey()) || '{}'); } catch (e) { return {}; } }
    function saveSeen(m) { try { localStorage.setItem(seenKey(), JSON.stringify(m)); } catch (e) { } }
    window.isFriendLunchboxChanged = function (other) {
        var r = friendCache[other];
        if (!r || !r.updatedMs) return false;
        var m = seenMap();
        if (m[other] == null) { m[other] = r.updatedMs; saveSeen(m); return false; }
        return r.updatedMs > m[other];
    };
    window.markFriendLunchboxSeen = function (other) {
        var r = friendCache[other];
        if (!r || !r.updatedMs) return;
        var m = seenMap(); m[other] = r.updatedMs; saveSeen(m);
    };

    // 내 식단표 이벤트(보는 사람은 나라서 숨긴 팀도 포함한다)
    window.myFriendEvents = function () {
        var p = prof();
        if (!p) return [];
        var entries = [];
        (p.bookmarks || []).slice(0, 5).forEach(function (id, i) {
            if (id == null) return;
            var t = window.findClub ? window.findClub(id) : null;
            if (t) entries.push({ name: t.name || '', schedule: t.schedule || '', slot: i });
        });
        return scheduleEvents(entries);
    };

    // ── 합석 ─────────────────────────────────────────────
    // 내 쪽은 친구에게 실제로 보이는 팀만 센다 — 확인 전이거나 전부 숨기기면 합석도 없다.
    function clubEntry(id) {
        var c = window.findClub ? window.findClub(id) : null;
        return c ? { id: id, events: scheduleEvents([{ name: c.name || '', schedule: c.schedule || '' }]) } : null;
    }
    window.myMealTeams = function () {
        var p = prof();
        if (!p || !p.friend_share_ok || p.friend_hide_all) return [];
        return buildSharedLunchbox(p.bookmarks, p.customTeams, p.friend_hidden, false).teams
            .map(clubEntry).filter(Boolean);
    };
    // 친구 한 명과의 이번 주 합석 { n, tier, overlaps }. 친구 도시락은 캐시(loadFriendLunchbox)에서.
    window.friendMeal = function (other) {
        var r = window.peekFriendLunchbox(other);
        if (!r || r.status !== 'ok') return { n: 0, teams: 0, tier: 0, overlaps: [] };
        var theirs = r.teams.filter(function (t) { return !t.isCustom; }).map(function (t) { return clubEntry(t.id); }).filter(Boolean);
        var ov = mealOverlaps(window.myMealTeams(), theirs);
        var teams = mealTeams(ov);
        // n: 합석 칸 수(겹쳐 보기·합석 목록용) · teams: 같이 다니는 팀 수(단계 기준)
        return { n: ov.length, teams: teams, tier: warmthTier(teams), overlaps: ov };
    };

    // ── 겹쳐 보기 식단표 (DOM) ──────────────────────────────────
    // 친구 칸은 도시락 색으로 채우고, 내 칸은 점선, 합석 칸은 금빛으로 맨 위에 얹는다.
    var FILL = ['#FDE293', '#FABD7B', '#B3D099', '#EB9E88', '#C68ED3'];
    var RAIL = ['#FBC02D', '#F57C00', '#689F38', '#D84315', '#8E24AA'];
    var DAYS = ['월', '화', '수', '목', '금', '토', '일'];

    window.renderFriendTimetable = function (host, mine, theirs, meals) {
        host.innerHTML = '';
        meals = meals || [];
        var all = mine.concat(theirs);
        if (!theirs.length) {
            var p = document.createElement('p');
            p.className = 'fr-note center';
            p.textContent = window.t('fr_tt_empty');
            host.appendChild(p);
            return;
        }
        var minH = 24, maxH = 0;
        all.forEach(function (e) { if (e.start < minH) minH = e.start; if (e.end > maxH) maxH = e.end; });
        var h0 = Math.min(22, Math.max(6, Math.floor(minH) - 1));
        var h1 = Math.min(24, Math.max(h0 + 3, Math.ceil(maxH) + 1));
        var span = h1 - h0;

        var box = document.createElement('div');
        box.className = 'fr-tt';
        var head = document.createElement('div');
        head.className = 'fr-tt-head';
        head.appendChild(document.createElement('span'));
        DAYS.forEach(function (d) {
            var s = document.createElement('span');
            s.textContent = window.i18nDay ? window.i18nDay(d) : d;
            head.appendChild(s);
        });
        box.appendChild(head);

        var body = document.createElement('div');
        body.className = 'fr-tt-body';
        body.style.height = Math.max(180, span * 22) + 'px';
        var hours = document.createElement('div');
        hours.className = 'fr-tt-hours';
        var every = span > 8 ? 2 : 1;
        for (var h = h0; h <= h1; h++) {
            if ((h - h0) % every !== 0 && h !== h1) continue;
            var lb = document.createElement('span');
            lb.style.top = ((h - h0) / span * 100) + '%';
            lb.textContent = String(h);
            hours.appendChild(lb);
        }
        body.appendChild(hours);

        DAYS.forEach(function (day) {
            var col = document.createElement('div');
            col.className = 'fr-tt-col';
            function block(e, cls) {
                var b = document.createElement('div');
                b.className = 'fr-tt-blk ' + cls;
                b.style.top = ((e.start - h0) / span * 100) + '%';
                b.style.height = Math.max(4, (e.end - e.start) / span * 100) + '%';
                if (cls === 'gs') {
                    b.title = window.t('fr_tt_meal_legend') + ' · ' + day + ' ' + fmtH(e.start) + '–' + fmtH(e.end);
                    var g = document.createElement('span');
                    g.textContent = window.t('fr_tt_meal');
                    b.appendChild(g);
                    col.appendChild(b);
                    return;
                }
                if (cls === 'fr') {
                    b.style.background = FILL[e.slot % 5];
                    b.style.borderLeftColor = RAIL[e.slot % 5];
                }
                b.title = e.name + ' · ' + day + ' ' + fmtH(e.start) + '–' + fmtH(e.end);
                var t = document.createElement('span');
                t.textContent = e.name;
                b.appendChild(t);
                col.appendChild(b);
            }
            theirs.filter(function (e) { return e.day === day; }).forEach(function (e) { block(e, 'fr'); });
            mine.filter(function (e) { return e.day === day; }).forEach(function (e) { block(e, 'me'); });
            meals.filter(function (e) { return e.day === day; }).forEach(function (e) { block(e, 'gs'); });
            body.appendChild(col);
        });
        box.appendChild(body);
        host.appendChild(box);

        var legend = document.createElement('div');
        legend.className = 'fr-tt-legend';
        legend.innerHTML = '<span><i class="me"></i></span><span><i class="fr"></i></span>' + (meals.length ? '<span><i class="gs"></i></span>' : '');
        legend.children[0].appendChild(document.createTextNode(window.t('fr_tt_me')));
        legend.children[1].appendChild(document.createTextNode(window.t('fr_tt_friend')));
        if (meals.length) legend.children[2].appendChild(document.createTextNode(window.t('fr_tt_meal_legend')));
        host.appendChild(legend);
    };
    function fmtH(v) {
        var h = Math.floor(v), m = Math.round((v - h) * 60);
        return h + ':' + (m < 10 ? '0' : '') + m;
    }
})();
