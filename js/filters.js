// filters.js
// Filter logic, search, region/day/target filtering, GPS location
// Depends on: map-core.js (window.map, window.markers, window.clusterer, window.updateLabelVisibility, window.gpsImage, window.myMarker)

// flag: 'urgent'(🔥 급구만) · 'recruiting'(🙋 모집 중) — 둘 다 고르면 둘 다 맞는 팀만(앱 club_filter 와 같다)
window.activeFilters = { region: [], day: [], target: [], flag: [] };

window.toggleFilter = function (category, value, element) {
    var index = window.activeFilters[category].indexOf(value);
    if (index === -1) {
        window.activeFilters[category].push(value);
        element.classList.add('selected');
    } else {
        window.activeFilters[category].splice(index, 1);
        element.classList.remove('selected');
    }
};

window.resetFilters = function () {
    window.activeFilters = { region: [], day: [], target: [], flag: [] };
    document.querySelectorAll('.chip').forEach(function (el) { el.classList.remove('selected'); });
    document.getElementById('topSearchInput').value = "";
    // 시트 안 키워드도 비운다 — 초기화도 클릭이라 applyFilters 가 이 칸을 검색바로 다시 옮긴다
    var fsKw = document.getElementById('fsKeyword');
    if (fsKw) fsKw.value = "";
    window.applyFilters();
};

