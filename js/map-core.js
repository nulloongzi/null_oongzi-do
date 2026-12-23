// map-core.js
// Kakao Map initialization, markers, clusterer, overlays
// Depends on: Kakao Maps SDK loaded, data.js (window.allClubs)

var mapContainer = document.getElementById('map');
var mapOption = { center: new kakao.maps.LatLng(37.5665, 126.9780), level: 12 };

window.map = new kakao.maps.Map(mapContainer, mapOption);

window.clusterer = new kakao.maps.MarkerClusterer({
    map: window.map,
    averageCenter: true,
    minLevel: 6,
    styles: [{
        width: '40px', height: '40px',
        background: '#fac710', borderRadius: '50%',
        color: '#000', textAlign: 'center',
        fontWeight: 'bold', lineHeight: '40px',
        boxShadow: '0 2px 6px rgba(93,64,55,0.3)',
        fontSize: '14px'
    }]
});

window.markers = [];

// Marker images
var defaultImageSrc = './assets/marker_yellow.png';
var urgentImageSrc = './assets/marker_red.png';
var imageSize = new kakao.maps.Size(40, 53);
var imageOption = { offset: new kakao.maps.Point(20, 53) };

var defaultMarkerImage = new kakao.maps.MarkerImage(defaultImageSrc, imageSize, imageOption);
var urgentMarkerImage = new kakao.maps.MarkerImage(urgentImageSrc, imageSize, imageOption);

// GPS marker
var gpsSvg = 'data:image/svg+xml;charset=UTF-8,%3csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"%3e%3ccircle cx="50" cy="50" r="45" fill="rgba(66, 133, 244, 0.3)"/%3e%3ccircle cx="50" cy="50" r="25" fill="white"/%3e%3ccircle cx="50" cy="50" r="20" fill="%234285F4"/%3e%3c/svg%3e';
var gpsImage = new kakao.maps.MarkerImage(gpsSvg, new kakao.maps.Size(44, 44), { offset: new kakao.maps.Point(22, 22) });
var myMarker = null;

window.gpsImage = gpsImage;
window.myMarker = myMarker;

window.instaCssIcon = '<div class="instagram" title="인스타그램 보러가기"></div>';

// XSS 방지: 카카오맵 CustomOverlay에 사용자 입력(club.id/name)이 박힌 문자열을
// 넘기는 대신 HTMLElement를 직접 생성하고 이벤트 리스너를 부착한다.
var VERIFIED_BADGE_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" style="vertical-align:text-bottom;margin-right:3px;" fill="#1DA1F2"><path d="M22.5 12.5c0-1.58-.87-2.92-2.14-3.58.14-.52.22-1.07.22-1.63 0-3.18-2.58-5.75-5.75-5.75-.56 0-1.11.08-1.63.22C12.54 1.49 11.2 0.62 9.62 0.62 6.44 0.62 3.87 3.2 3.87 6.38c0 .56.08 1.11.22 1.63C2.82 8.67 1.95 10 1.95 11.58c0 3.18 2.58 5.75 5.75 5.75.56 0 1.11-.08 1.63-.22.66 1.27 2 2.14 3.58 2.14 3.18 0 5.75-2.58 5.75-5.75 0-.56-.08-1.11-.22-1.63 1.27-.66 2.14-2 2.14-3.58zm-12.26 3.63L6 11.89l1.41-1.41 2.83 2.83 6.36-6.36 1.41 1.41-7.77 7.77z"/></svg>';

// 릴스 발견 신호(앱 마커 링 배지 대응): 인스타 그라데이션 링 + 재생 삼각형.
// 지도만 훑어도 '분위기를 보여주는 팀'을 알아보고 → 라벨 롱프레스로 피크.
function buildReelBadgeEl() {
    var b = document.createElement('span');
    b.setAttribute('style',
        'display:inline-flex;align-items:center;justify-content:center;vertical-align:text-bottom;' +
        'width:15px;height:15px;margin-left:4px;border-radius:50%;' +
        'background:linear-gradient(45deg,#FEDA75,#FA7E1E,#D62976,#962FBF,#4F5BD5);' +
        'border:1.5px solid #fff;box-shadow:0 1px 2px rgba(93,64,55,.25);');
    // 정적 재생 삼각형 SVG(사용자 입력 없음)
    b.innerHTML = '<svg width="8" height="8" viewBox="0 0 24 24" fill="#fff"><path d="M8 5v14l11-7z"/></svg>';
    return b;
}

