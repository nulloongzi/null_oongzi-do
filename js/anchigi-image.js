// anchigi-image.js — 안치기 배치를 그림(PNG)으로 저장 · 보내기 (anchigi.html 전용).
//
// 확정한 라운드와 지금 뽑아 둔 배치(하루치를 뽑았으면 남은 라운드까지)로 두 종류를 그린다.
//   · 누적표     — 누가 몇 번째 경기에 어느 자리로 뛰고 쉬는지 한 장
//   · 라운드 배치 — 라운드마다 한 장. 폰에서 이름이 크게 보이게 경기를 세로로 쌓는다(폭 1080)
//
// 명단 · 기록은 anchigi.html 의 전역(window.pastRounds · current · courtRows …)을 읽기만 한다.
// 캔버스 안에는 이모지를 쓰지 않는다(docs/design-system.md §7-3).
//
//   window.anchigiImage.open()                      그림 창 열기
//   window.anchigiImage.table(rounds, players)      기록 탭 표에 쓸 줄(주 자리 순)
//   window.anchigiImage.summarize(rounds, players)  누적표 계산(화면과 무관 — tests/anchigi-image.test.js)
(function () {
    var FONT = '"Pretendard Variable", Pretendard, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", system-ui, sans-serif';
    var C = {
        bg: '#fff8e1', card: '#fffde7', cell: '#ffffff', stripe: '#fbf1d6', dark: '#4e342e', brown: '#84675d',
        line: '#e0d3c2', faint: '#b5a297', ok: '#00796b', need: '#bf360c', needBg: '#fff3e0'
    };
    var W = 1080, M = 40;
    var SCALE = 1.5;              // 확대해도 글자가 안 뭉개지게
    var MAX_PIXELS = 12e6;        // 아이폰 캔버스 한도(약 1,670만) 안쪽

    /* ===== 계산 ===== */

    // 라운드들 → { cols: [{round, game}], rows: [...], restTwice, pairs }
    // rows[].cells 는 자리 키('S') | 'rest'(대기) | ''(그 경기에 없었음)
    function summarize(rounds, players) {
        var cols = [], byId = {}, order = [], mates = {};
        function row(id, name) {
            if (!byId[id]) { byId[id] = { id: id, name: name, cells: [] }; order.push(id); }
            return byId[id];
        }
        // 명단 순서를 먼저 잡고, 지운 사람은 기록에 남은 이름으로 뒤에 붙인다
        players.forEach(function (p) { row(p.id, p.name); });
        rounds.forEach(function (R) {
            R.games.forEach(function (g, gi) {
                var c = cols.length;
                cols.push({ round: R.round, game: gi + 1 });
                g.teams.forEach(function (t) {
                    var on = t.filter(function (x) { return !x.empty; });
                    on.forEach(function (x, i) {
                        row(x.id, x.n).cells[c] = x.p;
                        on.slice(i + 1).forEach(function (y) {
                            var k = x.id < y.id ? x.id + '|' + y.id : y.id + '|' + x.id;
                            mates[k] = (mates[k] || 0) + 1;
                        });
                    });
                });
                g.bench.forEach(function (b) { row(b.id, b.n).cells[c] = 'rest'; });
            });
        });
        var rows = [], restTwice = 0;
        order.forEach(function (id) {
            var r = byId[id], streak = 0, longest = 0, i, v;
            r.play = 0; r.bench = 0; r.pos = {}; r.from = -1;
            for (i = 0; i < cols.length; i++) {
                v = r.cells[i] = r.cells[i] || '';
                if (v && r.from < 0) r.from = i;
                streak = v === 'rest' ? streak + 1 : 0;
                longest = Math.max(longest, streak);
                if (v === 'rest') r.bench++;
                else if (v) { r.play++; r.pos[v] = (r.pos[v] || 0) + 1; }
            }
            if (r.from < 0) return;             // 한 번도 안 온 사람은 표에서 뺀다
            if (longest >= 2) restTwice++;
            rows.push(r);
        });
        var top = 0, topPairs = 0, made = 0;
        Object.keys(mates).forEach(function (k) {
            made++;
            if (mates[k] > top) { top = mates[k]; topPairs = 0; }
            if (mates[k] === top) topPairs++;
        });
        return {
            cols: cols, rows: rows, restTwice: restTwice,
            pairs: { made: made, all: rows.length * (rows.length - 1) / 2, top: top, topPairs: topPairs }
        };
    }

    // 모든 경기에서 두 팀 인원이 같으면 그 수, 아니면 0
    function teamSize(rounds) {
        var n = -1;
        rounds.forEach(function (R) {
            R.games.forEach(function (g) {
                g.teams.forEach(function (t) {
                    var k = t.filter(function (x) { return !x.empty; }).length;
                    n = n === -1 || n === k ? k : 0;
                });
            });
        });
        return Math.max(0, n);
    }

    function allRounds() {
        var c = window.current;
        return window.pastRounds.concat(c ? [c].concat(c.next || []) : []);
    }

    /* ===== 그리기 도구 ===== */

    function font(px, wt) { return wt + ' ' + px + 'px ' + FONT; }
    function box(ctx, x, y, w, h, r, fill, stroke, lw) {
        r = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
        if (fill) { ctx.fillStyle = fill; ctx.fill(); }
        if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); }
    }
    // 가운데 기준(y)으로 한 줄. max 를 넘으면 글자를 줄이고(min 까지) 그래도 넘치면 …
    function text(ctx, s, x, y, px, wt, color, align, max, min) {
        s = String(s);
        ctx.font = font(px, wt);
        while (max && px > (min || px) && ctx.measureText(s).width > max) ctx.font = font(--px, wt);
        if (max && ctx.measureText(s).width > max) {
            var a = Array.from(s);
            while (a.length > 1 && ctx.measureText(a.join('') + '…').width > max) a.pop();
            s = a.join('') + '…';
        }
        ctx.fillStyle = color; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
        ctx.fillText(s, x, y);
        return ctx.measureText(s).width;
    }
    function width(ctx, s, px, wt) { ctx.font = font(px, wt); return ctx.measureText(s).width; }
    // 낱말 묶음(' · ' 로 잇는 이름들)을 폭에 맞춰 여러 줄로
    function wrap(ctx, items, max, px, wt) {
        var lines = [], cur = '';
        ctx.font = font(px, wt);
        items.forEach(function (it) {
            var next = cur ? cur + ' · ' + it : it;
            if (cur && ctx.measureText(next).width > max) { lines.push(cur); cur = it; } else cur = next;
        });
        if (cur) lines.push(cur);
        return lines;
    }
    // 자리 색은 화면의 .pos.S 같은 칩에서 그대로 읽는다 — 색을 두 벌 두지 않는다
    var posColor = {};
    function colorOf(p) {
        if (!posColor[p]) {
            var el = document.createElement('span');
            el.className = 'pos ' + p;
            document.body.appendChild(el);
            var cs = getComputedStyle(el);
            posColor[p] = { bg: cs.backgroundColor, fg: cs.color };
            el.remove();
        }
        return posColor[p];
    }
    function chip(ctx, p, cx, cy, w, h, px, r) {
        var c = colorOf(p);
        box(ctx, cx - w / 2, cy - h / 2, w, h, r, c.bg);
        text(ctx, window.POSCHIP(p), cx, cy + 1, px, 700, c.fg, 'center', w - 10, 14);
    }
    function pill(ctx, s, right, cy, bg) {
        var w = width(ctx, s, 26, 700) + 48;
        box(ctx, right - w, cy - 27, w, 54, 27, bg);
        text(ctx, s, right - w / 2, cy + 1, 26, 700, '#fff', 'center');
        return right - w - 12;
    }
    function canvas(w, h) {
        var c = document.createElement('canvas');
        var k = Math.min(SCALE, Math.sqrt(MAX_PIXELS / (w * h)));
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        var ctx = c.getContext('2d');
        ctx.scale(k, k);
        ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
        return ctx;
    }
    // 머리: 작은 줄(날짜 · 시간 · 인원) + 제목 + 오른쪽 알약. 본문이 시작할 y 를 돌려준다
    var HEAD_H = 176;
    function head(ctx, w, sub, title, pills) {
        text(ctx, sub, M, 58, 30, 500, C.brown, 'left', w - M * 2, 22);
        text(ctx, title, M, 118, 58, 800, C.dark, 'left');
        var right = w - M;
        pills.forEach(function (p) { right = pill(ctx, p[0], right, 116, p[1]); });
        return HEAD_H;
    }
    function brand(ctx, right, cy, logo) {
        var s = window.L('img_brand'), w = width(ctx, s, 26, 700);
        text(ctx, s, right, cy, 26, 700, C.brown, 'right');
        if (logo) ctx.drawImage(logo, right - w - 48, cy - 20, 40, 40);
    }
    function dayText() {
        var d = window.dayById(window.dayId);
        return d ? (d.date ? window.dayLabel(d) : d.title) : '';
    }
    function subline(sport, from, to, tail) {
        var day = dayText(), sp = window.L('sport_' + sport);
        // 날짜 이름에 이미 '6인제'가 들어 있으면 두 번 쓰지 않는다
        return [day, day.indexOf(sp) < 0 ? sp : '', from + '–' + to].concat(tail)
            .filter(Boolean).join('  ·  ');
    }
    function startOf(R, gi) { return window.formatTime(window.gameStartMin(R.round, gi)); }
    function endOf(R, gi) { return window.formatTime(window.gameEndMin(R.round, gi)); }

    /* ===== 누적표 ===== */

    // 표 한 장에 필요한 줄 — 그림(drawTable)과 기록 탭(anchigi.html recordTable)이 같이 쓴다.
    // summarize 에 주 자리(main) · 첫 경기(late: '2-1~') · 포지션 내역(detail)을 붙이고 자리끼리 모은다
    function table(rounds, players) {
        var T = summarize(rounds, players);
        var sport = rounds[rounds.length - 1].sport || 'v6';
        // 같은 자리끼리 모이게 — 주 자리 순(어디든은 맨 뒤), 같은 자리 안에서는 명단 순
        var rank = sport === 'v6' ? ['S', 'OH', 'OP', 'MB', 'Li'] : window.POS_BY_SPORT.v9;
        var byId = {};
        players.forEach(function (p) { byId[p.id] = p; });
        T.rows.forEach(function (r, i) {
            var p = byId[r.id];
            r.main = p && !window.isFlex(p) ? window.mainPosOf(p) : '';
            r.rank = (rank.indexOf(r.main) + 1 || 99) * 1000 + i;
            var at = T.cols[r.from];
            r.late = r.from > 0 ? at.round + '-' + at.game + '~' : '';
            r.detail = Object.keys(r.pos).sort(function (a, b) { return r.pos[b] - r.pos[a]; })
                .map(function (k) { return window.POSCHIP(k) + ' ' + r.pos[k]; }).join(' · ');
        });
        T.rows.sort(function (a, b) { return a.rank - b.rank; });
        return T;
    }

    function drawTable(rounds, players, logo) {
        var L = window.L, T = table(rounds, players);
        var sport = rounds[rounds.length - 1].sport || 'v6';
        // 늦게 온 사람은 이름 옆에 첫 경기
        T.rows.forEach(function (r) { r.label = r.name + (r.late ? ' (' + r.late + ')' : ''); });

        var probe = document.createElement('canvas').getContext('2d');
        function widest(key, title, px, wt) {
            return T.rows.reduce(function (m, r) { return Math.max(m, width(probe, r[key], px, wt)); }, width(probe, title, 26, 700));
        }
        var nameW = Math.min(360, widest('label', L('th_name'), 30, 700)) + 56;
        var detW = widest('detail', L('img_detail'), 26, 500) + 48;
        var mainW = 100, numW = 84, gap = 20, colW = 84;
        var fixed = nameW + mainW + numW * 2 + gap * 2 + detW;
        var w = Math.max(W, fixed + colW * T.cols.length + M * 2);
        // 경기가 적으면 남는 폭을 경기 칸이 나눠 갖는다(칸이 너무 벌어지면 나머지는 이름 칸으로)
        colW = Math.min(150, (w - M * 2 - fixed) / T.cols.length);
        nameW += w - M * 2 - fixed - colW * T.cols.length;

        var rowH = 60, thH = 68, h = HEAD_H + thH + rowH * T.rows.length + 104;
        var ctx = canvas(w, h);
        var last = rounds[rounds.length - 1], size = teamSize(rounds), pills = [];
        if (size) pills.push([L('img_team_size').replace('{n}', size), C.dark]);
        if (T.cols.length > 1 && !T.restTwice) pills.push([L('img_no_rest2'), C.ok]);
        var y = head(ctx, w,
            subline(sport, startOf(rounds[0], 0), endOf(last, last.games.length - 1),
                [L('img_games').replace('{n}', T.cols.length), L('img_people').replace('{n}', T.rows.length)]),
            L('img_table_title'), pills);

        var x0 = M, x1 = w - M, tw = x1 - x0, tableH = thH + rowH * T.rows.length;
        var xMain = x0 + nameW, xPlay = xMain + mainW, xBench = xPlay + numW, xG = xBench + numW + gap;
        var xDet = xG + colW * T.cols.length + gap;
        ctx.save();
        box(ctx, x0, y, tw, tableH, 24, C.cell); ctx.clip();
        ctx.fillStyle = C.dark; ctx.fillRect(x0, y, tw, thH);
        var hy = y + thH / 2 + 1;
        text(ctx, L('th_name'), x0 + 28, hy, 26, 700, '#fff');
        text(ctx, L('tier_main'), xMain + mainW / 2, hy, 26, 700, '#fff', 'center');
        text(ctx, L('th_play'), xPlay + numW / 2, hy, 26, 700, '#fff', 'center', numW - 6, 18);
        text(ctx, L('th_bench'), xBench + numW / 2, hy, 26, 700, '#fff', 'center', numW - 6, 18);
        T.cols.forEach(function (c, i) {
            text(ctx, c.round + '-' + c.game, xG + colW * (i + .5), hy, 26, 600, '#fff', 'center');
        });
        text(ctx, L('img_detail'), xDet, hy, 26, 700, '#fff');
        T.rows.forEach(function (r, ri) {
            var ry = y + thH + rowH * ri, cy = ry + rowH / 2;
            if (ri % 2) { ctx.fillStyle = C.stripe; ctx.fillRect(x0, ry, tw, rowH); }
            text(ctx, r.label, x0 + 28, cy, 30, 700, C.dark, 'left', nameW - 40, 22);
            if (r.main) chip(ctx, r.main, xMain + mainW / 2, cy, 72, 38, 24, 19);
            else text(ctx, L('flex_badge'), xMain + mainW / 2, cy, 22, 500, C.brown, 'center', mainW - 8, 16);
            text(ctx, r.play, xPlay + numW / 2, cy, 32, 800, C.dark, 'center');
            text(ctx, r.bench, xBench + numW / 2, cy, 28, 500, C.brown, 'center');
            r.cells.forEach(function (v, i) {
                var cx = xG + colW * (i + .5);
                if (v && v !== 'rest') chip(ctx, v, cx, cy, 72, 40, 25, 12);
                else text(ctx, v ? L('img_rest') : '—', cx, cy, 25, 500, v ? C.brown : C.faint, 'center', colW - 6, 16);
            });
            text(ctx, r.detail, xDet, cy, 26, 500, C.brown);
        });
        // 라운드가 바뀌는 자리에 세로줄
        ctx.fillStyle = C.line;
        T.cols.forEach(function (c, i) {
            if (i && c.game === 1) ctx.fillRect(xG + colW * i - 1, y + thH, 2, tableH - thH);
        });
        ctx.restore();
        box(ctx, x0, y, tw, tableH, 24, null, C.dark, 3);

        var fy = y + tableH + 54, pr = T.pairs;
        text(ctx, L('img_pairs').replace('{a}', pr.made).replace('{b}', pr.all).replace('{c}', pr.top).replace('{d}', pr.topPairs),
            M, fy, 25, 500, C.brown, 'left', w - M * 2 - 300, 18);
        brand(ctx, w - M, fy, logo);
        return ctx.canvas;
    }

    /* ===== 라운드 배치 ===== */

    var CELL_H = 154, CELL_GAP = 12, PAD = 22, LABEL_H = 68, NET_H = 38, OFF_H = 62, TITLE_H = 74, LINE_H = 40;

    // 한 사람 칸: 존 → 이름 → 자리. '오스틴(Austin)' 은 괄호 안을 아랫줄 작은 글씨로
    function drawCell(ctx, x, y, w, pl, borrowed) {
        var cx = x + w / 2, L = window.L;
        box(ctx, x, y, w, CELL_H, 16, pl.empty ? C.needBg : C.cell, pl.empty ? C.need : C.line, 2);
        text(ctx, window.seatLabel(pl) + (borrowed ? ' · ' + L('borrowed') : ''), cx, y + 24, 22, 500, C.brown, 'center', w - 16, 16);
        if (pl.empty) text(ctx, '(' + L('need_label') + ')', cx, y + 71, 34, 800, C.need, 'center', w - 16, 20);
        else {
            var m = /^(.+?)\s*(\([^()]+\))$/.exec(pl.n);
            if (m) {
                text(ctx, m[1], cx, y + 60, 37, 800, C.dark, 'center', w - 16, 22);
                text(ctx, m[2], cx, y + 94, 20, 500, C.brown, 'center', w - 16, 14);
            } else text(ctx, pl.n, cx, y + 71, 42, 800, C.dark, 'center', w - 16, 22);
        }
        chip(ctx, pl.p, cx, y + CELL_H - 25, 84, 34, 23, 17);
    }

    function layoutGame(ctx, g, sport) {
        var tpls = g.tpls || [null, null], cores = g.cores
            ? g.names.map(function (n) { return g.cores[window.TEAM_NAME.indexOf(n)]; }) : [null, null];
        var sides = g.teams.map(function (t, i) {
            var r = window.courtRows(t, tpls[i], i === 0, sport);
            return {
                name: g.names[i], rows: r.rows, off: r.off, core: cores[i],
                n: t.filter(function (x) { return !x.empty; }).length,
                h: LABEL_H + r.rows.length * (CELL_H + CELL_GAP) + r.off.length * OFF_H
            };
        });
        var names = function (a) { return a.map(function (x) { return x.n; }); }, max = W - M * 2 - 90;
        var notes = [[window.L('bench_label'), g.bench.length ? wrap(ctx, names(g.bench), max, 27, 500) : [window.L('bench_none')]]];
        window.absentGroups(g).forEach(function (a) { notes.push([a[0], wrap(ctx, names(a[1]), max, 27, 500)]); });
        var lines = notes.reduce(function (n, x) { return n + x[1].length; }, 0);
        var courtH = PAD * 2 - CELL_GAP + sides[0].h + NET_H + sides[1].h;
        return { g: g, sides: sides, notes: notes, courtH: courtH, h: TITLE_H + courtH + 16 + lines * LINE_H + 36 };
    }

    function drawSide(ctx, s, y, isTop) {
        var x0 = M + PAD, x1 = W - M - PAD, L = window.L;
        function label(ly) {
            var t = L('team_word') + ' ' + s.name, w = width(ctx, t, 26, 800) + 44;
            box(ctx, x0, ly, w, 48, 14, C.dark);
            text(ctx, t, x0 + w / 2, ly + 25, 26, 800, '#fff', 'center');
            text(ctx, L('img_people').replace('{n}', s.n), x1, ly + 25, 26, 500, C.brown, 'right');
        }
        if (isTop) { label(y); y += LABEL_H; }
        s.rows.forEach(function (r) {
            var cw = (x1 - x0 - CELL_GAP * (r.length - 1)) / r.length;
            r.forEach(function (pl, i) {
                if (pl) drawCell(ctx, x0 + i * (cw + CELL_GAP), y, cw, pl, !pl.empty && window.isBorrowed(s.core, pl));
            });
            y += CELL_H + CELL_GAP;
        });
        // 코트 밖에서 교대하는 자리(6인제 리베로)
        s.off.forEach(function (pl) {
            box(ctx, x0, y, x1 - x0, OFF_H - CELL_GAP, 14, pl.empty ? C.needBg : C.cell, pl.empty ? C.need : C.line, 2);
            var cy = y + (OFF_H - CELL_GAP) / 2;
            chip(ctx, pl.p, x0 + 58, cy, 84, 34, 23, 17);
            text(ctx, pl.empty ? '(' + L('need_label') + ')' : pl.n, x0 + 116, cy + 1, 32, 800, pl.empty ? C.need : C.dark, 'left', 440, 22);
            text(ctx, L('team_swap'), x1 - 18, cy + 1, 23, 500, C.brown, 'right', 380, 16);
            y += OFF_H;
        });
        if (!isTop) { label(y + LABEL_H - 48 - CELL_GAP); y += LABEL_H; }
        return y;
    }

    function drawRound(R, logo) {
        var L = window.L, sport = R.sport || 'v6';
        var probe = document.createElement('canvas').getContext('2d');
        var games = R.games.map(function (g) { return layoutGame(probe, g, sport); });
        var h = games.reduce(function (n, x) { return n + x.h; }, HEAD_H) + 72;
        var ctx = canvas(W, h), size = teamSize([R]), people = summarize([R], []).rows.length;
        var y = head(ctx, W, subline(sport, startOf(R, 0), endOf(R, R.games.length - 1), [L('img_people').replace('{n}', people)]),
            L('img_round_title').replace('{n}', R.round), size ? [[L('img_team_size').replace('{n}', size), C.dark]] : []);
        games.forEach(function (G, gi) {
            var t = (gi + 1) + L('game_no_suf');
            if (window.lang === 'en') t = L('game_no') + ' ' + (gi + 1);
            text(ctx, t, M, y + 36, 40, 800, C.dark);
            var tx = M + width(ctx, t, 40, 800) + 18;
            tx += text(ctx, startOf(R, gi) + '–' + endOf(R, gi), tx, y + 37, 32, 600, C.brown) + 18;
            if (G.g.kind) text(ctx, L('gk_' + G.g.kind), tx, y + 37, 30, 700, C.need);
            y += TITLE_H;
            box(ctx, M, y, W - M * 2, G.courtH, 28, C.card, C.dark, 3);
            var cy = drawSide(ctx, G.sides[0], y + PAD, true) - CELL_GAP;
            ctx.save();
            ctx.strokeStyle = C.dark; ctx.lineWidth = 7; ctx.setLineDash([18, 11]);
            ctx.beginPath(); ctx.moveTo(M + 14, cy + (NET_H + CELL_GAP) / 2); ctx.lineTo(W - M - 14, cy + (NET_H + CELL_GAP) / 2); ctx.stroke();
            ctx.restore();
            drawSide(ctx, G.sides[1], cy + CELL_GAP + NET_H, false);
            y += G.courtH + 16;
            G.notes.forEach(function (n) {
                text(ctx, n[0], M + 6, y + LINE_H / 2, 27, 800, C.dark, 'left', 78, 18);
                n[1].forEach(function (line) {
                    text(ctx, line, M + 90, y + LINE_H / 2, 27, 500, C.brown, 'left', W - M * 2 - 90, 20);
                    y += LINE_H;
                });
            });
            y += 36;
        });
        brand(ctx, W - M, y + 20, logo);
        return ctx.canvas;
    }

    /* ===== 그림 창 ===== */

    function loadLogo() {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () { resolve(img); };
            img.onerror = function () { resolve(null); };
            img.src = 'assets/logo-512.png';
        });
    }
    // 이 페이지의 글꼴은 글자별로 나뉘어 있어서(dynamic-subset) 화면에 안 나온 글자는 아직 안 받았을 수 있다.
    // 그릴 글자를 먼저 받아 둔다. 느리거나 막혀 있으면 기다리지 않고 시스템 글꼴로 그린다.
    function loadFonts(rounds, players) {
        if (!document.fonts || !document.fonts.load) return Promise.resolve();
        var all = JSON.stringify(rounds) + JSON.stringify(window.I18N[window.lang]) + dayText() +
            players.map(function (p) { return p.name; }).join('');
        var chars = Array.from(new Set(Array.from(all))).join('');
        return Promise.race([
            document.fonts.load('800 40px "Pretendard Variable"', chars).catch(function () { }),
            new Promise(function (resolve) { setTimeout(resolve, 4000); })
        ]);
    }
    function toFile(cv, name) {
        return new Promise(function (resolve, reject) {
            cv.toBlob(function (b) {
                if (b) resolve(new File([b], name, { type: 'image/png' }));
                else reject(new Error('toBlob'));
            }, 'image/png');
        });
    }
    function download(shot) {
        var a = document.createElement('a');
        a.href = shot.url; a.download = shot.file.name;
        document.body.appendChild(a); a.click(); a.remove();
    }

    function make() {
        var rounds = allRounds(), players = window.players;
        var d = window.dayById(window.dayId), base = 'anchigi-' + ((d && d.date) || window.todayStr());
        return Promise.all([loadLogo(), loadFonts(rounds, players)]).then(function (got) {
            var jobs = [{ label: window.L('img_table'), name: base + '-table.png', draw: function () { return drawTable(rounds, players, got[0]); } }];
            rounds.forEach(function (R) {
                jobs.push({ label: R.round + 'R', name: base + '-' + R.round + 'R.png', draw: function () { return drawRound(R, got[0]); } });
            });
            // 한 장씩 — 캔버스를 여러 개 동시에 들고 있지 않게
            return jobs.reduce(function (p, j) {
                return p.then(function (out) {
                    return toFile(j.draw(), j.name).then(function (f) {
                        out.push({ label: j.label, file: f, url: URL.createObjectURL(f) });
                        return out;
                    });
                });
            }, Promise.resolve([]));
        });
    }

    var dlg = null;
    function close() {
        if (!dlg) return;
        var d = dlg;
        dlg = null;
        document.removeEventListener('keydown', d.onKey);
        d.el.remove();
        document.body.style.overflow = '';
        d.shots.forEach(function (s) { URL.revokeObjectURL(s.url); });
        if (d.from && d.from.isConnected) d.from.focus();
        window.backNav.closed('anchigi-image');
    }
    function open() {
        if (dlg || !allRounds().length) return;
        var L = window.L, el = document.createElement('div');
        var me = dlg = { el: el, shots: [], from: document.activeElement, onKey: function (e) { if (e.key === 'Escape') close(); } };
        el.className = 'img-dim';
        el.innerHTML = '<div class="img-dlg" role="dialog" aria-modal="true" aria-label="' + L('img_btn') + '">' +
            '<div class="img-head"><b>' + L('img_btn') + '</b>' +
            '<button type="button" class="img-x" aria-label="' + L('img_close') + '">✕</button></div>' +
            '<div class="img-body"><p class="muted" role="status">' + L('img_making') + '</p></div></div>';
        el.onclick = function (e) { if (e.target === el || e.target.closest('.img-x')) close(); };
        document.body.appendChild(el);
        document.body.style.overflow = 'hidden';
        document.addEventListener('keydown', me.onKey);
        window.backNav.open('anchigi-image', close);
        el.querySelector('.img-x').focus();
        make().then(function (shots) {
            if (dlg !== me) { shots.forEach(function (s) { URL.revokeObjectURL(s.url); }); return; }
            me.shots = shots;
            show(me);
        }).catch(function (err) {
            console.warn('안치기 그림 만들기:', err);
            if (dlg === me) el.querySelector('.img-body').innerHTML = '<p class="muted" role="status">' + L('img_fail') + '</p>';
        });
    }
    function show(me) {
        var L = window.L, shots = me.shots, at = 0, body = me.el.querySelector('.img-body');
        var files = shots.map(function (s) { return s.file; });
        var canShare = !!(navigator.share && navigator.canShare && navigator.canShare({ files: files }));
        body.innerHTML = '<div class="seg img-pick">' + shots.map(function (s, i) {
            return '<button type="button" data-i="' + i + '">' + s.label + '</button>';
        }).join('') + '</div>' +
            '<div class="img-view"><img alt=""></div>' +
            '<div class="img-acts"><button type="button" class="btn ghost" data-a="all">' +
            L(canShare ? 'img_share_all' : 'img_save_all').replace('{n}', shots.length) + '</button>' +
            '<button type="button" class="btn" data-a="one">' + L('img_save_one') + '</button></div>' +
            '<p class="muted img-hint">' + L('img_hint') + '</p>';
        var img = body.querySelector('img'), view = body.querySelector('.img-view');
        function pick(i) {
            at = i;
            img.src = shots[i].url; img.alt = shots[i].label;
            view.scrollTop = 0;
            [].forEach.call(body.querySelectorAll('.img-pick button'), function (b, j) { b.setAttribute('aria-pressed', String(j === i)); });
        }
        body.onclick = function (e) {
            var b = e.target.closest('button');
            if (!b) return;
            if (b.hasAttribute('data-i')) pick(+b.getAttribute('data-i'));
            else if (b.getAttribute('data-a') === 'one') download(shots[at]);
            // 공유 창을 그냥 닫아도 오류로 온다 — 알릴 일이 아니다
            else if (canShare) navigator.share({ files: files }).catch(function () { });
            // 한꺼번에 누르면 브라우저가 뒤엣것을 버린다
            else shots.forEach(function (s, i) { setTimeout(function () { if (dlg === me) download(s); }, i * 400); });
        };
        pick(0);
    }

    window.anchigiImage = { open: open, summarize: summarize, table: table, teamSize: teamSize };
})();