window.applyFilters = function () {
    // 픽업 탭에서는 동호회 필터/마커 로직을 건너뜀 (픽업 마커가 지워지는 것 방지)
    if (window.currentTab === 'pickup') return;
    if (window.event && window.event.type === 'click') {
        // 시트 안 키워드(앱 패리티 W6) → 상단 검색바로 동기화 후 닫기
        var fsKw = document.getElementById('fsKeyword');
        if (fsKw) document.getElementById('topSearchInput').value = fsKw.value;
        window.closeFilterSheet();
    }

    var keyword = document.getElementById('topSearchInput').value.trim();
    var filterCount = window.activeFilters.region.length + window.activeFilters.day.length +
        window.activeFilters.target.length + window.activeFilters.flag.length;

    // 필터 시트 '적용하기'(사용자 클릭)만 센다 — 탭 전환·딥링크·초기화 재적용은 제외.
    // 6인제(외국인 교두보)·요일("무슨 요일에 할 곳?")이 실제로 쓰이는지 보는 계측. 앱 map_screen 과 같은 스키마.
    var fsApply = window.event && window.event.type === 'click' &&
        window.event.target && window.event.target.closest && window.event.target.closest('.btn-apply');
    if (fsApply && window.track) {
        var af = window.activeFilters;
        window.track('filter_apply', {
            scope: 'club',
            region: af.region.join(','),
            day: af.day.join(','),
            target: af.target.join(','),
            six: af.target.indexOf('6인제') !== -1 ? 1 : 0,
            urgent: af.flag.indexOf('urgent') !== -1 ? 1 : 0,
            recruiting: af.flag.indexOf('recruiting') !== -1 ? 1 : 0,
            has_keyword: keyword ? 1 : 0
        });
    }

    // Update filter badge
    var badge = document.getElementById('filterBadge');
    if (badge) {
        if (filterCount > 0) badge.classList.add('active');
        else badge.classList.remove('active');
    }
    window.updateSearchDot();

    window.clusterer.clear();
    var visibleNormalMarkers = [];
    var bounds = new kakao.maps.LatLngBounds();

    window.markers.forEach(function (item) {
        var club = item.club;

        // Region match
        var regionMatch = true;
        if (window.activeFilters.region.length > 0) {
            regionMatch = false;
            for (var i = 0; i < window.activeFilters.region.length; i++) {
                var r = window.activeFilters.region[i];
                if (r === "충청" && (club.address.startsWith("충남") || club.address.startsWith("충북") || club.address.startsWith("대전") || club.address.startsWith("세종"))) regionMatch = true;
                else if (r === "전라" && (club.address.startsWith("전남") || club.address.startsWith("전북") || club.address.startsWith("광주"))) regionMatch = true;
                else if (r === "경상" && (club.address.startsWith("경남") || club.address.startsWith("경북") || club.address.startsWith("대구") || club.address.startsWith("부산") || club.address.startsWith("울산"))) regionMatch = true;
                else if (club.address.startsWith(r)) regionMatch = true;
            }
        }

        // Day match
        var dayMatch = true;
        if (window.activeFilters.day.length > 0) {
            dayMatch = false;
            var cleanSchedule = (club.schedule || '').replace(/요일/g, "");
            if (cleanSchedule.includes("매일")) {
                dayMatch = true;
            } else {
                for (var i = 0; i < window.activeFilters.day.length; i++) {
                    if (cleanSchedule.includes(window.activeFilters.day[i])) dayMatch = true;
                }
            }
        }

        // Target match
        var targetMatch = true;
        if (window.activeFilters.target.length > 0) {
            targetMatch = false;
            var hasSpecialFilter = false;
            var specialFilters = ["여성전용", "남성전용", "선출가능", "6인제"];
            for (var s = 0; s < window.activeFilters.target.length; s++) {
                if (specialFilters.indexOf(window.activeFilters.target[s]) !== -1) { hasSpecialFilter = true; break; }
            }
            for (var i = 0; i < window.activeFilters.target.length; i++) {
                if (club.target.includes(window.activeFilters.target[i])) targetMatch = true;
            }
            if (!hasSpecialFilter && club.target.includes("무관")) targetMatch = true;
        }

        // 🔥 급구만 · 🙋 모집 중 — 지금 떠 있는 급구(기한 포함), 모집 깃발을 켠 팀
        var flagMatch = true;
        if (window.activeFilters.flag.indexOf('urgent') !== -1 && !window.isUrgentActive(club)) flagMatch = false;
        if (window.activeFilters.flag.indexOf('recruiting') !== -1 && !window.isRecruitingActive(club)) flagMatch = false;

        // Keyword match
        var keywordMatch = true;
        if (keyword.length > 0) {
            if (!club.name.includes(keyword) && !club.address.includes(keyword)) {
                keywordMatch = false;
            }
        }

        if (regionMatch && dayMatch && targetMatch && flagMatch && keywordMatch) {
            item.isVisible = true;
            if (item.urgent) {
                item.marker.setMap(window.map);
            } else {
                visibleNormalMarkers.push(item.marker);
            }
            bounds.extend(item.marker.getPosition());
        } else {
            item.isVisible = false;
            item.marker.setMap(null);
            item.overlay.setMap(null);
        }
    });

    window.clusterer.addMarkers(visibleNormalMarkers);
    window.updateLabelVisibility();

    // 결과 0: 지도가 왜 비었는지 + '필터 지우기'. 글자를 칠 때마다 불리므로 토스트 대신 떠 있는 안내
    var emptyBox = document.getElementById('emptyResult');
    if (emptyBox) {
        var anyVisible = window.markers.some(function (m) { return m.isVisible; });
        emptyBox.hidden = anyVisible || (keyword.length === 0 && filterCount === 0);
    }

    if (!bounds.isEmpty() && (keyword.length > 0 || filterCount > 0)) {
        window.map.setBounds(bounds);
    }
};

// ── Filter sheet open/close ──

window.openFilterSheet = function () {
    // 시트 키워드를 상단 검색바 값으로 프리필(앱 패리티 W6)
    var fsKw = document.getElementById('fsKeyword');
    if (fsKw) fsKw.value = document.getElementById('topSearchInput').value;
    var sheet = document.getElementById('filterSheet');
    // 모달 시트 시간·곡선(토큰) — 앱 필터 시트·웹 🍚 시트와 같다. 웹만 위에서 내려온다(검색바에 붙은 시트). M01
    sheet.style.transition = 'transform var(--motion-modal-enter) var(--ease-modal)';
    sheet.style.transform = "translateY(0)";
    document.getElementById('filterDim').classList.add('on');
    if (window.backNav) window.backNav.open('filter', hideFilterSheet); // 폰 뒤로가기로 닫기
};