function buildClubLabelEl(club, includeVerifiedBadge) {
    var el = document.createElement('div');
    var urgent = window.isUrgentActive(club);
    el.className = urgent ? 'label urgent' : 'label';
    if (includeVerifiedBadge && club.is_verified) {
        var badgeSpan = document.createElement('span');
        badgeSpan.innerHTML = VERIFIED_BADGE_SVG; // 정적 SVG, 사용자 입력 없음
        el.appendChild(badgeSpan);
    }
    // 🔥 게스트 급구 → 🍚 식구 모집 → 🥄 맛보기 환영. 이모지끼리는 붙여서 라벨이 길어지지 않게
    var marks = window.clubFlagMarks ? window.clubFlagMarks(club) : (urgent ? '🔥' : '');
    if (marks) {
        el.appendChild(document.createTextNode(marks + ' '));
    }
    el.appendChild(document.createTextNode(club.name || ''));
    // 릴스 있는 팀: 이름 뒤에 미세한 발견 링(앱 패리티). insta_reels 배열 우선, insta_reel 단일 폴백.
    if ((club.insta_reels && club.insta_reels.length) || club.insta_reel) {
        el.appendChild(buildReelBadgeEl());
    }
    // 라벨 롱프레스(550ms) → 릴스 피크(앱 패리티 W2). 발화 직후 click(상세 열림)은 억제.
    var peekTimer = null, peekFired = false;
    function peekStart() {
        peekFired = false;
        peekTimer = setTimeout(function () { peekFired = true; showReelPeek(club); }, 550);
    }
    function peekCancel() { if (peekTimer) { clearTimeout(peekTimer); peekTimer = null; } }
    el.addEventListener('touchstart', peekStart, { passive: true });
    el.addEventListener('touchmove', peekCancel, { passive: true });
    el.addEventListener('touchend', peekCancel);
    el.addEventListener('mousedown', peekStart);
    el.addEventListener('mouseup', peekCancel);
    el.addEventListener('mouseleave', peekCancel);
    // 길게 누르기는 미리보기 몫 — 브라우저 자체 메뉴는 막는다.
    el.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    el.addEventListener('click', function (e) {
        if (peekFired) { peekFired = false; e.stopImmediatePropagation(); e.preventDefault(); }
    });
    el.addEventListener('click', function () {
        window.openClubDetail(club.id);
    });
    return el;
}

