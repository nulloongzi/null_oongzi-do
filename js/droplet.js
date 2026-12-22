// droplet.js — 위쪽 창(top-bar.js)의 물방울 움직임. DOM 을 모르는 순수 계산이라 tests/droplet.test.js 로 잰다.
// 앱 lib/widgets/droplet.dart 와 같은 식·같은 값이다. 한쪽을 고치면 다른 쪽도 고친다.
//
// 애플 다이내믹 아일랜드처럼 덩어리(몸)는 언제나 하나다.
//   펼 때: 아이콘에서 방울이 맺혀 떨어지고 → 좌우로 퍼지고 → 아래로 늘어나며 출렁인다.
//   바꿀 때: 몸은 그대로 두고 목만 옛 아이콘에서 끊어져 새 아이콘에 붙는다.
//   접을 때: 방울로 모여 아이콘에 빨려 들고, 아이콘이 통 튄다.
// 목은 아이콘 원과 몸 사이에 접하는 원(반지름 rho)이다. 멀어지면 저절로 가늘어지다 끊긴다.
(function (root) {
    var R = 20, CY = 20, TOP = 48, EDGE = 12; // 아이콘 반지름 · 중심 y · 창 윗변 · 옆 여백
    var CORNER = 28, NECK = 8;                // 멈췄을 때 창 모서리 · 목 굵기

    function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
    function val(x) { return { x: x, v: 0 }; }
    // 용수철. 애플처럼 두 값으로 말한다: response 는 한 번 흔들리는 데 걸리는 초(작을수록 빠름),
    // damping 은 잦아드는 정도(1 이면 튕기지 않고, 0.6 이면 한 번 또렷이 튕긴다). 속도를 이어받으므로 도중에 방향을 바꿔도 끊기지 않는다
    function spring(s, to, response, damping, dt) {
        var om = 2 * Math.PI / response;
        s.v += (om * om * (to - s.x) - 2 * damping * om * s.v) * dt;
        s.x += s.v * dt;
    }
    // 목표를 넘친 만큼은 고무줄처럼 줄인다(최대 max)
    function rubber(over, max) { return over > 0 ? max * (1 - Math.exp(-over / max)) : over; }

    // centers: 아이콘 중심 x(왼쪽부터), width: 한 줄의 폭
    function Droplet(centers, width) {
        this.icons = centers.map(function (c) { return { c: c, r: val(R), neck: val(0) }; });
        this.width = width;
        this.owner = -1;     // 몸이 붙어 있는 아이콘
        this.open = false;
        this.height = 44;
        this.bounce = 0.6;   // 아랫변이 튕기는 정도(damping). 멀리 갈수록 덜 튕겨 넘침이 10px 안팎이다
        this.pressed = -1;
        this.alive = false;  // 몸이 아이콘 밖에 있는지
        this.spread = false; // 방울이 떨어져 퍼지는 중인지
        this.L = val(0); this.Rt = val(0); this.T = val(0); this.B = val(0);
    }
    var P = Droplet.prototype;

    P.resize = function (centers, width) {
        this.width = width;
        for (var i = 0; i < centers.length; i++) this.icons[i].c = centers[i];
    };
    // i 번 아이콘에 높이 h 인 창을 편다. i < 0 이면 접는다
    P.to = function (i, h) {
        this.open = i >= 0;
        if (!this.open) return;
        var from = this.alive ? this.B.x : TOP + 40;
        this.owner = i;
        this.height = h;
        this.bounce = 0.58 + 0.18 * clamp((Math.abs(TOP + h - from) - 60) / 260, 0, 1);
    };
    P.settle = function () {
        var me = this;
        this.icons.forEach(function (ic, i) {
            ic.r = val(R);
            ic.neck = val(me.open && i === me.owner ? NECK : 0);
        });
        this.alive = this.spread = this.open;
        if (!this.open) return;
        this.L = val(EDGE); this.Rt = val(this.width - EDGE);
        this.T = val(TOP); this.B = val(TOP + this.height);
    };

    P.step = function (dt) {
        var me = this, own = this.icons[this.owner];
        if (this.open && !this.alive) {      // 맺힌다: 아이콘 안의 작은 방울에서 시작
            this.alive = true;
            this.spread = false;
            this.L = val(own.c - 12); this.Rt = val(own.c + 12);
            this.T = val(CY - 10); this.B = val(CY + 14);
            this.B.v = 420;
            own.neck = val(NECK);
            own.r.v -= 130;                  // 방울만큼 아이콘이 홀쭉해진다
        }
        if (this.alive) {
            var c = own.c, w = this.Rt.x - this.L.x, h = this.B.x - this.T.x;
            if (this.open) {
                if (this.B.x > TOP + 24) this.spread = true;
                if (this.spread) {
                    spring(this.L, EDGE, 0.4, 0.62, dt);
                    spring(this.Rt, this.width - EDGE, 0.4, 0.62, dt);
                    spring(this.T, TOP, 0.39, 0.65, dt);
                    // 옆으로 먼저 퍼지고 아래는 조금 늦게 따라온다
                    var wide = clamp((w / (this.width - 2 * EDGE) - 0.3) / 0.5, 0, 1);
                    spring(this.B, TOP + 44 + (this.height - 44) * wide, 0.42, this.bounce, dt);
                } else {
                    spring(this.L, c - 15, 0.31, 0.75, dt);
                    spring(this.Rt, c + 15, 0.31, 0.75, dt);
                    spring(this.T, TOP - 4, 0.46, 0.73, dt);
                    spring(this.B, TOP + 40, 0.35, 0.6, dt);
                }
            } else {
                this.spread = false;
                var small = w < 78 && h < 74;
                var half = small ? 13 : 19;
                spring(this.L, c - half, 0.34, 0.84, dt);
                spring(this.Rt, c + half, 0.34, 0.84, dt);
                spring(this.T, small ? CY - 12 : TOP, 0.32, 0.8, dt);
                spring(this.B, small ? CY + 10 : TOP + 36, 0.35, 0.84, dt);
                if (small && this.B.x < CY + R - 1) { // 다 빨려 들었다: 아이콘이 통 튄다
                    this.alive = false;
                    own.neck = val(0);
                    own.r.v += 170;
                }
            }
        }
        // 목: 옛 아이콘에서 먼저 가늘어진 뒤 새 아이콘에 붙는다
        var busy = this.icons.some(function (ic, i) { return i !== me.owner && ic.neck.x > 2; });
        this.icons.forEach(function (ic, i) {
            var on = me.alive && i === me.owner;
            if (on ? !busy : ic.neck.x > 0) spring(ic.neck, on ? NECK : -1, on ? 0.39 : 0.31, on ? 0.53 : 0.83, dt);
            if (!on && ic.neck.x <= 0.2 && ic.neck.x !== 0) {
                ic.neck = val(0);
                ic.r.v += 60;                // 끊긴 목이 아이콘으로 되돌아온다
            }
            spring(ic.r, i === me.pressed ? R - 1.8 : R, i === me.pressed ? 0.18 : 0.34, i === me.pressed ? 0.9 : 0.42, dt);
        });
    };

    P.moving = function () {
        var far = function (s, to) { return Math.abs(s.x - to) + Math.abs(s.v) * 0.04 > 0.12; };
        var me = this;
        if (this.alive !== this.open) return true;
        if (this.open && (far(this.L, EDGE) || far(this.Rt, this.width - EDGE) || far(this.T, TOP) ||
            far(this.B, TOP + this.height))) return true;
        return this.icons.some(function (ic, i) {
            return far(ic.r, i === me.pressed ? R - 1.8 : R) || far(ic.neck, me.open && i === me.owner ? NECK : 0);
        });
    };

    // 화면에 보일 몸: 넘침을 줄이고, 빠를수록 모서리가 둥글고 변이 부푼다
    P.body = function () {
        if (!this.alive) return null;
        var W = this.width, l = this.L.x, r = this.Rt.x, t = this.T.x, b = this.B.x;
        l = EDGE - rubber(EDGE - l, 5);
        r = W - EDGE + rubber(r - (W - EDGE), 5);
        t = Math.min(Math.max(t, CY + R + 1 - (r - l)), b - 8);
        var speed = Math.abs(this.B.v) + Math.abs(this.L.v) * 0.5 + Math.abs(this.Rt.v) * 0.5;
        var w = r - l, h = b - t;
        var corner = Math.min(CORNER + clamp(speed * 0.045, 0, 44), w / 2, h / 2);
        var hx = w / 2 - corner, hy = h / 2 - corner;
        return {
            l: l, r: r, t: t, b: b, corner: corner,
            // 아래가 처지는 만큼 · 옆이 부푸는 만큼(빨리 줄어들 때는 반대로 오목해진다)
            sag: clamp(this.B.v * 0.012, -hx * 0.12, Math.min(16, hx * 0.3 * Math.min(1, hx / corner))),
            bulgeL: clamp(-this.L.v * 0.008, -hy * 0.1, Math.min(7, hy * 0.2)),
            bulgeR: clamp(this.Rt.v * 0.008, -hy * 0.1, Math.min(7, hy * 0.2))
        };
    };

    // 아이콘 원과 몸 윗변(또는 윗모서리 원)에 함께 접하는 원. side: -1 왼쪽, 1 오른쪽
    function fillet(ic, r, b, rho, side) {
        var ra = r + rho, dy = b.t - rho - CY, x, y;
        var cx = side < 0 ? b.l + b.corner : b.r - b.corner, cy = b.t + b.corner;
        var flat = ra * ra - dy * dy;
        if (flat >= 0) {
            x = ic.c + side * Math.sqrt(flat);
            if (side < 0 ? x >= cx : x <= cx) {
                return { x: x, y: b.t - rho, rho: rho, bx: x, by: b.t, corner: false };
            }
        }
        var rb = b.corner + rho, dx = cx - ic.c, dd = cy - CY, d = Math.sqrt(dx * dx + dd * dd);
        if (d < 0.01) return null;
        var a = (ra * ra - rb * rb + d * d) / (2 * d), q = ra * ra - a * a;
        if (q < 0) return null;
        q = Math.sqrt(q) * side;
        x = ic.c + a * dx / d + q * dd / d;
        y = CY + a * dd / d - q * dx / d;
        return {
            x: x, y: y, rho: rho, corner: true,
            bx: cx + (x - cx) * b.corner / rb, by: cy + (y - cy) * b.corner / rb
        };
    }
    function neck(ic, b) {
        if (ic.neck.x <= 0.2) return null;
        var r = ic.r.x, gap = Math.max(0, b.t - CY - r);
        var rho = gap / 2 + ic.neck.x * Math.pow(8 / Math.max(8, gap), 1.5);
        // 맨 끝 아이콘은 옆선이 창과 나란해질수록 목이 펴져 곧은 선이 된다
        function side(s) {
            var off = Math.abs(s < 0 ? ic.c - r - b.l : ic.c + r - b.r);
            var f = clamp(1 - off / 12, 0, 1) * clamp(ic.neck.x / NECK, 0, 1);
            return fillet(ic, r, b, rho + 600 * f * f * f * f, s);
        }
        var p = side(-1), q = side(1);
        if (!p || !q || p.x + p.rho > q.x - q.rho - 0.6) return null; // 끊겼다
        function touch(f) {
            return { x: ic.c + (f.x - ic.c) * r / (r + f.rho), y: CY + (f.y - CY) * r / (r + f.rho) };
        }
        var a = touch(p), z = touch(q);
        var turn = Math.atan2(z.y - CY, z.x - ic.c) - Math.atan2(a.y - CY, a.x - ic.c);
        if (turn < 0) turn += 2 * Math.PI;
        return { r: r, left: p, right: q, a: a, z: z, large: turn > Math.PI };
    }

    // 윤곽을 그리는 명령 목록: ['M',x,y] ['L',x,y] ['C',x1,y1,x2,y2,x,y] ['A',r,large,sweep,x,y] ['O',cx,cy,r] ['Z']
    P.shape = function () {
        var out = [], b = this.body(), necks = [];
        this.icons.forEach(function (ic) {
            var n = b && neck(ic, b), prev = necks[necks.length - 1];
            if (n && prev && n.left.bx < prev.right.bx) n = null; // 옆 목과 겹치면 아직 붙지 않는다
            if (n) necks.push(n);
            else out.push(['O', ic.c, CY, Math.max(1, ic.r.x)]);
        });
        if (!b) return out;
        var k = b.corner, mx = (b.l + b.r) / 2, first = necks[0], last = necks[necks.length - 1];
        var hx = (b.r - b.l) / 2 - k, hy = (b.b - b.t) / 2 - k, q = k * 0.5523;
        // 아래 모서리와 변이 꺾이지 않고 이어지도록 만나는 점의 기울기를 맞춘다
        var dip = hx > 0.5 ? 2 * b.sag / hx : 0, outL = hy > 0.5 ? 1.5 * b.bulgeL / hy : 0, outR = hy > 0.5 ? 1.5 * b.bulgeR / hy : 0;
        out.push(['M', b.l, b.b - k]);
        out.push(['C', b.l - b.bulgeL, b.b - k - hy * 2 / 3, b.l, b.t + k + hy * 2 / 3, b.l, b.t + k]);
        if (!first || !first.left.corner) out.push(['A', k, 0, 1, b.l + k, b.t]);
        necks.forEach(function (n) {
            var p = n.left, q = n.right;
            if (p.corner && p.by < b.t + k) out.push(['A', k, 0, 1, p.bx, p.by]);
            else out.push(['L', p.bx, p.by]);
            out.push(['A', p.rho, 0, 0, n.a.x, n.a.y]);
            out.push(['A', n.r, n.large ? 1 : 0, 1, n.z.x, n.z.y]);
            out.push(['A', q.rho, 0, 0, q.bx, q.by]);
        });
        if (!last || !last.right.corner) out.push(['L', b.r - k, b.t]);
        if (last && last.right.corner && last.right.by >= b.t + k) out.push(['L', b.r, b.t + k]);
        else out.push(['A', k, 0, 1, b.r, b.t + k]);
        out.push(['C', b.r, b.t + k + hy * 2 / 3, b.r + b.bulgeR, b.b - k - hy * 2 / 3, b.r, b.b - k]);
        out.push(['C', b.r - q * outR, b.b - k + q, b.r - k + q, b.b - q * dip, b.r - k, b.b]);
        out.push(['C', b.r - k - hx / 3, b.b + b.sag * 2 / 3, mx + hx / 3, b.b + b.sag, mx, b.b + b.sag]);
        out.push(['C', mx - hx / 3, b.b + b.sag, b.l + k + hx / 3, b.b + b.sag * 2 / 3, b.l + k, b.b]);
        out.push(['C', b.l + k - q, b.b - q * dip, b.l + q * outL, b.b - k + q, b.l, b.b - k]);
        out.push(['Z']);
        return out;
    };
    P.svg = function () {
        function n(x) { return Math.round(x * 100) / 100; }
        return this.shape().map(function (c) {
            if (c[0] === 'O') {
                var r = n(c[3]);
                return 'M' + n(c[1] - c[3]) + ' ' + c[2] + 'a' + r + ' ' + r + ' 0 1 1 ' + 2 * r + ' 0a' + r + ' ' + r + ' 0 1 1 ' + -2 * r + ' 0Z';
            }
            if (c[0] === 'A') return 'A' + n(c[1]) + ' ' + n(c[1]) + ' 0 ' + c[2] + ' ' + c[3] + ' ' + n(c[4]) + ' ' + n(c[5]);
            return c[0] + c.slice(1).map(n).join(' ');
        }).join('');
    };
    // 내용이 들어설 만큼 몸이 커졌는지
    P.roomy = function () {
        return this.alive && this.spread && this.open &&
            this.Rt.x - this.L.x > (this.width - 2 * EDGE) * 0.86 &&
            Math.abs(this.B.x - TOP - this.height) < Math.max(20, this.height * 0.3);
    };

    root.Droplet = Droplet;
})(typeof window !== 'undefined' ? window : globalThis);
