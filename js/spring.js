// spring.js — 손을 뗀 뒤의 움직임(M02). 시트가 던진 속도를 그대로 이어받아 목표에 붙는다.
// 애플처럼 두 값으로 정한다: response(초, 작을수록 빠름) · damping(1 이면 안 튕김, 0.8 이면 살짝 넘쳤다 돌아옴).
// 앱 lib/widgets/map_detail_panel.dart 의 SheetHeight 와 같은 값. DOM 을 몰라 tests/spring.test.js 로 잰다.
(function (root) {
    root.sheetMotion = {
        SETTLE: { response: 0.36, damping: 1 },   // 살살 놓거나 눌러서 움직일 때
        FLICK: { response: 0.36, damping: 0.8 },  // 던졌을 때만 살짝 튕긴다
        CLOSE: { response: 0.3, damping: 1 },
        STRETCH: 48                               // 끝을 넘겨 당길 때 늘어나는 최대 px
    };
    // 끝을 넘긴 만큼은 고무줄처럼 점점 덜 따라온다
    root.rubberBand = function (over, max) {
        return over > 0 ? max * (1 - Math.exp(-over / (max * 2.5))) : over;
    };
    // s = { x, v(px/s) } 를 dt 초 뒤로. 정확한 해라 프레임이 길어도 흔들리지 않는다
    root.springStep = function (s, to, spec, dt) {
        var om = 2 * Math.PI / spec.response, z = spec.damping, x0 = s.x - to, v0 = s.v, x, v;
        if (z < 1) {
            var wd = om * Math.sqrt(1 - z * z), b = (z * om * x0 + v0) / wd, e = Math.exp(-z * om * dt);
            var c = Math.cos(wd * dt), n = Math.sin(wd * dt);
            x = e * (x0 * c + b * n);
            v = -z * om * x + e * wd * (b * c - x0 * n);
        } else {
            var k = om * x0 + v0, d = Math.exp(-om * dt);
            x = (x0 + k * dt) * d;
            v = k * d - om * x;
        }
        s.x = to + x;
        s.v = v;
        return Math.abs(x) + Math.abs(v) * 0.02 > 0.3; // 아직 움직이는지
    };
    root.calmMotion = function () {
        return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    };
})(typeof window !== 'undefined' ? window : globalThis);
