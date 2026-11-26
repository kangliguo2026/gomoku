/* =========================================================
   本地存储层：账号体系 + 战绩数据
   全部落在 localStorage，不发起任何网络请求。
   ========================================================= */
(function (global) {
  'use strict';

  var KEY_USERS = 'gomoku.users.v1';
  var KEY_SESSION = 'gomoku.session.v1';
  var KEY_DATA = 'gomoku.data.v1.';

  /* ---------- 基础读写（带降级保护） ---------- */
  function readJSON(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v === null || v === undefined ? fallback : v;
    } catch (e) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      console.warn('本地存储写入失败：', e);
      return false;
    }
  }

  function getUsers() { return readJSON(KEY_USERS, {}); }

  function saveUsers(u) { return writeJSON(KEY_USERS, u); }

  /* ---------- 账号 ---------- */
  function normalizeName(name) { return String(name || '').trim(); }

  function findUser(name) {
    var users = getUsers();
    var key = normalizeName(name).toLowerCase();
    for (var k in users) {
      if (k.toLowerCase() === key) return { key: k, record: users[k] };
    }
    return null;
  }

  function register(name, password) {
    name = normalizeName(name);
    if (name.length < 2 || name.length > 16) {
      return { ok: false, msg: '用户名需为 2-16 个字符' };
    }
    if (!/^[\u4e00-\u9fa5A-Za-z0-9_]+$/.test(name)) {
      return { ok: false, msg: '用户名只能包含中文、字母、数字或下划线' };
    }
    if (!password || password.length < 4) {
      return { ok: false, msg: '密码至少需要 4 位' };
    }
    if (findUser(name)) {
      return { ok: false, msg: '该用户名已存在，请直接登录' };
    }
    var users = getUsers();
    var salt = global.SHA256.randomSalt();
    users[name] = {
      name: name,
      salt: salt,
      hash: global.SHA256.hashPassword(password, salt),
      createdAt: Date.now()
    };
    if (!saveUsers(users)) {
      return { ok: false, msg: '保存失败，浏览器可能禁用了本地存储' };
    }
    return { ok: true, name: name };
  }

  function login(name, password) {
    name = normalizeName(name);
    if (!name) return { ok: false, msg: '请输入用户名' };
    if (!password) return { ok: false, msg: '请输入密码' };
    var found = findUser(name);
    if (!found) return { ok: false, msg: '用户不存在，请先注册' };
    var hash = global.SHA256.hashPassword(password, found.record.salt);
    if (hash !== found.record.hash) {
      return { ok: false, msg: '密码不正确' };
    }
    setSession(found.record.name);
    return { ok: true, name: found.record.name };
  }

  function setSession(name) {
    try { global.localStorage.setItem(KEY_SESSION, name); } catch (e) {}
  }

  function currentUser() {
    try {
      var n = global.localStorage.getItem(KEY_SESSION);
      if (!n) return null;
      var found = findUser(n);
      return found ? found.record.name : null;
    } catch (e) {
      return null;
    }
  }

  function logout() {
    try { global.localStorage.removeItem(KEY_SESSION); } catch (e) {}
  }

  /* ---------- 战绩数据 ---------- */
  function emptyStats() {
    return {
      games: 0, wins: 0, losses: 0, draws: 0,
      streak: 0, bestStreak: 0,
      byDiff: {
        easy:   { games: 0, wins: 0 },
        normal: { games: 0, wins: 0 },
        hard:   { games: 0, wins: 0 }
      }
    };
  }

  function dataKey(name) { return KEY_DATA + name.toLowerCase(); }

  function getUserData(name) {
    var d = readJSON(dataKey(name), null);
    if (!d || typeof d !== 'object') d = {};
    if (!d.stats) d.stats = emptyStats();
    // 补齐字段，兼容旧数据
    var base = emptyStats();
    for (var k in base) {
      if (d.stats[k] === undefined) d.stats[k] = base[k];
    }
    if (!d.stats.byDiff) d.stats.byDiff = base.byDiff;
    ['easy', 'normal', 'hard'].forEach(function (lv) {
      if (!d.stats.byDiff[lv]) d.stats.byDiff[lv] = { games: 0, wins: 0 };
    });
    if (!Array.isArray(d.history)) d.history = [];
    return d;
  }

  function saveUserData(name, data) {
    // 历史只保留最近 30 条
    if (data.history && data.history.length > 30) {
      data.history = data.history.slice(0, 30);
    }
    return writeJSON(dataKey(name), data);
  }

  /**
   * 记录一局结果
   * @param {string} name 用户名
   * @param {object} rec  { result:'win'|'lose'|'draw', difficulty, moves, color, duration }
   */
  function recordResult(name, rec) {
    var data = getUserData(name);
    var s = data.stats;

    s.games++;
    if (rec.result === 'win') {
      s.wins++;
      s.streak = s.streak > 0 ? s.streak + 1 : 1;
      if (s.streak > s.bestStreak) s.bestStreak = s.streak;
    } else if (rec.result === 'lose') {
      s.losses++;
      s.streak = 0;
    } else {
      s.draws++;
      s.streak = 0;
    }

    var lv = rec.difficulty;
    if (s.byDiff[lv]) {
      s.byDiff[lv].games++;
      if (rec.result === 'win') s.byDiff[lv].wins++;
    }

    data.history.unshift({
      ts: Date.now(),
      result: rec.result,
      difficulty: rec.difficulty,
      moves: rec.moves || 0,
      color: rec.color || 1,
      duration: rec.duration || 0
    });

    saveUserData(name, data);
    return data;
  }

  function clearHistory(name) {
    var data = getUserData(name);
    data.history = [];
    saveUserData(name, data);
    return data;
  }

  function winRate(stats) {
    if (!stats.games) return null;
    return Math.round((stats.wins / stats.games) * 100);
  }

  global.Store = {
    register: register,
    login: login,
    logout: logout,
    currentUser: currentUser,
    getUserData: getUserData,
    recordResult: recordResult,
    clearHistory: clearHistory,
    winRate: winRate
  };
})(window);
