/* =========================================================
   应用主控：登录流程 + 对局状态机 + 界面渲染
   ========================================================= */
(function (global) {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var $$ = function (sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); };

  var SIZE = 15;
  var DIFF_LABEL = { easy: '简单', normal: '普通', hard: '困难' };
  var DIFF_HINT = {
    easy: '随手应对，偶尔漏防，适合先熟悉规则。',
    normal: '会主动防守你的活三，并寻找反击机会。',
    hard: '4 层深度搜索，能识别双三、冲四与连环陷阱。'
  };

  var view = null;

  var G = {
    user: null,
    data: null,
    board: new Int8Array(SIZE * SIZE),
    moves: [],
    turn: 1,
    me: 1,
    level: 'normal',
    phase: 'idle',      // idle | playing | thinking | over
    startAt: 0,
    endAt: 0,
    timerId: 0,
    gen: 0,
    result: null
  };

  /* =======================================================
     登录 / 注册
     ======================================================= */
  var authMode = 'login';

  function setAuthMode(mode) {
    authMode = mode;
    $('#authForm').parentNode.querySelectorAll('.auth-tab').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.tab === mode);
    });
    $('#authForm').parentNode.querySelector('.auth-tabs').setAttribute('data-tab', mode);
    $('#confirmField').classList.toggle('is-hidden', mode === 'login');
    $('#authSubmit').textContent = mode === 'login' ? '登录' : '注册并进入';
    $('#authPass').setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
    setAuthMsg('');
  }

  function setAuthMsg(text, ok) {
    var el = $('#authMsg');
    el.textContent = text || '';
    el.classList.toggle('is-ok', !!ok);
  }

  function bindAuth() {
    $$('.auth-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (authMode === btn.dataset.tab) return;
        setAuthMode(btn.dataset.tab);
      });
    });

    $('#authForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var name = $('#authUser').value.trim();
      var pass = $('#authPass').value;
      var pass2 = $('#authPass2').value;

      if (authMode === 'register') {
        if (pass !== pass2) { setAuthMsg('两次输入的密码不一致'); return; }
        var r = global.Store.register(name, pass);
        if (!r.ok) { setAuthMsg(r.msg); return; }
        var l = global.Store.login(name, pass);
        if (!l.ok) { setAuthMsg(l.msg); return; }
        enterGame(l.name);
      } else {
        var res = global.Store.login(name, pass);
        if (!res.ok) { setAuthMsg(res.msg); return; }
        enterGame(res.name);
      }
    });

    $('#authUser').addEventListener('input', function () { setAuthMsg(''); });
    $('#authPass').addEventListener('input', function () { setAuthMsg(''); });
    $('#authPass2').addEventListener('input', function () { setAuthMsg(''); });
  }

  /* =======================================================
     进入游戏
     ======================================================= */
  function enterGame(name) {
    G.user = name;
    G.data = global.Store.getUserData(name);

    $('#userNameLbl').textContent = name;
    $('#userAvatar').textContent = name.slice(0, 1).toUpperCase();

    $('#authScreen').classList.add('is-hidden');
    $('#gameScreen').hidden = false;

    if (!view) {
      view = new global.BoardView($('#board'));
      bindBoard();
    }

    renderStats();
    renderHistory();
    applyLevel(G.level);
    startGame();
  }

  function logout() {
    global.Store.logout();
    stopTimer();
    G.gen++;
    $('#gameScreen').hidden = true;
    $('#authScreen').classList.remove('is-hidden');
    $('#authPass').value = '';
    $('#authPass2').value = '';
    setAuthMode('login');
    setAuthMsg('');
  }

  /* =======================================================
     对局流程
     ======================================================= */
  function startGame() {
    G.gen++;
    stopTimer();
    G.board = new Int8Array(SIZE * SIZE);
    G.moves = [];
    G.turn = 1;
    G.phase = 'playing';
    G.result = null;
    G.startAt = Date.now();
    G.endAt = 0;

    $('#boardVeil').hidden = true;
    view.stopPulse();
    view.setState({ cells: G.board, last: -1, win: null, hover: -1, locked: false, me: G.me, thinking: false });

    startTimer();
    updateUI();

    // 玩家执白 → 电脑先手
    if (G.me === 2) {
      setTimeout(function () { if (G.phase === 'playing') aiTurn(); }, 320);
    }
  }

  function doPlace(idx, p) {
    G.board[idx] = p;
    G.moves.push({ idx: idx, p: p });

    var win = null;
    if (global.GomokuAI.winsAt(G.board, idx, p)) {
      win = global.GomokuAI.winningLine(G.board, idx, p);
    }

    view.setState({ cells: G.board, last: idx, win: win });
    return win;
  }

  function playerPlace(idx) {
    if (G.phase !== 'playing') return;
    if (G.turn !== G.me) return;
    if (G.board[idx] !== 0) return;

    var win = doPlace(idx, G.me);
    if (win) { finish('win', '五子连珠'); return; }

    if (G.moves.length >= SIZE * SIZE) { finish('draw', '棋盘已满'); return; }

    G.turn = 3 - G.me;
    aiTurn();
  }

  function aiTurn() {
    if (G.phase === 'over') return;

    G.phase = 'thinking';
    G.turn = 3 - G.me;
    updateUI();

    var myGen = ++G.gen;
    var aiColor = 3 - G.me;
    var level = G.level;

    view.setState({ locked: true, thinking: true, hover: -1 });

    setTimeout(function () {
      if (myGen !== G.gen || G.phase !== 'thinking') return;

      var mv = null;
      try {
        mv = global.GomokuAI.choose(G.board, aiColor, level);
      } catch (e) {
        console.error('AI 计算异常', e);
      }

      if (myGen !== G.gen) return;

      // 兜底：随便找个空位
      if (!mv || G.board[mv.idx] !== 0) {
        for (var i = 0; i < SIZE * SIZE; i++) {
          if (G.board[i] === 0) { mv = { idx: i }; break; }
        }
      }
      if (!mv) { finish('draw', '棋盘已满'); return; }

      var win = doPlace(mv.idx, aiColor);

      if (win) { finish('lose', '电脑五子连珠'); return; }
      if (G.moves.length >= SIZE * SIZE) { finish('draw', '棋盘已满'); return; }

      G.turn = G.me;
      G.phase = 'playing';
      view.setState({ locked: false, thinking: false });
      updateUI();
    }, 280);
  }

  function finish(result, reason) {
    G.phase = 'over';
    G.result = { result: result, reason: reason || '' };
    G.endAt = Date.now();
    stopTimer();

    view.setState({ locked: true, thinking: false, hover: -1 });
    if (result === 'win') view.startPulse();

    // 记录战绩
    var duration = Math.max(1, Math.round((G.endAt - G.startAt) / 1000));
    G.data = global.Store.recordResult(G.user, {
      result: result,
      difficulty: G.level,
      moves: G.moves.length,
      color: G.me,
      duration: duration
    });

    renderStats();
    renderHistory();
    updateUI();
    showVeil(result, duration);
  }

  function resign() {
    if (G.phase !== 'playing' && G.phase !== 'thinking') return;
    G.gen++;   // 作废正在进行的 AI 计算
    finish('lose', '你选择了认输');
  }

  function undo() {
    if (G.phase !== 'playing') return;
    if (!G.moves.length) return;

    var last = G.moves[G.moves.length - 1];

    function pop() {
      var m = G.moves.pop();
      if (m) G.board[m.idx] = 0;
    }

    if (last.p !== G.me) {
      pop();              // 撤电脑
      if (G.moves.length && G.moves[G.moves.length - 1].p === G.me) pop(); // 撤自己
    } else {
      pop();              // 撤自己
    }

    var lastIdx = G.moves.length ? G.moves[G.moves.length - 1].idx : -1;
    G.turn = G.me;
    view.stopPulse();
    view.setState({ cells: G.board, last: lastIdx, win: null, locked: false, thinking: false });
    updateUI();

    // 玩家执白且已被撤空 → 电脑重新开局
    if (!G.moves.length && G.me === 2) {
      setTimeout(function () { if (G.phase === 'playing') aiTurn(); }, 240);
    }
  }

  /* =======================================================
     结果浮层
     ======================================================= */
  function showVeil(result, duration) {
    var icon = $('#veilIcon');
    icon.className = 'veil-icon ' + (result === 'win' ? 'win' : result === 'lose' ? 'lose' : 'draw');
    icon.textContent = result === 'win' ? '胜' : result === 'lose' ? '负' : '和';

    $('#veilTitle').textContent =
      result === 'win' ? '你赢了' : result === 'lose' ? '电脑获胜' : '和棋';

    var colorText = G.me === 1 ? '执黑' : '执白';
    var desc = G.moves.length + ' 手 · ' + colorText + ' · ' + DIFF_LABEL[G.level] +
               '难度 · 用时 ' + fmtDuration(duration);
    if (G.result && G.result.reason) desc += '（' + G.result.reason + '）';
    $('#veilDesc').textContent = desc;

    $('#boardVeil').hidden = false;
  }

  /* =======================================================
     界面刷新
     ======================================================= */
  function updateUI() {
    var strip = $('#turnStrip');
    var dot = strip.querySelector('.stone-dot');
    var text = $('#turnText');

    dot.className = 'stone-dot ' + (G.turn === 1 ? 'black' : 'white');

    if (G.phase === 'idle') {
      text.textContent = '点击「开始新对局」';
    } else if (G.phase === 'thinking') {
      dot.classList.add('thinking');
      text.textContent = '电脑思考中…';
    } else if (G.phase === 'over') {
      text.textContent = G.result && G.result.result === 'win' ? '本局获胜' :
                         G.result && G.result.result === 'lose' ? '本局失利' : '本局和棋';
    } else {
      text.textContent = G.turn === G.me ? '轮到你落子' : '等待电脑';
    }

    $('#moveCount').textContent = G.moves.length;
    $('#footDiff').textContent = DIFF_LABEL[G.level];

    var playing = G.phase === 'playing' || G.phase === 'thinking';
    $('#btnUndo').disabled = !(G.phase === 'playing' && G.moves.length > 0);
    $('#btnResign').disabled = !playing;
  }

  function renderStats() {
    var s = G.data.stats;
    $('#stGames').textContent = s.games;
    $('#stWins').textContent = s.wins;
    $('#stLosses').textContent = s.losses;
    var rate = global.Store.winRate(s);
    $('#stRate').textContent = rate === null ? '—' : rate + '%';
    $('#stStreak').textContent = s.streak;
    $('#stBest').textContent = s.bestStreak;

    var html = '';
    ['easy', 'normal', 'hard'].forEach(function (lv) {
      var d = s.byDiff[lv];
      var pct = d.games ? Math.round(d.wins / d.games * 100) : 0;
      html += '<div class="diff-row">' +
                '<span>' + DIFF_LABEL[lv] + '</span>' +
                '<div class="diff-bar"><i style="width:' + pct + '%"></i></div>' +
                '<span>' + d.wins + '/' + d.games + '</span>' +
              '</div>';
    });
    $('#diffStats').innerHTML = html;
  }

  function renderHistory() {
    var list = $('#historyList');
    var h = G.data.history || [];
    if (!h.length) {
      list.innerHTML = '<li class="history-empty">还没有对局记录</li>';
      return;
    }
    var html = '';
    h.slice(0, 8).forEach(function (r) {
      var tag = r.result === 'win' ? '胜' : r.result === 'lose' ? '负' : '和';
      var cls = r.result === 'win' ? 'win' : r.result === 'lose' ? 'lose' : 'draw';
      html += '<li class="history-item">' +
                '<span class="history-tag ' + cls + '">' + tag + '</span>' +
                '<span class="history-meta">' + DIFF_LABEL[r.difficulty] + ' · ' +
                  r.moves + ' 手 · ' + (r.color === 1 ? '执黑' : '执白') + '</span>' +
                '<span class="history-time">' + relTime(r.ts) + '</span>' +
              '</li>';
    });
    list.innerHTML = html;
  }

  /* =======================================================
     工具
     ======================================================= */
  function fmtDuration(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m > 0 ? m + ' 分 ' : '') + s + ' 秒';
  }

  function fmtClock(sec) {
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function relTime(ts) {
    var diff = Date.now() - ts;
    if (diff < 60e3) return '刚刚';
    if (diff < 3600e3) return Math.floor(diff / 60e3) + ' 分钟前';
    if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' 小时前';
    if (diff < 7 * 86400e3) return Math.floor(diff / 86400e3) + ' 天前';
    var d = new Date(ts);
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function startTimer() {
    stopTimer();
    G.timerId = setInterval(function () {
      if (G.phase === 'over') return;
      var sec = Math.floor((Date.now() - G.startAt) / 1000);
      $('#elapsed').textContent = fmtClock(sec);
    }, 500);
    $('#elapsed').textContent = '00:00';
  }

  function stopTimer() {
    if (G.timerId) { clearInterval(G.timerId); G.timerId = 0; }
  }

  function applyLevel(level) {
    G.level = level;
    $('#diffPill').textContent = DIFF_LABEL[level];
    $('#diffHint').textContent = DIFF_HINT[level];
    $('#footDiff').textContent = DIFF_LABEL[level];
    $$('#diffSeg button').forEach(function (b) {
      b.classList.toggle('is-active', b.dataset.diff === level);
    });
  }

  /* =======================================================
     事件绑定
     ======================================================= */
  function bindBoard() {
    var canvas = $('#board');

    canvas.addEventListener('mousemove', function (ev) {
      if (G.phase !== 'playing') return;
      var idx = view.pointFromEvent(ev);
      view.setHover(idx >= 0 && G.board[idx] === 0 ? idx : -1);
    });

    canvas.addEventListener('mouseleave', function () { view.setHover(-1); });

    canvas.addEventListener('click', function (ev) {
      if (G.phase !== 'playing') return;
      var idx = view.pointFromEvent(ev);
      if (idx >= 0) playerPlace(idx);
    });

    // 触摸：避免 hover 残留
    canvas.addEventListener('touchstart', function () { view.setHover(-1); }, { passive: true });
  }

  function bindGame() {
    $('#btnNew').addEventListener('click', function () { startGame(); });
    $('#btnUndo').addEventListener('click', undo);
    $('#btnResign').addEventListener('click', function () {
      if (G.phase !== 'playing' && G.phase !== 'thinking') return;
      if (global.confirm('确定要认输吗？本局将记为负。')) resign();
    });
    $('#btnLogout').addEventListener('click', logout);

    $('#btnAgain').addEventListener('click', function () { startGame(); });
    $('#btnCloseVeil').addEventListener('click', function () { $('#boardVeil').hidden = true; });

    function confirmRestart(tip) {
      var inProgress = (G.phase === 'playing' || G.phase === 'thinking') && G.moves.length > 0;
      if (!inProgress) return true;
      return global.confirm(tip + '，将重新开始本局，当前进度会丢失。继续吗？');
    }

    $$('#diffSeg button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (btn.dataset.diff === G.level && G.phase !== 'over') return;
        if (!confirmRestart('切换难度')) return;
        applyLevel(btn.dataset.diff);
        startGame();
      });
    });

    $$('#colorSeg button').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var color = parseInt(btn.dataset.color, 10);
        if (color === G.me && G.phase !== 'over') return;
        if (!confirmRestart('更换执子颜色')) return;
        G.me = color;
        $$('#colorSeg button').forEach(function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        if (view) view.setState({ me: G.me });
        startGame();
      });
    });

    $('#btnClearHistory').addEventListener('click', function () {
      if (!G.data.history.length) return;
      if (!global.confirm('清空最近对局记录？累计战绩与胜率不会受影响。')) return;
      G.data = global.Store.clearHistory(G.user);
      renderHistory();
    });
  }

  /* =======================================================
     启动
     ======================================================= */
  function init() {
    bindAuth();
    bindGame();

    var user = global.Store.currentUser();
    if (user) {
      enterGame(user);
    } else {
      setAuthMode('login');
      $('#authUser').focus();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
