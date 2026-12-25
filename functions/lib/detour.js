// detour.js — 카카오에 연결이 안 될 때 서울에 있는 같은 함수로 넘긴다
//
// 카카오는 공격이 나온 서버 주소(IP)를 자동으로 막고, 요청해도 풀어 주지 않는다
// (https://devtalk.kakao.com/t/vora-kauth-kakao-com-api-ip/153013). 우리 함수는 구글 공용 주소로 나가서
// 남이 쓴 주소가 걸리면 연결 자체가 안 된다(2026-12-24·25). 다른 지역은 다른 주소로 나가므로 그쪽에 맡긴다.
// 화면은 늘 us-central1 을 부른다. 이미 나간 앱을 고치지 않아도 된다.

var https = require("node:https");
var { HttpsError } = require("firebase-functions/v2/https");

var AWAY = "asia-northeast3";
var REGIONS = ["us-central1", AWAY]; // 첫째가 화면이 부르는 곳
var MARK = "x-nulloong-detour"; // 넘겨받은 요청은 다시 넘기지 않는다
var TIMEOUT_MS = 20000;

// 부른 사람의 로그인을 그대로 실어 보낸다 — 저쪽도 똑같이 로그인을 확인한다
function send(name, data, auth) {
    var payload = Buffer.from(JSON.stringify({ data: data === undefined ? null : data }), "utf8");
    var headers = { "Content-Type": "application/json", "Content-Length": payload.length };
    headers[MARK] = "1";
    if (auth) headers.Authorization = auth;
    return new Promise(function (resolve, reject) {
        var req = https.request({
            host: AWAY + "-" + process.env.GCLOUD_PROJECT + ".cloudfunctions.net", path: "/" + name,
            method: "POST", headers: headers, timeout: TIMEOUT_MS
        }, function (res) {
            var chunks = [];
            res.on("data", function (c) { chunks.push(c); });
            res.on("end", function () {
                try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); } catch (e) { reject(e); }
            });
        });
        req.on("timeout", function () { req.destroy(new Error("서울 함수 응답 시간 초과")); });
        req.on("error", reject);
        req.end(payload);
    });
}

// 카카오에 닿지도 못한 실패인가. 연결 전이라 요청은 나가지 않았고, 넘겨도 두 번 처리되지 않는다
function blocked(e) {
    return !!e && (e.stage === "connect" || !!(e.details && e.details.stage === "connect"));
}

function withDetour(name, handler, sender) {
    return async function (request) {
        try {
            return await handler(request);
        } catch (e) {
            var headers = (request.rawRequest && request.rawRequest.headers) || {};
            if (!blocked(e) || headers[MARK]) throw e;
            console.warn(name + ": 카카오에 연결이 안 돼 서울 함수로 넘김");
            var out;
            try {
                out = await (sender || send)(name, request.data, headers.authorization);
            } catch (err) {
                console.error(name + ": 서울 함수도 실패:", err && err.message);
                throw e;
            }
            if (out && out.error) {
                throw new HttpsError(String(out.error.status || "INTERNAL").toLowerCase().replace(/_/g, "-"),
                    out.error.message || "", out.error.details);
            }
            if (!out || out.result === undefined) throw e;
            return out.result;
        }
    };
}

module.exports = { REGIONS: REGIONS, MARK: MARK, withDetour: withDetour };
