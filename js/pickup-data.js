// pickup-data.js
// 픽업 스팟 데이터: pickup_games 컬렉션 (발견형).
// "보통 여기서 6인제 픽업이 열린다"(상시 스팟) + "이번주" 메모 + 들어가는 문(contact_link).
// 결제·정원·RSVP 없음. 무로그인 등록 = 익명 인증(소유권 유지·등록 벽 제거).
// Depends on: firebase-init.js, auth.js (window.currentUser), firebase compat global

(function () {
    window.pickupGames = []; // 메모리 캐시 (전체 스팟)

    window.toJsDate = function (v) {
        if (!v) return null;
        if (typeof v.toDate === 'function') return v.toDate();
        if (v instanceof Date) return v;
        return new Date(v);
    };

    // 스팟은 상시 핀 → 전부 로드 (이벤트가 아니므로 날짜 필터 없음)
    window.loadPickupGames = function () {
        if (!window.firebaseDB) { window.pickupGames = []; return Promise.resolve([]); }
        return window.firebaseDB.collection('pickup_games').get()
            .then(function (snap) {
                var spots = [];
                var now = Date.now();
                snap.docs.forEach(function (doc) {
                    var d = doc.data();
                    d.id = doc.id;
                    // 유효기간(B): 만료된 스팟은 숨김 (TTL 하드삭제 전이라도)
                    if (d.expire_at) {
                        var exp = window.toJsDate(d.expire_at);
                        if (exp && exp.getTime() < now) return;
                    }
                    if (d.coordinates) { d.lat = d.coordinates.lat; d.lng = d.coordinates.lng; }
                    if (window.stripHiddenReels) window.stripHiddenReels(d);
                    spots.push(d);
                });
                window.pickupGames = spots;
                return spots;
            })
            .catch(function (e) {
                console.error('pickup_games fetch error:', e);
                window.pickupGames = [];
                return [];
            });
    };

    window.findPickupGame = function (id) {
        if (!id) return null;
        var s = String(id).trim();
        return window.pickupGames.find(function (g) {
            return String(g.id).trim() === s && s !== 'undefined';
        }) || null;
    };

    // 등록자 본인인가 (수정/삭제 권한)
    window.isPickupHost = function (spot) {
        return !!(window.currentUser && spot && spot.owner_uid === window.currentUser.uid);
    };

    // 수정/삭제 권한: 소유자 또는 관리자(모더레이션). Firestore 규칙도 동일 조건.
    window.canModifyPickup = function (spot) {
        if (window.isAdmin) return true;
        return window.isPickupHost(spot);
    };

    // 무로그인 등록: 로그인 안 했으면 익명 인증으로 uid 확보 (등록 벽 제거 + 소유권 유지)
    function ensureUid() {
        if (window.currentUser) return Promise.resolve(window.currentUser.uid);
        return firebase.auth().signInAnonymously().then(function (cred) { return cred.user.uid; });
    }
    window.ensureUid = ensureUid;

    function spotPayload(data, ownerUid) {
        var payload = {
            owner_uid: ownerUid,
            title: data.title,
            sport: data.sport || '6s',
            level: data.level || 'any',
            beginner_friendly: !!data.beginner_friendly,
            english_ok: !!data.english_ok,
            venue_name: data.venue_name || '',
            address: data.address || '',
            region: data.region || '',                 // 지역 칩(서울/경기/…). 좌표 없는 크루의 필터 기준
            // 좌표는 선택 — 장소가 유동적인 크루는 좌표 없이 목록에만 뜬다(마커 없음).
            coordinates: data.coordinates || null,
            schedule: data.schedule || '',             // 구조화 일정 텍스트 "토 19:00~22:00, 일 ..."
            schedule_raw: data.schedule_raw || [],     // [{day,start,end}] (동호회와 동일 포맷)
            schedule_text: data.schedule_text || '',   // 일정 메모(비정기·기타)
            fee_info: data.fee_info || '',             // 정보용 텍스트 "보통 1만·현장" (거래 X)
            contact_link: data.contact_link || '',     // 들어가는 문: 단톡/Meetup/IG
            insta: data.insta || '',                   // 인스타 핸들(@ 없이) — 크루의 주 연락처
            this_week: data.this_week || '',           // 이번주 메모 (가벼운 시한 공지)
            insta_reel: data.insta_reel || '',         // 공개 릴스/게시물 임베드(A) — permalink
            insta_reels: data.insta_reels || [],       // 멀티 릴스 (누락 시 create에서 유실되던 버그 수정)
            notes: data.notes || '',
            expire_at: data.expire_at || null          // 유효기간(B): 지나면 자동 숨김 + Firestore TTL 하드삭제
        };
        // source('curated' = 관리자 '대신 등록' 시딩 표시)는 명시됐을 때만 저장.
        // create 경로에서 이 키가 빠져 curated 고지·삭제요청 링크가 시딩분에 안 뜨던 버그 수정 (update 경로와 동일하게).
        if (data.source !== undefined) payload.source = data.source;
        return payload;
    }

    // ── 등록 (누구나 · 무로그인=익명) ──
    window.createPickupGame = function (data) {
        return ensureUid().then(function (uid) {
            var now = window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date();
            var doc = spotPayload(data, uid);
            doc.created_at = now;
            doc.updated_at = now;
            return window.firebaseDB.collection('pickup_games').add(doc).then(function (ref) {
                doc.id = ref.id;
                if (data.coordinates) { doc.lat = data.coordinates.lat; doc.lng = data.coordinates.lng; }
                window.pickupGames.push(doc);
                return doc;
            });
        });
    };

    // ── 수정 (소유자) ──
    window.updatePickupGame = function (id, fields) {
        fields.updated_at = window.firebaseServerTimestamp ? window.firebaseServerTimestamp() : new Date();
        return window.firebaseDB.collection('pickup_games').doc(id).update(fields).then(function () {
            var g = window.findPickupGame(id);
            if (g) {
                Object.keys(fields).forEach(function (k) { g[k] = fields[k]; });
                if (fields.coordinates) { g.lat = fields.coordinates.lat; g.lng = fields.coordinates.lng; }
            }
            return g;
        });
    };

    // ── 삭제 (소유자/관리자) ──
    window.deletePickupGame = function (id) {
        return window.firebaseDB.collection('pickup_games').doc(id).delete().then(function () {
            window.pickupGames = window.pickupGames.filter(function (g) { return String(g.id) !== String(id); });
        });
    };
})();
