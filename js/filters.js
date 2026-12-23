// filters.js
// Filter logic, search, region/day/target filtering, GPS location
// Depends on: map-core.js (window.map, window.markers, window.clusterer, window.updateLabelVisibility, window.gpsImage, window.myMarker)

// flag: 'urgent'(🔥 급구만) · 'recruiting'(🙋 모집 중) — 둘 다 고르면 둘 다 맞는 팀만(앱 club_filter 와 같다)
window.activeFilters = { region: [], day: [], target: [], flag: [] };

window.toggleFilter = function (category, value, element) {
    var index = window.activeFilters[category].indexOf(value);
    if (index === -1) window.activeFilters[category].push(value);
    else window.activeFilters[category].splice(index, 1);
    element.classList.toggle('selected', index === -1);
    element.setAttribute('aria-pressed', index === -1 ? 'true' : 'false');
    window.applyFilters(); // 고르는 즉시 지도가 바뀐다
};

window.resetFilters = function () {
    window.activeFilters = { region: [], day: [], target: [], flag: [] };
    document.querySelectorAll('#filterFields .chip').forEach(function (el) {
        el.classList.remove('selected');
        el.setAttribute('aria-pressed', 'false');
    });
    document.getElementById('topSearchInput').value = "";
    window.applyFilters();
};

// 고른 조건을 센다 — 검색 창을 닫을 때 한 번, 그사이 조건이 바뀌었을 때만(js/top-panels.js).
// 6인제(외국인 교두보)·요일("무슨 요일에 할 곳?")이 실제로 쓰이는지 보는 계측. 앱 map_screen 과 같은 스키마.
window.trackFilters = function () {
    var af = window.activeFilters;
    if (window.track) window.track('filter_apply', {
        scope: 'club',
        region: af.region.join(','),
        day: af.day.join(','),
        target: af.target.join(','),
        six: af.target.indexOf('6인제') !== -1 ? 1 : 0,
        urgent: af.flag.indexOf('urgent') !== -1 ? 1 : 0,
        recruiting: af.flag.indexOf('recruiting') !== -1 ? 1 : 0,
        has_keyword: document.getElementById('topSearchInput').value.trim() ? 1 : 0
    });
};

// 조건 칸 아래 버튼: 지금 조건에 맞는 곳 수
var lastCount = 0;
function showCount(n) {
    lastCount = n;
    document.getElementById('filterShow').textContent = n ? window.tf('fs_show', { n: n }) : window.t('empty_result');
}
document.addEventListener('nurungji:langchange', function () { showCount(lastCount); });

window.applyFilters = function () {
    // 픽업 탭에서는 동호회 필터/마커 로직을 건너뜀 (픽업 마커가 지워지는 것 방지)
    if (window.currentTab === 'pickup' || window.placesMapOn) return;
    var keyword = document.getElementById('topSearchInput').value.trim();
    var filterCount = window.activeFilters.region.length + window.activeFilters.day.length +
        window.activeFilters.target.length + window.activeFilters.flag.length;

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
    var shown = window.markers.filter(function (m) { return m.isVisible; }).length;
    showCount(shown);
    if (emptyBox) {
        emptyBox.hidden = shown > 0 || (keyword.length === 0 && filterCount === 0);
    }

    if (!bounds.isEmpty() && (keyword.length > 0 || filterCount > 0)) {
        window.map.setBounds(bounds);
    }
};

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
