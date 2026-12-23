// lib/place-route.js — '내 장소' 경로: 카카오 응답을 지도에 그릴 모양 하나로 맞춘다(순수 함수). 문서: docs/places.md
//
// 어느 수단이든 결과는 { seconds, meters, segs: [{ kind, name, path: [[lng, lat], …] }] }.
//   kind: walk · bike · car · bus · subway

var PM_KMH = 14; // 카카오에 킥보드가 없어 자전거 길에 이 속도를 쓴다(js/places.js 와 같은 값)

function point(p) {
    var ok = p && typeof p.lat === "number" && typeof p.lng === "number"
        && p.lat >= 32 && p.lat <= 39.5 && p.lng >= 124 && p.lng <= 132.5; // 한국 밖은 길찾기가 없다
    return ok ? { lat: p.lat, lng: p.lng } : null;
}

// 요청 검사. 틀리면 null
function cleanRequest(data) {
    data = data || {};
    var from = point(data.from), to = point(data.to);
    var via = data.via ? point(data.via) : null;
    if (!from || !to || (data.via && !via)) return null;
    if (["walk", "bike", "pm", "transit", "car"].indexOf(data.mode) === -1) return null;
    return { from: from, to: to, via: via, mode: data.mode };
}

function qs(o) {
    return Object.keys(o).map(function (k) { return k + "=" + encodeURIComponent(o[k]); }).join("&");
}
function xy(p) { return p.lng + "," + p.lat; }

// 부를 주소들. 대중교통은 경유지를 못 받아 두 번으로 나눈다
function requests(r) {
    if (r.mode === "car") {
        var q = { origin: xy(r.from), destination: xy(r.to) };
        if (r.via) q.waypoints = xy(r.via);
        return [{ host: "apis-navi.kakaomobility.com", path: "/v1/directions?" + qs(q) }];
    }
    function daum(kind, a, b, via) {
        var q = { start_x: a.lng, start_y: a.lat, end_x: b.lng, end_y: b.lat };
        if (via) { q.via_x = via.lng; q.via_y = via.lat; }
        return { host: "dapi.kakao.com", path: "/v2/routing/" + kind + "?" + qs(q) };
    }
    if (r.mode !== "transit") return [daum(r.mode === "walk" ? "walk" : "bicycle", r.from, r.to, r.via)];
    return r.via ? [daum("publictraffic", r.from, r.via), daum("publictraffic", r.via, r.to)]
        : [daum("publictraffic", r.from, r.to)];
}

function round(points) {
    return points.map(function (p) { return [Math.round(p[0] * 1e5) / 1e5, Math.round(p[1] * 1e5) / 1e5]; });
}

function parseCar(d) {
    var r = d.routes && d.routes[0];
    if (!r || r.result_code !== 0) return null;
    var path = [];
    (r.sections || []).forEach(function (s) {
        (s.roads || []).forEach(function (road) {
            var v = road.vertexes || [];
            for (var i = 0; i + 1 < v.length; i += 2) path.push([v[i], v[i + 1]]);
        });
    });
    return { seconds: r.summary.duration, meters: r.summary.distance, segs: [{ kind: "car", name: "", path: round(path) }] };
}

function parseWalk(d, mode) {
    if (d.status !== "OK" || !d.route) return null;
    var path = [];
    (d.route.legs || []).forEach(function (leg) {
        (leg.steps || []).forEach(function (s) { path = path.concat((s.path && s.path.points) || []); });
    });
    var p = d.route.properties;
    return {
        seconds: mode === "pm" ? Math.round(p.totalDistance / 1000 / PM_KMH * 3600) : p.totalTime,
        meters: p.totalDistance,
        segs: [{ kind: mode === "walk" ? "walk" : "bike", name: "", path: round(path) }]
    };
}

var STEP_KIND = { BUS: "bus", SUBWAY: "subway", WALKING: "walk" };
function parseTransit(d) {
    if (d.status !== "OK" || !d.routes || !d.routes.length) return null;
    var best = d.routes.reduce(function (a, b) { return b.properties.totalTime < a.properties.totalTime ? b : a; });
    return {
        seconds: best.properties.totalTime,
        meters: best.properties.totalDistance,
        segs: (best.steps || []).map(function (s) {
            var v = s.properties.vehicles && s.properties.vehicles[0];
            return { kind: STEP_KIND[s.properties.type] || "walk", name: (v && v.name) || "", path: round((s.path && s.path.points) || []) };
        }).filter(function (s) { return s.path.length > 1; })
    };
}

// 응답들을 이어 붙인다. 하나라도 길이 없거나 그릴 선이 없으면 null
function parse(mode, bodies) {
    var parts = bodies.map(function (d) {
        return mode === "car" ? parseCar(d) : mode === "transit" ? parseTransit(d) : parseWalk(d, mode);
    });
    if (parts.some(function (p) { return !p || !p.segs.length || p.segs[0].path.length < 2; })) return null;
    return parts.reduce(function (a, b) {
        return { seconds: a.seconds + b.seconds, meters: a.meters + b.meters, segs: a.segs.concat(b.segs) };
    });
}

module.exports = { cleanRequest: cleanRequest, requests: requests, parse: parse };