// 릴스 피크 오버레이(앱 마커 롱프레스 대응): 블러 딤 + 팀명 + 첫 릴스 커버 카드. 바깥 탭 닫기.
function showReelPeek(club) {
    var urls = (club.insta_reels && club.insta_reels.length)
        ? club.insta_reels : (club.insta_reel ? [club.insta_reel] : []);
    if (!urls.length) return; // 릴스 없는 팀: 무시(라벨 클릭=상세로 충분)
    var ov = document.createElement('div');
    ov.setAttribute('style',
        'position:fixed;inset:0;z-index:900;display:flex;align-items:center;justify-content:center;' +
        'background:rgba(93,64,55,.45);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);' +
        '-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;' +
        'animation:fadeIn .25s;');
    // 손가락을 떼기 전에 미리보기가 그 밑에 생기므로, 같은 누르기가 여기로 이어져 브라우저 메뉴가 뜨지 않게 막는다.
    ov.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    var card = document.createElement('div');
    card.setAttribute('style',
        'width:88%;max-width:360px;max-height:80vh;overflow:auto;background:#fff;border-radius:20px;' +
        'padding:14px;box-shadow:0 20px 50px rgba(93,64,55,.3);animation:slideUp .3s cubic-bezier(.34,1.56,.64,1);');
    var title = document.createElement('div');
    title.setAttribute('style', 'font-weight:800;color:#4e342e;margin:2px 4px 8px;');
    var marks = window.clubFlagMarks ? window.clubFlagMarks(club) : '';
    title.textContent = (marks ? marks + ' ' : '') + (club.name || '');
    var box = document.createElement('div');
    card.appendChild(title);
    card.appendChild(box);
    ov.appendChild(card);
    function hide() { if (ov.parentNode) ov.parentNode.removeChild(ov); }
    ov.addEventListener('click', function (e) {
        if (e.target === ov) { hide(); if (window.backNav) window.backNav.closed('reelPeek'); }
    });
    document.body.appendChild(ov);
    if (window.backNav) window.backNav.open('reelPeek', hide); // 폰 뒤로가기로 닫기(앱과 같은 순서: 미리보기 먼저)
    // 정지 커버 포스터(없으면 제네릭 카드) → 탭하면 인스타로. 임베드는 더 이상 쓰지 않는다(insta-embed.js 참고).
    var covers = club.insta_reel_covers;
    var cover = (covers && window.reelCodeFromUrl) ? (covers[window.reelCodeFromUrl(urls[0])] || '') : '';
    if (window.renderReelPoster) window.renderReelPoster(box, urls[0], cover, { source: 'peek', id: club.id, index: 0 });
    if (window.track) window.track('reel_peek', { via: 'label' });
}

// 지금 그려진 동호회 마커·라벨·반경 원을 모두 걷어낸다.
// 급구 마커·라벨과 반경 원은 클러스터를 거치지 않고 지도에 직접 붙는다. markers
// 배열만 비우면 그것들은 지도에 남아 더는 아무도 못 지운다 — 처음 로드 때
// data.js 가 refreshMarkers 로 한 벌을 그리고 곧이어 app.js 가 initMarkers 로
// 또 한 벌을 그려서, 급구 마커가 두 겹으로 남고 급구를 꺼도 빨간 핀이 지워지지
// 않았다. 그래서 initMarkers 는 늘 이걸 먼저 부른다.
window.clearClubMarkers = function () {
    (window.markers || []).forEach(function (m) {
        if (m.marker) m.marker.setMap(null);
        if (m.overlay) m.overlay.setMap(null);
        if (m.circle) m.circle.setMap(null);
    });
    window.markers = [];
    if (window.clusterer) window.clusterer.clear();
};

window.initMarkers = function () {
    if (window.placesMapOn) return; // 내 장소 지도(places-map.js)는 자기 핀만 보인다
    // 픽업 탭에선 동호회(급구 포함) 마커를 그리지 않는다. 급구 마커는 클러스터를
    // 거치지 않고 지도에 직접 붙어서, teardownMarkers 이후 이 함수가 재호출되면
    // (예: 데이터 로드/급구 토글) 픽업 탭인데도 되살아난다.
    if (window.currentTab && window.currentTab !== 'clubs') return;
    // 다시 불려도 겹치지 않게 — 이전 벌을 먼저 걷는다.
    window.clearClubMarkers();

    window.allClubs.forEach(function (club) {
        if (!club.lat || !club.lng) return;
        var latlng = new kakao.maps.LatLng(club.lat, club.lng);
        var marker;
        var urgent = window.isUrgentActive(club);
        if (urgent) {
            marker = new kakao.maps.Marker({ position: latlng, image: urgentMarkerImage, zIndex: 9999 });
            marker.setMap(window.map);
        } else {
            marker = new kakao.maps.Marker({ position: latlng, image: defaultMarkerImage });
        }

        // 대략 위치 팀은 반경 원을 함께 그린다. 마커만 두면 '여기'로 읽히는데,
        // 좌표가 이미 격자로 뭉개져 있어 실제로는 이 원 어딘가라는 뜻이다.
        var areaCircle = null;
        if (window.isAreaOnly && window.isAreaOnly(club)) {
            areaCircle = new kakao.maps.Circle({
                center: latlng, radius: 550,
                strokeWeight: 1, strokeColor: '#fac710', strokeOpacity: 0.8, strokeStyle: 'shortdash',
                fillColor: '#fac710', fillOpacity: 0.18
            });
            areaCircle.setMap(window.map);
        }

        var content = buildClubLabelEl(club, true);
        var xAnc = 0.5, yAnc = 1;
        if (club.angle !== undefined) xAnc = 0.5 - (Math.cos(club.angle) * 0.5);
        var overlay = new kakao.maps.CustomOverlay({ position: latlng, content: content, xAnchor: xAnc, yAnchor: yAnc, zIndex: 9999 });

        if (urgent) overlay.setMap(window.map);
        kakao.maps.event.addListener(marker, 'click', function () { window.openClubDetail(club.id); });

        // 원도 markers 에 담아야 한다 — 지도에 직접 붙는 객체라, 여기 안 넣으면
        // teardownMarkers 가 못 지워 픽업 탭으로 옮겨도 그대로 남는다.
        window.markers.push({ marker: marker, overlay: overlay, circle: areaCircle, club: club, urgent: urgent, isVisible: true });
    });

    // Add non-urgent to clusterer
    var clusterMarkers = [];
    window.markers.forEach(function (item) {
        if (!item.urgent) clusterMarkers.push(item.marker);
    });
    window.clusterer.addMarkers(clusterMarkers);
    window.updateLabelVisibility();
};