function hideFilterSheet() {
    var sheet = document.getElementById('filterSheet');
    sheet.style.transition = 'transform var(--motion-modal-exit) var(--ease-modal)';
    sheet.style.transform = "translateY(-100%)";
    document.getElementById('filterDim').classList.remove('on');
}

window.closeFilterSheet = function () {
    hideFilterSheet();
    if (window.backNav) window.backNav.closed('filter');
};

window.toggleFilterSheet = function () {
    var sheet = document.getElementById('filterSheet');
    if (sheet.style.transform === "translateY(0px)" || sheet.style.transform === "") {
        window.closeFilterSheet();
    } else {
        window.openFilterSheet();
    }
};

// ── Filter sheet touch/mouse drag handlers ──

(function () {
    var filterSheet = document.getElementById('filterSheet');
    var filterHandle = document.getElementById('filterHandle');
    var fStartY = 0, fCurrentY = 0, fIsDragging = false;
    var fLastY = 0, fLastT = 0, fVelocity = 0; // 아래가 + (px/ms)

    function fHandleStart(e) {
        fStartY = e.touches ? e.touches[0].clientY : e.clientY;
        fLastY = fStartY; fLastT = Date.now(); fVelocity = 0;
        fIsDragging = true;
        filterSheet.style.transition = 'none';
    }

    function fHandleMove(e) {
        if (!fIsDragging) return;
        if (e.cancelable && e.type.indexOf('touch') === 0) e.preventDefault();
        fCurrentY = e.touches ? e.touches[0].clientY : e.clientY;
        var now = Date.now();
        if (now > fLastT) fVelocity = 0.7 * ((fCurrentY - fLastY) / (now - fLastT)) + 0.3 * fVelocity;
        fLastY = fCurrentY; fLastT = now;
        var deltaY = fCurrentY - fStartY;
        if (deltaY < 0) {
            filterSheet.style.transform = 'translateY(' + deltaY + 'px)';
        }
    }

    function fHandleEnd(e) {
        if (!fIsDragging) return;
        fIsDragging = false;
        var endY = e.changedTouches ? e.changedTouches[0].clientY : fCurrentY;
        if (!e.touches && fCurrentY === 0) endY = fStartY;
        var deltaY = endY - fStartY;
        filterSheet.style.transition = 'transform var(--motion-modal-enter) var(--ease-modal)';
        if (Date.now() - fLastT > 100) fVelocity = 0; // 멈췄다 놓으면 튕김이 아니다
        // 50px 넘게 올리거나 위로 빠르게 튕기면 닫힘(앱 showTopSheet 와 같은 기준)
        if (deltaY < -50 || fVelocity < -0.8) {
            window.closeFilterSheet();
        } else {
            filterSheet.style.transform = "translateY(0)";
        }
        fCurrentY = 0;
        fStartY = 0;
    }

    filterHandle.addEventListener('touchstart', fHandleStart, { passive: true });
    filterHandle.addEventListener('touchmove', fHandleMove, { passive: false });
    filterHandle.addEventListener('touchend', fHandleEnd);
    filterHandle.addEventListener('mousedown', fHandleStart);
    window.addEventListener('mousemove', fHandleMove);
    window.addEventListener('mouseup', fHandleEnd);
})();

// ── GPS: move to my location ──

window.moveToMyLocation = function () {
    if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(function (position) {
            var lat = position.coords.latitude, lon = position.coords.longitude;
            var locPosition = new kakao.maps.LatLng(lat, lon);
            if (window.myMarker) window.myMarker.setMap(null);
            window.myMarker = new kakao.maps.Marker({ map: window.map, position: locPosition, image: window.gpsImage });
            window.map.panTo(locPosition);
        });
    } else {
        window.showToast(window.t('geo_unavailable'));
    }
};
