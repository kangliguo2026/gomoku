/* =========================================================
   棋盘渲染（Canvas 高清绘制）
   ========================================================= */
(function (global) {
  'use strict';

  var SIZE = 15;
  var LOGICAL = 720;          // 逻辑绘制尺寸
  var CELL = LOGICAL / SIZE;  // 48

  function BoardView(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = {
      cells: new Int8Array(SIZE * SIZE),
      last: -1,
      win: null,
      hover: -1,
      locked: true,
      me: 1,
      thinking: false
    };
    this._raf = 0;
    this._pulse = 0;
    this._setupHiDPI();
  }

  BoardView.prototype._setupHiDPI = function () {
    var dpr = Math.min(global.devicePixelRatio || 1, 3);
    this.dpr = dpr;
    this.canvas.width = Math.round(LOGICAL * dpr);
    this.canvas.height = Math.round(LOGICAL * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  BoardView.prototype.setState = function (patch) {
    for (var k in patch) this.state[k] = patch[k];
    this.render();
  };

  BoardView.prototype.setHover = function (idx) {
    if (this.state.hover === idx) return;
    this.state.hover = idx;
    this.render();
  };

  /* ---------- 坐标换算 ---------- */
  BoardView.prototype.pointFromEvent = function (ev) {
    var rect = this.canvas.getBoundingClientRect();
    var px = (ev.clientX - rect.left) / rect.width * LOGICAL;
    var py = (ev.clientY - rect.top) / rect.height * LOGICAL;
    var x = Math.floor(px / CELL);
    var y = Math.floor(py / CELL);
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return -1;

    // 离格点太远则不响应，减少误触
    var cx = (x + 0.5) * CELL, cy = (y + 0.5) * CELL;
    var dist = Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy));
    if (dist > CELL * 0.62) return -1;

    return y * SIZE + x;
  };

  /* ---------- 绘制 ---------- */
  BoardView.prototype.render = function () {
    var ctx = this.ctx;
    var st = this.state;

    ctx.clearRect(0, 0, LOGICAL, LOGICAL);
    this._drawWood(ctx);
    this._drawGrid(ctx);
    this._drawStars(ctx);

    for (var i = 0; i < SIZE * SIZE; i++) {
      if (st.cells[i]) this._drawStone(ctx, i, st.cells[i], false);
    }

    if (st.win && st.win.length >= 5) this._drawWinMark(ctx, st.win);

    if (st.last >= 0 && st.cells[st.last]) this._drawLastMark(ctx, st.last, st.cells[st.last]);

    if (st.hover >= 0 && !st.cells[st.hover] && !st.locked && !st.thinking) {
      this._drawGhost(ctx, st.hover, st.me);
    }
  };

  BoardView.prototype._drawWood = function (ctx) {
    var g = ctx.createLinearGradient(0, 0, LOGICAL, LOGICAL);
    g.addColorStop(0, '#efd0a6');
    g.addColorStop(0.42, '#e4ba87');
    g.addColorStop(1, '#d1a068');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, LOGICAL, LOGICAL);

    // 确定性伪随机纹理
    var seed = 20261126;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }

    ctx.save();
    ctx.globalAlpha = 0.055;
    ctx.strokeStyle = '#7a4c1e';
    ctx.lineWidth = 1.4;
    for (var i = 0; i < 22; i++) {
      var y0 = rnd() * LOGICAL;
      var amp = 4 + rnd() * 12;
      var phase = rnd() * Math.PI * 2;
      var freq = 0.004 + rnd() * 0.007;
      ctx.beginPath();
      for (var x = 0; x <= LOGICAL; x += 12) {
        var yy = y0 + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 四角柔和暗角
    var v = ctx.createRadialGradient(LOGICAL / 2, LOGICAL / 2, LOGICAL * 0.32,
                                     LOGICAL / 2, LOGICAL / 2, LOGICAL * 0.78);
    v.addColorStop(0, 'rgba(120,70,20,0)');
    v.addColorStop(1, 'rgba(120,70,20,0.13)');
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, LOGICAL, LOGICAL);
  };

  BoardView.prototype._drawGrid = function (ctx) {
    var pad = CELL / 2;
    var end = LOGICAL - pad;

    ctx.save();
    ctx.strokeStyle = 'rgba(92,58,26,0.72)';
    ctx.lineWidth = 1.15;
    ctx.lineCap = 'round';

    for (var i = 0; i < SIZE; i++) {
      var p = pad + i * CELL;

      ctx.beginPath();
      ctx.moveTo(pad, p);
      ctx.lineTo(end, p);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(p, pad);
      ctx.lineTo(p, end);
      ctx.stroke();
    }

    // 外框稍粗
    ctx.strokeStyle = 'rgba(92,58,26,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, pad, end - pad, end - pad);
    ctx.restore();
  };

  BoardView.prototype._drawStars = function (ctx) {
    var pts = [[3, 3], [11, 3], [3, 11], [11, 11], [7, 7]];
    ctx.save();
    ctx.fillStyle = 'rgba(78,48,20,0.88)';
    for (var i = 0; i < pts.length; i++) {
      var cx = (pts[i][0] + 0.5) * CELL;
      var cy = (pts[i][1] + 0.5) * CELL;
      var r = i === 4 ? 5.2 : 4.2;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  BoardView.prototype._stoneRadius = function () { return CELL * 0.42; };

  BoardView.prototype._drawStone = function (ctx, idx, p, ghost) {
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    var cx = (x + 0.5) * CELL, cy = (y + 0.5) * CELL;
    var r = this._stoneRadius();

    ctx.save();
    if (ghost) ctx.globalAlpha = 0.34;

    // 投影
    ctx.beginPath();
    ctx.arc(cx + 1.5, cy + 2.2, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(70,42,12,0.24)';
    ctx.filter = 'blur(1.6px)';
    ctx.fill();
    ctx.filter = 'none';

    var g;
    if (p === 1) {
      g = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.4, r * 0.1, cx, cy, r * 1.12);
      g.addColorStop(0, '#6e6e72');
      g.addColorStop(0.35, '#333338');
      g.addColorStop(0.78, '#15151a');
      g.addColorStop(1, '#060608');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();

      // 高光
      var hl = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.42, 0, cx - r * 0.3, cy - r * 0.36, r * 0.72);
      hl.addColorStop(0, 'rgba(255,255,255,0.42)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = hl;
      ctx.fill();
    } else {
      g = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.42, r * 0.08, cx, cy, r * 1.14);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.55, '#fbf8f2');
      g.addColorStop(0.88, '#e6dfd2');
      g.addColorStop(1, '#cfc5b4');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(140,120,95,0.42)';
      ctx.stroke();
    }

    ctx.restore();
  };

  BoardView.prototype._drawGhost = function (ctx, idx, me) {
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    var cx = (x + 0.5) * CELL, cy = (y + 0.5) * CELL;
    var r = this._stoneRadius();

    ctx.save();
    ctx.globalAlpha = 0.36;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = me === 1 ? '#1a1a1e' : '#fffdf8';
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = me === 1 ? 'rgba(0,0,0,.35)' : 'rgba(130,110,85,.6)';
    ctx.stroke();
    ctx.restore();
  };

  BoardView.prototype._drawLastMark = function (ctx, idx, p) {
    var x = idx % SIZE, y = (idx / SIZE) | 0;
    var cx = (x + 0.5) * CELL, cy = (y + 0.5) * CELL;
    var r = this._stoneRadius();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = p === 1 ? '#ff6b52' : '#c0392b';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = p === 1 ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.85)';
    ctx.stroke();
    ctx.restore();
  };

  BoardView.prototype._drawWinMark = function (ctx, win) {
    var pulse = 0.55 + 0.45 * Math.abs(Math.sin(this._pulse));

    ctx.save();
    // 连线
    var a = win[0], b = win[win.length - 1];
    var ax = (a % SIZE + 0.5) * CELL, ay = ((a / SIZE | 0) + 0.5) * CELL;
    var bx = (b % SIZE + 0.5) * CELL, by = ((b / SIZE | 0) + 0.5) * CELL;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = 'rgba(224,169,46,' + (0.55 * pulse + 0.2) + ')';
    ctx.lineWidth = CELL * 0.72;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 棋子描边
    for (var i = 0; i < win.length; i++) {
      var x = win[i] % SIZE, y = (win[i] / SIZE) | 0;
      var cx = (x + 0.5) * CELL, cy = (y + 0.5) * CELL;
      ctx.beginPath();
      ctx.arc(cx, cy, this._stoneRadius() + 2.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,214,102,' + pulse + ')';
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  };

  /* ---------- 胜利脉冲动画 ---------- */
  BoardView.prototype.startPulse = function () {
    var self = this;
    if (this._raf) return;
    function step() {
      self._pulse += 0.075;
      self.render();
      if (self.state.win) {
        self._raf = global.requestAnimationFrame(step);
      } else {
        self._raf = 0;
      }
    }
    this._raf = global.requestAnimationFrame(step);
  };

  BoardView.prototype.stopPulse = function () {
    if (this._raf) {
      global.cancelAnimationFrame(this._raf);
      this._raf = 0;
    }
  };

  global.BoardView = BoardView;
})(window);
