// lib/place-search.js — '내 장소' 주소·장소 찾기: 카카오 로컬 검색 두 가지를 고를 목록 하나로(순수 함수). 문서: docs/places.md
// 웹은 카카오 지도 SDK 로 직접 찾고(js/places.js placeHits), 앱은 서버를 거친다. 두 쪽 결과가 같아야 한다(같은 표로 검사).

var MAX = 10;

function cleanQuery(data) {
    var q = data && typeof data.query === "string" ? data.query.replace(/\s+/g, " ").trim() : "";
    return q.length >= 2 && q.length <= 60 ? q : null;
}
function addressPath(q) { return "/v2/local/search/address.json?size=5&query=" + encodeURIComponent(q); }
function placePath(q) { return "/v2/local/search/keyword.json?size=" + MAX + "&query=" + encodeURIComponent(q); }

function coordPath(lat, lng) { return "/v2/local/geo/coord2address.json?x=" + lng + "&y=" + lat; }

// 좌표로 찾은 주소 한 줄: 도로명, 없으면 지번. 카카오는 여기서만 도로명 앞을 '충청남도'처럼 길게 주는데
// 지역 필터는 '충남'으로 시작하는지를 보므로 짧은 이름으로 맞춘다. 웹 js/registration.js pinAddress 와 같은 규칙.
function pinAddress(doc) {
    var a = doc && (doc.road_address || doc.address);
    if (!a || !a.address_name) return "";
    return a.region_1depth_name ? a.address_name.replace(/^\S+/, a.region_1depth_name) : a.address_name;
}

// 주소 검색이 먼저, 장소 이름이 다음. 같은 이름·같은 주소는 한 번만
function hits(addrs, places) {
    var seen = new Set();
    return (addrs || []).map(function (a) {
        var r = a.road_address, j = a.address;
        return {
            name: (r && r.building_name) || "", road: (r && r.address_name) || "",
            jibun: (j && j.address_name) || (r ? "" : a.address_name) || "", lat: +a.y, lng: +a.x
        };
    }).concat((places || []).map(function (p) {
        return { name: p.place_name || "", road: p.road_address_name || "", jibun: p.address_name || "", lat: +p.y, lng: +p.x };
    })).filter(function (h) {
        var key = h.name + "|" + (h.road || h.jibun);
        if (!isFinite(h.lat) || !isFinite(h.lng) || seen.has(key)) return false;
        seen.add(key);
        return true;
    }).slice(0, MAX);
}

module.exports = { cleanQuery: cleanQuery, addressPath: addressPath, placePath: placePath, coordPath: coordPath, pinAddress: pinAddress, hits: hits };