window.triggerMarkerClick = function (id) {
    var target = window.markers.find(function (m) { return m.club.id === id; });
    if (target && target.marker) kakao.maps.event.trigger(target.marker, 'click');
};

window.updateLabelVisibility = function () {
    var level = window.map.getLevel();
    var showNormalLabels = (level <= 5);
    var showUrgentLabels = (level <= 8);
    window.markers.forEach(function (item) {
        if (!item.isVisible) return;
        if (item.urgent) {
            if (showUrgentLabels) item.overlay.setMap(window.map); else item.overlay.setMap(null);
        } else {
            if (showNormalLabels) item.overlay.setMap(window.map); else item.overlay.setMap(null);
        }
    });
};

window.refreshMarkers = function () {
    if (window.placesMapOn) return; // 내 장소 지도(places-map.js)는 자기 핀만 보인다
    // 픽업 탭에선 동호회 마커 재생성 금지(급구 마커 누수 방지 — initMarkers 참고).
    if (window.currentTab && window.currentTab !== 'clubs') return;
    var existingIds = {};
    window.markers.forEach(function (item) {
        existingIds[item.club.id] = true;
    });

    var newClusterMarkers = [];
    window.allClubs.forEach(function (club) {
        if (existingIds[club.id]) return;
        if (!club.lat || !club.lng) return;

        var latlng = new kakao.maps.LatLng(club.lat, club.lng);
        var marker;
        var urgent = window.isUrgentActive(club);
        if (urgent) {
            marker = new kakao.maps.Marker({ position: latlng, image: urgentMarkerImage, zIndex: 9999 });
            marker.setMap(window.map);
        } else {
            marker = new kakao.maps.Marker({ position: latlng, image: defaultMarkerImage });
            newClusterMarkers.push(marker);
        }

        var content = buildClubLabelEl(club, false);
        var xAnc = 0.5, yAnc = 1;
        if (club.angle !== undefined) xAnc = 0.5 - (Math.cos(club.angle) * 0.5);
        var overlay = new kakao.maps.CustomOverlay({ position: latlng, content: content, xAnchor: xAnc, yAnchor: yAnc, zIndex: 9999 });

        if (urgent) overlay.setMap(window.map);
        kakao.maps.event.addListener(marker, 'click', function () { window.openClubDetail(club.id); });

        window.markers.push({ marker: marker, overlay: overlay, club: club, urgent: urgent, isVisible: true });
    });

    if (newClusterMarkers.length > 0) {
        window.clusterer.addMarkers(newClusterMarkers);
    }
    window.updateLabelVisibility();
};

// Zoom change listener
kakao.maps.event.addListener(window.map, 'zoom_changed', window.updateLabelVisibility);
