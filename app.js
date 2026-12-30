/* 刷题库 —— 纯静态多题库刷题应用（无框架、无构建、无网络请求） */
(function () {
  'use strict';

  /* ---------- 常量 ---------- */
  var BUILTIN_ID = 'mayuan';
  var DEFAULT_CHAPTER = '未分类';
  var LS_CURRENT = 'quiz.v1.currentBank';
  var LS_BANKS = 'quiz.v1.banks';
  var LS_TEMPLATES = 'quiz.v1.examTemplates';
  var LS_SYNC = 'quiz.v1.sync';
  var LS_MINUTES = 'quiz.v1.examMinutes';
  var LS_SETTINGS = 'quiz.v1.settings';
  var FONT_RATIOS = [0.85, 0.92, 1, 1.12, 1.25];
  var FONT_NAMES = ['小号', '较小', '标准', '较大', '特大'];
  var LEGACY_PROGRESS = 'mayuan.quiz.v1.progress';
  var LEGACY_EXAM = 'mayuan.quiz.v1.examHistory';
  var LEGACY_LAST = 'mayuan.quiz.v1.lastSession';
  var IDB_NAME = 'quizbank';
  var IDB_STORE = 'banks';
  var IDB_VER = 1;
  var LS_LIMIT = 4 * 1024 * 1024;
  var MAX_HISTORY = 30;
  var MAX_SYNC_DETAIL = 5;
  var SYNC_PAYLOAD_LIMIT = 300 * 1024;
  var SYNC_API = 'https://api.github.com';
  var SYNC_FILE = 'mayuan-quiz-sync.json';
  var SYNC_DESC = 'mayuan-quiz-sync';
  var SYNC_DEBOUNCE = 8000;

  var TYPE_LABEL = { single: '单选', multi: '多选', judge: '判断', fill: '填空', essay: '主观' };
  var TYPE_ORDER = ['single', 'multi', 'judge', 'fill', 'essay'];
  var EXAM_MINUTES = [30, 45, 60, 90, 120];
  var DEFAULT_SPEC = {
    single: { count: 80, points: 0.5 },
    multi: { count: 20, points: 2 },
    judge: { count: 40, points: 0.5 },
    fill: { count: 0, points: 0 },
    essay: { count: 0, points: 0 }
  };

  function kProgress(id) { return 'quiz.v1.progress.' + id; }
  function kExam(id) { return 'quiz.v1.examHistory.' + id; }
  function kLast(id) { return 'quiz.v1.lastSession.' + id; }
  function kLastJudged(id) { return 'quiz.v1.lastJudged.' + id; }
  function kExamSession(id) { return 'quiz.v1.examSession.' + id; }
  function kExamDetail(id) { return 'quiz.v1.examDetail.' + id; }

  /* ---------- DOM ---------- */
  var viewEl = document.getElementById('view');
  var titleEl = document.getElementById('viewTitle');
  var crumbEl = document.getElementById('crumb');
  var actionsEl = document.getElementById('topActions');
  var toastEl = document.getElementById('toast');

  /* ---------- 运行状态 ---------- */
  var BANKS = [];
  var CUR = null;
  var QUESTIONS = [];
  var QMAP = {};
  var CHAPTERS = [];
  var MIGRATED = [];
  var BOOTED = false;
  var BOOT_ERR = '';
  var S = { mode: 'ls', db: null };
  var store = { progress: {}, examHistory: [], last: null };

  var ui = { order: 'seq', minutes: 60, toastTimer: null, autoNextTimer: null, bankMenu: false, renameId: null, deleteId: null, specOpen: false, specDraft: null, tplName: '', minutesCustom: false, minutesDraft: '', pcard: false, recite: false };
  var SETTINGS = { autoNext: true, theme: 'light', fontStep: 2, hideWrong: true, wrongAutoRemove: false };
  var SYNC = { cfg: null, phase: 'idle', message: '', busy: false, dirty: false, timer: null };
  var view = { name: 'home' };
  var sess = null;
  var exam = null;
  var resumeTimer = null;
  var tickSaveCount = 0;

  /* ---------- 基础工具 ---------- */
  function readLS(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (raw == null) return fallback;
      var val = JSON.parse(raw);
      return val == null ? fallback : val;
    } catch (e) {
      return fallback;
    }
  }

  function writeLS(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (e) {
      return false;
    }
  }

  function rmLS(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* 忽略 */ }
  }

  function h(tag, opts, children) {
    var node = document.createElement(tag);
    opts = opts || {};
    if (opts.class) node.className = opts.class;
    if (opts.text != null) node.textContent = opts.text;
    if (opts.dataset) {
      Object.keys(opts.dataset).forEach(function (k) {
        var v = opts.dataset[k];
        if (v != null) node.setAttribute('data-' + k, String(v));
      });
    }
    if (opts.attrs) {
      Object.keys(opts.attrs).forEach(function (k) {
        var v = opts.attrs[k];
        if (v == null || v === false) return;
        node.setAttribute(k, v === true ? '' : String(v));
      });
    }
    if (children) {
      children.forEach(function (c) {
        if (c == null || c === false) return;
        node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
      });
    }
    return node;
  }

  function showToast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.add('show');
    if (ui.toastTimer) window.clearTimeout(ui.toastTimer);
    ui.toastTimer = window.setTimeout(function () {
      toastEl.classList.remove('show');
      ui.toastTimer = null;
    }, 2000);
  }

  /* ---------- 系统设置 ---------- */
  function defaultSettings() {
    var dark = false;
    try { dark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { /* 忽略 */ }
    return { autoNext: true, theme: dark ? 'dark' : 'light', fontStep: 2, hideWrong: true, wrongAutoRemove: false };
  }

  function readSettings() {
    var d = defaultSettings();
    var raw = readLS(LS_SETTINGS, null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
    return {
      autoNext: typeof raw.autoNext === 'boolean' ? raw.autoNext : d.autoNext,
      theme: raw.theme === 'dark' || raw.theme === 'light' ? raw.theme : d.theme,
      fontStep: (typeof raw.fontStep === 'number' && isFinite(raw.fontStep) && raw.fontStep === Math.floor(raw.fontStep) && raw.fontStep >= 0 && raw.fontStep <= 4) ? raw.fontStep : d.fontStep,
      hideWrong: typeof raw.hideWrong === 'boolean' ? raw.hideWrong : d.hideWrong,
      wrongAutoRemove: typeof raw.wrongAutoRemove === 'boolean' ? raw.wrongAutoRemove : d.wrongAutoRemove
    };
  }

  function saveSettings() {
    writeLS(LS_SETTINGS, { autoNext: SETTINGS.autoNext, theme: SETTINGS.theme, fontStep: SETTINGS.fontStep, hideWrong: SETTINGS.hideWrong, wrongAutoRemove: SETTINGS.wrongAutoRemove });
  }

  function applyTheme() {
    var root = document.documentElement;
    root.setAttribute('data-theme', SETTINGS.theme);
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) {
      metas[i].setAttribute('content', SETTINGS.theme === 'dark' ? '#17181A' : '#F7F8FA');
      metas[i].removeAttribute('media');
    }
  }

  function applyFont() {
    document.documentElement.style.setProperty('--fs', String(FONT_RATIOS[SETTINGS.fontStep] || 1));
  }

  function applySettings() { applyTheme(); applyFont(); }

  SETTINGS = readSettings();
  applySettings();

  function seededShuffle(arr, seed) {
    var a = arr.slice();
    var s = (seed >>> 0) || 1;
    function rnd() {
      s = (s + 0x6D2B79F5) >>> 0;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function fillNorm(v) {
    return String(v == null ? '' : v)
      .replace(/[\s\u00a0\u3000]+/g, '')
      .replace(/（/g, '(').replace(/）/g, ')')
      .replace(/；/g, ';').replace(/，/g, ',').replace(/：/g, ':')
      .replace(/“|”/g, '"').replace(/‘|’/g, "'")
      .replace(/[−–—]/g, '-').replace(/×/g, '*').replace(/÷/g, '/')
      .replace(/＋/g, '+').replace(/＝/g, '=').replace(/－/g, '-')
      .replace(/²/g, '^2').replace(/³/g, '^3').replace(/⁴/g, '^4')
      .toLowerCase();
  }

  function fillBlankAlts(q, i) {
    var bl = Array.isArray(q.blanks) ? q.blanks : [];
    var a = bl[i];
    if (Array.isArray(a)) return a;
    if (a != null) return [String(a)];
    return [String((q.answer || [])[i] == null ? '' : (q.answer || [])[i])];
  }

  function fillBlankOk(q, i, val) {
    var got = fillNorm(val);
    if (!got) return false;
    var alts = fillBlankAlts(q, i);
    for (var j = 0; j < alts.length; j++) {
      if (fillNorm(alts[j]) === got) return true;
    }
    return false;
  }

  function hasAnyAnswer(q, selected) {
    if (!q) return false;
    if (!Array.isArray(selected)) return false;
    if (q.type === 'fill' || q.type === 'essay') {
      return selected.some(function (x) { return String(x == null ? '' : x).trim() !== ''; });
    }
    return selected.length > 0;
  }

  function fillAllFilled(q, selected) {
    if (!q || q.type !== 'fill') return false;
    var n = Array.isArray(q.blanks) && q.blanks.length ? q.blanks.length : (q.answer || []).length;
    if (!n) return false;
    if (!Array.isArray(selected)) return false;
    for (var i = 0; i < n; i++) {
      if (!String(selected[i] == null ? '' : selected[i]).trim()) return false;
    }
    return true;
  }

  function sameAnswer(q, selected) {
    if (q.type === 'essay') return false;
    if (q.type === 'fill') {
      var n = Array.isArray(q.blanks) && q.blanks.length ? q.blanks.length : (q.answer || []).length;
      if (!n) return false;
      for (var fi = 0; fi < n; fi++) {
        if (!fillBlankOk(q, fi, selected ? selected[fi] : '')) return false;
      }
      return true;
    }
    var ans = (q.answer || []).map(String).sort();
    var sel = (selected || []).map(String).sort();
    if (ans.length !== sel.length) return false;
    for (var i = 0; i < ans.length; i++) {
      if (ans[i] !== sel[i]) return false;
    }
    return true;
  }

  function fmtClock(sec) {
    sec = Math.max(0, Math.round(sec || 0));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }

  function fmtPts(v) {
    var n = Math.round((v || 0) * 100) / 100;
    if (Number.isInteger(n)) return String(n);
    return (Math.round(n * 10) / 10 === n) ? n.toFixed(1) : String(n);
  }

  function formatWhen(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var now = new Date();
    var diff = Date.now() - ts;
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    var hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
    if (diff < 0) return hm;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }

  function excerpt(text, max) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  function pad3(n) {
    var s = String(n);
    while (s.length < 3) s = '0' + s;
    return s;
  }

  function cloneSpec(spec) { return normalizeSpec(spec); }

  function normalizeSpec(spec) {
    var src = spec || {};
    var out = {};
    TYPE_ORDER.forEach(function (t) {
      var s = src[t] || {};
      var count = Math.floor(Number(s.count));
      var points = Number(s.points);
      if (!isFinite(count) || count < 0) count = 0;
      if (!isFinite(points) || points < 0) points = 0;
      out[t] = { count: count, points: Math.round(points * 100) / 100 };
    });
    return out;
  }

  function specOf(bank) {
    return normalizeSpec((bank && bank.examTemplate) || DEFAULT_SPEC);
  }

  /* ---------- IndexedDB / localStorage 题库存储 ---------- */
  function openStorage() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(false); return; }
      var req;
      var settled = false;
      function done(ok) {
        if (settled) return;
        settled = true;
        resolve(ok);
      }
      try { req = window.indexedDB.open(IDB_NAME, IDB_VER); } catch (e) { done(false); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (db && db.objectStoreNames && !db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () {
        S.db = req.result;
        if (S.db) {
          S.db.onversionchange = function () { try { S.db.close(); } catch (e) { /* 忽略 */ } S.db = null; S.mode = 'ls'; };
        }
        done(true);
      };
      req.onerror = function () { done(false); };
      req.onblocked = function () { done(false); };
      window.setTimeout(function () { done(false); }, 4000);
    });
  }

  function dbRun(mode, fn) {
    return new Promise(function (resolve, reject) {
      var tx, storeRef, req;
      try {
        tx = S.db.transaction(IDB_STORE, mode);
        storeRef = tx.objectStore(IDB_STORE);
        req = fn(storeRef);
      } catch (e) { reject(e); return; }
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB 事务中止')); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 操作失败')); };
    });
  }

  function lsBanks() {
    var arr = readLS(LS_BANKS, []);
    return Array.isArray(arr) ? arr : [];
  }

  function storeAll() {
    if (S.mode === 'idb' && S.db) return dbRun('readonly', function (s) { return s.getAll(); });
    return Promise.resolve(lsBanks());
  }

  function storePut(bank) {
    if (S.mode === 'idb' && S.db) return dbRun('readwrite', function (s) { return s.put(bank); });
    var arr = lsBanks();
    var at = -1;
    for (var i = 0; i < arr.length; i++) { if (arr[i] && arr[i].id === bank.id) { at = i; break; } }
    if (at >= 0) arr[at] = bank; else arr.push(bank);
    var raw = '';
    try { raw = JSON.stringify(arr); } catch (e) { return Promise.reject(new Error('题库序列化失败')); }
    if (raw.length > LS_LIMIT) return Promise.reject(new Error('题库约 ' + Math.round(raw.length / 1024) + ' KB，超过 localStorage 上限'));
    if (!writeLS(LS_BANKS, arr)) return Promise.reject(new Error('localStorage 写入失败'));
    return Promise.resolve();
  }

  function storeRemove(id) {
    if (S.mode === 'idb' && S.db) return dbRun('readwrite', function (s) { return s.delete(id); });
    var arr = lsBanks().filter(function (b) { return b && b.id !== id; });
    writeLS(LS_BANKS, arr);
    return Promise.resolve();
  }

  /* ---------- 旧键迁移 ---------- */
  function migrateLegacy() {
    var pairs = [
      { from: LEGACY_PROGRESS, to: kProgress(BUILTIN_ID), key: 'progress' },
      { from: LEGACY_EXAM, to: kExam(BUILTIN_ID), key: 'examHistory' },
      { from: LEGACY_LAST, to: kLast(BUILTIN_ID), key: 'lastSession' }
    ];
    pairs.forEach(function (p) {
      var raw = null;
      try { raw = window.localStorage.getItem(p.from); } catch (e) { raw = null; }
      if (raw == null) return;
      var had = null;
      try { had = window.localStorage.getItem(p.to); } catch (e) { had = null; }
      var copied = false;
      if (had == null) {
        try { window.localStorage.setItem(p.to, raw); copied = true; } catch (e) { copied = false; }
      }
      if (copied) rmLS(p.from);
      MIGRATED.push({ from: p.from, to: p.to, copied: copied, bytes: raw.length });
    });
  }

  /* ---------- 题库模型 ---------- */
  function builtinSources() {
    var out = [];
    if (window.MAYUAN && Array.isArray(window.MAYUAN.questions)) out.push({ id: BUILTIN_ID, src: window.MAYUAN, fallback: '马克思主义基本原理概论' });
    if (window.SHUJUKU && Array.isArray(window.SHUJUKU.questions)) out.push({ id: 'shujuku', src: window.SHUJUKU, fallback: '数据结构' });
    if (window.SHUJUKU_REAL && Array.isArray(window.SHUJUKU_REAL.questions)) out.push({ id: 'shujuku-real', src: window.SHUJUKU_REAL, fallback: '数据结构·做过的章节测验' });
    return out;
  }

  function dataSig(src) {
    if (!src || !Array.isArray(src.questions)) return '';
    var at = (src.meta && src.meta.generatedAt) || '';
    return String(src.questions.length) + ':' + at + ':' + ((src.meta && src.meta.total) || 0);
  }

  function normalizeQuestion(q) {
    var out = {
      id: String(q.id),
      type: q.type || 'single',
      chapter: q.chapter == null ? DEFAULT_CHAPTER : String(q.chapter),
      difficulty: q.difficulty == null ? '' : String(q.difficulty),
      stem: q.stem == null ? '' : String(q.stem),
      options: {},
      answer: [],
      analysis: q.analysis == null ? '' : String(q.analysis)
    };
    var opts = q.options && typeof q.options === 'object' ? q.options : {};
    Object.keys(opts).forEach(function (k) { out.options[k] = String(opts[k] == null ? '' : opts[k]); });
    var ans = q.answer;
    if (ans == null) ans = [];
    if (!Array.isArray(ans)) ans = [ans];
    out.answer = ans.map(String);
    if (out.type === 'fill') {
      var bl = Array.isArray(q.blanks) ? q.blanks : [];
      out.blanks = bl.length ? bl.map(function (arr) {
        if (!Array.isArray(arr)) return [String(arr)];
        return arr.map(String).filter(function (x) { return x !== ''; });
      }) : out.answer.map(function (a) { return [String(a)]; });
      if (!out.answer.length) out.answer = out.blanks.map(function (arr) { return arr.length ? arr[0] : ''; });
    } else {
      out.blanks = [];
    }
    return out;
  }

  function builtinBank(item) {
    var src = item.src || {};
    var list = Array.isArray(src.questions) ? src.questions : [];
    var spec = cloneSpec(DEFAULT_SPEC);
    if (item.id === 'shujuku') {
      spec = cloneSpec({ single: { count: 10, points: 1 }, multi: { count: 0, points: 0 }, judge: { count: 5, points: 3 } });
    } else if (item.id === 'shujuku-real') {
      spec = cloneSpec({ single: { count: 10, points: 1 }, multi: { count: 0, points: 0 }, judge: { count: 5, points: 3 }, fill: { count: 5, points: 4 } });
    }
    return {
      id: item.id,
      name: (src.meta && src.meta.title) ? String(src.meta.title) : item.fallback,
      builtin: true,
      createdAt: Date.now(),
      examTemplate: spec,
      chapters: Array.isArray(src.chapters) ? src.chapters.map(String) : [],
      questions: list.map(normalizeQuestion),
      seedSig: dataSig(src)
    };
  }

  function findBankIndex(id) {
    for (var i = 0; i < BANKS.length; i++) { if (BANKS[i] && BANKS[i].id === id) return i; }
    return -1;
  }

  function findBank(id) {
    var at = findBankIndex(id);
    return at >= 0 ? BANKS[at] : null;
  }

  function chapterListOf(bank) {
    var out = [], seen = {};
    if (bank && Array.isArray(bank.chapters)) {
      bank.chapters.forEach(function (c) { if (c && !seen[c]) { seen[c] = 1; out.push(String(c)); } });
    }
    var qs = bank && Array.isArray(bank.questions) ? bank.questions : [];
    qs.forEach(function (q) {
      var c = q && q.chapter ? String(q.chapter) : DEFAULT_CHAPTER;
      if (!seen[c]) { seen[c] = 1; out.push(c); }
    });
    return out;
  }

  function ensureBuiltinOne(item) {
    var at = findBankIndex(item.id);
    var fresh = builtinBank(item);
    if (at < 0) {
      if (!fresh.questions.length) return Promise.resolve(false);
      BANKS.push(fresh);
      return storePut(fresh).then(function () { return true; }).catch(function (err) {
        BOOT_ERR = err && err.message ? err.message : '内置题库写入失败';
        return true;
      });
    }
    var bank = BANKS[at];
    if (!bank.questions || bank.seedSig !== fresh.seedSig) {
      if (item.id === 'shujuku' && bank.name === '数据结构') bank.name = fresh.name;
      if (item.id === 'shujuku-real' && bank.name === '数据结构·做过的章节测验') bank.name = fresh.name;
      bank.questions = fresh.questions;
      bank.chapters = fresh.chapters;
      bank.seedSig = fresh.seedSig;
      if (!bank.examTemplate) bank.examTemplate = fresh.examTemplate;
      bank.builtin = true;
      return storePut(bank).then(function () { return true; }).catch(function () { return true; });
    }
    bank.builtin = true;
    return Promise.resolve(true);
  }

  function ensureBuiltin() {
    var items = builtinSources();
    var chain = Promise.resolve(true);
    items.forEach(function (item) {
      chain = chain.then(function () { return ensureBuiltinOne(item); });
    });
    return chain;
  }

  // 截图题库已并入“做过的题”，清掉旧版本存放在本机的独立题库。
  function removeRetiredBanks() {
    var at = findBankIndex('shujuku-shots');
    if (at < 0) return Promise.resolve(true);
    BANKS.splice(at, 1);
    return storeRemove('shujuku-shots').then(function () { return true; }).catch(function () { return true; });
  }

  // “数据结构题库_平台导入稿”那份自建库的45道题已经全部包含在三套模拟卷里，自动清掉重复副本。
  function removeDuplicateImportBanks() {
    var target = findBank('shujuku');
    if (!target || !Array.isArray(target.questions) || !target.questions.length) return Promise.resolve(true);
    function key(q) { return q.type + '|' + String(q.stem == null ? '' : q.stem).replace(/\s+/g, ''); }
    var seen = {};
    target.questions.forEach(function (q) { seen[key(q)] = 1; });
    var ids = [];
    BANKS.forEach(function (b) {
      if (!b || b.builtin) return;
      if (String(b.name || '').indexOf('数据结构题库_平台导入稿') !== 0) return;
      var qs = Array.isArray(b.questions) ? b.questions : [];
      if (!qs.length) return;
      var allDup = qs.every(function (q) { return !!seen[key(q)]; });
      if (allDup) ids.push(b.id);
    });
    if (!ids.length) return Promise.resolve(true);
    ids.forEach(function (bid) {
      var at = findBankIndex(bid);
      if (at >= 0) BANKS.splice(at, 1);
      [kProgress(bid), kExam(bid), kLast(bid), kLastJudged(bid), kExamSession(bid), kExamDetail(bid)].forEach(function (k) { rmLS(k); });
    });
    var chain = Promise.resolve(true);
    ids.forEach(function (bid) { chain = chain.then(function () { return storeRemove(bid).catch(function () { return true; }).then(function () { return true; }); }); });
    return chain;
  }

  function normalizeProgress(v) {
    var p = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    Object.keys(p).forEach(function (k) {
      var r = p[k];
      if (!r || typeof r !== 'object') return;
      var c = r.correctCount || 0;
      var w = r.wrongCount || 0;
      // 真正的首次作答记录：先有首次，之后又有作答（firstAt < lastAt）。有则原样保留。
      if (r.firstResult && r.firstAt && r.lastAt && r.firstAt < r.lastAt) return;
      // 旧数据没存先后顺序：答错过就算错，否则算对（用户确认的规则）
      if (w > 0) { r.firstResult = 'wrong'; if (!r.firstAt) r.firstAt = r.lastAt || 0; }
      else if (c > 0) { r.firstResult = 'correct'; if (!r.firstAt) r.firstAt = r.lastAt || 0; }
      else if (!r.firstResult && r.seen && (r.lastResult === 'correct' || r.lastResult === 'wrong')) {
        r.firstResult = r.lastResult;
        r.firstAt = r.lastAt || 0;
      }
    });
    return p;
  }

  function activateBank(id) {
    var bank = findBank(id);
    if (!bank && BANKS.length) bank = BANKS[0];
    if (exam && !exam.submitted && CUR) saveExamSession();
    CUR = bank || null;
    sess = null;
    exam = null;
    stopTimer();
    if (!CUR) {
      QUESTIONS = []; QMAP = {}; CHAPTERS = [];
      store = { progress: {}, examHistory: [], last: null };
      return;
    }
    CUR.questions = Array.isArray(CUR.questions) ? CUR.questions : [];
    CUR.questions.forEach(function (q) {
      if (!q || q.id == null) return;
      q.id = String(q.id);
      if (!Array.isArray(q.answer)) q.answer = q.answer == null ? [] : [q.answer];
      q.answer = q.answer.map(String);
      if (!q.options || typeof q.options !== 'object') q.options = {};
      q.stem = q.stem == null ? '' : String(q.stem);
      q.analysis = q.analysis == null ? '' : String(q.analysis);
      if (!q.type) q.type = 'single';
      q.chapter = q.chapter == null ? DEFAULT_CHAPTER : String(q.chapter);
      q.difficulty = q.difficulty == null ? '' : String(q.difficulty);
      if (q.type === 'fill') {
        if (!Array.isArray(q.blanks) || !q.blanks.length) {
          q.blanks = q.answer.map(function (a) { return [String(a)]; });
        }
        q.blanks = q.blanks.map(function (arr) {
          return Array.isArray(arr) ? arr.map(String) : [String(arr)];
        });
      }
    });
    QUESTIONS = CUR.questions;
    QMAP = {};
    QUESTIONS.forEach(function (q) { QMAP[q.id] = q; });
    if (!CUR.examTemplate) CUR.examTemplate = cloneSpec(DEFAULT_SPEC);
    CUR.examTemplate = normalizeSpec(CUR.examTemplate);
    CHAPTERS = chapterListOf(CUR);

    store.progress = normalizeProgress(readLS(kProgress(CUR.id), {}));
    var hist = readLS(kExam(CUR.id), []);
    store.examHistory = Array.isArray(hist) ? hist : [];
    var last = readLS(kLast(CUR.id), null);
    store.last = (last && typeof last === 'object' && Array.isArray(last.ids)) ? last : null;
    writeLS(LS_CURRENT, CUR.id);
  }

  function persistProgress() { if (CUR) writeLS(kProgress(CUR.id), store.progress); }
  function persistExam() { if (CUR) writeLS(kExam(CUR.id), store.examHistory); }
  function persistLast() { if (CUR) writeLS(kLast(CUR.id), store.last); }

  // 本场作答只存本地（不进同步 payload）；ts/ids 用来核对它仍属于 store.last 这一场。
  function sameIdList(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (String(a[i]) !== String(b[i])) return false;
    return true;
  }

  function readLastJudged(last) {
    if (!last || !CUR || !Array.isArray(last.ids)) return null;
    var rec = readLS(kLastJudged(CUR.id), null);
    if (!rec || typeof rec !== 'object' || !rec.judged || typeof rec.judged !== 'object') return null;
    var tsOk = typeof rec.ts === 'number' && rec.ts === last.ts;
    var idsOk = sameIdList(rec.ids, last.ids);
    if (!tsOk && !idsOk) return null;
    return rec.judged;
  }

  function persistLastJudged() {
    if (!CUR) return;
    var key = kLastJudged(CUR.id);
    if (!sess || !store.last || !sess.judged) { rmLS(key); return; }
    var qids = Object.keys(sess.judged);
    if (!qids.length) { rmLS(key); return; }
    var judged = {};
    qids.forEach(function (qid) {
      var j = sess.judged[qid];
      if (!j) return;
      judged[qid] = { ok: !!j.ok, selected: Array.isArray(j.selected) ? j.selected.slice() : [] };
    });
    writeLS(key, { ts: store.last.ts, ids: store.last.ids.slice(), judged: judged });
  }

  // 逐题详情写本机，同步时按最近 5 场裁剪后随 payload 上行；写入失败（配额）时静默降级。
  function saveExamDetail(ts, rec) {
    if (!CUR) return false;
    var key = kExamDetail(CUR.id);
    try {
      var cur = readLS(key, {});
      var src = (cur && typeof cur === 'object' && !Array.isArray(cur)) ? cur : {};
      var keep = {};
      store.examHistory.forEach(function (e) {
        if (e && e.ts != null) keep[String(e.ts)] = true;
      });
      var next = {};
      Object.keys(src).forEach(function (k) { if (keep[k]) next[k] = src[k]; });
      next[String(ts)] = rec;
      return writeLS(key, next);
    } catch (e) {
      return false;
    }
  }

  /* ---------- 考试会话（自动保存 / 恢复） ---------- */
  var EXAM_SESSION_V = 1;

  function saveExamSession() {
    if (!exam || exam.submitted || !CUR) return false;
    var payload = {
      v: EXAM_SESSION_V,
      ids: exam.ids.slice(),
      spec: exam.spec || [],
      maxScore: exam.maxScore,
      index: exam.index,
      answers: exam.answers || {},
      totalSec: exam.totalSec,
      startedAt: exam.startedAt,
      endsAt: exam.endsAt,
      savedAt: Date.now()
    };
    return writeLS(kExamSession(CUR.id), payload);
  }

  function clearExamSession(bankId) {
    var id = bankId || (CUR && CUR.id);
    if (id) rmLS(kExamSession(id));
  }

  function readExamSession(bankId) {
    var id = bankId || (CUR && CUR.id);
    if (!id) return null;
    var key = kExamSession(id);
    var raw = readLS(key, null);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.ids)) {
      if (raw != null) rmLS(key);
      return null;
    }
    var ids = [], seen = {};
    raw.ids.forEach(function (x) {
      var qid = String(x);
      if (!QMAP[qid] || seen[qid]) return;
      seen[qid] = 1;
      ids.push(qid);
    });
    if (!ids.length) { rmLS(key); return null; }
    var srcAns = (raw.answers && typeof raw.answers === 'object' && !Array.isArray(raw.answers)) ? raw.answers : {};
    var answers = {};
    ids.forEach(function (qid) {
      var v = srcAns[qid];
      if (!Array.isArray(v)) return;
      var qf = QMAP[qid];
      if (qf && qf.type === 'fill') {
        var bn = Array.isArray(qf.blanks) && qf.blanks.length ? qf.blanks.length : Math.max(1, v.length);
        var fsel = [];
        for (var fi = 0; fi < bn; fi++) fsel.push(v[fi] == null ? '' : String(v[fi]));
        if (hasAnyAnswer(qf, fsel)) answers[qid] = fsel;
        return;
      }
      var sel = [];
      v.forEach(function (k) { var s = String(k); if (s && sel.indexOf(s) < 0) sel.push(s); });
      if (sel.length) answers[qid] = sel;
    });
    var startedAt = Number(raw.startedAt);
    var endsAt = Number(raw.endsAt);
    var totalSec = Number(raw.totalSec);
    if (!isFinite(startedAt) || startedAt <= 0) startedAt = Date.now();
    if (!isFinite(totalSec) || totalSec <= 0) totalSec = 3600;
    if (!isFinite(endsAt) || endsAt <= 0) endsAt = startedAt + totalSec * 1000;
    var spec = [];
    if (Array.isArray(raw.spec)) {
      raw.spec.forEach(function (e) {
        if (!e || typeof e !== 'object' || typeof e.type !== 'string') return;
        spec.push({ type: e.type, want: Number(e.want) || 0, draw: Number(e.draw) || 0, points: Number(e.points) || 0, short: !!e.short });
      });
    }
    var maxScore = Number(raw.maxScore);
    if (!isFinite(maxScore)) {
      maxScore = 0;
      spec.forEach(function (e) { maxScore += e.want * e.points; });
      maxScore = Math.round(maxScore * 100) / 100;
    }
    var index = parseInt(raw.index, 10);
    if (!isFinite(index) || index < 0) index = 0;
    if (index > ids.length - 1) index = ids.length - 1;
    var out = {
      v: EXAM_SESSION_V, ids: ids, spec: spec, maxScore: maxScore, index: index,
      answers: answers, totalSec: totalSec, startedAt: startedAt, endsAt: endsAt,
      savedAt: Number(raw.savedAt) || Date.now()
    };
    var changed = true;
    try { changed = JSON.stringify(raw) !== JSON.stringify(out); } catch (e) { changed = true; }
    if (changed) writeLS(key, out);
    return out;
  }

  function examFromSession(s) {
    var answers = {};
    Object.keys(s.answers || {}).forEach(function (qid) { answers[qid] = s.answers[qid].slice(); });
    return {
      ids: s.ids.slice(),
      spec: (s.spec || []).map(function (e) { return { type: e.type, want: e.want, draw: e.draw, points: e.points, short: e.short }; }),
      maxScore: s.maxScore,
      index: s.index,
      answers: answers,
      showCard: false,
      totalSec: s.totalSec,
      startedAt: s.startedAt,
      endsAt: s.endsAt,
      timer: null,
      submitted: false,
      result: null
    };
  }

  function examSessionStats(s) {
    var answered = 0;
    s.ids.forEach(function (qid) { if (hasAnyAnswer(QMAP[qid], s.answers[qid] || [])) answered++; });
    return { answered: answered, total: s.ids.length, left: Math.max(0, Math.round((s.endsAt - Date.now()) / 1000)), endsAt: s.endsAt };
  }

  function resumeTitle(st) {
    return '未完成考试 · 已答 ' + st.answered + ' / ' + st.total + ' · 剩余 ' + fmtClock(st.left);
  }

  function readRec(id) { return store.progress[id] || null; }

  function ensureRec(id) {
    var r = store.progress[id];
    if (!r) {
      r = { seen: false, correctCount: 0, wrongCount: 0, lastResult: null, firstResult: null, firstAt: 0, favorite: false, favLevel: 0, lastAt: 0, favAt: 0, unfavAt: 0, wrongAt: 0, removed: false, removedAt: 0 };
      store.progress[id] = r;
    }
    if (typeof r.seen !== 'boolean') r.seen = !!r.seen;
    r.correctCount = r.correctCount || 0;
    r.wrongCount = r.wrongCount || 0;
    r.favorite = !!r.favorite;
    // 旧记录没有 favLevel：favorite 为真按 1（重要/黄星）处理，并保证与 favorite 一致。
    r.favLevel = favLevelOf(r);
    r.lastAt = r.lastAt || 0;
    r.favAt = r.favAt || 0;
    r.unfavAt = r.unfavAt || 0;
    r.removed = !!r.removed;
    r.removedAt = r.removedAt || 0;
    // 旧记录没有 wrongAt 时按 lastResult 兜底，保留“最近一次答错时间”。
    if (!r.wrongAt && r.lastResult === 'wrong') r.wrongAt = r.lastAt || 0;
    r.wrongAt = r.wrongAt || 0;
    return r;
  }

  function boot() {
    migrateLegacy();
    openStorage().then(function (ok) {
      S.mode = ok ? 'idb' : 'ls';
      return storeAll();
    }).then(function (banks) {
      BANKS = Array.isArray(banks) ? banks.filter(function (b) { return b && b.id; }) : [];
      return ensureBuiltin();
    }).then(function () {
      return removeRetiredBanks();
    }).then(function () {
      return removeDuplicateImportBanks();
    }).then(function () {
      var want = readLS(LS_CURRENT, '');
      if (want === 'shujuku-shots') want = 'shujuku-real';
      if (!findBank(want) && findBank('shujuku')) want = 'shujuku';
      var pick = findBank(want) ? want : (BANKS.length ? BANKS[0].id : null);
      var savedMin = parseInt(readLS(LS_MINUTES, ''), 10);
      if (isFinite(savedMin) && savedMin >= 1 && savedMin <= 600) ui.minutes = savedMin;
      activateBank(pick);
      BOOTED = true;
      render(true);
      if (syncCfg().token) window.setTimeout(function () { syncNow({ quiet: true }); }, 400);
    }).catch(function (err) {
      BOOT_ERR = err && err.message ? err.message : '题库加载失败';
      BOOTED = true;
      render(true);
    });
  }

  /* ---------- 文本解析（导入题库） ---------- */
  var RE_STEM = /^(\d+)\s*[、.．)）]\s*(.+)$/;
  var RE_OPT = /^([A-Ha-h])\s*[、.．)）]\s*(.+)$/;
  var RE_ANS_LINE = /^(?:正确答案|答案)\s*[:：]\s*((?:正确|错误)|[A-Ha-h对错√×TF是否]+)$/;
  var RE_ANA_LINE = /^(?:解析|分析)\s*[:：]\s*(.+)$/;
  var RE_ANS_INLINE = /(?:正确答案|答案)\s*[:：]\s*((?:正确|错误)|[A-Ha-h对错√×TF是否]+)/;
  var RE_ANA_INLINE = /(?:解析|分析)\s*[:：]\s*(.+)$/;
  var RE_CH_INLINE = /(?:章节|范围|单元)\s*[:：]\s*([^\s，,]+)/;
  var RE_CH_LINE = /^(?:章节|范围|单元)\s*[:：]\s*(.+)$/;
  var RE_PLACEHOLDER = /[（(]\s*[)）]\s*$/;
  var RE_META = /(导论|第[一二三四五六七]章)\s*[（(]\s*难度\s*[:：]?\s*([^）)]*)\s*[）)]/;
  var RE_TAIL_EDIT = /\s*编辑\s*$/;

  var CJK_RE = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;

  function joinSoft(left, right) {
    var a = String(left == null ? '' : left);
    var b = String(right == null ? '' : right);
    if (!b) return a;
    if (!a) return b;
    var lc = a.charAt(a.length - 1);
    var rc = b.charAt(0);
    return (CJK_RE.test(lc) || CJK_RE.test(rc)) ? a + b : a + ' ' + b;
  }

  function newRawQ(no, body) {
    var q = { no: no, stem: '', options: {}, order: [], answerRaw: '', analysis: '', chapter: '', difficulty: '' };
    var text = String(body == null ? '' : body);
    var mAns = text.match(RE_ANS_INLINE);
    if (mAns) { q.answerRaw = mAns[1]; text = text.replace(mAns[0], ' '); }
    var mAna = text.match(RE_ANA_INLINE);
    if (mAna) { q.analysis = mAna[1].trim(); text = text.slice(0, mAna.index); }
    var mCh = text.match(RE_CH_INLINE);
    if (mCh) { q.chapter = mCh[1]; text = text.replace(mCh[0], ' '); }
    var mMeta = text.match(RE_META);
    if (mMeta) {
      if (!q.chapter) q.chapter = mMeta[1];
      q.difficulty = mMeta[2].trim();
      text = text.replace(mMeta[0], ' ');
    }
    text = text.replace(RE_TAIL_EDIT, '').replace(RE_PLACEHOLDER, '').replace(/\s+/g, ' ').trim();
    q.stem = text;
    return q;
  }

  function judgeValue(raw) {
    var a = String(raw || '').toUpperCase();
    if (!a) return null;
    if (/^(对|正确|√|T|是|TRUE|YES)$/.test(a)) return '对';
    if (/^(错|错误|×|F|否|FALSE|NO)$/.test(a)) return '错';
    return null;
  }

  function buildQuestion(raw, counters, res) {
    var order = raw.order.slice();
    var opts = raw.options;
    var ansRaw = String(raw.answerRaw || '').replace(/\s+/g, '');
    var judge = judgeValue(ansRaw);
    var letters = [];
    if (ansRaw && !judge) {
      var chars = ansRaw.toUpperCase().split('');
      chars.forEach(function (c) { if (/[A-H]/.test(c) && letters.indexOf(c) < 0) letters.push(c); });
    }
    letters.sort();

    var hasOptions = order.length > 0;
    var issues = [];
    var type;

    if (!ansRaw) {
      issues.push('缺答案');
      type = hasOptions ? 'single' : 'single';
    } else if (!judge && !letters.length) {
      issues.push('答案无法识别');
      type = 'single';
    } else if (!hasOptions) {
      if (judge) type = 'judge';
      else { type = 'single'; issues.push('无选项'); }
    } else if (judge) {
      type = 'judge';
      issues.push('有选项但答案是判断');
    } else {
      type = letters.length >= 2 ? 'multi' : 'single';
    }

    if (letters.length && hasOptions) {
      var bad = letters.filter(function (k) { return !Object.prototype.hasOwnProperty.call(opts, k); });
      if (bad.length) issues.push('答案字母不在选项内(' + bad.join('') + ')');
    }
    if (type !== 'judge' && hasOptions && order.length < 2) issues.push('选项少于2个');

    var answer;
    if (judge) answer = [judge];
    else answer = letters.slice();

    counters[type] = (counters[type] || 0) + 1;
    var q = {
      id: type + '-' + pad3(counters[type]),
      type: type,
      chapter: raw.chapter || DEFAULT_CHAPTER,
      difficulty: raw.difficulty || '',
      stem: raw.stem || '（缺少题干）',
      options: opts,
      answer: answer,
      analysis: raw.analysis || '',
      lineNo: raw.no,
      needsFix: issues.length > 0,
      fixList: issues.slice()
    };
    if (issues.length) {
      res.issues.push({ no: raw.no, stem: excerpt(raw.stem, 24), list: issues.slice() });
    }
    return q;
  }

  function parseText(text) {
    var src = String(text == null ? '' : text)
      .replace(/\u00a0/g, ' ')
      .replace(/[\u3000\u2000-\u200a\u202f\u205f]/g, ' ');
    var lines = src.split(/\r\n|\r|\n/);
    var res = { questions: [], ignored: [], issues: [], chapters: [], counts: { single: 0, multi: 0, judge: 0 }, totalLines: lines.length };
    var raws = [];
    var cur = null;
    var prevBlank = true;
    var last = null;
    var pendingChapter = '';

    function pushCur() { if (cur) { raws.push(cur); cur = null; } }

    for (var i = 0; i < lines.length; i++) {
      var no = i + 1;
      var line = lines[i].replace(/[ \t]+/g, ' ').trim();
      if (!line) { prevBlank = true; last = null; continue; }
      var adjacent = !prevBlank;
      prevBlank = false;

      var mAns = line.match(RE_ANS_LINE);
      if (mAns) {
        if (cur) { cur.answerRaw = mAns[1]; last = 'answer'; }
        else res.ignored.push({ no: no, text: line });
        continue;
      }
      var mAna = line.match(RE_ANA_LINE);
      if (mAna) {
        if (cur) {
          cur.analysis = cur.analysis ? (cur.analysis + ' ' + mAna[1].trim()) : mAna[1].trim();
          last = 'analysis';
        } else res.ignored.push({ no: no, text: line });
        continue;
      }
      var mChl = line.match(RE_CH_LINE);
      if (mChl) {
        if (cur) { cur.chapter = mChl[1]; last = 'chapter'; }
        else pendingChapter = mChl[1];
        continue;
      }
      var mStem = line.match(RE_STEM);
      if (mStem) {
        pushCur();
        cur = newRawQ(no, mStem[2]);
        if (!cur.chapter && pendingChapter) cur.chapter = pendingChapter;
        last = 'stem';
        continue;
      }
      var mOpt = line.match(RE_OPT);
      if (mOpt) {
        if (cur) {
          var key = mOpt[1].toUpperCase();
          var val = mOpt[2].trim();
          if (Object.prototype.hasOwnProperty.call(cur.options, key)) {
            cur.options[key] = joinSoft(cur.options[key], val);
          } else {
            cur.options[key] = val;
            cur.order.push(key);
          }
          last = 'option';
        } else res.ignored.push({ no: no, text: line });
        continue;
      }
      if (cur && last === 'option' && adjacent && cur.order.length) {
        var lk = cur.order[cur.order.length - 1];
        cur.options[lk] = joinSoft(cur.options[lk], line);
        continue;
      }
      res.ignored.push({ no: no, text: line });
    }
    pushCur();

    var counters = { single: 0, multi: 0, judge: 0 };
    raws.forEach(function (raw) {
      res.questions.push(buildQuestion(raw, counters, res));
    });

    // needsFix 的题只用来给预览报数，入库时一律丢弃
    res.kept = [];
    res.dropped = [];
    res.questions.forEach(function (q) {
      if (q.needsFix) res.dropped.push(q);
      else res.kept.push(q);
    });
    var renum = { single: 0, multi: 0, judge: 0 };
    var seenCh = {};
    res.kept.forEach(function (q) {
      renum[q.type] += 1;
      q.id = q.type + '-' + pad3(renum[q.type]);
      res.counts[q.type] += 1;
      if (!seenCh[q.chapter]) { seenCh[q.chapter] = 1; res.chapters.push(q.chapter); }
    });
    return res;
  }

  /* ---------- .docx 解析（zip 目录 + DecompressionStream + DOMParser，无依赖） ---------- */
  var DOCX_MAX = 20 * 1024 * 1024;
  var W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  var SIG_EOCD = 0x06054b50;
  var SIG_CD = 0x02014b50;
  var SIG_LFH = 0x04034b50;

  function docxError(msg) {
    var e = new Error(msg);
    e.friendly = msg;
    return e;
  }

  function u16at(u8, p) { return u8[p] | (u8[p + 1] << 8); }

  function u32at(u8, p) {
    return (u8[p] | (u8[p + 1] << 8) | (u8[p + 2] << 16) | (u8[p + 3] << 24)) >>> 0;
  }

  function findEocd(u8) {
    var lowest = Math.max(0, u8.length - 65557);
    for (var i = u8.length - 22; i >= lowest; i--) {
      if (u32at(u8, i) !== SIG_EOCD) continue;
      if (i + 22 + u16at(u8, i + 20) <= u8.length) return i;
    }
    return -1;
  }

  function zipDir(u8) {
    var eocd = findEocd(u8);
    if (eocd < 0) return null;
    var total = u16at(u8, eocd + 10);
    var pos = u32at(u8, eocd + 16);
    if (pos + 4 > u8.length || u32at(u8, pos) !== SIG_CD) return null;
    var dec = new TextDecoder('utf-8');
    var list = [];
    for (var i = 0; i < total && pos + 46 <= u8.length; i++) {
      if (u32at(u8, pos) !== SIG_CD) break;
      var nameLen = u16at(u8, pos + 28);
      list.push({
        name: dec.decode(u8.subarray(pos + 46, pos + 46 + nameLen)),
        method: u16at(u8, pos + 10),
        csize: u32at(u8, pos + 20),
        offset: u32at(u8, pos + 42)
      });
      pos += 46 + nameLen + u16at(u8, pos + 30) + u16at(u8, pos + 32);
    }
    return list;
  }

  function inflateRaw(bytes) {
    if (typeof window.DecompressionStream !== 'function') {
      return Promise.reject(docxError('当前浏览器不支持解压 .docx，请用 Chrome / Edge 103 或更新版本打开'));
    }
    var stream = new Blob([bytes]).stream().pipeThrough(new window.DecompressionStream('deflate-raw'));
    return new Response(stream).arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
  }

  function unzipEntry(u8, ent) {
    var head = ent.offset;
    if (head + 30 > u8.length || u32at(u8, head) !== SIG_LFH) {
      return Promise.reject(docxError('文件已损坏，建议用 Word 另存为新文件再试'));
    }
    var start = head + 30 + u16at(u8, head + 26) + u16at(u8, head + 28);
    if (start > u8.length) return Promise.reject(docxError('文件已损坏，建议用 Word 另存为新文件再试'));
    var end = start + ent.csize;
    if (end > u8.length) end = u8.length;
    var raw = u8.subarray(start, end);
    if (ent.method === 0) return Promise.resolve(raw);
    if (ent.method !== 8) return Promise.reject(docxError('文件已损坏，建议用 Word 另存为新文件再试'));
    return inflateRaw(raw).catch(function () {
      throw docxError('文件已损坏，建议用 Word 另存为新文件再试');
    });
  }

  function paraText(p) {
    var buf = [];
    (function walk(node) {
      var kids = node.childNodes;
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (c.nodeType !== 1) continue;
        var ln = c.localName || String(c.nodeName).replace(/^.*:/, '');
        if (ln === 'p') continue;
        if (ln === 't') buf.push(c.textContent || '');
        else if (ln === 'br' || ln === 'cr') buf.push('\n');
        else if (ln === 'tab') buf.push('\t');
        else if (ln === 'noBreakHyphen') buf.push('-');
        walk(c);
      }
    })(p);
    return buf.join('');
  }

  function docxParagraphs(doc) {
    var list = [];
    var ns = doc.getElementsByTagNameNS ? doc.getElementsByTagNameNS(W_NS, 'p') : null;
    if (ns && ns.length) {
      for (var i = 0; i < ns.length; i++) list.push(ns[i]);
      return list;
    }
    var all = doc.getElementsByTagName('*');
    for (var j = 0; j < all.length; j++) if (all[j].localName === 'p') list.push(all[j]);
    return list;
  }

  function xmlToLines(xml) {
    var doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (!doc || !doc.documentElement) throw docxError('文件已损坏，建议用 Word 另存为新文件再试');
    if (doc.getElementsByTagName('parsererror').length) throw docxError('文件已损坏，建议用 Word 另存为新文件再试');
    var paras = docxParagraphs(doc);
    var parts = [];
    for (var i = 0; i < paras.length; i++) parts.push(paraText(paras[i]));
    var text = parts.join('\n');
    return { text: text, lines: text.split('\n') };
  }

  function readDocx(buffer) {
    var u8 = new Uint8Array(buffer);
    var dir = zipDir(u8);
    if (!dir || !dir.length) return Promise.reject(docxError('这不是 .docx 文件，可能是 .doc 或改了后缀的文本'));
    var docEnt = null, locked = false;
    dir.forEach(function (e) {
      if (e.name === 'word/document.xml') docEnt = e;
      if (/EncryptionInfo|EncryptedPackage/i.test(e.name)) locked = true;
    });
    if (!docEnt) {
      return Promise.reject(locked
        ? docxError('文档已加密，请先另存为未加密的 .docx')
        : docxError('这不是 .docx 文件，可能是 .doc 或改了后缀的文本'));
    }
    return unzipEntry(u8, docEnt).then(function (bytes) {
      var res = xmlToLines(new TextDecoder('utf-8').decode(bytes));
      if (!res.lines.length || !res.text.trim()) throw docxError('没有读到正文，确认文档不是空壳或纯图片');
      return res;
    });
  }

  /* ---------- 统计 ---------- */
  function globalStats() {
    var seen = 0, ok = 0, bad = 0;
    QUESTIONS.forEach(function (q) {
      var r = store.progress[q.id];
      if (r && r.seen) seen++;
      if (r && r.firstResult === 'correct') ok++;
      else if (r && r.firstResult === 'wrong') bad++;
    });
    return { total: QUESTIONS.length, seen: seen, rate: (ok + bad) ? Math.round(ok * 100 / (ok + bad)) : null };
  }

  function chapterStats(ch) {
    var total = 0, seen = 0, ok = 0, bad = 0;
    QUESTIONS.forEach(function (q) {
      if (q.chapter !== ch) return;
      total++;
      var r = store.progress[q.id];
      if (r && r.seen) seen++;
      if (r && r.firstResult === 'correct') ok++;
      else if (r && r.firstResult === 'wrong') bad++;
    });
    return { total: total, seen: seen, rate: (ok + bad) ? Math.round(ok * 100 / (ok + bad)) : null };
  }

  function typeCount(t) {
    var n = 0;
    QUESTIONS.forEach(function (q) { if (q.type === t) n++; });
    return n;
  }

  function typeStats(t) {
    var total = 0, seen = 0, ok = 0, bad = 0;
    QUESTIONS.forEach(function (q) {
      if (t !== 'all' && q.type !== t) return;
      total++;
      var r = store.progress[q.id];
      if (r && r.seen) seen++;
      if (r && r.firstResult === 'correct') ok++;
      else if (r && r.firstResult === 'wrong') bad++;
    });
    return { total: total, seen: seen, rate: (ok + bad) ? Math.round(ok * 100 / (ok + bad)) : null };
  }

  function countTypeOf(bank, t) {
    var n = 0;
    (bank && Array.isArray(bank.questions) ? bank.questions : []).forEach(function (q) { if (q.type === t) n++; });
    return n;
  }

  function chapterList() { return CHAPTERS.slice(); }

  function wrongQuestions() {
    var out = [];
    QUESTIONS.forEach(function (q) {
      var r = store.progress[q.id];
      if (r && (r.wrongCount || 0) > 0 && !r.removed) out.push(q);
    });
    out.sort(function (a, b) {
      var ra = store.progress[a.id], rb = store.progress[b.id];
      var ta = wrongAtOf(ra), tb = wrongAtOf(rb);
      if (ta !== tb) return ta - tb;
      return (ra.lastAt || 0) - (rb.lastAt || 0);
    });
    return out;
  }

  // 最近一次答错时间：新记录写 wrongAt；旧记录没有时按 lastResult 兜底。
  function wrongAtOf(r) {
    if (!r) return 0;
    if (typeof r.wrongAt === 'number' && r.wrongAt > 0) return r.wrongAt;
    return r.lastResult === 'wrong' ? (r.lastAt || 0) : 0;
  }

  // 今日按本机时区的自然日计算：[今天 00:00, 明天 00:00)。
  function todayRange() {
    var d = new Date();
    var y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    return { start: new Date(y, m, day).getTime(), end: new Date(y, m, day + 1).getTime() };
  }

  function wrongStats() {
    var total = wrongQuestions().length;
    var seen = 0, today = 0;
    var range = todayRange();
    QUESTIONS.forEach(function (q) {
      var r = store.progress[q.id];
      if (!r) return;
      if (r.seen) seen++;
      var at = wrongAtOf(r);
      if (at >= range.start && at < range.end) today++;
    });
    return { total: total, today: today, seen: seen, percent: seen > 0 ? Math.round(total * 100 / seen) : 0 };
  }

  function chapterGroups(items) {
    var by = {}, order = [];
    items.forEach(function (q) {
      var ch = q.chapter || '未分组';
      if (!by[ch]) { by[ch] = []; order.push(ch); }
      by[ch].push(q);
    });
    order.sort(function (a, b) {
      var ia = CHAPTERS.indexOf(a), ib = CHAPTERS.indexOf(b);
      if (ia < 0) ia = CHAPTERS.length;
      if (ib < 0) ib = CHAPTERS.length;
      return ia - ib;
    });
    return order.map(function (ch) { return { chapter: ch, items: by[ch] }; });
  }

  function wrongGroups() { return chapterGroups(wrongQuestions()); }

  // 收藏等级：0 未收藏 / 1 重要（黄星）/ 2 非常重要（橙星）。旧记录没有 favLevel 时按 favorite 兜底为 1。
  function favLevelOf(r) {
    if (!r || !r.favorite) return 0;
    return r.favLevel === 2 ? 2 : 1;
  }

  function favNextLevel(r) {
    var lv = favLevelOf(r);
    return lv >= 2 ? 0 : lv + 1;
  }

  // 星标按钮：练习页/背题（绝对定位）与列表行（inline）共用，三态一致。
  function favButton(lv, id, inline) {
    var ds = { act: 'toggle-fav' };
    if (id != null) ds.id = id;
    var label = lv === 2 ? '非常重要（点击取消收藏）' : (lv === 1 ? '重要（点击设为非常重要）' : '收藏本题');
    return h('button', {
      class: 'fav-btn' + (inline ? ' inline' : '') + (lv === 2 ? ' lv2' : (lv === 1 ? ' lv1' : '')),
      dataset: ds,
      attrs: { type: 'button', 'aria-label': label, 'aria-pressed': lv > 0 ? 'true' : 'false' },
      text: lv > 0 ? '★' : '☆'
    });
  }

  function favQuestions() {
    var out = QUESTIONS.filter(function (q) {
      var r = store.progress[q.id];
      return !!(r && r.favorite);
    });
    out.sort(function (a, b) {
      return (store.progress[b.id].favAt || 0) - (store.progress[a.id].favAt || 0);
    });
    return out;
  }

  function favGroups() { return chapterGroups(favQuestions()); }

  function favStats() {
    var items = favQuestions();
    var range = todayRange();
    var today = 0, lv1 = 0, lv2 = 0;
    items.forEach(function (q) {
      var r = store.progress[q.id] || {};
      if (favLevelOf(r) === 2) lv2++; else lv1++;
      var at = r.favAt || 0;
      if (at >= range.start && at < range.end) today++;
    });
    return { total: items.length, today: today, lv1: lv1, lv2: lv2 };
  }

  function paperEntries(qs, spec) {
    var s = normalizeSpec(spec);
    var pool = { single: 0, multi: 0, judge: 0, fill: 0, essay: 0 };
    (qs || []).forEach(function (q) { if (q && pool[q.type] != null) pool[q.type] += 1; });
    return TYPE_ORDER.map(function (t) {
      var want = Math.max(0, Math.floor(s[t].count));
      var draw = Math.min(want, pool[t]);
      return { type: t, want: want, draw: draw, pool: pool[t], points: s[t].points, short: draw < want };
    });
  }

  function specEntries(spec) { return paperEntries(QUESTIONS, spec); }

  /* ---------- 外壳 ---------- */
  function practiceNav() {
    if (!sess) return 'chapter';
    if (sess.mode === 'type') return 'type';
    if (sess.mode === 'wrong') return 'wrong';
    if (sess.mode === 'fav') return 'fav';
    return 'chapter';
  }

  function orderSeg() {
    return h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': '出题顺序' } }, [
      h('button', { class: 'seg-item' + (ui.order === 'seq' ? ' on' : ''), dataset: { act: 'set-order', order: 'seq' }, attrs: { type: 'button', 'aria-pressed': ui.order === 'seq' ? 'true' : 'false', 'aria-label': '顺序出题' }, text: '顺序' }),
      h('button', { class: 'seg-item' + (ui.order === 'random' ? ' on' : ''), dataset: { act: 'set-order', order: 'random' }, attrs: { type: 'button', 'aria-pressed': ui.order === 'random' ? 'true' : 'false', 'aria-label': '随机出题' }, text: '随机' })
    ]);
  }

  function bankLabel() { return CUR ? CUR.name : '题库'; }

  function viewMeta() {
    var name = view.name;
    if (name === 'setup') {
      var sc = view.scope;
      var t = scopeTitle(sc);
      return { title: t, crumb: '练习 / ' + t, nav: sc && sc.kind === 'type' ? 'type' : 'chapter', actions: [] };
    }
    if (name === 'practice') {
      return {
        title: sess ? sess.title : '练习',
        crumb: '练习 / ' + (sess ? sess.title : ''),
        nav: practiceNav(),
        actions: []
      };
    }
    if (name === 'list') {
      var kind = view.kind === 'fav' ? 'fav' : 'wrong';
      var n = kind === 'wrong' ? wrongQuestions().length : favQuestions().length;
      return {
        title: kind === 'wrong' ? '错题本' : '收藏',
        crumb: '我的 / ' + (kind === 'wrong' ? '错题本' : '收藏'),
        nav: kind,
        actions: [h('span', { class: 'topbar-meta', text: n + ' 题' })]
      };
    }
    if (name === 'exam-setup') return { title: '模拟考试', crumb: '考试 / 模拟考试', nav: 'exam', actions: [] };
    if (name === 'exam') {
      var left = exam ? Math.max(0, Math.round((exam.endsAt - Date.now()) / 1000)) : 0;
      return {
        title: '模拟考试',
        crumb: '考试 / 模拟考试',
        nav: 'exam',
        actions: [
          h('span', { class: 'timer' + (left <= 300 ? ' warn' : ''), attrs: { id: 'exam-timer', role: 'timer', 'aria-label': '剩余时间' }, text: fmtClock(left) }),
          h('button', { class: 'btn btn-sm', dataset: { act: 'exam-card-toggle' }, attrs: { type: 'button', 'aria-label': '打开答题卡' }, text: '答题卡' })
        ]
      };
    }
    if (name === 'exam-result') return { title: '考试成绩', crumb: '考试 / 模拟考试 / 成绩', nav: 'exam', actions: [] };
    if (name === 'exam-history') return { title: '考试详情', crumb: '考试 / 模拟考试 / 历史成绩', nav: 'exam', actions: [] };
    if (name === 'me') return { title: '我的', crumb: '我的 / 本机与同步', nav: 'me', actions: [] };
    if (name === 'settings') return { title: '系统设置', crumb: '我的 / 系统设置', nav: 'settings', actions: [] };
    if (name === 'banks') return { title: '题库管理', crumb: '我的 / 题库管理', nav: 'banks', actions: [] };
    if (name === 'import') return { title: '导入题库', crumb: '题库管理 / 导入', nav: 'banks', actions: [] };
    if (name === 'sync') return { title: '同步', crumb: '我的 / 同步', nav: 'sync', actions: [h('span', { class: 'topbar-meta', text: syncCfg().token ? '已连接' : '未配置' })] };
    return { title: '工作台', crumb: bankLabel() + ' / 工作台', nav: 'chapter', actions: [] };
  }

  function setBadge(key, n) {
    var els = document.querySelectorAll('[data-badge="' + key + '"]');
    for (var i = 0; i < els.length; i++) {
      els[i].textContent = n > 0 ? String(n) : '';
    }
  }

  function renderBankSwitch() {
    var nameEl = document.getElementById('bankName');
    var subEl = document.getElementById('bankSub');
    var markEl = document.getElementById('bankMark');
    var menuEl = document.getElementById('bankMenu');
    var btn = document.getElementById('bankSwitchBtn');
    var topBank = document.getElementById('topBank');
    var nm = CUR ? CUR.name : (BOOTED ? '暂无题库' : '加载中');
    if (nameEl) nameEl.textContent = nm;
    if (subEl) subEl.textContent = CUR ? (QUESTIONS.length + ' 题 · ' + (CUR.builtin ? '内置库' : '自建库')) : '题库';
    if (markEl) markEl.textContent = CUR && CUR.name ? CUR.name.slice(0, 1) : '库';
    if (topBank) topBank.textContent = nm;
    if (btn) {
      btn.setAttribute('aria-expanded', ui.bankMenu ? 'true' : 'false');
      btn.setAttribute('aria-label', '切换题库，当前：' + nm);
    }
    if (!menuEl) return;
    menuEl.className = 'bank-menu' + (ui.bankMenu ? ' open' : '');
    menuEl.textContent = '';
    if (!ui.bankMenu) return;
    BANKS.forEach(function (b) {
      menuEl.appendChild(h('button', {
        class: 'bank-menu-item' + (CUR && b.id === CUR.id ? ' on' : ''),
        dataset: { act: 'bank-pick', bank: b.id },
        attrs: { type: 'button', role: 'menuitem' }
      }, [
        h('span', { class: 'bank-menu-name', text: b.name }),
        h('span', { class: 'bank-menu-meta', text: (b.questions ? b.questions.length : 0) + ' 题' + (b.builtin ? ' · 内置' : '') })
      ]));
    });
    menuEl.appendChild(h('div', { class: 'bank-menu-sep' }));
    menuEl.appendChild(h('button', { class: 'bank-menu-item action', dataset: { act: 'banks-go' }, attrs: { type: 'button', role: 'menuitem' }, text: '题库管理' }));
    menuEl.appendChild(h('button', { class: 'bank-menu-item action', dataset: { act: 'import-go' }, attrs: { type: 'button', role: 'menuitem' }, text: '＋ 导入新题库' }));
  }

  function syncChrome() {
    var meta = viewMeta();
    if (titleEl) titleEl.textContent = meta.title;
    if (crumbEl) crumbEl.textContent = meta.crumb;
    if (actionsEl) {
      actionsEl.textContent = '';
      (meta.actions || []).forEach(function (n) { if (n) actionsEl.appendChild(n); });
    }

    var keys = ['chapter', 'type', 'exam', 'wrong', 'fav', 'me', 'banks', 'sync', 'settings'];
    keys.forEach(function (k) {
      var els = document.querySelectorAll('[data-nav]');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (el.getAttribute('data-nav') !== k) continue;
        if (k === meta.nav || (k === 'me' && (meta.nav === 'banks' || meta.nav === 'sync' || meta.nav === 'settings'))) {
          el.classList.add('active');
          el.setAttribute('aria-current', 'page');
        } else {
          el.classList.remove('active');
          el.removeAttribute('aria-current');
        }
      }
    });

    setBadge('wrong', wrongQuestions().length);
    setBadge('fav', favQuestions().length);
    var sideMeta = document.getElementById('sideMeta');
    if (sideMeta) sideMeta.textContent = BOOTED ? (QUESTIONS.length + ' 道题 · 本机保存') : '题库加载中';
    renderBankSwitch();
  }

  function render(scrollTop) {
    cancelAutoNext();
    if (view.name !== 'exam') stopTimer();
    if (resumeTimer) { window.clearInterval(resumeTimer); resumeTimer = null; }
    var nodes = buildView();
    viewEl.textContent = '';
    (nodes || []).forEach(function (n) { if (n) viewEl.appendChild(n); });
    syncChrome();
    if (scrollTop) {
      try { window.scrollTo(0, 0); } catch (e) { /* 忽略 */ }
    }
    if (view.name === 'exam') startTimer();
    if (view.name === 'exam-setup' && view.resume) {
      resumeTimer = window.setInterval(function () {
        if (view.name !== 'exam-setup' || !view.resume) return;
        view.resume.left = Math.max(0, Math.round((view.resume.endsAt - Date.now()) / 1000));
        var el = document.getElementById('examResumeTitle');
        if (el) el.textContent = resumeTitle(view.resume);
      }, 1000);
    }
  }

  function buildView() {
    if (!BOOTED) return [buildLoading()];
    if (!CUR && view.name !== 'sync' && view.name !== 'me' && view.name !== 'settings') return [buildNoBank()];
    switch (view.name) {
      case 'setup': return [buildSetup()];
      case 'practice': return buildPractice();
      case 'list': return buildList();
      case 'exam-setup': return buildExamSetup();
      case 'exam': return exam ? buildExam() : buildExamSetup();
      case 'exam-result': return exam && exam.result ? buildExamResult() : buildExamSetup();
      case 'exam-history': return buildExamHistoryDetail();
      case 'me': return buildMe();
      case 'settings': return [buildSettings()];
      case 'banks': return buildBanks();
      case 'import': return buildImport();
      case 'sync': return buildSync();
      default: return buildHome();
    }
  }

  function buildLoading() {
    return h('div', { class: 'empty-state' }, [
      h('div', { class: 'empty-illo', text: '…' }),
      h('p', { class: 'empty-title', text: '题库加载中' }),
      h('p', { class: 'empty-text', text: '正在从本机 IndexedDB 读取题库，请稍候。' })
    ]);
  }

  function buildNoBank() {
    var kids = [
      h('div', { class: 'empty-illo', text: '＋' }),
      h('p', { class: 'empty-title', text: '还没有任何题库' }),
      h('p', { class: 'empty-text', text: BOOT_ERR ? ('题库加载异常：' + BOOT_ERR) : '内置题库 data.js 未加载，你也可以先上传一份 .docx 题库。' })
    ];
    kids.push(h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'import-go' }, attrs: { type: 'button' }, text: '导入新题库' }));
    return h('div', { class: 'empty-state' }, kids);
  }

  function miniStat(label, value) {
    return h('div', { class: 'mini-stat' }, [
      h('b', { text: String(value) }),
      h('span', { text: label })
    ]);
  }

  function sectionBlock(id, title, sub, body) {
    return h('section', { class: 'section', attrs: { id: id } }, [
      h('div', { class: 'section-head' }, [
        h('h2', { class: 'section-title', text: title }),
        sub ? h('span', { class: 'section-sub', text: sub }) : null
      ]),
      body
    ]);
  }

  /* ---------- 工作台 ---------- */
  function buildHome() {
    var s = globalStats();
    var nodes = [];

    nodes.push(buildContinueCard(s));

    var chGrid = h('div', { class: 'grid-chapters' });
    chapterList().forEach(function (ch) {
      var cs = chapterStats(ch);
      chGrid.appendChild(h('button', {
        class: 'chapter-card card-hover',
        dataset: { act: 'open-setup', kind: 'chapter', chapter: ch },
        attrs: { type: 'button', 'aria-label': '进入章节练习：' + ch + '，共 ' + cs.total + ' 题' }
      }, [
        h('span', { class: 'chapter-top' }, [
          h('span', { class: 'chapter-name', text: ch }),
          h('span', { class: 'chapter-count', text: cs.total + ' 题' })
        ]),
        h('span', { class: 'chapter-sub', text: '已做 ' + cs.seen + ' / ' + cs.total }),
        h('span', { class: 'bar', attrs: { 'aria-hidden': 'true' } }, [
          h('span', { class: 'bar-fill', attrs: { style: 'width:' + (cs.total ? Math.round(cs.seen * 100 / cs.total) : 0) + '%' } })
        ]),
        h('span', { class: 'chapter-rate', text: '正确率 ' + (cs.rate == null ? '—' : cs.rate + '%') })
      ]));
    });
    nodes.push(sectionBlock('sec-chapters', '章节练习', '共 ' + chapterList().length + ' 章 · ' + s.total + ' 题', chGrid));

    var typeGrid = h('div', { class: 'grid-4' });
    var typeDefs = [{ key: 'all', label: '综合练习' }].concat(TYPE_ORDER.map(function (t) {
      return { key: t, label: TYPE_LABEL[t] + '练习' };
    }));
    typeDefs.forEach(function (d) {
      var ts = typeStats(d.key);
      typeGrid.appendChild(h('button', {
        class: 'chapter-card card-hover type-card',
        dataset: { act: 'open-setup', kind: 'type', type: d.key },
        attrs: { type: 'button', 'aria-label': '进入题型练习：' + d.label + '，共 ' + ts.total + ' 题' }
      }, [
        h('span', { class: 'chapter-top' }, [
          h('span', { class: 'chapter-name', text: d.label }),
          h('span', { class: 'chapter-count', text: ts.total + ' 题' })
        ]),
        h('span', { class: 'chapter-sub', text: '已做 ' + ts.seen + ' / ' + ts.total }),
        h('span', { class: 'bar', attrs: { 'aria-hidden': 'true' } }, [
          h('span', { class: 'bar-fill', attrs: { style: 'width:' + (ts.total ? Math.round(ts.seen * 100 / ts.total) : 0) + '%' } })
        ]),
        h('span', { class: 'chapter-rate', text: '正确率 ' + (ts.rate == null ? '—' : ts.rate + '%') })
      ]));
    });
    nodes.push(sectionBlock('sec-types', '题型练习', '按题型集中攻克', typeGrid));

    var lastExam = store.examHistory[0];
    var entries = specEntries(specOf(CUR));
    var drawTotal = 0, maxScore = 0;
    entries.forEach(function (e) { drawTotal += e.draw; maxScore += e.want * e.points; });
    var pending = CUR ? readExamSession(CUR.id) : null;
    var pendingSt = (pending && Date.now() < pending.endsAt) ? examSessionStats(pending) : null;
    var examCard;
    if (pendingSt) {
      examCard = h('button', {
        class: 'shortcut-card card-hover',
        dataset: { act: 'exam-setup' },
        attrs: { type: 'button', 'aria-label': '继续未完成的模拟考试' }
      }, [
        h('span', { class: 'shortcut-head' }, [
          h('span', { class: 'shortcut-title', text: '继续考试 · 已答 ' + pendingSt.answered + '/' + pendingSt.total + ' · 剩余 ' + fmtClock(pendingSt.left) })
        ]),
        h('span', { class: 'shortcut-value' }, [fmtClock(pendingSt.left), h('small', { text: '剩余时间' })]),
        h('span', { class: 'shortcut-meta', text: '模拟考试进行中，点击查看' })
      ]);
    } else {
      examCard = h('button', {
        class: 'shortcut-card card-hover',
        dataset: { act: 'exam-setup' },
        attrs: { type: 'button', 'aria-label': '进入模拟考试设置' }
      }, [
        h('span', { class: 'shortcut-head' }, [
          h('span', { class: 'shortcut-title', text: '模拟考试' }),
          h('span', { class: 'shortcut-tag', text: drawTotal + ' 题 · ' + fmtPts(maxScore) + ' 分' })
        ]),
        h('span', { class: 'shortcut-value', text: lastExam ? fmtPts(lastExam.score) : '—' },
          lastExam ? [h('small', { text: '/ ' + fmtPts(lastExam.maxScore == null ? maxScore : lastExam.maxScore) + ' 分' })] : null),
        h('span', { class: 'shortcut-meta', text: lastExam ? '最近成绩 · ' + formatWhen(lastExam.ts) : '还没有考试记录' })
      ]);
    }
    var wrongN = wrongQuestions().length;
    var favN = favQuestions().length;
    var shortcuts = h('div', { class: 'grid-2' }, [
      examCard,
      h('button', {
        class: 'shortcut-card card-hover',
        dataset: { act: 'open-list', kind: 'wrong' },
        attrs: { type: 'button', 'aria-label': '打开错题·收藏' }
      }, [
        h('span', { class: 'shortcut-head' }, [
          h('span', { class: 'shortcut-head-main' }, [
            h('span', { class: 'shortcut-ico', attrs: { 'aria-hidden': 'true' }, text: '★' }),
            h('span', { class: 'shortcut-title', text: '错题·收藏' })
          ]),
          h('span', { class: 'shortcut-tag', text: '个人题集' })
        ]),
        h('span', { class: 'shortcut-meta shortcut-counts', text: '错题 ' + wrongN + ' · 收藏 ' + favN }),
        h('span', { class: 'shortcut-meta', text: '答错自动收录 · 星标可收藏' })
      ])
    ]);
    nodes.push(sectionBlock('sec-more', '更多', '考试与个人题集', shortcuts));

    nodes.push(h('p', { class: 'footnote', text: '题库与做题记录保存在本机浏览器中，清除浏览器数据会丢失。' }));
    return nodes;
  }

  function buildContinueCard(s) {
    var last = store.last;
    var valid = last && Array.isArray(last.ids) && last.ids.length && QMAP[last.ids[Math.min(last.index || 0, last.ids.length - 1)]];
    if (valid) {
      var total = last.ids.length;
      var idx = Math.min(last.index || 0, total - 1);
      var pct = Math.round((idx + 1) * 100 / total);
      var judged = readLastJudged(last) || {};
      var answered = 0, okN = 0;
      Object.keys(judged).forEach(function (qid) {
        if (last.ids.indexOf(qid) < 0) return;
        var j = judged[qid];
        if (!j || typeof j.ok !== 'boolean') return;
        answered++;
        if (j.ok) okN++;
      });
      var rate = answered ? Math.round(okN * 100 / answered) : null;
      var stats = h('div', { class: 'mini-stats' }, [
        miniStat('本次题数', total),
        miniStat('已答', answered),
        miniStat('正确率', rate == null ? '—' : rate + '%')
      ]);
      return h('section', { class: 'card card-hover continue-card' }, [
        h('div', { class: 'continue-main' }, [
          h('p', { class: 'kicker', text: '继续练习' }),
          h('h2', { class: 'continue-title', text: last.title || '上次练习' }),
          h('p', { class: 'continue-meta', text: '第 ' + (idx + 1) + ' / ' + total + ' 题 · 上次练习于 ' + formatWhen(last.ts) }),
          h('div', { class: 'bar', attrs: { 'aria-hidden': 'true' } }, [
            h('div', { class: 'bar-fill', attrs: { style: 'width:' + pct + '%' } })
          ]),
          stats
        ]),
        h('div', { class: 'continue-side' }, [
          h('button', { class: 'btn btn-primary', dataset: { act: 'continue' }, attrs: { type: 'button', 'aria-label': '继续上次练习' }, text: '继续' })
        ])
      ]);
    }

    var stats = h('div', { class: 'mini-stats' }, [
      miniStat('总题数', s.total),
      miniStat('已做', s.seen),
      miniStat('正确率', s.rate == null ? '—' : s.rate + '%')
    ]);

    return h('section', { class: 'card card-hover continue-card' }, [
      h('div', { class: 'continue-main' }, [
        h('p', { class: 'kicker', text: '继续练习' }),
        h('h2', { class: 'continue-title', text: '还没有练习记录' }),
        h('p', { class: 'continue-meta', text: '从第一章开始，或者挑一个章节进入练习。' }),
        stats
      ]),
      h('div', { class: 'continue-side' }, [
        h('button', { class: 'btn btn-primary', dataset: { act: 'start-first' }, attrs: { type: 'button', 'aria-label': '从第一章开始练习' }, text: '开始第一章' })
      ])
    ]);
  }

  /* ---------- 练习设置 ---------- */
  function scopeQuestions(sc) {
    if (!sc) return QUESTIONS.slice();
    if (sc.kind === 'chapter') return QUESTIONS.filter(function (q) { return q.chapter === sc.chapter; });
    if (sc.kind === 'type') {
      if (!sc.type || sc.type === 'all') return QUESTIONS.slice();
      return QUESTIONS.filter(function (q) { return q.type === sc.type; });
    }
    return QUESTIONS.slice();
  }

  function scopeTitle(sc) {
    if (!sc) return '练习';
    if (sc.kind === 'chapter') return '章节练习 · ' + sc.chapter;
    if (sc.kind === 'type') return '题型练习 · ' + (sc.type === 'all' ? '综合练习' : (TYPE_LABEL[sc.type] || sc.type));
    return '练习';
  }

  function filterPool(pool) {
    return pool.filter(function (q) {
      var r = store.progress[q.id];
      if (view.undone && r && r.seen) return false;
      if (view.wrongOnly && !(r && (r.wrongCount || 0) > 0 && !r.removed)) return false;
      return true;
    });
  }

  function switchRow(flag, title, desc, on) {
    return h('div', { class: 'setting-row' }, [
      h('span', { class: 'setting-label' }, [
        h('b', { text: title }),
        h('span', { class: 'setting-desc', text: desc })
      ]),
      h('button', {
        class: 'switch' + (on ? ' on' : ''),
        dataset: { act: 'toggle-filter', flag: flag },
        attrs: { type: 'button', role: 'switch', 'aria-checked': on ? 'true' : 'false', 'aria-label': title }
      }, [h('span', { class: 'switch-knob' })])
    ]);
  }

  function buildSetup() {
    var sc = view.scope;
    var pool = scopeQuestions(sc);
    var eff = filterPool(pool);

    return h('section', { class: 'card setup-card' }, [
      h('p', { class: 'kicker', text: '练习设置' }),
      h('h2', { class: 'setup-title', text: scopeTitle(sc) }),
      h('p', { class: 'setup-sub', text: '本范围共 ' + pool.length + ' 题，当前筛选后 ' + eff.length + ' 题。' }),
      h('div', { class: 'divider' }),
      switchRow('undone', '只练未做', '跳过已经做过的题', !!view.undone),
      switchRow('wrongOnly', '只练错题', '只在答错过的题里出题', !!view.wrongOnly),
      h('div', { class: 'setting-row' }, [
        h('span', { class: 'setting-label' }, [
          h('b', { text: '出题顺序' }),
          h('span', { class: 'setting-desc', text: '随机顺序每次重新洗牌' })
        ]),
        orderSeg()
      ]),
      view.notice ? h('p', { class: 'notice', text: view.notice }) : null,
      h('div', { class: 'setup-actions' }, [
        h('button', {
          class: 'btn btn-primary',
          dataset: { act: 'start-practice' },
          attrs: { type: 'button', disabled: eff.length ? null : true, 'aria-label': '开始练习' },
          text: eff.length ? '开始练习（' + eff.length + ' 题）' : '开始练习'
        })
      ])
    ]);
  }

  /* ---------- 练习页 ---------- */
  function currentQ() {
    if (!sess || !sess.ids.length) return null;
    return QMAP[sess.ids[sess.index]] || null;
  }

  function answerText(q, arr) {
    if (!arr || !arr.length) return '未作答';
    if (q.type === 'essay') return String(arr[0] == null ? '' : arr[0]).trim() || '未作答';
    if (q.type === 'fill') {
      var n = Array.isArray(q.blanks) && q.blanks.length ? q.blanks.length : arr.length;
      var parts = [];
      for (var fi = 0; fi < n; fi++) parts.push('第' + (fi + 1) + '空：' + String(arr[fi] == null ? '' : arr[fi]));
      return parts.join('；');
    }
    if (q.type === 'judge') return arr.join('、');
    return arr.slice().sort().join('、');
  }

  function typeTag(q) {
    return h('span', { class: 'tag type-' + q.type, text: TYPE_LABEL[q.type] || q.type });
  }

  function diffTag(q) {
    if (!q.difficulty) return null;
    var map = { '简单': 'easy', '容易': 'easy', '一般': 'normal', '中等': 'normal', '较难': 'hard', '困难': 'hard' };
    var cls = map[q.difficulty] || 'normal';
    return h('span', { class: 'tag diff-' + cls, text: q.difficulty });
  }

  function verdictBlock(q, judged) {
    if (q.type === 'essay') {
      return h('div', { class: 'verdict ' + (judged.ok ? 'ok' : 'bad'), attrs: { role: 'status' } }, [
        h('span', { class: 'verdict-badge', text: judged.ok ? '已掌握' : '需复习' }),
        h('span', { class: 'verdict-text', text: judged.ok ? '自评：这题我会了' : '已记入错题本，过几天再做一遍' })
      ]);
    }
    return h('div', { class: 'verdict ' + (judged.ok ? 'ok' : 'bad'), attrs: { role: 'status' } }, [
      h('span', { class: 'verdict-badge', text: judged.ok ? '答对' : '答错' }),
      h('span', { class: 'verdict-text', text: '正确答案：' + answerText(q, q.answer) }),
      h('span', { class: 'verdict-text', text: '你的答案：' + answerText(q, judged.selected) })
    ]);
  }

  function analysisBlock(q) {
    var text = String(q.analysis == null ? '' : q.analysis).trim();
    if (!text) return null;
    return h('section', { class: 'analysis' }, [
      h('div', { class: 'analysis-title', text: q.type === 'essay' ? '参考答案' : '解析' }),
      h('div', { class: 'analysis-body', text: text })
    ]);
  }

  function essayRows(q, sel, judged, mode, opts) {
    opts = opts || {};
    var draft = sel && sel.length ? String(sel[0] == null ? '' : sel[0]) : '';
    var locked = judged || mode === 'review' || !!opts.lock;
    if (locked) {
      return h('div', { class: 'essay-static' }, [
        h('div', { class: 'essay-static-label', text: '我的作答' }),
        h('div', { class: 'essay-static-body' + (draft.trim() ? '' : ' empty'), text: draft.trim() ? draft : '（没有写草稿）' })
      ]);
    }
    var ta = h('textarea', {
      class: 'text-input essay-input',
      attrs: { rows: '6', placeholder: '在这里写你的思路、步骤或代码；不写也可以直接看参考答案。', 'aria-label': '主观题作答' }
    });
    ta.value = draft;
    return ta;
  }

  function fillRows(q, sel, judged, mode, opts) {
    sel = sel || [];
    opts = opts || {};
    var n = Array.isArray(q.blanks) && q.blanks.length ? q.blanks.length : (q.answer || []).length;
    var wrap = h('div', { class: 'fill-wrap' });
    for (var i = 0; i < n; i++) {
      var val = sel[i] == null ? '' : String(sel[i]);
      var inp = h('input', {
        class: 'text-input fill-input',
        dataset: { 'fill-index': i },
        attrs: {
          type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
          'aria-label': '第 ' + (i + 1) + ' 空', placeholder: '填写第 ' + (i + 1) + ' 空'
        }
      });
      inp.value = val;
      if (judged || mode === 'review') {
        inp.disabled = true;
        inp.classList.add(fillBlankOk(q, i, val) ? 'fill-ok' : 'fill-bad');
      }
      wrap.appendChild(h('label', { class: 'fill-row' }, [
        h('span', { class: 'fill-no', text: '第 ' + (i + 1) + ' 空' }),
        inp
      ]));
    }
    return wrap;
  }

  function optionRows(q, sel, judged, mode, opts) {
    sel = sel || [];
    opts = opts || {};
    if (q.type === 'fill') return fillRows(q, sel, judged, mode, opts);
    if (q.type === 'essay') return essayRows(q, sel, judged, mode, opts);
    var hideWrong = !!opts.hideWrong;
    var mark = !!opts.mark;
    var keys = Object.keys(q.options || {});

    if (q.type === 'judge' || keys.length === 0) {
      if (q.type !== 'judge') return h('p', { class: 'hint', text: '本题没有选项数据' });
      var row = h('div', { class: 'judge-row' });
      [['对', '正确'], ['错', '错误']].forEach(function (pair) {
        var key = pair[0];
        var label = pair[1];
        var chosen = sel.indexOf(key) >= 0;
        var isAns = q.answer.indexOf(key) >= 0;
        if (hideWrong && !isAns) return;
        var cls = 'judge-btn';
        var ds = null;
        if (judged) {
          cls += ' static';
          if (isAns) cls += ' ok';
          else if (chosen) cls += ' bad';
          else cls += ' dim';
        } else if (chosen) {
          cls += ' selected';
        } else if (mode === 'practice') {
          ds = { act: 'judge', key: key };
        } else if (mode === 'exam') {
          ds = { act: 'exam-pick', key: key };
        }
        row.appendChild(h('button', {
          class: cls,
          dataset: ds,
          attrs: { type: 'button', 'aria-label': '判断为' + label, 'aria-pressed': chosen ? 'true' : 'false' },
          text: (mark && isAns) ? label + ' ✓' : label
        }));
      });
      return row;
    }

    var wrap = h('div', { class: 'opts' });
    keys.forEach(function (k) {
      var chosen = sel.indexOf(k) >= 0;
      var isAns = q.answer.indexOf(k) >= 0;
      if (hideWrong && !isAns) return;
      var cls = 'opt';
      var ds = null;
      if (judged) {
        cls += ' static';
        if (q.type === 'multi') {
          if (isAns && chosen) cls += ' ok';
          else if (isAns) cls += ' missed';
          else if (chosen) cls += ' bad';
          else cls += ' dim';
        } else {
          if (isAns) cls += ' ok';
          else if (chosen) cls += ' bad';
          else cls += ' dim';
        }
      } else if (chosen) {
        cls += ' selected';
      }
      if (!judged && mode === 'practice') ds = { act: 'pick', key: k };
      if (!judged && mode === 'exam') ds = { act: 'exam-pick', key: k };
      var text = String(q.options[k] == null ? '' : q.options[k]);
      wrap.appendChild(h('button', {
        class: cls,
        dataset: ds,
        attrs: { type: 'button', 'aria-pressed': chosen ? 'true' : 'false', 'aria-label': '选项 ' + k + '：' + text }
      }, [
        h('span', { class: 'opt-letter', text: k }),
        h('span', { class: 'opt-text', text: text }),
        (mark && isAns) ? h('span', { class: 'opt-mark', text: '✓' }) : null
      ]));
    });
    return wrap;
  }

  function questionCard(q, opts) {
    var essay = q.type === 'essay';
    var answerView = (!essay && opts.showAnswer) ? { ok: true, selected: (q.answer || []).slice() } : null;
    var optJudged = answerView || opts.judged;
    var optSel = answerView ? answerView.selected : opts.sel;
    var showRef = !!(opts.judged || opts.showAnswer || opts.revealAnswer);
    var kids = [
      opts.noFav ? null : favButton(opts.favLevel || 0),
      h('div', { class: 'tags' }, [typeTag(q), h('span', { class: 'tag', text: q.chapter })]),
      h('p', { class: 'stem' + ((q.type === 'fill' || q.type === 'essay') ? ' stem-fill' : ''), text: q.stem }),
      optionRows(q, optSel, optJudged, opts.mode, { hideWrong: !!opts.hideWrong, mark: !!opts.showAnswer && !essay, lock: !!(opts.showAnswer || opts.lock) }),
      opts.hint ? h('p', { class: 'hint', text: opts.hint }) : null,
      opts.judged ? verdictBlock(q, opts.judged) : null,
      showRef ? analysisBlock(q) : null
    ];
    return h('section', { class: 'card qcard' }, kids);
  }

  function buildPractice() {
    var q = currentQ();
    if (!q) {
      return [h('div', { class: 'empty-state' }, [
        h('div', { class: 'empty-illo', text: '?' }),
        h('p', { class: 'empty-title', text: '本次练习没有可显示的题目' }),
        h('button', { class: 'btn btn-primary', dataset: { act: 'home' }, attrs: { type: 'button' }, text: '返回首页' })
      ])];
    }
    var rec = readRec(q.id) || {};
    var recite = !!ui.recite;
    var judged = sess && sess.judged ? (sess.judged[q.id] || null) : null;
    var sel = judged ? judged.selected : ((sess && sess.selections[q.id]) || []);
    var total = sess.ids.length;
    var idx = sess.index;
    var revealed = !!(sess && sess.revealed && sess.revealed[q.id]);
    var hint = null;
    if (!recite && !judged) {
      if (q.type === 'multi') hint = '多选题：选出全部正确项后点“确认答案”。';
      else if (q.type === 'fill') hint = '填空题：每个空分别填写，填完后点“提交答案”。忽略空格与大小写。';
      else if (q.type === 'essay') hint = revealed ? '对照参考答案，给自己判分。' : '主观题：先自己写下思路，再看参考答案；对照后点“我答对了/我答错了”。';
    }

    var nodes = [
      h('div', { class: 'practice-modebar' }, [
        h('div', { class: 'seg practice-seg', attrs: { role: 'group', 'aria-label': '练习模式' } }, [
          h('button', { class: 'seg-item' + (recite ? '' : ' on'), dataset: { act: 'practice-mode', mode: 'answer' }, attrs: { type: 'button', 'aria-pressed': recite ? 'false' : 'true', 'aria-label': '答题模式' }, text: '答题' }),
          h('button', { class: 'seg-item' + (recite ? ' on' : ''), dataset: { act: 'practice-mode', mode: 'recite' }, attrs: { type: 'button', 'aria-pressed': recite ? 'true' : 'false', 'aria-label': '背题模式' }, text: '背题' })
        ])
      ]),
      h('div', { class: 'pbar', attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(idx + 1), 'aria-label': '练习进度' } }, [
        h('div', { class: 'pbar-fill', attrs: { style: 'width:' + Math.round((idx + 1) * 100 / total) + '%' } })
      ]),
      h('div', { class: 'pbar-meta' }, [
        h('span', { text: '第 ' + (idx + 1) + ' / ' + total + ' 题' }),
        h('button', { class: 'btn btn-sm pcard-btn', dataset: { act: 'pcard-open' }, attrs: { type: 'button', 'aria-label': '打开题目目录' }, text: '目录 · ' + (idx + 1) + '/' + total })
      ]),
      recite ? h('div', { class: 'recite-opt' }, [
        h('span', { class: 'recite-opt-label', text: '隐藏错误选项' }),
        h('button', {
          class: 'switch' + (SETTINGS.hideWrong ? ' on' : ''),
          dataset: { act: 'recite-hide-wrong' },
          attrs: { type: 'button', role: 'switch', 'aria-checked': SETTINGS.hideWrong ? 'true' : 'false', 'aria-label': '隐藏错误选项' }
        }, [h('span', { class: 'switch-knob' })])
      ]) : null,
      questionCard(q, {
        favLevel: favLevelOf(rec),
        sel: sel,
        judged: recite ? null : judged,
        showAnswer: recite,
        hideWrong: recite && !!SETTINGS.hideWrong,
        revealAnswer: q.type === 'essay' && revealed,
        lock: recite,
        mode: 'practice',
        hint: hint
      }),
      h('div', { class: 'navrow' }, [
        h('button', { class: 'btn', dataset: { act: 'prev' }, attrs: { type: 'button', disabled: idx === 0 ? true : null, 'aria-label': '上一题' }, text: '上一题' }),
        h('button', { class: 'btn', dataset: { act: 'next' }, attrs: { type: 'button', disabled: idx >= total - 1 ? true : null, 'aria-label': '下一题' }, text: '下一题' })
      ])
    ];

    var okN = 0, badN = 0, doneN = 0;
    // 错题 / 收藏练习只看本场 judged；其余练习保持“最早作答”着色。
    var liveOnly = sess.mode === 'wrong' || sess.mode === 'fav';
    var showStar = sess.mode === 'fav' || sess.mode === 'wrong';
    var pcells = h('div', { class: 'pcard-grid' });
    sess.ids.forEach(function (qid2, i2) {
      var j2 = sess.judged ? sess.judged[qid2] : null;
      var r2 = store.progress[qid2] || null;
      var st = '';
      if (liveOnly) {
        if (j2) st = j2.ok ? 'ok' : 'bad';
      } else if (r2 && r2.firstResult === 'correct') st = 'ok';
      else if (r2 && r2.firstResult === 'wrong') st = 'bad';
      else if (j2) st = j2.ok ? 'ok' : 'bad';
      if (st) doneN++;
      if (st === 'ok') okN++; else if (st === 'bad') badN++;
      var fv2 = showStar ? favLevelOf(r2) : 0;
      pcells.appendChild(h('button', {
        class: 'pc-cell' + (st ? ' ' + st : '') + (i2 === idx ? ' cur' : ''),
        dataset: { act: 'pcard-jump', idx: i2 },
        attrs: { type: 'button', 'aria-label': '第 ' + (i2 + 1) + ' 题' + (st === 'ok' ? '（答对）' : st === 'bad' ? '（答错）' : '') + (fv2 === 2 ? '（收藏·非常重要）' : fv2 === 1 ? '（收藏·重要）' : '') }
      }, [
        String(i2 + 1),
        fv2 ? h('span', { class: 'pc-star lv' + fv2, text: '★', attrs: { 'aria-hidden': 'true' } }) : null
      ]));
    });
    nodes.push(h('div', { class: 'scrim' + (ui.pcard ? ' open' : ''), dataset: { act: 'pcard-close' }, attrs: { 'aria-hidden': 'true' } }));
    nodes.push(h('aside', { class: 'drawer' + (ui.pcard ? ' open' : ''), attrs: { id: 'practiceDrawer', 'aria-hidden': ui.pcard ? 'false' : 'true', 'aria-label': '题目目录' } }, [
      h('div', { class: 'drawer-head' }, [
        h('div', null, [
          h('p', { class: 'drawer-title', text: '题目目录' }),
          h('p', { class: 'drawer-sub', text: '已答 ' + doneN + ' / ' + total + ' · 对 ' + okN + ' · 错 ' + badN })
        ]),
        h('button', { class: 'icon-btn', dataset: { act: 'pcard-close' }, attrs: { type: 'button', 'aria-label': '关闭目录' }, text: '✕' })
      ]),
      pcells,
      h('div', { class: 'legend' }, [
        h('span', null, [h('i', { class: 'lg-ok' }), '答对']),
        h('span', null, [h('i', { class: 'lg-bad' }), '答错']),
        h('span', null, [h('i', { class: 'lg-cur' }), '当前题'])
      ])
    ]));

    if (!recite && !judged && q.type === 'multi') {
      nodes.push(h('div', { class: 'actionbar' }, [
        h('span', { class: 'actionbar-count', text: '已选 ' + sel.length + ' 项' }),
        h('button', {
          class: 'btn btn-primary',
          dataset: { act: 'confirm-multi' },
          attrs: { type: 'button', disabled: sel.length ? null : true, 'aria-label': '确认答案' },
          text: sel.length ? '确认答案（已选 ' + sel.length + ' 项）' : '确认答案'
        })
      ]));
    }
    if (!recite && !judged && q.type === 'fill') {
      nodes.push(h('div', { class: 'actionbar fill-bar' }, [
        h('span', { class: 'actionbar-count', text: '共 ' + ((q.blanks || []).length) + ' 空' }),
        h('button', {
          class: 'btn btn-primary',
          dataset: { act: 'fill-submit' },
          attrs: { type: 'button', disabled: fillAllFilled(q, sel) ? null : true, 'aria-label': '提交答案' },
          text: '提交答案'
        })
      ]));
    }
    if (!recite && !judged && q.type === 'essay') {
      if (!revealed) {
        nodes.push(h('div', { class: 'actionbar essay-bar' }, [
          h('span', { class: 'actionbar-count', text: '主观题 · 自评' }),
          h('button', { class: 'btn btn-primary', dataset: { act: 'essay-reveal' }, attrs: { type: 'button', 'aria-label': '查看参考答案' }, text: '查看参考答案' })
        ]));
      } else {
        nodes.push(h('div', { class: 'actionbar essay-bar' }, [
          h('button', { class: 'btn', dataset: { act: 'essay-self', ok: '0' }, attrs: { type: 'button', 'aria-label': '我答错了' }, text: '我答错了' }),
          h('button', { class: 'btn btn-primary', dataset: { act: 'essay-self', ok: '1' }, attrs: { type: 'button', 'aria-label': '我答对了' }, text: '我答对了' })
        ]));
      }
    }

    return nodes;
  }

  /* ---------- 错题本 / 收藏 ---------- */
  function listTabs(kind) {
    var tabs = [
      { key: 'wrong', label: '错题本' },
      { key: 'fav', label: '收藏' }
    ];
    return h('div', { class: 'list-tabs', attrs: { role: 'tablist', 'aria-label': '错题本 / 收藏' } }, tabs.map(function (t) {
      var on = t.key === kind;
      return h('button', {
        class: 'list-tab' + (on ? ' on' : ''),
        dataset: { act: 'list-tab', tab: t.key },
        attrs: { type: 'button', role: 'tab', 'aria-selected': on ? 'true' : 'false' },
        text: t.label
      });
    }));
  }

  function trashIcon() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'wrong-clear-ico');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    ['M4 7h16', 'M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7', 'M6.5 7l.9 12a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12', 'M10 11v5.5', 'M14 11v5.5'].forEach(function (d) {
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    });
    return svg;
  }

  function wrongStatItem(label, value, danger, tone) {
    return h('div', { class: 'wrong-stat' }, [
      h('b', { class: 'wrong-stat-num' + (danger ? ' danger' : '') + (tone ? ' ' + tone : ''), text: value }),
      h('span', { class: 'wrong-stat-label', text: label })
    ]);
  }

  function wrongStatCard(stats, armed) {
    return h('section', { class: 'wrong-stats card' }, [
      h('div', { class: 'wrong-stats-head' }, [
        h('span', { class: 'wrong-stats-title', text: '错题统计' }),
        h('button', { class: 'wrong-clear' + (armed ? ' armed' : ''), dataset: { act: 'wrong-clear' }, attrs: { type: 'button', 'aria-label': armed ? '确认清空错题本' : '清空错题本' } }, [
          trashIcon(),
          h('span', { text: armed ? '确认清空？' : '清空' })
        ])
      ]),
      h('div', { class: 'wrong-switch-row' }, [
        h('span', { class: 'wrong-switch-label', text: '答对后自动移除错题' }),
        h('button', {
          class: 'switch' + (SETTINGS.wrongAutoRemove ? ' on' : ''),
          dataset: { act: 'wrong-auto-toggle' },
          attrs: { type: 'button', role: 'switch', 'aria-checked': SETTINGS.wrongAutoRemove ? 'true' : 'false', 'aria-label': '答对后自动移除错题' }
        }, [h('span', { class: 'switch-knob' })])
      ]),
      h('div', { class: 'wrong-stat-row' }, [
        wrongStatItem('错题总数', String(stats.total), false),
        wrongStatItem('今日错题', String(stats.today), false),
        wrongStatItem('错题/已做题', stats.percent + '%', true)
      ]),
      stats.total > 0 ? h('button', { class: 'btn btn-primary direct-practice-btn wrong-start-all', dataset: { act: 'wrong-start-all' }, attrs: { type: 'button' }, text: '开始练习 · 全部 ' + stats.total + ' 题' }) : null
    ]);
  }

  function wrongGroupRow(q) {
    var r = store.progress[q.id] || {};
    var meta = '累计答错 ' + (r.wrongCount || 0) + ' 次 · ' + (r.lastResult === 'correct' ? '已答对，待巩固' : '待复习') + ' · ' + formatWhen(r.lastAt);
    return h('article', { class: 'list-row' }, [
      h('div', { class: 'list-main' }, [
        h('div', { class: 'tags' }, [typeTag(q), h('span', { class: 'tag', text: q.chapter })]),
        h('p', { class: 'list-stem', text: excerpt(q.stem, 120) }),
        h('span', { class: 'list-meta', text: meta })
      ]),
      h('div', { class: 'list-actions' }, [
        favButton(favLevelOf(r), q.id, true),
        h('button', { class: 'btn btn-sm btn-danger', dataset: { act: 'list-remove', kind: 'wrong', id: q.id }, attrs: { type: 'button', 'aria-label': '移出错题本' }, text: '移出' })
      ])
    ]);
  }

  function buildWrongList(nodes) {
    nodes.push(wrongStatCard(wrongStats(), !!view.clearArmed));
    nodes.push(h('div', { class: 'section-head wrong-dist-head' }, [
      h('span', { class: 'section-title', text: '错题分布' }),
      h('span', { class: 'section-sub', text: '按章节分组' })
    ]));
    var groups = wrongGroups();
    if (!groups.length) {
      nodes.push(h('div', { class: 'empty-state wrong-empty' }, [
        h('div', { class: 'empty-illo', text: '✓' }),
        h('p', { class: 'empty-title', text: '还没有错题' }),
        h('p', { class: 'empty-text', text: '练习中答错的题会自动收录到这里，答对后仍会保留，直到你手动移出。' }),
        h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'nav-chapter' }, attrs: { type: 'button' }, text: '去练习' })
      ]));
      return;
    }
    var expanded = view.expanded || (view.expanded = {});
    groups.forEach(function (g) {
      var open = !!expanded[g.chapter];
      var group = h('section', { class: 'wrong-group card' }, [
        h('div', { class: 'wrong-group-head' }, [
          h('button', { class: 'wrong-group-toggle', dataset: { act: 'wrong-group-toggle', chapter: g.chapter }, attrs: { type: 'button', 'aria-expanded': open ? 'true' : 'false' } }, [
            h('span', { class: 'wrong-group-name', text: g.chapter }),
            h('span', { class: 'wrong-group-count', text: g.items.length + ' 题' }),
            h('span', { class: 'wrong-group-caret' + (open ? ' open' : ''), attrs: { 'aria-hidden': 'true' }, text: '▾' })
          ]),
          h('button', { class: 'btn btn-sm btn-primary wrong-group-start', dataset: { act: 'wrong-group-start', chapter: g.chapter }, attrs: { type: 'button', 'aria-label': '练习本组错题' }, text: '练这组' })
        ])
      ]);
      if (open) {
        var rows = h('div', { class: 'list-rows wrong-group-rows' });
        g.items.forEach(function (q) { rows.appendChild(wrongGroupRow(q)); });
        group.appendChild(rows);
      }
      nodes.push(group);
    });
  }

  function favStatCard(stats, armed) {
    return h('section', { class: 'wrong-stats card fav-stats' }, [
      h('div', { class: 'wrong-stats-head' }, [
        h('span', { class: 'wrong-stats-title', text: '收藏统计' }),
        h('button', { class: 'wrong-clear' + (armed ? ' armed' : ''), dataset: { act: 'fav-clear' }, attrs: { type: 'button', 'aria-label': armed ? '确认清空收藏' : '清空收藏' } }, [
          trashIcon(),
          h('span', { text: armed ? '确认清空？' : '清空' })
        ])
      ]),
      h('div', { class: 'wrong-stat-row fav-stat-row' }, [
        wrongStatItem('收藏总数', String(stats.total), false, ''),
        wrongStatItem('今日收藏', String(stats.today), false, ''),
        wrongStatItem('重要', String(stats.lv1), false, 'lv1'),
        wrongStatItem('非常重要', String(stats.lv2), false, 'lv2')
      ]),
      stats.total > 0 ? h('button', { class: 'btn btn-primary direct-practice-btn fav-start-all', dataset: { act: 'fav-start-all' }, attrs: { type: 'button' }, text: '开始练习 · 全部 ' + stats.total + ' 题' }) : null
    ]);
  }

  function favGroupRow(q) {
    var r = store.progress[q.id] || {};
    var lv = favLevelOf(r);
    var meta = '收藏于 ' + formatWhen(r.favAt || r.lastAt) + ' · ' + (lv === 2 ? '非常重要' : '重要');
    return h('article', { class: 'list-row' }, [
      h('div', { class: 'list-main' }, [
        h('div', { class: 'tags' }, [typeTag(q), h('span', { class: 'tag', text: q.chapter })]),
        h('p', { class: 'list-stem', text: excerpt(q.stem, 120) }),
        h('span', { class: 'list-meta', text: meta })
      ]),
      h('div', { class: 'list-actions' }, [
        favButton(lv, q.id, true),
        h('button', { class: 'btn btn-sm btn-danger', dataset: { act: 'list-remove', kind: 'fav', id: q.id }, attrs: { type: 'button', 'aria-label': '取消收藏并移出' }, text: '移出' })
      ])
    ]);
  }

  function buildFavList(nodes) {
    nodes.push(favStatCard(favStats(), !!view.clearArmed));
    nodes.push(h('div', { class: 'section-head wrong-dist-head' }, [
      h('span', { class: 'section-title', text: '收藏分布' }),
      h('span', { class: 'section-sub', text: '按章节分组' })
    ]));
    var groups = favGroups();
    if (!groups.length) {
      nodes.push(h('div', { class: 'empty-state wrong-empty' }, [
        h('div', { class: 'empty-illo', text: '☆' }),
        h('p', { class: 'empty-title', text: '您收藏的题目会自动记录到这里哟~' }),
        h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'nav-chapter' }, attrs: { type: 'button' }, text: '去练习' })
      ]));
      return;
    }
    var expanded = view.expanded || (view.expanded = {});
    groups.forEach(function (g) {
      var open = !!expanded[g.chapter];
      var group = h('section', { class: 'wrong-group card fav-group' }, [
        h('div', { class: 'wrong-group-head' }, [
          h('button', { class: 'wrong-group-toggle', dataset: { act: 'fav-group-toggle', chapter: g.chapter }, attrs: { type: 'button', 'aria-expanded': open ? 'true' : 'false' } }, [
            h('span', { class: 'wrong-group-name', text: g.chapter }),
            h('span', { class: 'wrong-group-count', text: g.items.length + ' 题' }),
            h('span', { class: 'wrong-group-caret' + (open ? ' open' : ''), attrs: { 'aria-hidden': 'true' }, text: '▾' })
          ]),
          h('button', { class: 'btn btn-sm btn-primary wrong-group-start', dataset: { act: 'fav-group-start', chapter: g.chapter }, attrs: { type: 'button', 'aria-label': '练习本组收藏' }, text: '练这组' })
        ])
      ]);
      if (open) {
        var rows = h('div', { class: 'list-rows wrong-group-rows' });
        g.items.forEach(function (q) { rows.appendChild(favGroupRow(q)); });
        group.appendChild(rows);
      }
      nodes.push(group);
    });
  }

  function buildList() {
    var kind = view.kind === 'fav' ? 'fav' : 'wrong';
    var nodes = [listTabs(kind)];
    if (kind === 'wrong') buildWrongList(nodes);
    else buildFavList(nodes);
    return nodes;
  }

  /* ---------- 模拟考试 ---------- */
  function paperSpec() {
    return normalizeSpec(ui.specDraft || specOf(CUR));
  }

  function paperCount(spec) {
    var s = normalizeSpec(spec);
    var n = 0;
    TYPE_ORDER.forEach(function (t) { n += s[t].count; });
    return n;
  }

  function paperTotal(spec) {
    var s = normalizeSpec(spec);
    var total = 0;
    TYPE_ORDER.forEach(function (t) { total += s[t].count * s[t].points; });
    return Math.round(total * 10) / 10;
  }

  function paperFormula(spec, labeled) {
    var s = normalizeSpec(spec);
    var parts = [];
    TYPE_ORDER.forEach(function (t) {
      if (s[t].count <= 0) return;
      parts.push((labeled ? TYPE_LABEL[t] + ' ' : '') + s[t].count + ' × ' + fmtPts(s[t].points));
    });
    if (!parts.length) return '至少要有一道题';
    return parts.join(' + ') + ' = ' + fmtPts(paperTotal(s)) + ' 分';
  }

  function paperTitle(entries) {
    var draw = 0, max = 0;
    entries.forEach(function (e) { draw += e.draw; max += e.want * e.points; });
    return '本库模拟卷 · 实抽 ' + draw + ' 题 · 满分 ' + fmtPts(Math.round(max * 10) / 10) + ' 分';
  }

  function stockLine(t, count) {
    var stock = typeCount(t);
    var line = '该库' + TYPE_LABEL[t] + '共 ' + stock + ' 题' + (t === 'multi' ? '，全对才得分' : '');
    if (count > stock) line += ' · 库存只有 ' + stock + ' 题，实际按 ' + stock + ' 题抽';
    return line;
  }

  function shortLine(entries) {
    var short = entries.filter(function (e) { return e.short; });
    if (!short.length) return '';
    return short.map(function (e) { return TYPE_LABEL[e.type] + '库存 ' + e.pool + ' 题，不足卷面的 ' + e.want + ' 题，本次按库存上限抽 ' + e.draw + ' 题'; }).join('；') + '；满分仍按卷面计。';
  }

  function paperInput(kind, t, val, step) {
    var inp = h('input', {
      class: 'num-input',
      dataset: { paper: kind, type: t },
      attrs: {
        id: 'paper-' + kind + '-' + t,
        type: 'number',
        min: '0',
        step: step,
        inputmode: 'decimal',
        'aria-label': TYPE_LABEL[t] + (kind === 'count' ? '题数' : '每题分值')
      }
    });
    inp.value = String(val);
    return inp;
  }

  function paperTemplateRow() {
    var tpls = loadTemplates();
    var nameInput = h('input', { class: 'text-input paper-tpl-name', attrs: { id: 'paperTplName', type: 'text', maxlength: '40', placeholder: '模板名称', 'aria-label': '模板名称' } });
    nameInput.value = ui.tplName || '';
    var chips = h('div', { class: 'tpl-row' });
    if (!tpls.length) chips.appendChild(h('span', { class: 'setting-desc', text: '还没有保存的模板' }));
    tpls.forEach(function (tp, i) {
      chips.appendChild(h('span', { class: 'tpl-item' }, [
        h('button', { class: 'tpl-chip', dataset: { act: 'paper-tpl-apply', idx: i }, attrs: { type: 'button' }, text: '套用 · ' + tp.name }),
        h('button', { class: 'tpl-del', dataset: { act: 'paper-tpl-del', idx: i }, attrs: { type: 'button', 'aria-label': '删除模板 ' + tp.name, title: '删除模板' }, text: '×' })
      ]));
    });
    return h('div', { class: 'paper-tpl' }, [
      chips,
      h('div', { class: 'paper-tpl-save' }, [
        nameInput,
        h('button', { class: 'btn btn-sm', dataset: { act: 'paper-tpl-save' }, attrs: { type: 'button' }, text: '存为模板' })
      ])
    ]);
  }

  function paperPanel(spec) {
    var body = null;
    if (ui.specOpen) {
      body = h('div', { class: 'paper-body' }, [
        h('div', { class: 'paper-rows' }, TYPE_ORDER.map(function (t) {
          return h('div', { class: 'paper-row' }, [
            h('span', { class: 'paper-row-label', text: TYPE_LABEL[t] }),
            h('span', { class: 'spec-inputs' }, [
              paperInput('count', t, spec[t].count, '1'),
              h('span', { class: 'spec-x', text: '题 ×' }),
              paperInput('points', t, spec[t].points, '0.5'),
              h('span', { class: 'spec-x', text: '分' })
            ]),
            h('span', { class: 'paper-stock', attrs: { id: 'paper-stock-' + t }, text: stockLine(t, spec[t].count) })
          ]);
        })),
        h('p', { class: 'spec-total', attrs: { id: 'paperTotal' }, text: paperFormula(spec) }),
        paperTemplateRow(),
        h('div', { class: 'paper-actions' }, [
          h('button', { class: 'btn btn-sm', dataset: { act: 'paper-once' }, attrs: { type: 'button', id: 'paperOnce' }, text: '仅本次生效' }),
          h('button', { class: 'btn btn-sm btn-primary', dataset: { act: 'paper-save' }, attrs: { type: 'button' }, text: '保存到本库' })
        ])
      ]);
    }
    return h('div', { class: 'paper' }, [
      h('button', { class: 'paper-head', dataset: { act: 'paper-toggle' }, attrs: { type: 'button', 'aria-expanded': ui.specOpen ? 'true' : 'false', 'aria-label': '卷面设置' } }, [
        h('span', { class: 'paper-head-text' }, [
          h('b', { class: 'paper-head-title', text: '卷面设置' }),
          ui.specOpen ? null : h('span', { class: 'paper-summary', attrs: { id: 'paperSummary' }, text: paperFormula(spec, true) })
        ]),
        h('span', { class: 'paper-caret', attrs: { 'aria-hidden': 'true' }, text: ui.specOpen ? '收起' : '展开' })
      ]),
      body
    ]);
  }

  function refreshPaper() {
    var spec = paperSpec();
    var entries = specEntries(spec);
    var any = paperCount(spec) > 0;

    TYPE_ORDER.forEach(function (t) {
      var stockEl = document.getElementById('paper-stock-' + t);
      if (!stockEl) return;
      stockEl.textContent = stockLine(t, spec[t].count);
      stockEl.classList.toggle('warn', spec[t].count > typeCount(t));
    });

    var sumEl = document.getElementById('paperSummary');
    if (sumEl) sumEl.textContent = paperFormula(spec, true);
    var totalEl = document.getElementById('paperTotal');
    if (totalEl) totalEl.textContent = paperFormula(spec);
    var headEl = document.getElementById('paperTitle');
    if (headEl) headEl.textContent = paperTitle(entries);
    var noticeEl = document.getElementById('paperNotice');
    if (noticeEl) {
      noticeEl.textContent = shortLine(entries);
      noticeEl.classList.toggle('hide', !noticeEl.textContent);
    }
    var warnEl = document.getElementById('paperWarn');
    if (warnEl) {
      warnEl.textContent = any ? '' : '至少要有一道题';
      warnEl.classList.toggle('hide', any);
    }
    ['paperStart', 'paperOnce'].forEach(function (id) {
      var btn = document.getElementById(id);
      if (!btn) return;
      if (any) btn.removeAttribute('disabled');
      else btn.setAttribute('disabled', '');
    });
  }

  function minutesSeg() {
    var preset = EXAM_MINUTES.indexOf(ui.minutes) >= 0;
    var seg = h('div', { class: 'seg', attrs: { role: 'group', 'aria-label': '考试时长' } },
      EXAM_MINUTES.map(function (m) {
        return h('button', {
          class: 'seg-item' + (ui.minutes === m ? ' on' : ''),
          dataset: { act: 'set-minutes', minutes: m },
          attrs: { type: 'button', 'aria-pressed': ui.minutes === m ? 'true' : 'false', 'aria-label': m + ' 分钟' },
          text: m + ' 分钟'
        });
      }));
    seg.appendChild(h('button', {
      class: 'seg-item' + (!preset ? ' on' : ''),
      dataset: { act: 'minutes-custom-open' },
      attrs: { type: 'button', 'aria-pressed': preset ? 'false' : 'true', 'aria-label': '自定义考试时长' },
      text: '自定义'
    }));

    var wrap = h('div', { class: 'minutes-wrap' }, [seg]);
    if (ui.minutesCustom) {
      var inp = h('input', {
        class: 'text-input minutes-input',
        attrs: { id: 'customMinutes', type: 'number', min: '1', max: '600', step: '1', placeholder: '分钟', 'aria-label': '自定义考试时长（分钟）' }
      });
      inp.value = ui.minutesDraft !== '' ? ui.minutesDraft : String(ui.minutes);
      wrap.appendChild(h('div', { class: 'minutes-custom' }, [
        inp,
        h('span', { class: 'setting-desc', text: '分钟（1–600）' }),
        h('button', { class: 'btn btn-sm btn-primary', dataset: { act: 'minutes-custom-ok' }, attrs: { type: 'button' }, text: '确定' }),
        h('button', { class: 'btn btn-sm', dataset: { act: 'minutes-custom-cancel' }, attrs: { type: 'button' }, text: '取消' })
      ]));
    }
    return wrap;
  }

  function buildExamSetup() {
    var spec = paperSpec();
    var entries = specEntries(spec);
    var any = paperCount(spec) > 0;
    var shorts = shortLine(entries);

    var nodes = [
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '卷面说明' }),
        h('h2', { class: 'setup-title', attrs: { id: 'paperTitle' }, text: paperTitle(entries) }),
        h('p', { class: 'setup-sub', text: '按本库设置的卷面抽题，各题型分别按章节比例分层抽取。' }),
        h('div', { class: 'divider' }),
        paperPanel(spec),
        h('p', { class: 'notice' + (shorts ? '' : ' hide'), attrs: { id: 'paperNotice' }, text: shorts }),
        h('div', { class: 'divider' }),
        h('div', { class: 'setting-row' }, [
          h('span', { class: 'setting-label' }, [
            h('b', { text: '考试时长' }),
            h('span', { class: 'setting-desc', text: '默认 ' + ui.minutes + ' 分钟' })
          ]),
          minutesSeg()
        ]),
        view.notice ? h('p', { class: 'notice', text: view.notice }) : null,
        h('p', { class: 'paper-warn' + (any ? ' hide' : ''), attrs: { id: 'paperWarn', role: 'alert' }, text: any ? '' : '至少要有一道题' }),
        h('div', { class: 'setup-actions' }, [
          h('button', { class: 'btn btn-primary', dataset: { act: 'exam-start' }, attrs: { type: 'button', id: 'paperStart', disabled: any ? null : true, 'aria-label': '开始考试' }, text: '开始考试' })
        ])
      ])
    ];

    var pending = CUR ? readExamSession(CUR.id) : null;
    if (pending) {
      var pst = examSessionStats(pending);
      view.resume = pst;
      nodes.unshift(h('section', { class: 'card setup-card resume-card', attrs: { id: 'examResume' } }, [
        h('p', { class: 'kicker', text: '考试提醒' }),
        h('h2', { class: 'setup-title', attrs: { id: 'examResumeTitle' }, text: resumeTitle(pst) }),
        h('p', { class: 'setup-sub', text: '离开期间计时继续，返回后按真实时间扣除；剩余时间归零会自动交卷。' }),
        h('div', { class: 'resume-actions' }, [
          h('button', { class: 'btn btn-primary', dataset: { act: 'exam-resume' }, attrs: { type: 'button', 'aria-label': '继续考试' }, text: '继续考试' }),
          h('button', { class: 'btn btn-danger', dataset: { act: 'exam-abandon' }, attrs: { type: 'button', 'aria-label': '放弃本次考试' }, text: '放弃本次考试' })
        ])
      ]));
    } else {
      view.resume = null;
    }

    if (store.examHistory.length) {
      var list = h('div', { class: 'list-rows' });
      store.examHistory.slice(0, MAX_HISTORY).forEach(function (e) {
        var ts = e.typeScores || {};
        var line = TYPE_ORDER.filter(function (t) { return ts[t]; }).map(function (t) {
          return TYPE_LABEL[t] + ' ' + fmtPts(ts[t].got) + '/' + fmtPts(ts[t].max);
        }).join(' · ');
        list.appendChild(h('button', {
          class: 'card card-hover list-row history-row',
          dataset: { act: 'exam-history-open', ts: e.ts },
          attrs: { type: 'button', 'aria-label': '查看考试详情：' + formatWhen(e.ts) + '，' + fmtPts(e.score) + ' 分' }
        }, [
          h('div', { class: 'list-main' }, [
            h('div', { class: 'tags' }, [
              h('span', { class: 'tag type-single', text: fmtPts(e.score) + ' / ' + fmtPts(e.maxScore == null ? 100 : e.maxScore) + ' 分' }),
              h('span', { class: 'tag', text: formatWhen(e.ts) })
            ]),
            h('span', { class: 'list-meta', text: '共 ' + e.total + ' 题 · 答对 ' + e.correct + ' · 答错 ' + e.wrong + ' · 未答 ' + e.unanswered + ' · 用时 ' + fmtClock(e.usedSec || 0) }),
            h('span', { class: 'list-meta', text: line })
          ]),
          h('span', { class: 'history-go', text: '查看详情 ›' })
        ]));
      });
      nodes.push(sectionBlock('sec-history', '最近成绩', '', list));
    }
    return nodes;
  }

  function examCurrent() {
    if (!exam) return null;
    return QMAP[exam.ids[exam.index]] || null;
  }

  function buildExam() {
    var q = examCurrent();
    if (!q) {
      return [h('div', { class: 'empty-state' }, [
        h('div', { class: 'empty-illo', text: '!' }),
        h('p', { class: 'empty-title', text: '考试数据异常' })
      ])];
    }
    var total = exam.ids.length;
    var answered = 0;
    exam.ids.forEach(function (id) { if (hasAnyAnswer(QMAP[id], exam.answers[id] || [])) answered++; });

    var nodes = [
      h('div', { class: 'pbar', attrs: { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(total), 'aria-valuenow': String(exam.index + 1), 'aria-label': '考试进度' } }, [
        h('div', { class: 'pbar-fill', attrs: { style: 'width:' + Math.round((exam.index + 1) * 100 / total) + '%' } })
      ]),
      h('div', { class: 'pbar-meta' }, [
        h('span', { text: '第 ' + (exam.index + 1) + ' / ' + total + ' 题' }),
        h('span', { text: '已答 ' + answered + ' 题 · 实抽 ' + total + ' 题 · 满分 ' + fmtPts(exam.maxScore) + ' 分' })
      ]),
      questionCard(q, {
        fav: false,
        noFav: true,
        sel: exam.answers[q.id] || [],
        judged: null,
        mode: 'exam',
        hint: q.type === 'multi' ? '多选题：点选可切换，交卷时按全对得分。' : (q.type === 'fill' ? '填空题：每个空分别填写，交卷后显示参考答案。' : (q.type === 'essay' ? '主观题：写出思路或代码，交卷后对照参考答案自评给分。' : '考试中不显示答案与解析，交卷后可逐题回顾。'))
      }),
      h('div', { class: 'navrow' }, [
        h('button', { class: 'btn', dataset: { act: 'exam-prev' }, attrs: { type: 'button', disabled: exam.index === 0 ? true : null, 'aria-label': '上一题' }, text: '上一题' }),
        h('button', { class: 'btn', dataset: { act: 'exam-next' }, attrs: { type: 'button', disabled: exam.index >= total - 1 ? true : null, 'aria-label': '下一题' }, text: '下一题' }),
        h('button', { class: 'btn btn-primary', dataset: { act: 'exam-submit' }, attrs: { type: 'button', 'aria-label': '交卷' }, text: '交卷' })
      ])
    ];

    var cells = exam.ids.map(function (id, i) {
      var has = hasAnyAnswer(QMAP[id], exam.answers[id] || []);
      return h('button', {
        class: 'cell' + (has ? ' answered' : '') + (i === exam.index ? ' current' : ''),
        dataset: { act: 'exam-jump', idx: i },
        attrs: { type: 'button', 'aria-label': '第 ' + (i + 1) + ' 题' + (has ? '，已答' : '，未答') },
        text: String(i + 1)
      });
    });

    nodes.push(h('div', { class: 'scrim' + (exam.showCard ? ' open' : ''), dataset: { act: 'exam-card-close' }, attrs: { 'aria-hidden': 'true' } }));
    nodes.push(h('aside', {
      class: 'drawer' + (exam.showCard ? ' open' : ''),
      attrs: { id: 'examDrawer', 'aria-hidden': exam.showCard ? 'false' : 'true', 'aria-label': '答题卡' }
    }, [
      h('div', { class: 'drawer-head' }, [
        h('div', null, [
          h('p', { class: 'drawer-title', text: '答题卡' }),
          h('p', { class: 'drawer-sub', text: '已答 ' + answered + ' / ' + total + ' 题' })
        ]),
        h('button', { class: 'icon-btn', dataset: { act: 'exam-card-toggle' }, attrs: { type: 'button', 'aria-label': '关闭答题卡' }, text: '✕' })
      ]),
      h('div', { class: 'cellgrid' }, cells),
      h('div', { class: 'legend' }, [
        h('span', null, [h('i', { class: 'lg-answered' }), '已答']),
        h('span', null, [h('i', { class: 'lg-blank' }), '未答'])
      ])
    ]));

    return nodes;
  }

  function typeScoreCards(entries, ts) {
    var grid = h('div', { class: 'grid-3' });
    (entries || []).forEach(function (e) {
      var s = ts && ts[e.type];
      if (!s) return;
      grid.appendChild(h('div', { class: 'ts-card' }, [
        h('span', { class: 'ts-name', text: TYPE_LABEL[e.type] + '得分' }),
        h('span', { class: 'ts-score' }, [fmtPts(s.got), h('small', { text: ' / ' + fmtPts(s.max) + ' 分' })]),
        h('span', { class: 'ts-meta', text: '答对 ' + s.correct + ' / ' + s.count + ' 题' + (e.short ? '（实抽 ' + e.draw + ' / 卷面 ' + e.want + '）' : '') })
      ]));
    });
    return grid;
  }

  function buildExamResult() {
    var r = exam.result;
    var entries = exam.spec || [];
    var shorts = entries.filter(function (e) { return e.short; });
    var attainable = 0;
    entries.forEach(function (e) { attainable += e.draw * e.points; });
    var pendingEssay = essayPendingCount(r.detail);

    var nodes = [
      h('section', { class: 'card score-hero' }, [
        h('p', { class: 'kicker', text: '本次成绩' }),
        h('div', { class: 'score-row' }, [
          h('span', { class: 'score-num', text: fmtPts(r.score) }),
          h('span', { class: 'score-unit', text: '/ ' + fmtPts(r.maxScore) + ' 分' })
        ]),
        h('div', { class: 'stat-grid' }, [
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: r.rate + '%' }), h('span', { class: 'stat-label', text: '正确率' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: fmtClock(r.usedSec) }), h('span', { class: 'stat-label', text: '用时' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(r.correct) }), h('span', { class: 'stat-label', text: '答对' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(r.wrong) }), h('span', { class: 'stat-label', text: '答错' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(r.unanswered) }), h('span', { class: 'stat-label', text: '未答' })])
        ]),
        r.auto ? h('p', { class: 'hint', text: '时间到，已自动交卷。' }) : null,
        pendingEssay ? h('p', { class: 'notice', text: '主观题还有 ' + pendingEssay + ' 题待自评，当前分数未计入主观题；请在下方逐题对照参考答案后自评。' }) : null,
        shorts.length ? h('p', { class: 'notice', text: '本库库存不足，已按上限抽题：' + shorts.map(function (e) { return TYPE_LABEL[e.type] + '实抽 ' + e.draw + ' / 卷面 ' + e.want; }).join('；') + '。满分仍按卷面 ' + fmtPts(r.maxScore) + ' 分计，本次可得分上限 ' + fmtPts(attainable) + ' 分。' }) : null,
        h('div', { class: 'type-scores' }, [typeScoreCards(entries, r.typeScores)])
      ]),
      h('div', { class: 'result-actions' }, [
        h('button', { class: 'btn', dataset: { act: 'exam-again' }, attrs: { type: 'button', 'aria-label': '再考一次' }, text: '再考一次' }),
        h('button', { class: 'btn btn-primary', dataset: { act: 'home' }, attrs: { type: 'button', 'aria-label': '返回首页' }, text: '返回首页' })
      ])
    ];

    var list = h('div', { class: 'review-list' });
    r.detail.forEach(function (d, i) {
      var q = QMAP[d.id];
      if (!q) return;
      var pending = q.type === 'essay' && !d.essayScored;
      var chipCls = pending ? '' : (d.unanswered ? '' : (d.ok ? ' ok' : ' bad'));
      var chipText = pending ? '待自评' : (d.unanswered ? '未答' : (d.ok ? '答对' : '答错'));
      var scoreBtns = pending ? h('div', { class: 'essay-score-actions' }, [
        h('button', { class: 'btn btn-sm', dataset: { act: 'essay-exam-score', id: d.id, full: '0' }, attrs: { type: 'button' }, text: '我答错了' }),
        h('button', { class: 'btn btn-sm btn-primary', dataset: { act: 'essay-exam-score', id: d.id, full: '1' }, attrs: { type: 'button' }, text: '我答对了' })
      ]) : null;
      list.appendChild(h('article', { class: 'review' }, [
        h('div', { class: 'review-head' }, [
          h('span', { class: 'review-idx', text: '第 ' + (i + 1) + ' 题' }),
          typeTag(q),
          h('span', { class: 'tag', text: q.chapter }),
          h('span', { class: 'verdict-chip' + chipCls, text: chipText })
        ]),
        h('p', { class: 'stem' + ((q.type === 'fill' || q.type === 'essay') ? ' stem-fill' : ''), text: q.stem }),
        optionRows(q, d.selected, { ok: !!d.ok, selected: d.selected }, 'review'),
        h('p', { class: 'answer-line', attrs: { style: 'margin-top:8px' }, text: essayReviewLine(q, d) }),
        scoreBtns,
        analysisBlock(q)
      ]));
    });
    nodes.push(sectionBlock('sec-review', '逐题回顾', '共 ' + r.total + ' 题', list));
    return nodes;
  }

  function historySpecEntries(rec, saved) {
    if (Array.isArray(saved) && saved.length) return saved;
    var ts = (rec && rec.typeScores) || {};
    return TYPE_ORDER.filter(function (t) { return ts[t]; }).map(function (t) {
      var s = ts[t] || {};
      var count = Number(s.count) || 0;
      return { type: t, want: count, draw: count, pool: count, points: count ? (Number(s.max) || 0) / count : 0, short: false };
    });
  }

  function historyReview(detail) {
    var list = h('div', { class: 'review-list' });
    (detail || []).forEach(function (d, i) {
      var q = d && QMAP[d.id];
      if (!q) return;
      var sel = Array.isArray(d.selected) ? d.selected : [];
      var pending = q.type === 'essay' && !d.essayScored;
      var chipCls = pending ? '' : (d.unanswered ? '' : (d.ok ? ' ok' : ' bad'));
      var chipText = pending ? '未自评' : (d.unanswered ? '未答' : (d.ok ? '答对' : '答错'));
      list.appendChild(h('article', { class: 'review' }, [
        h('div', { class: 'review-head' }, [
          h('span', { class: 'review-idx', text: '第 ' + (i + 1) + ' 题' }),
          typeTag(q),
          h('span', { class: 'tag', text: q.chapter }),
          h('span', { class: 'verdict-chip' + chipCls, text: chipText })
        ]),
        h('p', { class: 'stem' + ((q.type === 'fill' || q.type === 'essay') ? ' stem-fill' : ''), text: q.stem }),
        optionRows(q, sel, { ok: d.ok, selected: sel }, 'review'),
        h('p', { class: 'answer-line', attrs: { style: 'margin-top:8px' }, text: essayReviewLine(q, d) }),
        analysisBlock(q)
      ]));
    });
    return list;
  }

  // 历史成绩详情：只读，不写 progress，不动收藏/错题本。
  function buildExamHistoryDetail() {
    var tsKey = String(view.ts == null ? '' : view.ts);
    var rec = null;
    for (var i = 0; i < store.examHistory.length; i++) {
      if (store.examHistory[i] && String(store.examHistory[i].ts) === tsKey) { rec = store.examHistory[i]; break; }
    }
    if (!rec) {
      return [
        h('section', { class: 'card setup-card' }, [
          h('p', { class: 'kicker', text: '考试详情' }),
          h('h2', { class: 'setup-title', text: '没有找到这场考试' }),
          h('p', { class: 'setup-sub', text: '这条成绩可能已被清理，或不属于当前题库。' }),
          h('div', { class: 'result-actions' }, [
            h('button', { class: 'btn btn-primary', dataset: { act: 'exam-history-back' }, attrs: { type: 'button', 'aria-label': '返回模拟考试' }, text: '返回' })
          ])
        ])
      ];
    }

    var map = readLS(kExamDetail(CUR.id), {});
    var saved = (map && typeof map === 'object' && !Array.isArray(map)) ? map[tsKey] : null;
    var detail = (saved && Array.isArray(saved.detail)) ? saved.detail : null;
    var entries = historySpecEntries(rec, saved && saved.spec);
    var pendingEssay = essayPendingCount(detail);
    var shorts = entries.filter(function (e) { return e.short; });
    var attainable = 0;
    entries.forEach(function (e) { attainable += (Number(e.draw) || 0) * (Number(e.points) || 0); });
    var total = rec.total == null ? 0 : rec.total;

    var nodes = [
      h('section', { class: 'card score-hero' }, [
        h('p', { class: 'kicker', text: '成绩' }),
        h('div', { class: 'score-row' }, [
          h('span', { class: 'score-num', text: fmtPts(rec.score) }),
          h('span', { class: 'score-unit', text: '/ ' + fmtPts(rec.maxScore == null ? 0 : rec.maxScore) + ' 分' })
        ]),
        h('div', { class: 'stat-grid' }, [
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: (rec.rate == null ? 0 : rec.rate) + '%' }), h('span', { class: 'stat-label', text: '正确率' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: fmtClock(rec.usedSec || 0) }), h('span', { class: 'stat-label', text: '用时' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(rec.correct) }), h('span', { class: 'stat-label', text: '答对' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(rec.wrong) }), h('span', { class: 'stat-label', text: '答错' })]),
          h('div', { class: 'stat' }, [h('span', { class: 'stat-num', text: String(rec.unanswered) }), h('span', { class: 'stat-label', text: '未答' })])
        ]),
        (saved && saved.auto) ? h('p', { class: 'hint', text: '时间到，已自动交卷。' }) : null,
        pendingEssay ? h('p', { class: 'notice', text: '这场考试还有 ' + pendingEssay + ' 道主观题没有自评，当前成绩只含自动判分部分。' }) : null,
        shorts.length ? h('p', { class: 'notice', text: '本库库存不足，已按上限抽题：' + shorts.map(function (e) { return TYPE_LABEL[e.type] + '实抽 ' + e.draw + ' / 卷面 ' + e.want; }).join('；') + '。满分仍按卷面 ' + fmtPts(rec.maxScore == null ? 0 : rec.maxScore) + ' 分计，本次可得分上限 ' + fmtPts(attainable) + ' 分。' }) : null,
        h('div', { class: 'type-scores' }, [typeScoreCards(entries, rec.typeScores)])
      ]),
      h('div', { class: 'result-actions' }, [
        h('button', { class: 'btn', dataset: { act: 'exam-history-back' }, attrs: { type: 'button', 'aria-label': '返回模拟考试' }, text: '返回' }),
        h('button', { class: 'btn btn-primary', dataset: { act: 'exam-again' }, attrs: { type: 'button', 'aria-label': '再考一次' }, text: '再考一次' })
      ])
    ];

    var reviewList = null;
    if (detail && detail.length) {
      var built = historyReview(detail);
      if (built.childNodes.length) reviewList = built;
    }
    nodes.push(sectionBlock('sec-review', '逐题回顾', reviewList ? ('共 ' + total + ' 题') : '',
      reviewList || h('p', { class: 'hint', text: '这场考试没有逐题记录（旧记录或来自其他设备）' })));
    return nodes;
  }

  /* ---------- 题库管理页 ---------- */
  function bankRate(bank) {
    var p = normalizeProgress(readLS(kProgress(bank.id), {}));
    var ok = 0, bad = 0;
    (bank.questions || []).forEach(function (q) {
      var r = p[q.id];
      if (!r) return;
      if (r.firstResult === 'correct') ok++;
      else if (r.firstResult === 'wrong') bad++;
    });
    return { rate: (ok + bad) ? Math.round(ok * 100 / (ok + bad)) : null };
  }

  function bankPaperText(bank) {
    var entries = paperEntries(bank && bank.questions, specOf(bank));
    var draw = 0, max = 0;
    entries.forEach(function (e) { draw += e.draw; max += e.want * e.points; });
    return draw + ' 题 · ' + fmtPts(Math.round(max * 10) / 10) + ' 分';
  }

  function renameForm(b) {
    var inp = h('input', { class: 'text-input', attrs: { id: 'renameInput', type: 'text', maxlength: '40', 'aria-label': '题库名称' } });
    inp.value = b.name;
    return h('div', { class: 'bank-card-form' }, [
      inp,
      h('div', { class: 'bank-card-actions' }, [
        h('button', { class: 'btn btn-sm btn-primary', dataset: { act: 'bank-rename-save', bank: b.id }, attrs: { type: 'button' }, text: '保存' }),
        h('button', { class: 'btn btn-sm', dataset: { act: 'bank-rename-cancel' }, attrs: { type: 'button' }, text: '取消' })
      ])
    ]);
  }

  function deleteConfirm(b) {
    return h('div', { class: 'bank-card-form' }, [
      h('p', { class: 'bank-card-warn', text: '删除「' + b.name + '」会同时清除它的做题进度、错题本、收藏与考试记录，且无法恢复。' }),
      h('div', { class: 'bank-card-actions' }, [
        h('button', { class: 'btn btn-sm btn-danger', dataset: { act: 'bank-delete-confirm', bank: b.id }, attrs: { type: 'button' }, text: '确认删除' }),
        h('button', { class: 'btn btn-sm', dataset: { act: 'bank-delete-cancel' }, attrs: { type: 'button' }, text: '取消' })
      ])
    ]);
  }

  function bankCard(b) {
    var stat = bankRate(b);
    var isCur = CUR && b.id === CUR.id;
    var kids = [
      h('div', { class: 'bank-card-head' }, [
        h('div', { class: 'bank-card-titlewrap' }, [
          h('div', { class: 'bank-card-name', text: b.name }),
          h('div', { class: 'bank-card-meta', text: (b.builtin ? '内置库' : '自建库') + ' · ' + (b.questions ? b.questions.length : 0) + ' 题 · 创建于 ' + formatWhen(b.createdAt) })
        ]),
        isCur ? h('span', { class: 'tag type-single', text: '当前使用' }) : null
      ]),
      h('div', { class: 'bank-card-stats' }, [
        h('span', { class: 'tag type-single', text: '单选 ' + countTypeOf(b, 'single') }),
        h('span', { class: 'tag type-multi', text: '多选 ' + countTypeOf(b, 'multi') }),
        h('span', { class: 'tag type-judge', text: '判断 ' + countTypeOf(b, 'judge') }),
        h('span', { class: 'tag type-fill', text: '填空 ' + countTypeOf(b, 'fill') }),
        h('span', { class: 'tag type-essay', text: '主观 ' + countTypeOf(b, 'essay') }),
        h('span', { class: 'tag', text: '模拟卷 ' + bankPaperText(b) }),
        h('span', { class: 'tag', text: '最近正确率 ' + (stat.rate == null ? '—' : stat.rate + '%') })
      ])
    ];
    if (ui.renameId === b.id) kids.push(renameForm(b));
    else if (ui.deleteId === b.id) kids.push(deleteConfirm(b));
    kids.push(h('div', { class: 'bank-card-actions' }, [
      h('button', { class: 'btn btn-sm', dataset: { act: 'bank-enter', bank: b.id }, attrs: { type: 'button' }, text: isCur ? '继续使用' : '进入' }),
      h('button', { class: 'btn btn-sm', dataset: { act: 'bank-rename', bank: b.id }, attrs: { type: 'button' }, text: '重命名' }),
      b.builtin ? null : h('button', { class: 'btn btn-sm btn-danger', dataset: { act: 'bank-delete', bank: b.id }, attrs: { type: 'button' }, text: '删除' })
    ]));
    return h('article', { class: 'card bank-card' }, kids);
  }

  function buildBanks() {
    var nodes = [
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '我的' }),
        h('h2', { class: 'setup-title', text: '题库管理' }),
        h('p', { class: 'setup-sub', text: '共 ' + BANKS.length + ' 个题库，每个题库的进度、错题本、收藏与考试记录相互独立。' }),
        h('div', { class: 'setup-actions' }, [
          h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'import-go' }, attrs: { type: 'button' }, text: '＋ 导入新题库' })
        ])
      ])
    ];
    var grid = h('div', { class: 'bank-cards' });
    BANKS.forEach(function (b) { grid.appendChild(bankCard(b)); });
    if (!BANKS.length) {
      nodes.push(h('div', { class: 'empty-state' }, [
        h('div', { class: 'empty-illo', text: '＋' }),
        h('p', { class: 'empty-title', text: '还没有题库' }),
        h('p', { class: 'empty-text', text: '内置题库 data.js 未加载，你可以先上传一份 .docx 题库。' })
      ]));
    } else {
      nodes.push(sectionBlock('sec-banks', '全部题库', BANKS.length + ' 个', grid));
    }
    return nodes;
  }

  /* ---------- 我的（手机端入口页） ---------- */
  function meRow(name, sub, mark, dataset) {
    return h('button', { class: 'me-row', dataset: dataset, attrs: { type: 'button', 'aria-label': name } }, [
      h('span', { class: 'me-row-ico', attrs: { 'aria-hidden': 'true' }, text: mark }),
      h('span', { class: 'me-row-text' }, [
        h('span', { class: 'me-row-name', text: name }),
        h('span', { class: 'me-row-sub', text: sub })
      ]),
      h('span', { class: 'me-row-caret', attrs: { 'aria-hidden': 'true' }, text: '\u203a' })
    ]);
  }

  function buildMe() {
    var w = wrongQuestions().length;
    var f = favQuestions().length;
    var cfg = syncCfg();
    var syncSub = cfg.token
      ? ('已连接 · ' + (cfg.lastSyncAt ? '上次同步 ' + formatWhen(cfg.lastSyncAt) : '尚未同步'))
      : '未配置 · 进去粘贴 GitHub token 即可多端同步';
    var study = h('div', { class: 'me-rows' }, [
      meRow('错题本', w ? (w + ' 道待复习') : '还没有错题', '✕', { act: 'open-list', kind: 'wrong' }),
      meRow('收藏', f ? (f + ' 道已收藏') : '还没有收藏', '★', { act: 'open-list', kind: 'fav' })
    ]);
    var manage = h('div', { class: 'me-rows' }, [
      meRow('题库管理', BANKS.length + ' 个题库 · 当前 ' + bankLabel(), '库', { act: 'banks-go' }),
      meRow('同步', syncSub, '⇄', { act: 'sync-go' }),
      meRow('系统设置', '自动跳题 · 夜间模式 · 字号', '⚙', { act: 'settings-go' })
    ]);
    return [
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '我的' }),
        h('h2', { class: 'setup-title', text: '刷题库' }),
        h('p', { class: 'setup-sub', text: (CUR ? CUR.name : '暂无题库') + ' · ' + QUESTIONS.length + ' 道题 · 错题 ' + w + ' · 收藏 ' + f + ' · 同步' + (cfg.token ? '已连接' : '未配置') })
      ]),
      sectionBlock('sec-me-study', '学习', '错题与收藏', study),
      sectionBlock('sec-me-manage', '管理', '题库与同步', manage)
    ];
  }

  /* ---------- 系统设置页 ---------- */
  function svgNode(tag, attrs) {
    var n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }

  function themeIcon(name) {
    var svg = svgNode('svg', {
      viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true'
    });
    if (name === 'dark') {
      svg.appendChild(svgNode('path', { d: 'M20.5 14.2A8.6 8.6 0 0 1 9.8 3.5a8.6 8.6 0 1 0 10.7 10.7z' }));
    } else {
      svg.appendChild(svgNode('circle', { cx: '12', cy: '12', r: '4' }));
      svg.appendChild(svgNode('path', { d: 'M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4' }));
    }
    return svg;
  }

  function buildSettings() {
    var s = SETTINGS;
    function themeBtn(value, label) {
      var on = s.theme === value;
      return h('button', {
        class: 'theme-opt' + (on ? ' on' : ''),
        dataset: { act: 'settings-theme', theme: value },
        attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false', 'aria-label': label }
      }, [themeIcon(value), h('span', { text: label })]);
    }
    var slider = h('input', {
      class: 'font-range',
      attrs: {
        id: 'fontRange', type: 'range', min: '0', max: '4', step: '1', value: String(s.fontStep),
        'aria-label': '字号', 'aria-valuetext': FONT_NAMES[s.fontStep]
      }
    });
    return h('section', { class: 'card settings-card' }, [
      h('div', { class: 'settings-row' }, [
        h('span', { class: 'setting-label' }, [
          h('b', { text: '答对自动跳到下一题' }),
          h('span', { class: 'setting-desc', text: '只对练习生效，答对后约 0.8 秒自动进入下一题' })
        ]),
        h('button', {
          class: 'switch' + (s.autoNext ? ' on' : ''),
          dataset: { act: 'settings-auto' },
          attrs: { type: 'button', role: 'switch', 'aria-checked': s.autoNext ? 'true' : 'false', 'aria-label': '答对自动跳到下一题' }
        }, [h('span', { class: 'switch-knob' })])
      ]),
      h('div', { class: 'settings-block' }, [
        h('h3', { class: 'settings-h', text: '外观' }),
        h('div', { class: 'theme-opts', attrs: { role: 'group', 'aria-label': '外观' } }, [
          themeBtn('dark', '夜间模式'),
          themeBtn('light', '日间模式')
        ])
      ]),
      h('div', { class: 'settings-block' }, [
        h('h3', { class: 'settings-h', text: '字号' }),
        h('div', { class: 'font-current', attrs: { id: 'fontValue' }, text: FONT_NAMES[s.fontStep] }),
        h('div', { class: 'font-slider-wrap' }, [
          h('span', { class: 'font-a sm', attrs: { 'aria-hidden': 'true' }, text: 'A' }),
          slider,
          h('span', { class: 'font-a lg', attrs: { 'aria-hidden': 'true' }, text: 'A' })
        ]),
        h('div', { class: 'font-ends' }, [
          h('span', { text: '小号' }),
          h('span', { text: '特大' })
        ])
      ])
    ]);
  }

  /* ---------- 导入页 ---------- */
  function loadTemplates() {
    var arr = readLS(LS_TEMPLATES, []);
    return Array.isArray(arr) ? arr : [];
  }

  function allSpecForQuestions(qs) {
    var counts = { single: 0, multi: 0, judge: 0, fill: 0, essay: 0 };
    (qs || []).forEach(function (q) { if (counts[q.type] != null) counts[q.type] += 1; });
    var out = {};
    TYPE_ORDER.forEach(function (t) {
      var stock = Math.max(0, counts[t]);
      var count = Math.min(DEFAULT_SPEC[t].count, stock);
      out[t] = { count: count, points: count > 0 ? DEFAULT_SPEC[t].points : 0 };
    });
    return out;
  }

  function fileSizeText(n) {
    if (!n) return '0 KB';
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
    return (Math.round(n / 1048576 * 10) / 10) + ' MB';
  }

  function baseName(name) {
    return String(name || '').replace(/\.[^.]+$/, '').trim().slice(0, 40);
  }

  function newImportState() {
    return { step: 1, file: null, status: '', error: '', lines: 0, chars: 0, parsed: null, name: '', spec: null, tplName: '' };
  }

  function specTotalText(spec) {
    var s = normalizeSpec(spec);
    var parts = [], total = 0;
    TYPE_ORDER.forEach(function (t) {
      if (!s[t].count) return;
      parts.push(s[t].count + ' × ' + fmtPts(s[t].points));
      total += s[t].count * s[t].points;
    });
    return parts.length ? (parts.join(' + ') + ' = ' + fmtPts(total) + ' 分') : '还没有设置题数';
  }

  function buildStepper(step) {
    var labels = ['上传 .docx', '预览与修正', '卷面设置'];
    var wrap = h('div', { class: 'steps' });
    labels.forEach(function (label, i) {
      var n = i + 1;
      wrap.appendChild(h('div', { class: 'step' + (step === n ? ' on' : '') + (step > n ? ' done' : '') }, [
        h('span', { class: 'step-no', text: String(n) }),
        h('span', { text: label })
      ]));
    });
    return wrap;
  }

  function openFileDialog() {
    var inp = document.getElementById('docxInput');
    if (inp) inp.click();
  }

  function docxZone(imp) {
    var input = h('input', {
      class: 'docx-input',
      attrs: { id: 'docxInput', type: 'file', accept: '.docx', hidden: true }
    });
    input.addEventListener('click', function (ev) { ev.stopPropagation(); });
    var zone = h('div', {
      class: 'dropzone',
      dataset: { act: 'docx-pick' },
      attrs: { id: 'docxZone', role: 'button', tabindex: '0', 'aria-label': '选择或拖入 .docx 文件' }
    }, [
      h('span', { class: 'dz-ico', attrs: { 'aria-hidden': 'true' }, text: '⇪' }),
      h('span', { class: 'dz-title', text: imp.file ? '重新选择 .docx 文件' : '把 .docx 文件拖到这里' }),
      h('span', { class: 'dz-sub', text: '或者点击选择文件 · 一次只接受一个' }),
      h('span', { class: 'btn btn-primary btn-sm dz-btn', attrs: { 'aria-hidden': 'true' }, text: '选择 .docx 文件' }),
      input
    ]);
    function over(ev) {
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.add('drag');
    }
    zone.addEventListener('dragenter', over);
    zone.addEventListener('dragover', over);
    zone.addEventListener('dragleave', function (ev) {
      ev.preventDefault();
      zone.classList.remove('drag');
    });
    zone.addEventListener('drop', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      zone.classList.remove('drag');
      var files = ev.dataTransfer && ev.dataTransfer.files;
      chooseDocxFile(files && files.length ? files[0] : null);
    });
    zone.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      openFileDialog();
    });
    return zone;
  }

  function docxFileCard(imp) {
    if (!imp.file) return null;
    var tail = '';
    if (imp.status === 'parsing') tail = '正在解析…';
    else if (imp.parsed) tail = '已提取 ' + imp.lines + ' 行 · ' + imp.chars + ' 个字符';
    return h('div', { class: 'file-card' }, [
      h('div', { class: 'file-main' }, [
        h('span', { class: 'file-ico', attrs: { 'aria-hidden': 'true' }, text: 'DOCX' }),
        h('div', { class: 'file-text' }, [
          h('div', { class: 'file-name', text: imp.file.name }),
          h('div', { class: 'file-meta', text: fileSizeText(imp.file.size) + (tail ? ' · ' + tail : '') })
        ])
      ]),
      imp.status === 'parsing' ? h('div', { class: 'file-bar', attrs: { 'aria-hidden': 'true' } }, [h('span')]) : null
    ]);
  }

  function importStep1(imp) {
    return [
      buildStepper(1),
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '第 1 步' }),
        h('h2', { class: 'setup-title', text: '上传 Word 题库' }),
        h('p', { class: 'setup-sub', text: '只接受 .docx。文档正文会被抽成文本行，再按题号行、选项行、答案行、解析行、章节行识别成题；表格里的段落同样读取。' }),
        h('div', { class: 'divider' }),
        docxZone(imp),
        docxFileCard(imp),
        imp.error ? h('p', { class: 'import-error', attrs: { role: 'alert' }, text: imp.error }) : null,
        h('div', { class: 'setup-actions' }, [
          h('button', { class: 'btn', dataset: { act: 'banks-go' }, attrs: { type: 'button' }, text: '取消' })
        ])
      ])
    ];
  }

  function chooseDocxFile(file) {
    var imp = view.imp;
    if (!imp) return;
    imp.error = '';
    imp.status = '';
    imp.lines = 0;
    imp.chars = 0;
    imp.parsed = null;
    imp.step = 1;
    if (!file) { render(); return; }
    var name = String(file.name || '');
    if (!/\.docx$/i.test(name)) {
      imp.file = null;
      imp.error = '这不是 .docx 文件，只接受 .docx（.doc、.txt 或改了后缀的文件都不行）';
      render();
      return;
    }
    if (file.size > DOCX_MAX) {
      imp.file = null;
      imp.error = '文件过大（当前 ' + fileSizeText(file.size) + '），请拆分后再导入';
      render();
      return;
    }
    imp.file = { name: name, size: file.size };
    imp.status = 'parsing';
    render();
    file.arrayBuffer().then(readDocx).then(function (res) {
      if (view.imp !== imp) return;
      var parsed = parseText(res.text);
      imp.lines = res.lines.length;
      imp.chars = res.lines.join('\n').length;
      imp.status = '';
      if (!parsed.questions.length) {
        imp.error = '没识别出题目，可能编号或选项格式不同';
        render();
        return;
      }
      imp.parsed = parsed;
      imp.name = baseName(name) || '未命名题库';
      imp.spec = null;
      imp.step = 2;
      render(true);
    }).catch(function (err) {
      if (view.imp !== imp) return;
      imp.status = '';
      imp.parsed = null;
      imp.error = (err && err.friendly) || ('解析失败：' + (err && err.message ? err.message : '未知错误'));
      render();
    });
  }

  function previewQuestion(q, i) {
    var opts = Object.keys(q.options || {}).map(function (k) {
      return h('span', { class: 'preview-opt', text: k + '、' + q.options[k] });
    });
    return h('div', { class: 'preview-q' }, [
      h('div', { class: 'preview-q-head' }, [
        h('span', { class: 'preview-q-title', text: '第 ' + (i + 1) + ' 题 · 原文第 ' + q.lineNo + ' 行' }),
        typeTag(q),
        h('span', { class: 'tag', text: q.chapter }),
        q.needsFix ? h('span', { class: 'tag diff-hard', text: '待修正' }) : null
      ]),
      h('p', { class: 'preview-stem', text: q.stem }),
      opts.length ? h('div', { class: 'preview-opts' }, opts) : null,
      h('p', { class: 'preview-ans', text: '正确答案：' + (q.answer.length ? q.answer.join('、') : '（空）') }),
      q.analysis ? h('p', { class: 'preview-ana', text: '解析：' + excerpt(q.analysis, 60) }) : null
    ]);
  }

  function importStep2(imp) {
    var p = imp.parsed;
    var nameInput = h('input', { class: 'text-input', attrs: { id: 'importName', type: 'text', maxlength: '40', 'aria-label': '题库名称', placeholder: '题库名称' } });
    nameInput.value = imp.name || '';

    var canImport = p.kept.length > 0;
    var heavy = p.questions.length > 0 && (p.dropped.length / p.questions.length > 0.8);
    var stats = h('div', { class: 'stat-row' }, [
      h('div', { class: 'stat-item' }, [h('b', { text: String(p.questions.length) }), h('span', { text: '识别题数' })]),
      h('div', { class: 'stat-item' }, [h('b', { text: String(p.dropped.length) }), h('span', { text: '将被丢弃' })]),
      h('div', { class: 'stat-item' }, [h('b', { text: String(p.kept.length) }), h('span', { text: '实际入库' })])
    ]);
    var dist = h('div', { class: 'tags' }, [
      h('span', { class: 'tag type-single', text: '单选 ' + p.counts.single }),
      h('span', { class: 'tag type-multi', text: '多选 ' + p.counts.multi }),
      h('span', { class: 'tag type-judge', text: '判断 ' + p.counts.judge }),
      h('span', { class: 'tag', text: '章节 ' + p.chapters.length }),
      h('span', { class: 'tag', text: '忽略行 ' + p.ignored.length })
    ]);

    var droppedList = h('div', { class: 'issue-list' + (heavy ? ' hot' : '') });
    if (!p.dropped.length) droppedList.appendChild(h('p', { class: 'setting-desc', text: '没有要丢弃的题。' }));
    p.dropped.forEach(function (q) {
      droppedList.appendChild(h('div', { class: 'issue-item' }, [
        h('span', { class: 'issue-no', text: '第 ' + q.lineNo + ' 行' }),
        h('span', { class: 'issue-text', text: (q.fixList || []).join('、') + ' · ' + excerpt(q.stem, 80) })
      ]));
    });

    var ignoredList = h('div', { class: 'ignored-list' });
    if (!p.ignored.length) ignoredList.appendChild(h('p', { class: 'setting-desc', text: '没有无法识别的行。' }));
    p.ignored.forEach(function (it) {
      ignoredList.appendChild(h('div', { class: 'ignored-item' }, [
        h('span', { class: 'ignored-no', text: '第 ' + it.no + ' 行' }),
        h('span', { class: 'ignored-text', text: it.text })
      ]));
    });

    var prev = h('div', { class: 'preview-list' });
    p.kept.slice(0, 3).forEach(function (q, i) { prev.appendChild(previewQuestion(q, i)); });

    return [
      buildStepper(2),
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '第 2 步' }),
        h('h2', { class: 'setup-title', text: '预览与修正' }),
        h('p', { class: 'setup-sub', text: '共读取 ' + p.totalLines + ' 行，识别出 ' + p.questions.length + ' 道题，其中 ' + p.dropped.length + ' 道将被丢弃，实际入库 ' + p.kept.length + ' 道。' }),
        imp.file ? h('p', { class: 'setting-desc', attrs: { style: 'margin-top:6px' }, text: '来源：' + imp.file.name + ' · ' + fileSizeText(imp.file.size) + ' · 提取 ' + imp.lines + ' 行 / ' + imp.chars + ' 字符' }) : null,
        h('div', { class: 'divider' }),
        stats,
        h('div', { class: 'setting-row' }, [
          h('span', { class: 'setting-label' }, [
            h('b', { text: '题型分布' }),
            h('span', { class: 'setting-desc', text: '只统计实际入库的题，被丢弃的题不计入题型、章节与卷面' })
          ])
        ]),
        dist,
        h('div', { class: 'divider' }),
        h('div', { class: 'setting-row' }, [
          h('span', { class: 'setting-label' }, [
            h('b', { text: '题库名称' }),
            h('span', { class: 'setting-desc', text: '导入后可在题库管理里重命名' })
          ])
        ]),
        nameInput,
        h('div', { class: 'divider' }),
        h('p', { class: 'kicker', text: '将被丢弃（' + p.dropped.length + '）' }),
        h('p', { class: 'setting-desc', attrs: { style: 'margin-bottom:8px' }, text: '这些题不会进入题库；请修正文档后重新上传。' }),
        droppedList,
        h('div', { class: 'divider' }),
        h('p', { class: 'kicker', text: '忽略的行（' + p.ignored.length + '）' }),
        ignoredList,
        h('div', { class: 'divider' }),
        h('p', { class: 'kicker', text: '章节列表' }),
        h('div', { class: 'tags' }, p.chapters.map(function (c) { return h('span', { class: 'tag', text: c }); })),
        h('div', { class: 'divider' }),
        h('p', { class: 'kicker', text: '前 3 题结构化预览' }),
        prev,
        canImport ? null : h('p', { class: 'notice', text: '识别到的 ' + p.questions.length + ' 道题全部不可入库（缺答案 / 答案字母不在选项内 / 选项少于2个），修正文档后重新上传才能继续。' }),
        heavy ? h('p', { class: 'import-error', attrs: { role: 'alert' }, text: '有 ' + p.dropped.length + ' / ' + p.questions.length + ' 道题将被丢弃，超过 80%，先照上面清单核对文档的编号与选项格式，改好后重新上传；本次不提供直接导入。' }) : null,
        (canImport && !heavy) ? h('p', { class: 'setting-desc', attrs: { style: 'margin-top:12px' }, text: '直接导入用考试规模默认卷面：单选 80 / 多选 20 / 判断 40，每题 0.5 / 2 / 0.5 分，库存不足按库存封顶；本题库实际写入 ' + specTotalText(allSpecForQuestions(p.kept)) + '。建库后可在模拟考试设置页随时改。' }) : null,
        h('div', { class: 'setup-actions import-actions' }, [
          h('button', { class: 'btn', dataset: { act: 'import-back' }, attrs: { type: 'button' }, text: '重新选择文件' }),
          h('button', { class: 'btn', dataset: { act: 'import-next' }, attrs: { type: 'button', disabled: canImport ? null : true }, text: '高级设置：卷面' }),
          (canImport && !heavy) ? h('button', { class: 'btn btn-primary import-cta', dataset: { act: 'import-quick' }, attrs: { type: 'button', 'aria-label': '直接导入这个题库' }, text: '直接导入 ' + p.kept.length + ' 题' }) : null
        ])
      ])
    ];
  }

  function numInput(specKey, type, val, step) {
    var inp = h('input', { class: 'num-input', dataset: { spec: specKey, type: type }, attrs: { type: 'number', min: '0', step: step, 'aria-label': TYPE_LABEL[type] + (specKey === 'count' ? '题数' : '分值') } });
    inp.value = String(val);
    return inp;
  }

  function templateBlock(imp) {
    var tpls = loadTemplates();
    var nameInput = h('input', { class: 'text-input', attrs: { id: 'tplName', type: 'text', maxlength: '40', placeholder: '模板名称，例如「期末考试 100 分卷」', 'aria-label': '模板名称' } });
    nameInput.value = imp.tplName || '';
    var chips = h('div', { class: 'tpl-row' });
    if (!tpls.length) chips.appendChild(h('span', { class: 'setting-desc', text: '还没有保存的模板' }));
    tpls.forEach(function (t, i) {
      chips.appendChild(h('span', { class: 'tpl-item' }, [
        h('button', { class: 'tpl-chip', dataset: { act: 'apply-template', idx: i }, attrs: { type: 'button' }, text: '套用 · ' + t.name }),
        h('button', { class: 'tpl-del', dataset: { act: 'paper-tpl-del', idx: i }, attrs: { type: 'button', 'aria-label': '删除模板 ' + t.name, title: '删除模板' }, text: '×' })
      ]));
    });
    return h('div', null, [
      h('p', { class: 'kicker', text: '卷面模板' }),
      h('p', { class: 'setup-sub', text: '模板只是三组题数与分值，跨题库可用。' }),
      h('div', { class: 'tpl-row', attrs: { style: 'margin-top:8px' } }, [nameInput]),
      h('div', { class: 'setup-actions', attrs: { style: 'margin-top:8px' } }, [
        h('button', { class: 'btn btn-sm', dataset: { act: 'save-template' }, attrs: { type: 'button' }, text: '存为模板' })
      ]),
      h('div', { class: 'divider' }),
      chips
    ]);
  }

  function importStep3(imp) {
    var spec = normalizeSpec(imp.spec);
    var rows = TYPE_ORDER.map(function (t) {
      return h('div', { class: 'setting-row' }, [
        h('span', { class: 'setting-label' }, [
          h('b', { text: TYPE_LABEL[t] }),
          h('span', { class: 'setting-desc', text: '本题库该题型共 ' + (imp.parsed.counts[t] || 0) + ' 题' })
        ]),
        h('span', { class: 'spec-inputs' }, [
          numInput('count', t, spec[t].count, '1'),
          h('span', { class: 'spec-x', text: '题 ×' }),
          numInput('points', t, spec[t].points, '0.5'),
          h('span', { class: 'spec-x', text: '分' })
        ])
      ]);
    });
    return [
      buildStepper(3),
      h('section', { class: 'card setup-card' }, [
        h('p', { class: 'kicker', text: '第 3 步' }),
        h('h2', { class: 'setup-title', text: '设置本库卷面' }),
        h('p', { class: 'setup-sub', text: '模拟考试按这份卷面抽题；某个题型库存不足时按库存上限抽题并明确提示。' }),
        h('div', { class: 'divider' }),
        h('div', null, rows),
        h('p', { class: 'spec-total', attrs: { id: 'specTotal' }, text: specTotalText(spec) }),
        h('div', { class: 'divider' }),
        templateBlock(imp),
        h('div', { class: 'setup-actions' }, [
          h('button', { class: 'btn', dataset: { act: 'import-back2' }, attrs: { type: 'button' }, text: '上一步' }),
          h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'import-save' }, attrs: { type: 'button' }, text: '完成导入' })
        ])
      ])
    ];
  }

  function buildImport() {
    if (!view.imp) view.imp = newImportState();
    var imp = view.imp;
    if (imp.step === 2 && imp.parsed) return importStep2(imp);
    if (imp.step === 3 && imp.parsed) return importStep3(imp);
    return importStep1(imp);
  }

  /* ---------- 练习动作 ---------- */
  function startPractice(opts) {
    var questions = opts.questions || [];
    if (!questions.length) return;
    var ids = questions.map(function (q) { return q.id; });
    var seed = opts.seed || ((Date.now() ^ 0x9e3779b9) >>> 0);
    if (opts.order === 'random') ids = seededShuffle(ids, seed);
    sess = {
      mode: opts.mode || 'practice',
      title: opts.title || '练习',
      ids: ids,
      order: opts.order || 'seq',
      seed: seed,
      index: Math.min(opts.startIndex || 0, ids.length - 1),
      judged: {},
      selections: {},
      revealed: {}
    };
    view = { name: 'practice' };
    if (CUR) rmLS(kLastJudged(CUR.id));
    saveLastSession();
    render(true);
  }

  function saveLastSession() {
    if (!sess || !CUR) return;
    store.last = {
      mode: sess.mode,
      title: sess.title,
      ids: sess.ids.slice(),
      index: sess.index,
      order: sess.order,
      seed: sess.seed,
      ts: Date.now()
    };
    persistLast();
    persistLastJudged();
  }

  function continueLast() {
    var l = store.last;
    if (!l || !Array.isArray(l.ids)) return;
    var ids = l.ids.filter(function (id) { return QMAP[id]; });
    if (!ids.length) return;
    var saved = readLastJudged(l);
    var judged = {}, selections = {};
    if (saved) {
      Object.keys(saved).forEach(function (qid) {
        if (ids.indexOf(qid) < 0) return;
        var j = saved[qid];
        if (!j || typeof j.ok !== 'boolean') return;
        var sel = Array.isArray(j.selected) ? j.selected.filter(function (x) { return typeof x === 'string'; }) : [];
        judged[qid] = { ok: !!j.ok, selected: sel.slice() };
        selections[qid] = sel.slice();
      });
    }
    sess = {
      mode: l.mode || 'chapter',
      title: l.title || '继续练习',
      ids: ids,
      order: l.order || 'seq',
      seed: l.seed || 1,
      index: Math.min(l.index || 0, ids.length - 1),
      judged: judged,
      selections: selections,
      revealed: {}
    };
    view = { name: 'practice' };
    saveLastSession();
    render(true);
  }

  function cancelAutoNext() {
    if (ui.autoNextTimer) {
      window.clearTimeout(ui.autoNextTimer);
      ui.autoNextTimer = null;
    }
  }

  function scheduleAutoNext() {
    cancelAutoNext();
    if (!SETTINGS.autoNext || ui.recite || view.name !== 'practice' || !sess) return;
    var idx = sess.index;
    if (idx >= sess.ids.length - 1) return;
    var s = sess;
    ui.autoNextTimer = window.setTimeout(function () {
      ui.autoNextTimer = null;
      if (!SETTINGS.autoNext || ui.recite) return;
      if (view.name !== 'practice' || sess !== s || s.index !== idx) return;
      if (idx >= s.ids.length - 1) return;
      s.index = idx + 1;
      saveLastSession();
      render(true);
    }, 800);
  }

  function answerCurrent(selected, forcedOk) {
    var q = currentQ();
    if (!q || !sess || ui.recite || sess.judged[q.id]) return;
    var sel = selected.slice();
    var ok = typeof forcedOk === 'boolean' ? forcedOk : sameAnswer(q, sel);
    sess.judged[q.id] = { ok: ok, selected: sel };
    var now = Date.now();
    var autoRemoved = false;
    var r = ensureRec(q.id);
    r.seen = true;
    if (!r.firstResult) { r.firstResult = ok ? 'correct' : 'wrong'; r.firstAt = now; }
    r.lastResult = ok ? 'correct' : 'wrong';
    r.lastAt = now;
    if (ok) {
      r.correctCount += 1;
      if (sess.mode === 'wrong' && SETTINGS.wrongAutoRemove) {
        r.removed = true;
        r.removedAt = now;
        autoRemoved = true;
      }
    } else {
      r.wrongCount += 1;
      r.wrongAt = now;
      r.removed = false;
      r.removedAt = now;
    }
    persistProgress();
    saveLastSession();
    queueSync();
    render();
    showToast(ok ? (autoRemoved ? '答对了，已移出错题本' : (q.type === 'essay' ? '已记为掌握' : '答对了')) : '已记入错题本');
    if (ok) scheduleAutoNext();
  }

  // 收藏三态循环的唯一写入入口：0 未收藏 / 1 重要（黄星）/ 2 非常重要（橙星）。
  // 0→1 记 favAt、清 unfavAt；1→2 只升等级；→0 记 unfavAt，favAt 保留作历史，供同步按时间比较。
  function writeFav(id, level) {
    var r = ensureRec(id);
    var now = Date.now();
    var cur = favLevelOf(r);
    var next = level === 2 ? 2 : (level === 1 ? 1 : 0);
    if (next === 0) {
      if (cur > 0 || r.favorite) r.unfavAt = now;
      r.favorite = false;
      r.favLevel = 0;
    } else {
      if (cur === 0) {
        r.favAt = now;
        r.unfavAt = 0;
      }
      r.favorite = true;
      r.favLevel = next;
    }
    persistProgress();
    queueSync();
    return r;
  }

  function toggleFav(id) {
    var qid = id || (currentQ() ? currentQ().id : null);
    if (!qid) return;
    var next = favNextLevel(store.progress[qid]);
    var r = writeFav(qid, next);
    render();
    showToast(r.favLevel === 2 ? '已设为非常重要' : (r.favLevel === 1 ? '已收藏 · 重要' : '已取消收藏'));
  }

  function pickOption(btn) {
    var q = currentQ();
    if (!q || !sess || ui.recite || sess.judged[q.id]) return;
    var key = btn.getAttribute('data-key');
    if (!key) return;
    if (q.type === 'multi') {
      var cur = sess.selections[q.id] || (sess.selections[q.id] = []);
      var at = cur.indexOf(key);
      if (at >= 0) cur.splice(at, 1); else cur.push(key);
      var on = btn.classList.toggle('selected');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      syncMultiBar(cur.length);
      return;
    }
    answerCurrent([key]);
  }

  function syncMultiBar(n) {
    var bar = document.querySelector('.actionbar');
    if (!bar) return;
    var count = bar.querySelector('.actionbar-count');
    if (count) count.textContent = '已选 ' + n + ' 项';
    var btn = bar.querySelector('[data-act="confirm-multi"]');
    if (btn) {
      btn.disabled = n === 0;
      btn.textContent = n ? '确认答案（已选 ' + n + ' 项）' : '确认答案';
      btn.setAttribute('aria-label', n ? '确认答案，已选 ' + n + ' 项' : '确认答案');
    }
  }

  function judgeFromButton(btn) {
    var key = btn.getAttribute('data-key');
    if (!key) return;
    answerCurrent([key]);
  }

  function confirmMulti() {
    var q = currentQ();
    if (!q || !sess || ui.recite || sess.judged[q.id]) return;
    var sel = sess.selections[q.id] || [];
    if (!sel.length) return;
    answerCurrent(sel.slice());
  }

  function syncFillBar(q, arr) {
    var btn = document.querySelector('.actionbar [data-act="fill-submit"]');
    if (!btn) return;
    btn.disabled = !fillAllFilled(q, arr);
  }

  function submitFill() {
    var q = currentQ();
    if (!q || !sess || ui.recite || sess.judged[q.id]) return;
    if (q.type !== 'fill') return;
    var sel = sess.selections[q.id] || [];
    if (!fillAllFilled(q, sel)) { showToast('请先填完所有空'); return; }
    answerCurrent(sel.slice());
  }

  function revealEssay() {
    var q = currentQ();
    if (!q || !sess || q.type !== 'essay' || sess.judged[q.id]) return;
    if (!sess.revealed) sess.revealed = {};
    sess.revealed[q.id] = true;
    render();
  }

  function selfAssessEssay(ok) {
    var q = currentQ();
    if (!q || !sess || q.type !== 'essay' || sess.judged[q.id]) return;
    var sel = sess.selections[q.id] || [''];
    answerCurrent(sel.slice(), !!ok);
  }

  function moveIndex(delta) {
    if (!sess) return;
    var next = sess.index + delta;
    if (next < 0 || next >= sess.ids.length) return;
    sess.index = next;
    saveLastSession();
    render(true);
  }

  function startFromSetup() {
    var sc = view.scope;
    var eff = filterPool(scopeQuestions(sc));
    if (!eff.length) {
      view.notice = '当前筛选下没有题目，请关闭筛选后重试。';
      render();
      return;
    }
    startPractice({ mode: sc && sc.kind ? sc.kind : 'chapter', title: scopeTitle(sc), questions: eff, order: ui.order, startIndex: 0 });
  }

  function removeFromList(btn) {
    var id = btn.getAttribute('data-id');
    var kind = btn.getAttribute('data-kind');
    var r = store.progress[id];
    if (!r) return;
    if (kind === 'wrong') {
      r.removed = true;
      r.removedAt = Date.now();
      persistProgress();
      queueSync();
    } else {
      writeFav(id, 0);
    }
    render();
    showToast(kind === 'wrong' ? '已移出错题本' : '已取消收藏');
  }

  function startFromList(btn) {
    var kind = btn.getAttribute('data-kind') === 'fav' ? 'fav' : 'wrong';
    var idx = parseInt(btn.getAttribute('data-idx'), 10);
    if (!isFinite(idx)) idx = 0;
    var items = kind === 'wrong' ? wrongQuestions() : favQuestions();
    if (!items.length) return;
    startPractice({
      mode: kind,
      title: kind === 'wrong' ? '错题本' : '收藏',
      questions: items,
      order: 'seq',
      startIndex: Math.min(idx, items.length - 1)
    });
  }

  /* ---------- 考试动作 ---------- */
  // 按题型分别做比例分层抽样：章节名额按该章在该题型中的题量占比分配，最大余数法补齐。
  function pickStratified(type, target, seed) {
    var pool = QUESTIONS.filter(function (q) { return q.type === type; });
    if (!pool.length || target <= 0) return [];
    var byChapter = {};
    pool.forEach(function (q) { (byChapter[q.chapter] = byChapter[q.chapter] || []).push(q); });
    var chapters = Object.keys(byChapter);
    var want = Math.min(target, pool.length);
    var total = pool.length;
    var quotas = chapters.map(function (ch) {
      return { ch: ch, size: byChapter[ch].length, quota: want * byChapter[ch].length / total, base: 0, rem: 0 };
    });
    var used = 0;
    quotas.forEach(function (x) {
      x.base = Math.floor(x.quota);
      x.rem = x.quota - x.base;
      used += x.base;
    });
    var need = want - used;
    quotas.slice().sort(function (a, b) { return b.rem - a.rem; }).forEach(function (x) {
      if (need > 0) { x.base += 1; need -= 1; }
    });
    var out = [];
    quotas.forEach(function (x, i) {
      var arr = seededShuffle(byChapter[x.ch], (seed + i * 2654435761) >>> 0);
      out = out.concat(arr.slice(0, Math.min(x.base, arr.length)));
    });
    if (out.length < want) {
      var taken = {};
      out.forEach(function (q) { taken[q.id] = 1; });
      var rest = seededShuffle(pool.filter(function (q) { return !taken[q.id]; }), (seed + 104729) >>> 0);
      out = out.concat(rest.slice(0, want - out.length));
    }
    return out;
  }

  function commitPaper() {
    if (!CUR) return null;
    var spec = paperSpec();
    if (paperCount(spec) <= 0) {
      showToast('至少要有一道题');
      return null;
    }
    ui.specDraft = spec;
    return spec;
  }

  function usePaperOnce() {
    if (!commitPaper()) return;
    ui.specOpen = false;
    startExam();
  }

  function savePaper() {
    var spec = commitPaper();
    if (!spec) return;
    CUR.examTemplate = spec;
    ui.specDraft = null;
    ui.specOpen = false;
    storePut(CUR).then(function () {
      render();
      showToast('卷面已保存到「' + CUR.name + '」');
    }).catch(function () {
      render();
      showToast('卷面已生效，但写入本机存储失败');
    });
  }

  function startExam() {
    var pending = CUR ? readExamSession(CUR.id) : null;
    if (pending) {
      if (Date.now() >= pending.endsAt) {
        exam = examFromSession(pending);
        submitExam(true);
        return;
      }
      showToast('请先继续或放弃未完成的考试');
      view = { name: 'exam-setup', notice: '' };
      render(true);
      return;
    }
    var minutes = (isFinite(ui.minutes) && ui.minutes >= 1 && ui.minutes <= 600) ? Math.floor(ui.minutes) : 60;
    var seed = (Date.now() ^ 0x85ebca6b) >>> 0;
    var entries = specEntries(paperSpec());
    var chosen = [];
    var maxScore = 0;
    entries.forEach(function (e, si) {
      maxScore += e.want * e.points;
      if (e.draw > 0) chosen = chosen.concat(pickStratified(e.type, e.draw, (seed + si * 7919) >>> 0));
    });
    if (!chosen.length) {
      view = { name: 'exam-setup', notice: '本题库还没有可抽取的题目，请先调整卷面或导入题目。' };
      render();
      return;
    }
    var now = Date.now();
    exam = {
      ids: chosen.map(function (q) { return q.id; }),
      spec: entries,
      maxScore: Math.round(maxScore * 100) / 100,
      index: 0,
      answers: {},
      showCard: false,
      totalSec: minutes * 60,
      startedAt: now,
      endsAt: now + minutes * 60000,
      timer: null,
      submitted: false,
      result: null
    };
    tickSaveCount = 0;
    saveExamSession();
    view = { name: 'exam' };
    render(true);
  }

  function examPick(btn) {
    if (!exam || exam.submitted) return;
    var q = examCurrent();
    if (!q) return;
    var key = btn.getAttribute('data-key');
    if (!key) return;
    var cur = exam.answers[q.id] || (exam.answers[q.id] = []);
    if (q.type === 'multi') {
      var at = cur.indexOf(key);
      if (at >= 0) cur.splice(at, 1); else cur.push(key);
      if (!cur.length) delete exam.answers[q.id];
    } else {
      exam.answers[q.id] = [key];
    }
    saveExamSession();
    render();
  }

  function submitExam(auto) {
    if (!exam || exam.submitted) return;
    exam.submitted = true;
    stopTimer();
    var entries = exam.spec || [];
    var typeScores = {};
    var maxScore = 0;
    entries.forEach(function (e) {
      typeScores[e.type] = { got: 0, max: Math.round(e.want * e.points * 100) / 100, correct: 0, count: 0 };
      maxScore += e.want * e.points;
    });
    var correct = 0, wrong = 0, unanswered = 0, sumGot = 0, essayPending = 0;
    var detail = [];
    exam.ids.forEach(function (id) {
      var q = QMAP[id];
      if (!q) return;
      var sel = (exam.answers[id] || []).slice();
      var entry = null;
      for (var i = 0; i < entries.length; i++) { if (entries[i].type === q.type) { entry = entries[i]; break; } }
      var pts = entry ? entry.points : 0;
      var ts = typeScores[q.type];
      if (!ts) ts = typeScores[q.type] = { got: 0, max: 0, correct: 0, count: 0 };
      ts.count += 1;
      if (q.type === 'essay') {
        essayPending += 1;
        detail.push({ id: id, selected: sel, ok: false, unanswered: false, essay: true, essayScored: false, selfScore: 0 });
        return;
      }
      var isUn = !hasAnyAnswer(q, sel);
      var ok = !isUn && sameAnswer(q, sel);
      if (!isUn) {
        var r = ensureRec(id);
        r.seen = true;
        if (!r.firstResult) { r.firstResult = ok ? 'correct' : 'wrong'; r.firstAt = Date.now(); }
        r.lastResult = ok ? 'correct' : 'wrong';
        r.lastAt = Date.now();
        if (ok) {
          r.correctCount += 1;
        } else {
          r.wrongCount += 1;
          r.wrongAt = Date.now();
          r.removed = false;
          r.removedAt = Date.now();
        }
      }
      if (isUn) unanswered++;
      else if (ok) { correct++; ts.got += pts; ts.correct += 1; sumGot += pts; }
      else wrong++;
      detail.push({ id: id, selected: sel, ok: ok, unanswered: isUn });
    });
    Object.keys(typeScores).forEach(function (k) {
      typeScores[k].got = Math.round(typeScores[k].got * 100) / 100;
      typeScores[k].max = Math.round(typeScores[k].max * 100) / 100;
    });
    persistProgress();
    var usedSec = Math.min(exam.totalSec, Math.round((Date.now() - exam.startedAt) / 1000));
    var score = Math.round(sumGot * 100) / 100;
    var maxScoreR = Math.round(maxScore * 100) / 100;
    var rate = exam.ids.length ? Math.round(correct * 100 / exam.ids.length) : 0;
    exam.maxScore = maxScoreR;
    exam.result = {
      total: exam.ids.length, correct: correct, wrong: wrong, unanswered: unanswered,
      score: score, maxScore: maxScoreR, rate: rate, usedSec: usedSec, auto: !!auto,
      detail: detail, typeScores: typeScores, essayPending: essayPending
    };
    var ts = Date.now();
    store.examHistory.unshift({
      ts: ts, total: exam.ids.length, correct: correct, wrong: wrong,
      unanswered: unanswered, score: score, maxScore: maxScoreR, rate: rate,
      typeScores: typeScores, usedSec: usedSec, essayPending: essayPending
    });
    if (store.examHistory.length > MAX_HISTORY) store.examHistory.length = MAX_HISTORY;
    persistExam();
    saveExamDetail(ts, { detail: detail, spec: entries, total: exam.ids.length, auto: !!auto });
    clearExamSession();
    queueSync();
    view = { name: 'exam-result' };
    render(true);
  }

  function selfScoreExamEssay(qid, full) {
    if (!exam || !exam.result || !exam.submitted) return;
    var r = exam.result;
    var d = null;
    for (var i = 0; i < r.detail.length; i++) {
      if (r.detail[i].id === qid && r.detail[i].essay) { d = r.detail[i]; break; }
    }
    if (!d || d.essayScored) return;
    var q = QMAP[qid];
    if (!q) return;
    var pts = 0;
    (exam.spec || []).forEach(function (e) { if (e.type === 'essay') pts = e.points; });
    var now = Date.now();
    d.essayScored = true;
    d.ok = !!full;
    d.selfScore = full ? pts : 0;
    r.score = Math.round((r.score + d.selfScore) * 100) / 100;
    if (full) r.correct += 1; else r.wrong += 1;
    r.rate = r.total ? Math.round(r.correct * 100 / r.total) : 0;
    r.essayPending = essayPendingCount(r.detail);
    var ts = r.typeScores.essay;
    if (ts) {
      ts.got = Math.round((ts.got + d.selfScore) * 100) / 100;
      if (full) ts.correct += 1;
    }
    var rec = ensureRec(qid);
    rec.seen = true;
    if (!rec.firstResult) { rec.firstResult = full ? 'correct' : 'wrong'; rec.firstAt = now; }
    rec.lastResult = full ? 'correct' : 'wrong';
    rec.lastAt = now;
    if (full) rec.correctCount += 1;
    else {
      rec.wrongCount += 1;
      rec.wrongAt = now;
      rec.removed = false;
      rec.removedAt = now;
    }
    persistProgress();
    var hist = store.examHistory[0];
    if (hist) {
      hist.score = r.score;
      hist.correct = r.correct;
      hist.wrong = r.wrong;
      hist.rate = r.rate;
      hist.typeScores = r.typeScores;
      hist.essayPending = essayPendingCount(r.detail);
      persistExam();
      if (hist.ts != null) saveExamDetail(hist.ts, { detail: r.detail, spec: exam.spec || [], total: r.total, auto: r.auto });
    }
    queueSync();
    render();
    showToast(full ? '已记为答对，加 ' + fmtPts(d.selfScore) + ' 分' : '已记为答错');
  }

  function essayPendingCount(detail) {
    var n = 0;
    (detail || []).forEach(function (d) { if (d && d.essay && !d.essayScored) n += 1; });
    return n;
  }

  function essayReviewLine(q, d) {
    if (q.type !== 'essay') return '正确答案：' + answerText(q, q.answer) + ' · 你的答案：' + answerText(q, d.selected);
    if (d.essayScored) return '自评：' + (d.ok ? '答对' : '答错') + '，' + fmtPts(d.selfScore || 0) + ' 分';
    return '主观题：先看参考答案，再点下面“我答对了/我答错了”。';
  }

  function tick() {
    if (!exam || exam.submitted) { stopTimer(); return; }
    var left = Math.max(0, Math.round((exam.endsAt - Date.now()) / 1000));
    var t = document.getElementById('exam-timer');
    if (t) {
      t.textContent = fmtClock(left);
      t.classList.toggle('warn', left <= 300);
    }
    if (left <= 0) {
      stopTimer();
      submitExam(true);
      return;
    }
    tickSaveCount += 1;
    if (tickSaveCount >= 5) {
      tickSaveCount = 0;
      saveExamSession();
    }
  }

  function startTimer() {
    if (!exam || exam.timer || exam.submitted) return;
    tickSaveCount = 0;
    exam.timer = window.setInterval(tick, 1000);
  }

  function stopTimer() {
    if (exam && exam.timer) {
      window.clearInterval(exam.timer);
      exam.timer = null;
    }
  }

  /* ---------- 题库动作 ---------- */
  function switchBank(id) {
    if (!id) return;
    ui.bankMenu = false;
    ui.renameId = null;
    ui.deleteId = null;
    activateBank(id);
    view = { name: 'home' };
    render(true);
    if (CUR) showToast('已切到「' + CUR.name + '」');
  }

  function deleteBank(id) {
    var b = findBank(id);
    if (!b) return;
    if (b.builtin) { showToast('内置题库不可删除'); return; }
    if (exam && CUR && CUR.id === id) exam = null;
    storeRemove(id).then(function () {
      BANKS = BANKS.filter(function (x) { return x.id !== id; });
      rmLS(kProgress(id));
      rmLS(kExam(id));
      rmLS(kExamDetail(id));
      rmLS(kLast(id));
      rmLS(kExamSession(id));
      ui.deleteId = null;
      if (CUR && CUR.id === id) activateBank(BANKS.length ? BANKS[0].id : null);
      view = { name: 'banks' };
      render(true);
      showToast('已删除「' + b.name + '」');
    }).catch(function (err) {
      showToast('删除失败：' + (err && err.message ? err.message : '存储不可用'));
    });
  }

  function saveImportedBank() {
    var imp = view.imp;
    var p = imp ? imp.parsed : null;
    if (!p || !p.kept || !p.kept.length) {
      showToast('没有可入库的题');
      return;
    }
    if (!imp.spec) imp.spec = allSpecForQuestions(p.kept);
    var name = String(imp.name || '').trim() || '未命名题库';
    var questions = p.kept.map(function (q) {
      return {
        id: q.id,
        type: q.type,
        chapter: q.chapter,
        difficulty: q.difficulty || '',
        stem: q.stem,
        options: q.options,
        answer: q.answer,
        analysis: q.analysis
      };
    });
    var bank = {
      id: 'b-' + Date.now(),
      name: name,
      builtin: false,
      createdAt: Date.now(),
      examTemplate: normalizeSpec(imp.spec),
      chapters: p.chapters.slice(),
      questions: questions,
      seedSig: ''
    };
    var size = 0;
    try { size = JSON.stringify(bank).length; } catch (e) { size = 0; }
    if (S.mode !== 'idb' && size > LS_LIMIT) {
      showToast('题库约 ' + Math.round(size / 1024) + ' KB，超出本机存储上限，请先减少题量');
      return;
    }
    storePut(bank).then(function () {
      if (findBankIndex(bank.id) < 0) BANKS.push(bank);
      ui.renameId = null;
      ui.deleteId = null;
      activateBank(bank.id);
      view = { name: 'home' };
      render(true);
      showToast('已导入「' + name + '」' + questions.length + ' 题');
    }).catch(function (err) {
      showToast('导入失败：' + (err && err.message ? err.message : '存储不可用'));
    });
  }

  /* ---------- 跨设备同步（GitHub Gist） ---------- */
  function loadSyncCfg() {
    var raw = readLS(LS_SYNC, null);
    var cfg = (raw && typeof raw === 'object') ? raw : {};
    return {
      token: typeof cfg.token === 'string' ? cfg.token : '',
      gistId: typeof cfg.gistId === 'string' ? cfg.gistId : '',
      lastSyncAt: typeof cfg.lastSyncAt === 'number' ? cfg.lastSyncAt : 0,
      lastError: typeof cfg.lastError === 'string' ? cfg.lastError : ''
    };
  }

  function saveSyncCfg(cfg) {
    SYNC.cfg = {
      token: cfg.token || '',
      gistId: cfg.gistId || '',
      lastSyncAt: cfg.lastSyncAt || 0,
      lastError: cfg.lastError || ''
    };
    writeLS(LS_SYNC, SYNC.cfg);
  }

  function syncCfg() {
    if (!SYNC.cfg) SYNC.cfg = loadSyncCfg();
    return SYNC.cfg;
  }

  function shortToken(t) {
    var s = String(t || '');
    if (!s) return '';
    if (s.length <= 8) return '****';
    return s.slice(0, 4) + '****' + s.slice(-4);
  }

  function shortGist(id) {
    var s = String(id || '');
    if (!s) return '未创建';
    if (s.length <= 6) return '****' + s;
    return '****' + s.slice(-6);
  }

  function syncError(code, status) {
    var msg;
    if (code === 'file') msg = '同步需要在 http/https 下使用';
    else if (code === 'auth') msg = 'token 无效或已过期';
    else if (code === 'forbidden') msg = '权限不足，确认 token 勾了 gist 权限';
    else if (code === 'missing') msg = '远端同步文件不存在，稍后重试';
    else if (code === 'http') msg = '同步失败，接口返回 HTTP ' + status;
    else msg = '网络不可用，本地记录不受影响，稍后自动重试';
    var err = new Error(msg);
    err.syncMsg = msg;
    err.syncCode = code;
    return err;
  }

  function ghUrl(path) {
    return /^https?:\/\//.test(path) ? path : (SYNC_API + path);
  }

  function ghHeaders() {
    return { Authorization: 'Bearer ' + syncCfg().token, Accept: 'application/vnd.github+json' };
  }

  function ghGuard(err) {
    if (err && err.syncMsg) throw err;
    throw syncError('network');
  }

  function ghJson(path, opts) {
    if (window.location.protocol === 'file:') return Promise.reject(syncError('file'));
    opts = opts || {};
    var head = ghHeaders();
    var init = { method: opts.method || 'GET', headers: head, cache: 'no-store' };
    if (opts.body != null) {
      head['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return window.fetch(ghUrl(path), init).then(function (res) {
      if (res.status === 401) throw syncError('auth');
      if (res.status === 403) throw syncError('forbidden');
      if (res.status === 404) throw syncError('missing');
      if (!res.ok) throw syncError('http', res.status);
      return res.json();
    }).catch(ghGuard);
  }

  function ghText(url) {
    if (window.location.protocol === 'file:') return Promise.reject(syncError('file'));
    return window.fetch(url, { method: 'GET', headers: ghHeaders(), cache: 'no-store' }).then(function (res) {
      if (res.status === 401) throw syncError('auth');
      if (res.status === 403) throw syncError('forbidden');
      if (!res.ok) throw syncError('http', res.status);
      return res.text();
    }).catch(ghGuard);
  }

  function emptyPayload() { return { v: 1, updatedAt: Date.now(), banks: {} }; }

  // examDetail 规范化：非对象按 {}；单条须为对象且 detail 为数组，缺字段的条目跳过。
  function normalizeExamDetail(v) {
    var out = {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
    Object.keys(v).forEach(function (ts) {
      var e = v[ts];
      if (!e || typeof e !== 'object' || Array.isArray(e) || !Array.isArray(e.detail)) return;
      out[String(ts)] = {
        detail: e.detail,
        spec: Array.isArray(e.spec) ? e.spec : [],
        total: typeof e.total === 'number' ? e.total : e.detail.length,
        auto: !!e.auto
      };
    });
    return out;
  }

  // 只保留 examHistory 里仍存在的 ts，并按 ts 从新到旧取前 MAX_SYNC_DETAIL 场。
  function trimExamDetail(v, history) {
    var src = (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    var keep = {};
    (Array.isArray(history) ? history : []).forEach(function (e) {
      if (e && e.ts != null) keep[String(e.ts)] = true;
    });
    var keys = Object.keys(src).filter(function (k) { return keep[k]; });
    keys.sort(function (a, b) { return (Number(b) || 0) - (Number(a) || 0); });
    var out = {};
    keys.slice(0, MAX_SYNC_DETAIL).forEach(function (k) { out[k] = src[k]; });
    return out;
  }

  function payloadBytes(p) {
    try { return new TextEncoder().encode(JSON.stringify(p)).length; }
    catch (e) { return JSON.stringify(p).length; }
  }

  // 体积保护：payload 超过 300KB 时从最旧一场详情开始丢，直到达标或详情丢空。
  function trimExamDetailBySize(p) {
    while (payloadBytes(p) > SYNC_PAYLOAD_LIMIT) {
      var bankId = null, oldest = null, oldestNum = Infinity;
      Object.keys(p.banks).forEach(function (id) {
        var ed = p.banks[id] && p.banks[id].examDetail;
        if (!ed) return;
        Object.keys(ed).forEach(function (ts) {
          var n = Number(ts);
          if (!isFinite(n)) n = 0;
          if (n < oldestNum) { oldestNum = n; oldest = ts; bankId = id; }
        });
      });
      if (bankId == null) break;
      delete p.banks[bankId].examDetail[oldest];
    }
    return p;
  }

  function normalizePayload(v) {
    var p = (v && typeof v === 'object') ? v : {};
    var banks = (p.banks && typeof p.banks === 'object' && !Array.isArray(p.banks)) ? p.banks : {};
    var out = { v: 1, updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : 0, banks: {} };
    Object.keys(banks).forEach(function (id) {
      var b = banks[id] || {};
      out.banks[id] = {
        progress: normalizeProgress(b.progress),
        examHistory: Array.isArray(b.examHistory) ? b.examHistory : [],
        lastSession: (b.lastSession && typeof b.lastSession === 'object') ? b.lastSession : null,
        examDetail: normalizeExamDetail(b.examDetail)
      };
    });
    return out;
  }

  function parsePayloadText(text) {
    if (!text) return emptyPayload();
    try {
      return normalizePayload(JSON.parse(text));
    } catch (e) {
      return emptyPayload();
    }
  }

  function localPayload() {
    var banks = {};
    BANKS.forEach(function (b) {
      if (!b || !b.id) return;
      var live = !!(CUR && b.id === CUR.id);
      var hist = live ? store.examHistory : readLS(kExam(b.id), []);
      var last = live ? store.last : readLS(kLast(b.id), null);
      var history = Array.isArray(hist) ? hist : [];
      banks[b.id] = {
        progress: live ? store.progress : normalizeProgress(readLS(kProgress(b.id), {})),
        examHistory: history,
        lastSession: (last && typeof last === 'object') ? last : null,
        examDetail: trimExamDetail(readLS(kExamDetail(b.id), {}), history)
      };
    });
    return trimExamDetailBySize({ v: 1, updatedAt: Date.now(), banks: banks });
  }

  function recAt(r) { return (r && typeof r.lastAt === 'number') ? r.lastAt : 0; }

  // 单题记录的收藏事件：时间取 max(favAt, unfavAt)，两者都为 0 即该侧没有收藏相关事件。
  // unfavAt 为 0 不算取消事件（旧数据无法判定取消时间），避免幽灵取消。
  function favEvent(r) {
    var fv = (r && r.favAt) || 0;
    var un = (r && r.unfavAt) || 0;
    var at = fv > un ? fv : un;
    if (!at) return { has: false, at: 0, on: !!(r && r.favorite) };
    return { has: true, at: at, on: fv > un };
  }

  // 错题本移出事件：时间取 removedAt；无 removedAt 但 removed=true 的旧记录用 lastAt 作时间代理。
  function removedEvent(r) {
    var at = (r && r.removedAt) || 0;
    if (!at && r && r.removed) at = r.lastAt || 0;
    if (!at) return { has: false, at: 0, on: !!(r && r.removed) };
    return { has: true, at: at, on: !!(r && r.removed) };
  }

  // 合并单题记录：lastAt 较新者整条胜出；相同时 favorite 优先，其次 wrongCount 大者。
  // 收藏按 favAt/unfavAt 的事件时间取胜，并列以取消为准；开着时 favLevel 取 favAt 更大一侧的等级（并列取大），关着时为 0；
  // 移出按 removedAt 的事件时间取胜，并列以移出为准；两个字段互不影响。
  function mergeRecord(a, b) {
    if (!a) return b;
    if (!b) return a;
    var ta = recAt(a), tb = recAt(b);
    var base;
    if (ta !== tb) {
      base = ta > tb ? a : b;
    } else if (!!a.favorite !== !!b.favorite) {
      base = a.favorite ? a : b;
    } else {
      base = (a.wrongCount || 0) >= (b.wrongCount || 0) ? a : b;
    }
    var out = {};
    Object.keys(base).forEach(function (k) { out[k] = base[k]; });
    var ea = favEvent(a), eb = favEvent(b);
    if (!ea.has && !eb.has) out.favorite = !!base.favorite;
    else if (!eb.has) out.favorite = ea.on;
    else if (!ea.has) out.favorite = eb.on;
    else if (ea.at !== eb.at) out.favorite = ea.at > eb.at ? ea.on : eb.on;
    else out.favorite = ea.on && eb.on;
    var favLa = favLevelOf(a), favLb = favLevelOf(b);
    var favAtA = (a && a.favAt) || 0, favAtB = (b && b.favAt) || 0;
    var favLvl = favAtA !== favAtB ? (favAtA > favAtB ? favLa : favLb) : (favLa >= favLb ? favLa : favLb);
    out.favLevel = out.favorite ? Math.max(1, favLvl) : 0;
    out.favAt = Math.max((a && a.favAt) || 0, (b && b.favAt) || 0);
    out.unfavAt = Math.max((a && a.unfavAt) || 0, (b && b.unfavAt) || 0);
    var ra = removedEvent(a), rb = removedEvent(b);
    if (!ra.has && !rb.has) out.removed = !!base.removed;
    else if (!rb.has) out.removed = ra.on;
    else if (!ra.has) out.removed = rb.on;
    else if (ra.at !== rb.at) out.removed = ra.at > rb.at ? ra.on : rb.on;
    else out.removed = ra.on || rb.on;
    out.removedAt = Math.max((a && a.removedAt) || 0, (b && b.removedAt) || 0);
    // 最近一次答错时间：两侧取较大值，一方没有时取有的那方。
    out.wrongAt = Math.max((a && a.wrongAt) || 0, (b && b.wrongAt) || 0);
    var fa = a && a.firstResult, fb = b && b.firstResult;
    if (fa && fb) {
      var tfa = (a && a.firstAt) || Infinity, tfb = (b && b.firstAt) || Infinity;
      if (tfa === tfb) { out.firstResult = fa; out.firstAt = (a && a.firstAt) || (b && b.firstAt) || 0; }
      else if (tfa < tfb) { out.firstResult = fa; out.firstAt = (a && a.firstAt) || 0; }
      else { out.firstResult = fb; out.firstAt = (b && b.firstAt) || 0; }
    } else if (fa) { out.firstResult = fa; out.firstAt = (a && a.firstAt) || 0; }
    else if (fb) { out.firstResult = fb; out.firstAt = (b && b.firstAt) || 0; }
    return out;
  }

  // 考试历史：按 ts 去重、升序，最多保留最近 MAX_HISTORY 条。
  function mergeExamHistory(a, b) {
    var seen = {};
    var out = [];
    (Array.isArray(a) ? a : []).concat(Array.isArray(b) ? b : []).forEach(function (e) {
      if (!e || typeof e.ts !== 'number' || seen[e.ts]) return;
      seen[e.ts] = true;
      out.push(e);
    });
    out.sort(function (x, y) { return x.ts - y.ts; });
    return out.length > MAX_HISTORY ? out.slice(out.length - MAX_HISTORY) : out;
  }

  function mergeLastSession(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var ta = typeof a.ts === 'number' ? a.ts : 0;
    var tb = typeof b.ts === 'number' ? b.ts : 0;
    return tb > ta ? b : a;
  }

  // 同 ts 取 detail 更长的一份（并列取本地）；一方没有 detail 时取有 detail 的一份。
  function mergeExamDetail(a, b, history) {
    var A = (a && typeof a === 'object' && !Array.isArray(a)) ? a : {};
    var B = (b && typeof b === 'object' && !Array.isArray(b)) ? b : {};
    var keys = [];
    Object.keys(A).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    Object.keys(B).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
    var out = {};
    keys.forEach(function (ts) {
      var ea = A[ts], eb = B[ts];
      if (!ea) { out[ts] = eb; return; }
      if (!eb) { out[ts] = ea; return; }
      var da = Array.isArray(ea.detail) ? ea.detail : null;
      var db = Array.isArray(eb.detail) ? eb.detail : null;
      var pick;
      if (da && !db) pick = ea;
      else if (!da && db) pick = eb;
      else if (!da && !db) pick = ea;
      else pick = (db.length > da.length) ? eb : ea;
      out[ts] = pick;
    });
    return trimExamDetail(out, history);
  }

  // 本地 vs 远端双向合并：先内存合并，调用方再写回本地与远端。
  function mergePayload(local, remote) {
    var L = normalizePayload(local);
    var R = normalizePayload(remote);
    var ids = [];
    Object.keys(L.banks).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    Object.keys(R.banks).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); });
    var out = { v: 1, updatedAt: Date.now(), banks: {} };
    ids.forEach(function (id) {
      var lb = L.banks[id] || { progress: {}, examHistory: [], lastSession: null };
      var rb = R.banks[id] || { progress: {}, examHistory: [], lastSession: null };
      var progress = {};
      var keys = Object.keys(lb.progress);
      Object.keys(rb.progress).forEach(function (k) { if (keys.indexOf(k) < 0) keys.push(k); });
      keys.forEach(function (k) { progress[k] = mergeRecord(lb.progress[k], rb.progress[k]); });
      out.banks[id] = {
        progress: progress,
        examHistory: mergeExamHistory(lb.examHistory, rb.examHistory),
        lastSession: mergeLastSession(lb.lastSession, rb.lastSession)
      };
      out.banks[id].examDetail = mergeExamDetail(lb.examDetail, rb.examDetail, out.banks[id].examHistory);
    });
    return trimExamDetailBySize(out);
  }

  function applyPayload(payload) {
    var p = normalizePayload(payload);
    Object.keys(p.banks).forEach(function (id) {
      var b = p.banks[id];
      writeLS(kProgress(id), b.progress);
      writeLS(kExam(id), b.examHistory.slice(0, MAX_HISTORY));
      if (b.lastSession) writeLS(kLast(id), b.lastSession);
      else rmLS(kLast(id));
      if (b.examDetail && Object.keys(b.examDetail).length) writeLS(kExamDetail(id), b.examDetail);
      else rmLS(kExamDetail(id));
    });
    if (!CUR) return;
    store.progress = normalizeProgress(readLS(kProgress(CUR.id), {}));
    var hist = readLS(kExam(CUR.id), []);
    store.examHistory = Array.isArray(hist) ? hist.slice(0, MAX_HISTORY) : [];
    var last = readLS(kLast(CUR.id), null);
    store.last = (last && typeof last === 'object' && Array.isArray(last.ids)) ? last : null;
  }

  function refreshAfterSync() {
    if (view.name === 'sync') { render(); return; }
    if (view.name === 'practice' || view.name === 'exam') { syncChrome(); return; }
    render();
  }

  function findGistId() {
    return ghJson('/gists?per_page=100').then(function (list) {
      var arr = Array.isArray(list) ? list : [];
      for (var i = 0; i < arr.length; i++) {
        var g = arr[i] || {};
        var files = g.files || {};
        if (g.description === SYNC_DESC || Object.prototype.hasOwnProperty.call(files, SYNC_FILE)) {
          return typeof g.id === 'string' ? g.id : '';
        }
      }
      return '';
    });
  }

  function createGist() {
    var body = { description: SYNC_DESC, public: false, files: {} };
    body.files[SYNC_FILE] = { content: JSON.stringify(emptyPayload()) };
    return ghJson('/gists', { method: 'POST', body: body }).then(function (g) {
      return (g && typeof g.id === 'string') ? g.id : '';
    });
  }

  function ensureGist() {
    var cfg = syncCfg();
    if (cfg.gistId) return Promise.resolve(cfg.gistId);
    return findGistId().then(function (id) {
      return id || createGist();
    }).then(function (id) {
      if (!id) throw syncError('missing');
      var cur = syncCfg();
      cur.gistId = id;
      saveSyncCfg(cur);
      return id;
    });
  }

  function pullRemote() {
    return ensureGist().then(function (id) {
      return ghJson('/gists/' + encodeURIComponent(id));
    }).then(function (g) {
      var files = (g && g.files) || {};
      var f = files[SYNC_FILE];
      if (!f) return emptyPayload();
      if (f.truncated && f.raw_url) return ghText(f.raw_url).then(parsePayloadText);
      return parsePayloadText(f.content);
    });
  }

  function pushRemote(payload) {
    var body = { files: {} };
    body.files[SYNC_FILE] = { content: JSON.stringify(payload) };
    return ensureGist().then(function (id) {
      return ghJson('/gists/' + encodeURIComponent(id), { method: 'PATCH', body: body });
    });
  }

  function syncStatusText() {
    var cfg = syncCfg();
    if (SYNC.phase === 'syncing') return '同步中…';
    if (SYNC.phase === 'error') return '失败：' + (SYNC.message || cfg.lastError || '未知原因');
    if (SYNC.phase === 'ok') return '同步成功 · ' + formatWhen(cfg.lastSyncAt);
    if (cfg.lastError) return '上次失败：' + cfg.lastError;
    return cfg.lastSyncAt ? ('上次同步 ' + formatWhen(cfg.lastSyncAt)) : '尚未同步';
  }

  function syncFail(err) {
    var msg = (err && err.syncMsg) ? err.syncMsg : '网络不可用，本地记录不受影响，稍后自动重试';
    var cfg = syncCfg();
    cfg.lastError = msg;
    saveSyncCfg(cfg);
    SYNC.phase = 'error';
    SYNC.message = msg;
    if (view.name === 'sync') render();
    return msg;
  }

  // 拉取 → 合并 → 写回本地 → （本地有变化或强制时）推送。串行执行，避免自相覆盖。
  function syncNow(opts) {
    opts = opts || {};
    if (!syncCfg().token) return Promise.resolve(false);
    if (SYNC.busy) { SYNC.dirty = true; return Promise.resolve(false); }
    SYNC.busy = true;
    SYNC.phase = 'syncing';
    SYNC.message = '';
    if (view.name === 'sync') render();
    var remote = null;
    var merged = null;
    return pullRemote().then(function (payload) {
      remote = normalizePayload(payload);
      merged = mergePayload(localPayload(), remote);
      var changed = JSON.stringify(merged.banks) !== JSON.stringify(remote.banks);
      applyPayload(merged);
      refreshAfterSync();
      if (!changed && !opts.forcePush) return null;
      return pushRemote(merged);
    }).then(function () {
      var cfg = syncCfg();
      cfg.lastSyncAt = Date.now();
      cfg.lastError = '';
      saveSyncCfg(cfg);
      SYNC.phase = 'ok';
      SYNC.message = '';
      SYNC.dirty = false;
      if (view.name === 'sync') render();
      if (!opts.quiet) showToast('同步完成');
      return true;
    }).catch(function (err) {
      var msg = syncFail(err);
      if (!opts.quiet) showToast('同步失败：' + msg);
      return false;
    }).then(function (res) {
      SYNC.busy = false;
      if (view.name === 'sync') render();
      return res;
    });
  }

  // 产生新记录后：防抖 SYNC_DEBOUNCE 毫秒推送一次。
  function queueSync() {
    if (!syncCfg().token) return;
    SYNC.dirty = true;
    if (SYNC.timer) window.clearTimeout(SYNC.timer);
    SYNC.timer = window.setTimeout(function () {
      SYNC.timer = null;
      syncNow({ forcePush: true, quiet: true });
    }, SYNC_DEBOUNCE);
  }

  // 立即推送（手动按钮 / 页面隐藏）。
  function flushSync(quiet) {
    if (SYNC.timer) {
      window.clearTimeout(SYNC.timer);
      SYNC.timer = null;
    }
    if (!syncCfg().token) return Promise.resolve(false);
    return syncNow({ forcePush: true, quiet: !!quiet });
  }

  function connectSync(rawToken) {
    var token = String(rawToken == null ? '' : rawToken).trim();
    if (!token) { showToast('请先粘贴 GitHub token'); return; }
    if (token.length < 20) { showToast('token 长度不对，请复制完整令牌'); return; }
    saveSyncCfg({ token: token, gistId: '', lastSyncAt: 0, lastError: '' });
    SYNC.phase = 'syncing';
    SYNC.message = '';
    render();
    ensureGist().then(function () {
      return syncNow({ forcePush: true, quiet: true });
    }).then(function (ok) {
      if (ok) {
        SYNC.phase = 'ok';
        showToast('已连接并完成首次同步');
      } else if (SYNC.phase === 'error') {
        showToast('同步失败：' + SYNC.message);
      }
      if (view.name === 'sync') render();
    }).catch(function (err) {
      var msg = syncFail(err);
      showToast('同步失败：' + msg);
    });
  }

  function disconnectSync() {
    if (SYNC.timer) {
      window.clearTimeout(SYNC.timer);
      SYNC.timer = null;
    }
    saveSyncCfg({ token: '', gistId: '', lastSyncAt: 0, lastError: '' });
    SYNC.phase = 'idle';
    SYNC.message = '';
    SYNC.dirty = false;
    SYNC.busy = false;
    render(true);
    showToast('已断开同步，本机进度保留');
  }

  function syncRow(label, value) {
    return h('div', { class: 'sync-row' }, [
      h('span', { class: 'sync-row-k', text: label }),
      h('span', { class: 'sync-row-v', text: value })
    ]);
  }

  function buildSyncSetup() {
    var input = h('input', {
      class: 'text-input sync-token-input',
      attrs: {
        id: 'syncTokenInput',
        type: 'password',
        placeholder: 'ghp_... 或 github_pat_...',
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-label': 'GitHub 个人访问令牌'
      }
    });
    return h('section', { class: 'card setup-card sync-card' }, [
      h('p', { class: 'kicker', text: '我的' }),
      h('h2', { class: 'setup-title', text: '同步设置' }),
      h('p', { class: 'setup-sub', text: '填一个 GitHub token，做题进度、错题本、收藏和考试记录会在你自己的几台设备间自动合并。不填 token 时一切照旧，只存本机。' }),
      h('div', { class: 'sync-form' }, [
        h('label', { class: 'sync-label', attrs: { for: 'syncTokenInput' }, text: 'GitHub 个人访问令牌（Personal access token）' }),
        input,
        h('div', { class: 'sync-actions' }, [
          h('button', { class: 'btn btn-primary btn-sm', dataset: { act: 'sync-connect' }, attrs: { type: 'button' }, text: '连接' })
        ])
      ]),
      h('ul', { class: 'sync-tips' }, [
        h('li', { text: '只需要 gist 权限：fine-grained token 勾「Gists: Read and write」，经典 token 勾「gist」。' }),
        h('li', { text: 'token 只存本机浏览器 localStorage，只作为 Bearer 头发给 api.github.com，不会写进同步内容，也不会出现在任何报错里。' }),
        h('li', { text: '同步走你自己的私有 gist（文件 mayuan-quiz-sync.json），不经过第三方服务器。' }),
        h('li', { text: '自建题库的题目本体不同步（体积大），只同步进度、错题、收藏与考试记录。' })
      ]),
      h('p', { class: 'sync-note', text: '用 file:// 直接打开时浏览器会拦截跨域请求，同步需要在 http/https 下使用；本地答题不受影响。' })
    ]);
  }

  function buildSyncConnected() {
    var cfg = syncCfg();
    var busy = SYNC.busy;
    return [
      h('section', { class: 'card setup-card sync-card' }, [
        h('p', { class: 'kicker', text: '我的' }),
        h('h2', { class: 'setup-title', text: '同步设置' }),
        h('p', { class: 'setup-sub', text: '已连接 · gist ' + shortGist(cfg.gistId) }),
        h('div', { class: 'sync-rows' }, [
          syncRow('远端文件', SYNC_FILE + ' · ' + shortGist(cfg.gistId)),
          syncRow('本机令牌', shortToken(cfg.token)),
          syncRow('上次同步', cfg.lastSyncAt ? formatWhen(cfg.lastSyncAt) : '尚未同步'),
          syncRow('当前状态', syncStatusText())
        ]),
        h('div', { class: 'sync-actions' }, [
          h('button', { class: 'btn btn-sm', dataset: { act: 'sync-now' }, attrs: { type: 'button', disabled: busy ? true : null }, text: busy ? '同步中…' : '立即同步' }),
          h('button', { class: 'btn btn-sm btn-danger', dataset: { act: 'sync-disconnect' }, attrs: { type: 'button' }, text: '断开连接' })
        ])
      ]),
      h('p', { class: 'sync-note', text: '断开只清除本机的 token 和 gist 记录，本机做题进度不会删除，远端 gist 里的数据也保留。' }),
      h('p', { class: 'sync-note', text: '每次作答、收藏、交卷、移出错题本后会在 8 秒内自动推送；页面切到后台时立即推送一次；推送前先拉取合并，避免覆盖另一台设备刚写的内容。' })
    ];
  }

  function buildSync() {
    return syncCfg().token ? buildSyncConnected() : [buildSyncSetup()];
  }

  /* ---------- 交互 ---------- */
  function leaveExamView() {
    if (exam && !exam.submitted && CUR) saveExamSession();
    stopTimer();
    if (exam && exam.submitted) exam = null;
  }

  function enterExamArea() {
    if (exam && !exam.submitted && CUR) {
      saveExamSession();
      stopTimer();
    }
    if (exam && exam.submitted) exam = null;
    ui.specOpen = false;
    ui.specDraft = null;
    var s = CUR ? readExamSession(CUR.id) : null;
    exam = null;
    if (s) {
      if (Date.now() >= s.endsAt) {
        exam = examFromSession(s);
        submitExam(true);
        return;
      }
    }
    view = { name: 'exam-setup', notice: '' };
    render(true);
  }

  function goHome() {
    leaveExamView();
    ui.pcard = false;
    sess = null;
    view = { name: 'home' };
    render(true);
  }

  function openSetup(scope) {
    ui.pcard = false;
    view = { name: 'setup', scope: scope, undone: false, wrongOnly: false, notice: '' };
    render(true);
  }

  function goNav(key) {
    leaveExamView();
    ui.bankMenu = false;
    ui.pcard = false;
    if (key === 'me') {
      view = { name: 'me' };
      render(true);
      return;
    }
    if (key === 'banks') {
      ui.renameId = null;
      ui.deleteId = null;
      view = { name: 'banks' };
      render(true);
      return;
    }
    if (key === 'chapter' || key === 'type') {
      sess = null;
      view = { name: 'home' };
      render(true);
      var el = document.getElementById(key === 'chapter' ? 'sec-chapters' : 'sec-types');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
      return;
    }
    if (key === 'exam') {
      enterExamArea();
      return;
    }
    if (key === 'wrong' || key === 'fav') {
      view = { name: 'list', kind: key };
      render(true);
      return;
    }
    if (key === 'settings') {
      view = { name: 'settings' };
      render(true);
      return;
    }
    if (key === 'sync') {
      view = { name: 'sync' };
      render(true);
    }
  }

  function goImport() {
    leaveExamView();
    ui.bankMenu = false;
    ui.renameId = null;
    ui.deleteId = null;
    view = { name: 'import', imp: newImportState() };
    render(true);
  }

  function handleAct(btn) {
    var act = btn.getAttribute('data-act');

    if (act === 'home') { goHome(); return; }
    if (act === 'continue') { continueLast(); return; }
    if (act === 'start-first') {
      var first = chapterList()[0];
      if (first) openSetup({ kind: 'chapter', chapter: first });
      return;
    }
    if (act === 'open-setup') {
      var sc = btn.getAttribute('data-kind') === 'chapter'
        ? { kind: 'chapter', chapter: btn.getAttribute('data-chapter') || '' }
        : { kind: 'type', type: btn.getAttribute('data-type') || 'single' };
      openSetup(sc);
      return;
    }
    if (act === 'toggle-filter') {
      if (btn.getAttribute('data-flag') === 'undone') view.undone = !view.undone;
      else view.wrongOnly = !view.wrongOnly;
      view.notice = '';
      render();
      return;
    }
    if (act === 'set-order') {
      ui.order = btn.getAttribute('data-order') === 'random' ? 'random' : 'seq';
      render();
      return;
    }
    if (act === 'start-practice') { startFromSetup(); return; }
    if (act === 'toggle-fav') { toggleFav(btn.getAttribute('data-id')); return; }
    if (act === 'pick') { pickOption(btn); return; }
    if (act === 'judge') { judgeFromButton(btn); return; }
    if (act === 'confirm-multi') { confirmMulti(); return; }
    if (act === 'fill-submit') { submitFill(); return; }
    if (act === 'essay-reveal') { revealEssay(); return; }
    if (act === 'essay-self') { selfAssessEssay(btn.getAttribute('data-ok') === '1'); return; }
    if (act === 'practice-mode') {
      var reciteOn = btn.getAttribute('data-mode') === 'recite';
      if (!!ui.recite !== reciteOn) {
        ui.recite = reciteOn;
        cancelAutoNext();
        render();
      }
      return;
    }
    if (act === 'recite-hide-wrong') {
      SETTINGS.hideWrong = !SETTINGS.hideWrong;
      saveSettings();
      render();
      return;
    }
    if (act === 'pcard-open') {
      ui.pcard = true;
      render();
      var curEl = document.querySelector('.pc-cell.cur');
      if (curEl && curEl.scrollIntoView) curEl.scrollIntoView({ block: 'center' });
      return;
    }
    if (act === 'pcard-close') { ui.pcard = false; render(); return; }
    if (act === 'pcard-jump') {
      var pj = parseInt(btn.getAttribute('data-idx'), 10);
      if (sess && isFinite(pj)) {
        sess.index = Math.max(0, Math.min(sess.ids.length - 1, pj));
        ui.pcard = false;
        saveLastSession();
        render(true);
      }
      return;
    }
    if (act === 'prev') { moveIndex(-1); return; }
    if (act === 'next') { moveIndex(1); return; }
    if (act === 'open-list') { view = { name: 'list', kind: btn.getAttribute('data-kind') === 'fav' ? 'fav' : 'wrong' }; render(true); return; }
    if (act === 'list-remove') { removeFromList(btn); return; }
    if (act === 'list-start') { startFromList(btn); return; }
    if (act === 'list-tab') {
      var listTabKey = btn.getAttribute('data-tab');
      view = { name: 'list', kind: listTabKey === 'fav' ? 'fav' : 'wrong' };
      render(true);
      return;
    }
    if (act === 'wrong-auto-toggle') {
      SETTINGS.wrongAutoRemove = !SETTINGS.wrongAutoRemove;
      saveSettings();
      render();
      showToast(SETTINGS.wrongAutoRemove ? '答对后会自动移出错题本' : '已关闭自动移出');
      return;
    }
    if (act === 'wrong-clear') {
      if (!view.clearArmed) {
        if (!wrongQuestions().length) { showToast('没有可清空的错题'); return; }
        view.clearArmed = true;
        render();
        return;
      }
      var clearAtMs = Date.now();
      wrongQuestions().forEach(function (q) {
        var clearRec = store.progress[q.id];
        if (!clearRec) return;
        clearRec.removed = true;
        clearRec.removedAt = clearAtMs;
      });
      view.clearArmed = false;
      persistProgress();
      queueSync();
      render();
      showToast('已清空错题本');
      return;
    }
    if (act === 'wrong-group-toggle') {
      var toggleChapter = btn.getAttribute('data-chapter');
      if (!view.expanded) view.expanded = {};
      view.expanded[toggleChapter] = !view.expanded[toggleChapter];
      render();
      return;
    }
    if (act === 'wrong-start-all') {
      var allWrong = wrongQuestions();
      if (!allWrong.length) { showToast('错题本已经清空'); return; }
      startPractice({ mode: 'wrong', title: '错题本', questions: allWrong, order: 'seq', startIndex: 0 });
      return;
    }
    if (act === 'fav-start-all') {
      var allFav = favQuestions();
      if (!allFav.length) { showToast('没有可练习的收藏'); return; }
      startPractice({ mode: 'fav', title: '收藏', questions: allFav, order: 'seq', startIndex: 0 });
      return;
    }
    if (act === 'wrong-group-start') {
      var startChapter = btn.getAttribute('data-chapter');
      var startGroup = null;
      wrongGroups().forEach(function (g) { if (g.chapter === startChapter) startGroup = g; });
      if (!startGroup || !startGroup.items.length) { showToast('这组错题已经清空'); return; }
      startPractice({ mode: 'wrong', title: '错题本 · ' + startChapter, questions: startGroup.items, order: 'seq', startIndex: 0 });
      return;
    }
    if (act === 'fav-clear') {
      if (!view.clearArmed) {
        if (!favQuestions().length) { showToast('没有可清空的收藏'); return; }
        view.clearArmed = true;
        render();
        return;
      }
      var favClearAt = Date.now();
      favQuestions().forEach(function (q) {
        var favRec = store.progress[q.id];
        if (!favRec) return;
        favRec.favorite = false;
        favRec.favLevel = 0;
        favRec.unfavAt = favClearAt;
      });
      view.clearArmed = false;
      persistProgress();
      queueSync();
      render();
      showToast('已清空收藏');
      return;
    }
    if (act === 'fav-group-toggle') {
      var favToggleChapter = btn.getAttribute('data-chapter');
      if (!view.expanded) view.expanded = {};
      view.expanded[favToggleChapter] = !view.expanded[favToggleChapter];
      render();
      return;
    }
    if (act === 'fav-group-start') {
      var favStartChapter = btn.getAttribute('data-chapter');
      var favStartGroup = null;
      favGroups().forEach(function (g) { if (g.chapter === favStartChapter) favStartGroup = g; });
      if (!favStartGroup || !favStartGroup.items.length) { showToast('这组收藏已经清空'); return; }
      startPractice({ mode: 'fav', title: '收藏 · ' + favStartChapter, questions: favStartGroup.items, order: 'seq', startIndex: 0 });
      return;
    }
    if (act === 'nav-chapter') { goNav('chapter'); return; }
    if (act === 'exam-setup') { enterExamArea(); return; }
    if (act === 'set-minutes') {
      var m = parseInt(btn.getAttribute('data-minutes'), 10);
      if (EXAM_MINUTES.indexOf(m) >= 0) { ui.minutes = m; ui.minutesCustom = false; writeLS(LS_MINUTES, m); }
      render();
      return;
    }
    if (act === 'minutes-custom-open') {
      ui.minutesCustom = true;
      ui.minutesDraft = String(ui.minutes);
      render();
      return;
    }
    if (act === 'minutes-custom-cancel') {
      ui.minutesCustom = false;
      render();
      return;
    }
    if (act === 'minutes-custom-ok') {
      var inp = document.getElementById('customMinutes');
      var cv = parseInt(inp ? inp.value : '', 10);
      if (!isFinite(cv) || cv < 1 || cv > 600) { showToast('请输入 1–600 之间的整数分钟'); return; }
      ui.minutes = cv;
      ui.minutesCustom = false;
      ui.minutesDraft = '';
      writeLS(LS_MINUTES, cv);
      render();
      showToast('考试时长设为 ' + cv + ' 分钟');
      return;
    }
    if (act === 'exam-start') { startExam(); return; }
    if (act === 'paper-toggle') { ui.specOpen = !ui.specOpen; render(); return; }
    if (act === 'paper-once') { usePaperOnce(); return; }
    if (act === 'paper-save') { savePaper(); return; }
    if (act === 'paper-tpl-save') {
      var pName = String(ui.tplName || '').trim();
      if (!pName) { showToast('请先填写模板名称'); return; }
      var pSpec = paperSpec();
      if (paperCount(pSpec) <= 0) { showToast('至少要有一道题'); return; }
      var pName40 = pName.slice(0, 40);
      var pTpls = loadTemplates().filter(function (t) { return t && t.name !== pName40; });
      pTpls.unshift({ name: pName40, single: pSpec.single, multi: pSpec.multi, judge: pSpec.judge, fill: pSpec.fill, ts: Date.now() });
      if (pTpls.length > 20) pTpls.length = 20;
      writeLS(LS_TEMPLATES, pTpls);
      render();
      showToast('已存为模板「' + pName + '」');
      return;
    }
    if (act === 'paper-tpl-del') {
      var delIdx = parseInt(btn.getAttribute('data-idx'), 10);
      var delList = loadTemplates();
      if (!isFinite(delIdx) || !delList[delIdx]) return;
      var removedTpl = delList.splice(delIdx, 1)[0];
      writeLS(LS_TEMPLATES, delList);
      render();
      showToast('已删除模板「' + removedTpl.name + '」');
      return;
    }
    if (act === 'paper-tpl-apply') {
      var pTpl = loadTemplates()[parseInt(btn.getAttribute('data-idx'), 10)];
      if (!pTpl) return;
      ui.specDraft = normalizeSpec(pTpl);
      render();
      showToast('已套用模板「' + pTpl.name + '」');
      return;
    }
    if (act === 'exam-pick') { examPick(btn); return; }
    if (act === 'essay-exam-score') { selfScoreExamEssay(btn.getAttribute('data-id'), btn.getAttribute('data-full') === '1'); return; }
    if (act === 'exam-prev') { if (exam && exam.index > 0) { exam.index--; saveExamSession(); render(true); } return; }
    if (act === 'exam-next') { if (exam && exam.index < exam.ids.length - 1) { exam.index++; saveExamSession(); render(true); } return; }
    if (act === 'exam-jump') {
      if (!exam) return;
      var idx = parseInt(btn.getAttribute('data-idx'), 10);
      if (!isFinite(idx)) idx = 0;
      exam.index = Math.max(0, Math.min(exam.ids.length - 1, idx));
      exam.showCard = false;
      saveExamSession();
      render(true);
      return;
    }
    if (act === 'exam-card-toggle') { if (exam) { exam.showCard = !exam.showCard; render(); } return; }
    if (act === 'exam-card-close') { if (exam && exam.showCard) { exam.showCard = false; render(); } return; }
    if (act === 'exam-submit') { submitExam(false); return; }
    if (act === 'exam-resume') {
      var rsv = CUR ? readExamSession(CUR.id) : null;
      if (!rsv) { render(true); return; }
      exam = examFromSession(rsv);
      if (Date.now() >= rsv.endsAt) { submitExam(true); return; }
      view = { name: 'exam' };
      render(true);
      return;
    }
    if (act === 'exam-abandon') {
      exam = null;
      clearExamSession();
      view = { name: 'exam-setup', notice: '' };
      render(true);
      return;
    }
    if (act === 'exam-again') { enterExamArea(); return; }
    if (act === 'exam-history-open') {
      var hts = btn.getAttribute('data-ts');
      if (hts == null || hts === '') return;
      leaveExamView();
      view = { name: 'exam-history', ts: String(hts) };
      render(true);
      return;
    }
    if (act === 'exam-history-back') { enterExamArea(); return; }

    if (act === 'sync-connect') {
      var tokEl = document.getElementById('syncTokenInput');
      connectSync(tokEl ? tokEl.value : '');
      return;
    }
    if (act === 'sync-now') { flushSync(false); return; }
    if (act === 'sync-disconnect') { disconnectSync(); return; }

    if (act === 'bank-menu') {
      ui.bankMenu = !ui.bankMenu;
      renderBankSwitch();
      return;
    }
    if (act === 'bank-pick') { switchBank(btn.getAttribute('data-bank')); return; }
    if (act === 'banks-go') { goNav('banks'); return; }
    if (act === 'sync-go') { goNav('sync'); return; }
    if (act === 'settings-go') { goNav('settings'); return; }
    if (act === 'settings-auto') {
      SETTINGS.autoNext = !SETTINGS.autoNext;
      if (!SETTINGS.autoNext) cancelAutoNext();
      saveSettings();
      render();
      return;
    }
    if (act === 'settings-theme') {
      var th = btn.getAttribute('data-theme');
      if (th === 'dark' || th === 'light') {
        SETTINGS.theme = th;
        applyTheme();
        saveSettings();
        render();
      }
      return;
    }
    if (act === 'import-go') { goImport(); return; }
    if (act === 'bank-enter') { switchBank(btn.getAttribute('data-bank')); return; }
    if (act === 'bank-rename') {
      ui.renameId = btn.getAttribute('data-bank');
      ui.deleteId = null;
      render();
      return;
    }
    if (act === 'bank-rename-cancel') { ui.renameId = null; render(); return; }
    if (act === 'bank-rename-save') {
      var rid = btn.getAttribute('data-bank');
      var rb = findBank(rid);
      var inp = document.getElementById('renameInput');
      var nm = inp ? String(inp.value || '').trim() : '';
      if (!rb) return;
      if (!nm) { showToast('题库名称不能为空'); return; }
      rb.name = nm.slice(0, 40);
      storePut(rb).then(function () {
        ui.renameId = null;
        render();
        showToast('已重命名');
      }).catch(function () {
        ui.renameId = null;
        render();
        showToast('重命名已生效，但写入存储失败');
      });
      return;
    }
    if (act === 'bank-delete') {
      ui.deleteId = btn.getAttribute('data-bank');
      ui.renameId = null;
      render();
      return;
    }
    if (act === 'bank-delete-cancel') { ui.deleteId = null; render(); return; }
    if (act === 'bank-delete-confirm') { deleteBank(btn.getAttribute('data-bank')); return; }

    if (act === 'docx-pick') { openFileDialog(); return; }
    if (act === 'import-back') {
      if (view.imp) view.imp.step = 1;
      render(true);
      return;
    }
    if (act === 'import-back2') {
      if (view.imp) view.imp.step = 2;
      render(true);
      return;
    }
    if (act === 'import-next') {
      var im2 = view.imp;
      if (!im2 || !im2.parsed) return;
      if (!im2.parsed.kept.length) { showToast('没有可入库的题，先重新上传文档'); return; }
      if (!im2.spec) im2.spec = allSpecForQuestions(im2.parsed.kept);
      im2.step = 3;
      render(true);
      return;
    }
    if (act === 'import-quick') {
      var iq = view.imp;
      if (!iq || !iq.parsed || !iq.parsed.kept.length) { showToast('没有可入库的题'); return; }
      iq.spec = allSpecForQuestions(iq.parsed.kept);
      saveImportedBank();
      return;
    }
    if (act === 'import-save') { saveImportedBank(); return; }
    if (act === 'save-template') {
      var im3 = view.imp;
      if (!im3) return;
      var tn = String(im3.tplName || '').trim();
      if (!tn) { showToast('请先填写模板名称'); return; }
      var tn40 = tn.slice(0, 40);
      var tpls = loadTemplates().filter(function (t) { return t && t.name !== tn40; });
      var spec = normalizeSpec(im3.spec);
      tpls.unshift({ name: tn40, single: spec.single, multi: spec.multi, judge: spec.judge, fill: spec.fill, ts: Date.now() });
      if (tpls.length > 20) tpls.length = 20;
      writeLS(LS_TEMPLATES, tpls);
      render();
      showToast('已存为模板「' + tn + '」');
      return;
    }
    if (act === 'apply-template') {
      var im4 = view.imp;
      if (!im4) return;
      var at2 = parseInt(btn.getAttribute('data-idx'), 10);
      var list = loadTemplates();
      var tpl = list[at2];
      if (!tpl) return;
      im4.spec = normalizeSpec(tpl);
      render();
      showToast('已套用模板「' + tpl.name + '」');
      return;
    }
  }

  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    if (ui.bankMenu && !target.closest('.bank-switch')) {
      ui.bankMenu = false;
      renderBankSwitch();
    }
    var navBtn = target.closest('[data-nav]');
    if (navBtn) {
      ev.preventDefault();
      goNav(navBtn.getAttribute('data-nav'));
      return;
    }
    var actBtn = target.closest('[data-act]');
    if (!actBtn) return;
    handleAct(actBtn);
  });

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    if (t.classList && t.classList.contains('essay-input')) {
      var qe = null;
      if (view.name === 'practice' && sess) qe = currentQ();
      else if (view.name === 'exam' && exam) qe = examCurrent();
      if (!qe || qe.type !== 'essay') return;
      var eh = (view.name === 'practice') ? sess.selections : exam.answers;
      eh[qe.id] = [t.value];
      if (view.name === 'exam') saveExamSession();
      return;
    }
    var fillIdx = t.getAttribute('data-fill-index');
    if (fillIdx != null) {
      var fi = parseInt(fillIdx, 10);
      var qf = null;
      if (view.name === 'practice' && sess) qf = currentQ();
      else if (view.name === 'exam' && exam) qf = examCurrent();
      if (!qf || qf.type !== 'fill' || !isFinite(fi)) return;
      var holder = (view.name === 'practice') ? sess.selections : exam.answers;
      if (!Array.isArray(holder[qf.id])) holder[qf.id] = [];
      holder[qf.id][fi] = t.value;
      if (view.name === 'practice') syncFillBar(qf, holder[qf.id]);
      else saveExamSession();
      return;
    }
    if (t.id === 'fontRange') {
      var fsVal = parseInt(t.value, 10);
      if (!isFinite(fsVal)) return;
      fsVal = Math.max(0, Math.min(4, fsVal));
      SETTINGS.fontStep = fsVal;
      applyFont();
      saveSettings();
      var fvEl = document.getElementById('fontValue');
      if (fvEl) fvEl.textContent = FONT_NAMES[fsVal];
      t.setAttribute('aria-valuetext', FONT_NAMES[fsVal]);
      return;
    }
    var paperKind = t.getAttribute('data-paper');
    if (paperKind) {
      var pType = t.getAttribute('data-type');
      if (TYPE_ORDER.indexOf(pType) < 0) return;
      if (!ui.specDraft) ui.specDraft = normalizeSpec(specOf(CUR));
      var pNum = Number(t.value);
      if (!isFinite(pNum) || pNum < 0) pNum = 0;
      if (paperKind === 'count') ui.specDraft[pType].count = Math.floor(pNum);
      else ui.specDraft[pType].points = Math.round(pNum * 100) / 100;
      refreshPaper();
      return;
    }
    if (t.id === 'paperTplName') { ui.tplName = t.value; return; }
    var imp = view.imp;
    if (t.id === 'importName' && imp) { imp.name = t.value; return; }
    if (t.id === 'tplName' && imp) { imp.tplName = t.value; return; }
    var specKey = t.getAttribute('data-spec');
    if (specKey && imp) {
      var type = t.getAttribute('data-type');
      if (!imp.spec) imp.spec = normalizeSpec(DEFAULT_SPEC);
      var num = Number(t.value);
      if (!isFinite(num) || num < 0) num = 0;
      if (specKey === 'count') imp.spec[type].count = Math.floor(num);
      else imp.spec[type].points = Math.round(num * 100) / 100;
      var total = document.getElementById('specTotal');
      if (total) total.textContent = specTotalText(imp.spec);
    }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    var paperKind = t.getAttribute('data-paper');
    if (paperKind) {
      var pType = t.getAttribute('data-type');
      var pSpec = paperSpec();
      if (TYPE_ORDER.indexOf(pType) >= 0) {
        t.value = String(paperKind === 'count' ? pSpec[pType].count : pSpec[pType].points);
      }
      refreshPaper();
      return;
    }
    if (t.id !== 'docxInput') return;
    var picked = t.files && t.files.length ? t.files[0] : null;
    try { t.value = ''; } catch (e) { /* 忽略 */ }
    chooseDocxFile(picked);
  });

  function isFileDrag(ev) {
    var dt = ev.dataTransfer;
    if (!dt || !dt.types) return false;
    for (var i = 0; i < dt.types.length; i++) if (dt.types[i] === 'Files') return true;
    return false;
  }

  ['dragover', 'drop'].forEach(function (name) {
    window.addEventListener(name, function (ev) {
      if (view.name !== 'import' || !isFileDrag(ev)) return;
      ev.preventDefault();
    });
  });

  function saveExamOnLeave() {
    if (exam && !exam.submitted && CUR) saveExamSession();
  }

  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') saveExamOnLeave();
    if (document.visibilityState !== 'hidden') return;
    if (!syncCfg().token) return;
    if (!SYNC.timer && !SYNC.dirty) return;
    flushSync(true);
  });
  window.addEventListener('pagehide', saveExamOnLeave);
  window.addEventListener('beforeunload', saveExamOnLeave);

  if (viewEl) render(true);
  boot();
})();
