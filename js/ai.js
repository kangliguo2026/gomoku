/* =========================================================
   五子棋 AI 引擎
   ---------------------------------------------------------
   评估方式：全盘「5 格滑窗」计数法
     - 任一窗口内只有我方棋子时，按子数加权（天然区分活四/冲四、
       活三/眠三：活四会同时命中 2 个窗口，冲四只命中 1 个）
   搜索方式：极小极大 + alpha-beta 剪枝
   难度：easy（贪心） / normal（2 层） / hard（4 层深搜）
   ========================================================= */
(function (global) {
  'use strict';

  var SIZE = 15;
  var WIN_SCORE = 10000000;

  // 窗口权重：0 子 / 1 子 / 2 子 / 3 子 / 4 子 / 5 子
  // 活三必须给足分量，否则 AI 只会被动堵棋、不敢造势
  var W = [0, 2, 30, 800, 6000, 220000];

  var DX = [1, 0, 1, 1];
  var DY = [0, 1, 1, -1];

  /* ---------- 预生成所有长度 ≥ 5 的线 ---------- */
  var LINES = (function () {
    var lines = [];
    var x, y, s, l;

    for (y = 0; y < SIZE; y++) {
      l = [];
      for (x = 0; x < SIZE; x++) l.push(y * SIZE + x);
      lines.push(l);
    }
    for (x = 0; x < SIZE; x++) {
      l = [];
      for (y = 0; y < SIZE; y++) l.push(y * SIZE + x);
      lines.push(l);
    }
    // ↘ 方向：x - y = d
    for (var d = -(SIZE - 1); d <= SIZE - 1; d++) {
      l = [];
      for (y = 0; y < SIZE; y++) {
        x = y + d;
        if (x >= 0 && x < SIZE) l.push(y * SIZE + x);
      }
      if (l.length >= 5) lines.push(l);
    }
    // ↙ 方向：x + y = s
    for (s = 0; s <= 2 * (SIZE - 1); s++) {
      l = [];
      for (y = 0; y < SIZE; y++) {
        x = s - y;
        if (x >= 0 && x < SIZE) l.push(y * SIZE + x);
      }
      if (l.length >= 5) lines.push(l);
    }
    return lines;
  })();

  /* ---------- 胜负判定 ---------- */
  function winsAt(board, idx, p) {
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    for (var d = 0; d < 4; d++) {
      var dx = DX[d], dy = DY[d];
      var cnt = 1, nx, ny, s;
      for (s = 1; s <= 4; s++) {
        nx = x + dx * s; ny = y + dy * s;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) break;
        if (board[ny * SIZE + nx] !== p) break;
        cnt++;
      }
      for (s = 1; s <= 4; s++) {
        nx = x - dx * s; ny = y - dy * s;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) break;
        if (board[ny * SIZE + nx] !== p) break;
        cnt++;
      }
      if (cnt >= 5) return true;
    }
    return false;
  }

  /** 返回该点落子后形成的连子坐标（用于高亮） */
  function winningLine(board, idx, p) {
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    for (var d = 0; d < 4; d++) {
      var dx = DX[d], dy = DY[d];
      var cells = [idx], nx, ny, s;
      for (s = 1; s <= 4; s++) {
        nx = x + dx * s; ny = y + dy * s;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) break;
        if (board[ny * SIZE + nx] !== p) break;
        cells.push(ny * SIZE + nx);
      }
      for (s = 1; s <= 4; s++) {
        nx = x - dx * s; ny = y - dy * s;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) break;
        if (board[ny * SIZE + nx] !== p) break;
        cells.push(ny * SIZE + nx);
      }
      if (cells.length >= 5) return cells;
    }
    return null;
  }

  /* ---------- 全盘评估（me 视角） ---------- */
  function evaluate(board, me) {
    var opp = 3 - me;
    var a = 0, b = 0;
    for (var li = 0; li < LINES.length; li++) {
      var line = LINES[li], L = line.length;
      for (var i = 0; i + 5 <= L; i++) {
        var cm = 0, co = 0;
        for (var k = 0; k < 5; k++) {
          var v = board[line[i + k]];
          if (v === me) cm++;
          else if (v === opp) co++;
        }
        if (co === 0) a += W[cm];
        if (cm === 0) b += W[co];
      }
    }
    // 略微偏防守：对手的势能权重更高（过高会导致只堵不攻的僵局）
    return a - b * 1.08;
  }

  /* ---------- 单点势能：以 p 的身份落在 (x,y)，能形成多强的型 ---------- */
  function attackScore(board, x, y, p) {
    var opp = 3 - p;
    var total = 0;
    for (var d = 0; d < 4; d++) {
      var dx = DX[d], dy = DY[d];
      for (var off = -4; off <= 0; off++) {
        var sx = x + off * dx, sy = y + off * dy;
        var ex = sx + 4 * dx, ey = sy + 4 * dy;
        if (sx < 0 || sx >= SIZE || sy < 0 || sy >= SIZE) continue;
        if (ex < 0 || ex >= SIZE || ey < 0 || ey >= SIZE) continue;

        var cm = 0, co = 0;
        for (var k = 0; k < 5; k++) {
          var cx = sx + k * dx, cy = sy + k * dy;
          if (cx === x && cy === y) { cm++; continue; }
          var v = board[cy * SIZE + cx];
          if (v === p) cm++;
          else if (v === opp) co++;
        }
        // 只有窗口内不含对手棋子，才构成有效威胁
        if (co === 0) total += W[cm];
      }
    }
    return total;
  }

  /* ---------- 单点综合价值 = 我方在此落子的收益 + 对手在此落子的收益（拦阻） ---------- */
  function scoreAt(board, x, y, p) {
    return attackScore(board, x, y, p) + attackScore(board, x, y, 3 - p) * 0.9;
  }

  /* ---------- 搜索上下文（带邻域计数，加速候选生成） ---------- */
  function makeCtx(board) {
    var nb = new Int8Array(SIZE * SIZE);
    var nb2 = new Int8Array(SIZE * SIZE);
    for (var idx = 0; idx < SIZE * SIZE; idx++) {
      if (!board[idx]) continue;
      var x = idx % SIZE, y = (idx / SIZE) | 0;
      for (var dy = -2; dy <= 2; dy++) {
        for (var dx = -2; dx <= 2; dx++) {
          if (!dx && !dy) continue;
          var nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
          nb[ny * SIZE + nx]++;
        }
      }
    }
    return { board: board, nb: nb };
  }

  function place(ctx, idx, p) {
    ctx.board[idx] = p;
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
        ctx.nb[ny * SIZE + nx]++;
      }
    }
  }

  function unplace(ctx, idx) {
    ctx.board[idx] = 0;
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        if (!dx && !dy) continue;
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
        ctx.nb[ny * SIZE + nx]--;
      }
    }
  }

  function hasStone(board) {
    for (var i = 0; i < SIZE * SIZE; i++) if (board[i]) return true;
    return false;
  }

  /** 候选点：棋盘空则天元；否则取已有棋子周围 2 格内的空点 */
  function rawCandidates(ctx) {
    var list = [];
    var nb = ctx.nb, board = ctx.board;
    for (var idx = 0; idx < SIZE * SIZE; idx++) {
      if (board[idx] === 0 && nb[idx] > 0) list.push(idx);
    }
    return list;
  }

  /** 按落子价值排序，取前 width 个 */
  function orderCandidates(ctx, turn, width) {
    var list = rawCandidates(ctx);
    if (!list.length) return list;
    var board = ctx.board;
    var scored = new Array(list.length);
    for (var i = 0; i < list.length; i++) {
      var idx = list[i];
      var x = idx % SIZE, y = (idx / SIZE) | 0;
      scored[i] = { idx: idx, s: scoreAt(board, x, y, turn) };
    }
    scored.sort(function (a, b) { return b.s - a.s; });
    var out = [];
    for (var j = 0; j < scored.length && j < width; j++) out.push(scored[j].idx);
    return out;
  }

  /* ---------- 一步必胜点 ---------- */
  function immediateWin(ctx, p) {
    var list = rawCandidates(ctx);
    for (var i = 0; i < list.length; i++) {
      var idx = list[i];
      ctx.board[idx] = p;
      var win = winsAt(ctx.board, idx, p);
      ctx.board[idx] = 0;
      if (win) return idx;
    }
    return -1;
  }

  /* ---------- 极小极大 + alpha-beta ---------- */
  function search(ctx, me, turn, depth, alpha, beta, ply, deadline) {
    if (depth <= 0) return evaluate(ctx.board, me);
    if (Date.now() > deadline) return evaluate(ctx.board, me);

    var isMax = (turn === me);
    var width = depth >= 5 ? 8 : depth >= 3 ? 10 : 12;
    var cands = orderCandidates(ctx, turn, width);
    if (!cands.length) return evaluate(ctx.board, me);

    var best = isMax ? -Infinity : Infinity;

    for (var i = 0; i < cands.length; i++) {
      var idx = cands[i];
      place(ctx, idx, turn);

      var v;
      if (winsAt(ctx.board, idx, turn)) {
        v = isMax ? (WIN_SCORE - ply) : (-WIN_SCORE + ply);
      } else {
        v = search(ctx, me, 3 - turn, depth - 1, alpha, beta, ply + 1, deadline);
      }
      unplace(ctx, idx);

      if (isMax) {
        if (v > best) best = v;
        if (best > alpha) alpha = best;
      } else {
        if (v < best) best = v;
        if (best < beta) beta = best;
      }
      if (alpha >= beta) break;  // 剪枝
    }
    return best;
  }

  function rootSearch(ctx, me, depth, deadline, width) {
    var board = ctx.board;
    var cands = orderCandidates(ctx, me, width);
    if (!cands.length) return null;

    var bestIdx = cands[0], bestScore = -Infinity;
    var alpha = -Infinity, beta = Infinity;

    for (var i = 0; i < cands.length; i++) {
      var idx = cands[i];
      place(ctx, idx, me);

      var v;
      if (winsAt(board, idx, me)) {
        v = WIN_SCORE;
      } else {
        v = search(ctx, me, 3 - me, depth - 1, alpha, beta, 1, deadline);
      }
      unplace(ctx, idx);

      if (v > bestScore) { bestScore = v; bestIdx = idx; }
      if (bestScore > alpha) alpha = bestScore;
      if (bestScore >= WIN_SCORE) break;
    }
    return { idx: bestIdx, score: bestScore };
  }

  /* ---------- 简单模式：贪心 + 扰动 ---------- */
  function greedyPick(ctx, me, noise) {
    var board = ctx.board;
    var list = rawCandidates(ctx);
    if (!list.length) return -1;

    var opp = 3 - me;
    var arr = [];
    for (var i = 0; i < list.length; i++) {
      var idx = list[i];
      var x = idx % SIZE, y = (idx / SIZE) | 0;
      var attack = attackScore(board, x, y, me);
      var defend = attackScore(board, x, y, opp);
      var s = attack + defend * 0.85;
      if (noise) s *= 0.75 + Math.random() * 0.55;
      arr.push({ idx: idx, s: s });
    }
    arr.sort(function (a, b) { return b.s - a.s; });
    var pool = Math.min(arr.length, noise ? 3 : 1);
    var pick = arr[Math.floor(Math.random() * pool)];
    return pick.idx;
  }

  /* =========================================================
     对外接口
     ========================================================= */
  /**
   * @param {Array|Int8Array} board 长度 225，0 空 / 1 黑 / 2 白
   * @param {number} me AI 执子颜色
   * @param {string} level 'easy' | 'normal' | 'hard'
   * @returns {{x:number,y:number,idx:number}}
   */
  function choose(board, me, level) {
    var ctx = makeCtx(board);

    // 空盘 → 天元
    if (!hasStone(board)) {
      var c = 7 * SIZE + 7;
      return { idx: c, x: 7, y: 7 };
    }

    var opp = 3 - me;
    var idx = -1;

    // 1. 自己能赢，立刻赢
    idx = immediateWin(ctx, me);
    if (idx >= 0) return toPoint(idx);

    // 2. 对手能赢，必须堵
    var blockIdx = immediateWin(ctx, opp);
    if (blockIdx >= 0) {
      var guard = level === 'easy' ? Math.random() < 0.72 : true;
      if (guard) return toPoint(blockIdx);
    }

    // 3. 按难度决策
    if (level === 'easy') {
      idx = greedyPick(ctx, me, true);
      return toPoint(idx >= 0 ? idx : 7 * SIZE + 7);
    }

    if (level === 'normal') {
      var r2 = rootSearch(ctx, me, 2, Date.now() + 1200, 10);
      if (r2) return toPoint(r2.idx);
      idx = greedyPick(ctx, me, false);
      return toPoint(idx >= 0 ? idx : 7 * SIZE + 7);
    }

    // hard：迭代加深 2 → 6 层，超时保留已有结果
    var deadline = Date.now() + 1800;
    var best = null;
    for (var depth = 2; depth <= 6; depth += 2) {
      var w = depth >= 6 ? 8 : depth >= 4 ? 10 : 12;
      var r = rootSearch(ctx, me, depth, deadline, w);
      if (r) best = r;
      if (Date.now() > deadline) break;
      if (best && best.score >= WIN_SCORE) break;
    }
    if (best) return toPoint(best.idx);
    idx = greedyPick(ctx, me, false);
    return toPoint(idx >= 0 ? idx : 7 * SIZE + 7);
  }

  function toPoint(idx) {
    return { idx: idx, x: idx % SIZE, y: (idx / SIZE) | 0 };
  }

  global.GomokuAI = {
    SIZE: SIZE,
    choose: choose,
    winsAt: winsAt,
    winningLine: winningLine,
    evaluate: evaluate,
    // 以下仅供本地调试，页面逻辑不使用
    _debug: {
      makeCtx: makeCtx,
      place: place,
      unplace: unplace,
      orderCandidates: orderCandidates,
      rootSearch: rootSearch,
      search: search,
      attackScore: attackScore,
      scoreAt: scoreAt,
      immediateWin: immediateWin
    }
  };
})(window);
