/* 설명하는 글 구조 총괄평가 앱 — 서버
 * 화면은 Index.html(+Styles, App, Teacher). 정답·채점은 이 파일과 key 탭에만 있다.
 * 비밀값과 설정은 모두 스크립트 속성에 둔다(README 참고).
 *
 * 웹앱에서는 이름이 _로 끝나지 않는 최상위 함수를 누구나 google.script.run으로 부를 수 있다.
 * 그래서 화면이 부르는 함수(checkCode 등, 교사용 t…)와 편집기에서 실행할 setup·generateCodes만
 * 공개 이름으로 두고, 나머지는 모두 _로 끝나게 해서 막는다. 새 함수를 더할 때도 이 규칙을 지킨다.
 */

const TITLE = '설명하는 글 구조 총괄평가';
const DEMO_CODE = 'DEMO';
const SIM_PREFIX = 'sim-';          // 예시 학급 기록의 sid 앞머리
const TEACHER_TTL = 6 * 60 * 60;    // 교사 화면 입장 유지(초)
const GRACE_MS = 2 * 60 * 1000;     // 제한 시간이 지난 뒤에도 받아 주는 여유

// 이원목적분류표. setup()이 key 탭에 쓰고, 채점은 key 탭을 읽는다(탭에서 정답을 고친 뒤 '다시 채점'하면 반영).
const BLUEPRINT = [
  { item: 1, answer: 3, points: 3, content: '가. 신호어', behavior: '이해', expected_difficulty: '하' },
  { item: 2, answer: 2, points: 3, content: '나. 구조 유형', behavior: '이해', expected_difficulty: '하' },
  { item: 3, answer: 4, points: 3, content: '나. 구조 유형', behavior: '분석', expected_difficulty: '중' },
  { item: 4, answer: 1, points: 3, content: '다. 정리 틀', behavior: '적용', expected_difficulty: '중' },
  { item: 5, answer: 2, points: 3, content: '라. 요약', behavior: '분석', expected_difficulty: '상' },
  { item: 6, answer: '채점 기준', points: 5, content: '마. 쓰기', behavior: '표현', expected_difficulty: '상' }
];
const MC_N = 5;
const RUBRIC_MAX = { struct: 2, signal: 1, content: 2 };
const LEVELS = ['우수', '보통', '기초', '기초 미달'];
const LEVEL_DESC = {
  '우수': '신호어와 구조 유형을 정확히 파악하고, 구조를 고려하여 요약하며, 비교·대조 구조로 설명하는 글을 쓸 수 있어요.',
  '보통': '신호어와 구조 유형을 대체로 파악해요. 구조를 고려한 요약이나 구조를 활용한 쓰기를 더 연습하면 좋아요.',
  '기초': '구조를 알려 주는 말을 찾고 간단한 글의 구조를 일부 파악해요.',
  '기초 미달': '구조를 알려 주는 말과 글의 구조를 파악하는 데 도움이 필요해요.'
};
const DEFAULT_CUTS = [17, 12, 6];

const TABS = {
  codes:     ['code', 'group', 'used', 'used_at'],
  responses: ['code', 'test', 'sid', 'started_at', 'submitted_at', 'time_ms', 'auto_submitted',
              'r1', 'r2', 'r3', 'r4', 'r5', 'mc_score', 'w_text', 'w_struct', 'w_signal', 'w_content', 'w_score',
              'scorer', 'scored_at', 'total', 'level'],
  key:       ['item', 'answer', 'points', 'content', 'behavior', 'expected_difficulty'],
  angoff:    ['rater', 'cut', 'i1', 'i2', 'i3', 'i4', 'i5', 'i6']
};

/* ═════════ 웹앱 ═════════ */
function doGet() {
  const t = HtmlService.createTemplateFromFile('Index');
  t.cfg = JSON.stringify({ limitMin: limitMin_() });
  return t.evaluate()
    .setTitle(TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/* ═════════ 설정 ═════════ */
function prop_(name, def) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  return v === null || v === '' ? (def === undefined ? null : def) : v.trim();
}
function provider_() { return String(prop_('AI_PROVIDER', 'off')).toLowerCase(); }
function limitMin_() { const n = Number(prop_('TIME_LIMIT_MIN', '20')); return isFinite(n) && n > 0 ? n : 0; }
function cuts_() {
  const c = String(prop_('CUTS', DEFAULT_CUTS.join(','))).split(',').map(Number);
  return c.length === 3 && c.every(isFinite) && c[0] > c[1] && c[1] > c[2] ? c : DEFAULT_CUTS.slice();
}
function levelOf_(total, c) {
  c = c || cuts_();
  if (total >= c[0]) return LEVELS[0];
  if (total >= c[1]) return LEVELS[1];
  if (total >= c[2]) return LEVELS[2];
  return LEVELS[3];
}
function book_() {
  const id = prop_('SHEET_ID');
  if (!id) throw new Error('스크립트 속성 SHEET_ID가 없습니다.');
  return SpreadsheetApp.openById(sheetId_(id));
}
// 주소 전체를 넣어도 ID만 골라 쓴다.
function sheetId_(v) {
  const m = String(v).match(/\/d\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : String(v).trim();
}
const clip = (s, n) => String(s === null || s === undefined ? '' : s).slice(0, n);
const isTrue = v => v === true || String(v).toUpperCase() === 'TRUE';

/* ═════════ 시트 읽기·쓰기 ═════════ */
function tab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('탭이 없습니다: ' + name + ' (setup()을 먼저 실행하세요)');
  return sh;
}

function readRows_(ss, name) {
  const sh = tab_(ss, name);
  const head = TABS[name];
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, head.length).getValues().map((r, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => { o[h] = r[j]; });
    return o;
  });
}

function writeRow_(sh, name, row, obj) {
  const head = TABS[name];
  sh.getRange(row, 1, 1, head.length).setValues([head.map(h => cell_(obj[h]))]);
}

function appendRows_(sh, name, objs) {
  if (!objs.length) return;
  const head = TABS[name];
  sh.getRange(sh.getLastRow() + 1, 1, objs.length, head.length).setValues(objs.map(o => head.map(h => cell_(o[h]))));
}

function cell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean' || typeof v === 'number' || v instanceof Date) return v;
  let s = clip(v, 45000);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // 학생 입력이 수식으로 해석되지 않게
  return s;
}

function iso_(d) { return d instanceof Date && !isNaN(d.getTime()) ? d.toISOString() : (d ? String(d) : ''); }

function readKey_(ss) {
  const rows = readRows_(ss, 'key');
  const key = {};
  BLUEPRINT.forEach(b => { key[b.item] = Object.assign({}, b); });
  rows.forEach(r => {
    const n = Number(r.item);
    if (!key[n]) return;
    if (n <= MC_N && Number(r.answer) >= 1 && Number(r.answer) <= 4) key[n].answer = Number(r.answer);
    if (Number(r.points) > 0) key[n].points = Number(r.points);
  });
  return key;
}

function mcScore_(resp, key) {
  let s = 0;
  for (let i = 1; i <= MC_N; i++) if (Number(resp['r' + i]) === key[i].answer) s += key[i].points;
  return s;
}

function findBySid_(rows, sid) { return rows.find(r => r.sid === sid) || null; }

/* ═════════ 참여 코드 ═════════ */
function normCode_(c) { return String(c || '').replace(/\s+/g, '').toUpperCase().slice(0, 24); }

function findCode_(ss, code) {
  return readRows_(ss, 'codes').find(r => normCode_(r.code) === code) || null;
}

function validCode_(ss, code) {
  if (!code) return false;
  if (code === DEMO_CODE) return true;
  return !!findCode_(ss, code);
}

// 화면에서 코드를 넣을 때 부른다.
// → {ok, teacher, token} | {ok, code, test, mode:'exam', resume} | {ok, code, mode:'result', result} | {ok:false, reason}
function checkCode(raw) {
  const code = normCode_(raw);
  if (!code) return { ok: false, reason: 'none' };
  const tc = prop_('TEACHER_CODE');
  if (tc && code === normCode_(tc)) {
    const token = Utilities.getUuid();
    CacheService.getScriptCache().put('t:' + token, '1', TEACHER_TTL);
    return { ok: true, teacher: true, token: token };
  }
  if (code === DEMO_CODE) return { ok: true, code: code, test: true, mode: 'exam', resume: null };
  const ss = book_();
  const c = findCode_(ss, code);
  if (!c) return { ok: false, reason: 'none' };
  const mine = readRows_(ss, 'responses').filter(r => normCode_(r.code) === code);
  const done = mine.find(r => r.submitted_at);
  if (done || isTrue(c.used)) return { ok: true, code: code, mode: 'result', sid: done ? done.sid : null, result: done ? resultOf_(ss, done) : null };
  const draft = mine[mine.length - 1];
  if (draft) {
    // 제한 시간이 이미 지났으면 저장된 답으로 제출한다.
    const lim = limitMin_();
    if (lim && Date.now() - new Date(draft.started_at).getTime() > lim * 60000 + GRACE_MS) {
      submitExam({ code: code, sid: draft.sid, auto: true, fromDraft: true });
      return checkCode(code);
    }
    return { ok: true, code: code, test: false, mode: 'exam', resume: draftOf_(draft) };
  }
  return { ok: true, code: code, test: false, mode: 'exam', resume: null };
}

function draftOf_(r) {
  const answers = {};
  for (let i = 1; i <= MC_N; i++) if (r['r' + i] !== '') answers[i] = Number(r['r' + i]);
  return { sid: r.sid, startedAt: iso_(r.started_at), serverNow: new Date().toISOString(), answers: answers, wText: String(r.w_text || '') };
}

/* ═════════ 응시 ═════════ */
function startExam(p) {
  p = p || {};
  const code = normCode_(p.code);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = book_();
    if (!validCode_(ss, code)) return { ok: false, error: 'bad_code' };
    const rows = readRows_(ss, 'responses');
    if (code !== DEMO_CODE) {
      const mine = rows.filter(r => normCode_(r.code) === code);
      if (mine.some(r => r.submitted_at)) return { ok: false, error: 'used' };
      if (mine.length) return Object.assign({ ok: true }, draftOf_(mine[mine.length - 1]));
    }
    const now = new Date();
    const sid = now.getTime().toString(36) + Math.random().toString(36).slice(2, 8);
    appendRows_(tab_(ss, 'responses'), 'responses', [{ code: code, test: code === DEMO_CODE, sid: sid, started_at: now }]);
    return { ok: true, sid: sid, startedAt: now.toISOString(), serverNow: now.toISOString(), answers: {}, wText: '' };
  } finally {
    lock.releaseLock();
  }
}

function cleanAnswers_(a) {
  const out = {};
  for (let i = 1; i <= MC_N; i++) {
    const v = Number(a && a[i]);
    out['r' + i] = v >= 1 && v <= 4 ? v : '';
  }
  return out;
}

// 문항을 넘길 때마다 부른다. 제출한 뒤에는 고치지 않는다.
function saveDraft(p) {
  p = p || {};
  const code = normCode_(p.code), sid = clip(p.sid, 40);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    const ss = book_();
    const sh = tab_(ss, 'responses');
    const r = findBySid_(readRows_(ss, 'responses'), sid);
    if (!r || normCode_(r.code) !== code) return { ok: false, error: 'no_session' };
    if (r.submitted_at) return { ok: false, error: 'submitted' };
    writeRow_(sh, 'responses', r._row, Object.assign(r, cleanAnswers_(p.answers), { w_text: clip(p.wText, 2000) }));
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function submitExam(p) {
  p = p || {};
  const code = normCode_(p.code), sid = clip(p.sid, 40);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = book_();
    const sh = tab_(ss, 'responses');
    const r = findBySid_(readRows_(ss, 'responses'), sid);
    if (!r || normCode_(r.code) !== code) return { ok: false, error: 'no_session' };
    if (!r.submitted_at) {
      const now = new Date();
      if (!p.fromDraft) Object.assign(r, cleanAnswers_(p.answers), { w_text: clip(p.wText, 2000) });
      const key = readKey_(ss);
      const lim = limitMin_();
      const used = now.getTime() - new Date(r.started_at).getTime();
      r.submitted_at = now;
      r.time_ms = used;
      r.auto_submitted = p.auto ? true : (lim && used > lim * 60000 + GRACE_MS ? 'late' : false);
      r.mc_score = mcScore_(r, key);
      writeRow_(sh, 'responses', r._row, r);
      if (code !== DEMO_CODE) markUsed_(ss, code);
    }
    return { ok: true, result: resultOf_(ss, r) };
  } finally {
    lock.releaseLock();
  }
}

function markUsed_(ss, code) {
  const c = findCode_(ss, code);
  if (!c || isTrue(c.used)) return;
  tab_(ss, 'codes').getRange(c._row, 3, 1, 2).setValues([[true, new Date()]]);
}

// 학생에게 보여 줄 결과. 문항별 정오는 돌려주지 않는다.
function resultOf_(ss, r) {
  const key = readKey_(ss);
  const mcMax = BLUEPRINT.filter(b => b.item <= MC_N).reduce((s, b) => s + key[b.item].points, 0);
  const mc = mcScore_(r, key);
  const scored = r.w_score !== '' && r.w_score !== null && r.w_score !== undefined;
  const out = { submitted: !!r.submitted_at, mcScore: mc, mcMax: mcMax, scored: scored, max: mcMax + key[6].points };
  if (scored) {
    out.wScore = Number(r.w_score);
    out.total = mc + out.wScore;
    out.level = levelOf_(out.total);
    out.levelDesc = LEVEL_DESC[out.level];
  }
  return out;
}

function getResult(p) {
  p = p || {};
  const ss = book_();
  const r = findBySid_(readRows_(ss, 'responses'), clip(p.sid, 40));
  if (!r || normCode_(r.code) !== normCode_(p.code)) return { ok: false };
  return { ok: true, result: resultOf_(ss, r) };
}

/* ═════════ 교사 화면 ═════════ */
function teacherOk_(token) {
  return !!token && CacheService.getScriptCache().get('t:' + token) === '1';
}
function guard_(p) {
  if (!teacherOk_(p && p.token)) throw new Error('teacher_expired');
}

// 교사 화면에 필요한 자료를 한 번에 돌려준다. 통계는 화면에서 계산한다.
function tData(p) {
  guard_(p);
  const ss = book_();
  const key = readKey_(ss);
  const rows = readRows_(ss, 'responses').map(r => ({
    code: String(r.code), test: isTrue(r.test), sim: String(r.sid).indexOf(SIM_PREFIX) === 0, sid: String(r.sid),
    started_at: iso_(r.started_at), submitted_at: iso_(r.submitted_at), time_ms: Number(r.time_ms) || 0,
    auto: String(r.auto_submitted),
    r: [1, 2, 3, 4, 5].map(i => r['r' + i] === '' ? null : Number(r['r' + i])),
    w_text: String(r.w_text || ''),
    w: r.w_score === '' ? null : { struct: Number(r.w_struct), signal: Number(r.w_signal), content: Number(r.w_content), score: Number(r.w_score) },
    scorer: String(r.scorer || ''), scored_at: iso_(r.scored_at)
  }));
  const angoff = readRows_(ss, 'angoff').map(a => ({
    rater: String(a.rater), cut: String(a.cut), v: [1, 2, 3, 4, 5, 6].map(i => a['i' + i] === '' ? null : Number(a['i' + i]))
  }));
  return {
    key: BLUEPRINT.map(b => Object.assign({}, b, key[b.item])), rows: rows, cuts: cuts_(), levels: LEVELS, levelDesc: LEVEL_DESC,
    rubricMax: RUBRIC_MAX, angoff: angoff, limitMin: limitMin_(), ai: provider_() !== 'off', sheetUrl: ss.getUrl()
  };
}

function tScore(p) {
  guard_(p);
  const s = p.s || {};
  const v = {};
  Object.keys(RUBRIC_MAX).forEach(k => {
    const n = Number(s[k]);
    if (!(n >= 0 && n <= RUBRIC_MAX[k] && Math.floor(n) === n)) throw new Error('점수 범위를 벗어났습니다: ' + k);
    v[k] = n;
  });
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = book_();
    const r = findBySid_(readRows_(ss, 'responses'), clip(p.sid, 40));
    if (!r || !r.submitted_at) throw new Error('제출한 답안이 아닙니다.');
    const key = readKey_(ss);
    r.w_struct = v.struct; r.w_signal = v.signal; r.w_content = v.content;
    r.w_score = v.struct + v.signal + v.content;
    r.scorer = clip(p.scorer || '교사', 40);
    r.scored_at = new Date();
    r.mc_score = mcScore_(r, key);
    r.total = r.mc_score + r.w_score;
    r.level = levelOf_(r.total);
    writeRow_(tab_(ss, 'responses'), 'responses', r._row, r);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// key 탭이나 분할점수가 바뀐 뒤 모든 기록의 점수와 성취수준을 다시 계산한다.
function recalcAll_(ss) {
  const key = readKey_(ss);
  const c = cuts_();
  const sh = tab_(ss, 'responses');
  const rows = readRows_(ss, 'responses');
  if (!rows.length) return 0;
  const head = TABS.responses;
  const vals = rows.map(r => {
    if (r.submitted_at) {
      r.mc_score = mcScore_(r, key);
      if (r.w_score !== '') { r.total = r.mc_score + Number(r.w_score); r.level = levelOf_(r.total, c); }
    }
    return head.map(h => cell_(r[h]));
  });
  sh.getRange(2, 1, vals.length, head.length).setValues(vals);
  return rows.length;
}

function tRecalc(p) {
  guard_(p);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return { ok: true, n: recalcAll_(book_()) }; } finally { lock.releaseLock(); }
}

function tSetCuts(p) {
  guard_(p);
  const c = (p.cuts || []).map(Number);
  if (!(c.length === 3 && c.every(n => Math.floor(n) === n && n >= 0 && n <= 20) && c[0] > c[1] && c[1] > c[2])) {
    throw new Error('분할점수는 우수 > 보통 > 기초 순서의 0~20 정수여야 합니다.');
  }
  PropertiesService.getScriptProperties().setProperty('CUTS', c.join(','));
  return tRecalc(p);
}

function tSaveAngoff(p) {
  guard_(p);
  const rows = (p.rows || []).slice(0, 60).map(a => {
    const o = { rater: clip(a.rater, 40), cut: LEVELS.indexOf(a.cut) >= 0 ? a.cut : '' };
    (a.v || []).forEach((x, i) => { o['i' + (i + 1)] = x === null || x === '' || !isFinite(Number(x)) ? '' : Number(x); });
    return o;
  }).filter(o => o.cut);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = tab_(book_(), 'angoff');
    const last = sh.getLastRow();
    if (last > 1) sh.deleteRows(2, last - 1);
    appendRows_(sh, 'angoff', rows);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ═════════ 예시 학급 (시연용) ═════════ */
// 고정된 씨앗으로 매번 같은 30명을 만든다. 모두 test=TRUE, sid는 sim-으로 시작한다.
function tDemoClass(p) {
  guard_(p);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = book_();
    clearSim_(ss);
    const key = readKey_(ss);
    const rows = simulateClass_(30, 20261009, key);
    appendRows_(tab_(ss, 'responses'), 'responses', rows);
    return { ok: true, n: rows.length };
  } finally {
    lock.releaseLock();
  }
}

function tClearDemo(p) {
  guard_(p);
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return { ok: true, n: clearSim_(book_()) }; } finally { lock.releaseLock(); }
}

function clearSim_(ss) {
  const sh = tab_(ss, 'responses');
  const rows = readRows_(ss, 'responses');
  let n = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (String(rows[i].sid).indexOf(SIM_PREFIX) === 0) { sh.deleteRows(rows[i]._row, 1); n++; }
  }
  return n;
}

function rng_(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick_(rand, weights) {
  const ks = Object.keys(weights);
  const sum = ks.reduce((s, k) => s + weights[k], 0);
  let x = rand() * sum;
  for (const k of ks) { x -= weights[k]; if (x <= 0) return Number(k); }
  return Number(ks[ks.length - 1]);
}

// 능력(θ)에 따라 정답 확률이 달라지는 응답을 만든다(추측 0.25인 3모수 로지스틱 모형).
// 오답은 설계 때 예상한 선지로 몰리게 하고, 5번 ③은 능력이 높은 학생도 끌리게 해서
// 문항 분석에서 '상위 집단이 더 많이 고른 오답' 경고가 어떻게 보이는지 시연한다.
function simulateClass_(n, seed, key) {
  const rand = rng_(seed);
  const normal = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const b = [-1.3, -1.0, 0.1, -0.2, 0.7];
  const a = [1.1, 1.2, 1.3, 1.0, 1.1];
  const lure = [
    () => ({ 1: 0.45, 2: 0.35, 4: 0.2 }),
    () => ({ 1: 0.25, 3: 0.45, 4: 0.3 }),
    () => ({ 1: 0.6, 2: 0.15, 3: 0.25 }),
    () => ({ 2: 0.5, 3: 0.3, 4: 0.2 }),
    () => ({ 1: 0.45, 3: 0.15, 4: 0.4 })
  ];
  const texts = [
    '전자책은 화면으로 봅니다. 충전을 해야 합니다.',
    '종이책은 무겁고 전자책은 가볍습니다. 종이책은 전기가 필요 없습니다.',
    '종이책은 종이에 인쇄되어 있지만 전자책은 기계 화면에 나타납니다. 종이책은 여러 권을 들고 다니기 무겁습니다.',
    '종이책과 전자책은 둘 다 글과 그림을 읽을 수 있습니다. 그러나 종이책은 종이에 인쇄되어 있고 전자책은 화면에 나타납니다. 종이책은 무겁지만 전자책은 여러 권을 담을 수 있습니다.',
    '종이책과 전자책은 모두 글과 그림을 읽을 수 있습니다. 그러나 종이책은 종이에 인쇄되어 있고, 전자책은 기계 화면에 나타납니다. 종이책은 여러 권을 들고 다니기 무겁지만, 전자책은 기계 하나에 여러 권을 담을 수 있습니다. 반면에 전자책은 배터리를 충전해야 합니다.'
  ];
  const c = cuts_();
  const base = new Date();
  base.setHours(9, 0, 0, 0);
  const out = [];
  for (let s = 0; s < n; s++) {
    const t = normal();
    const r = { code: 'SIM' + String(s + 1).padStart(2, '0'), test: true, sid: SIM_PREFIX + String(s + 1).padStart(2, '0') };
    for (let i = 0; i < MC_N; i++) {
      const pr = 0.25 + 0.75 / (1 + Math.exp(-1.7 * a[i] * (t - b[i])));
      if (t < -1.2 && rand() < 0.08) { r['r' + (i + 1)] = ''; continue; }
      // 5번 ③(글에 없는 내용으로 일반화)은 잘 읽는 학생도 끌리는 오답으로 둔다.
      if (i === 4 && t > 0.2 && rand() < 0.3) { r.r5 = 3; continue; }
      r['r' + (i + 1)] = rand() < pr ? key[i + 1].answer : pick_(rand, lure[i](t));
    }
    const lvl = t + 0.6 * normal();
    r.w_struct = lvl > 0.3 ? 2 : lvl > -0.9 ? 1 : 0;
    r.w_signal = lvl + 0.5 * normal() > -0.4 ? 1 : 0;
    r.w_content = lvl > 0.6 ? 2 : lvl > -1.1 ? 1 : 0;
    r.w_score = r.w_struct + r.w_signal + r.w_content;
    r.w_text = texts[Math.min(4, r.w_score)];
    r.scorer = '예시';
    const start = new Date(base.getTime() + s * 7000);
    const used = Math.round((11 + 8 * rand()) * 60000);
    r.started_at = start;
    r.submitted_at = new Date(start.getTime() + used);
    r.scored_at = r.submitted_at;
    r.time_ms = used;
    r.auto_submitted = false;
    r.mc_score = mcScore_(r, key);
    r.total = r.mc_score + r.w_score;
    r.level = levelOf_(r.total, c);
    out.push(r);
  }
  return out;
}

/* ═════════ 서답형 AI 가채점 (선택) ═════════ */
function scorePrompt_(text) {
  return `아래는 초등학교 5학년 학생이 메모를 보고 종이책과 전자책을 견주어 쓴 설명하는 글이야. 채점 기준에 따라 점수를 제안해.
메모: 같은 점 - 둘 다 글과 그림을 읽을 수 있다. 다른 점 - 종이책은 종이에 인쇄, 전자책은 기계 화면에 나타남 / 종이책은 여러 권 들고 다니기 무거움, 전자책은 기계 하나에 여러 권 담음 / 종이책은 전기 없이 읽음, 전자책은 배터리 충전 필요.
채점 기준:
- struct(0~2): 같은 점과 다른 점을 모두 쓰고 나누어 썼으면 2, 하나만 썼으면 1, 견주는 내용이 없으면 0
- signal(0~1): 같은 점이나 다른 점을 알리는 말(모두, 둘 다, 그러나, 반면에, ~지만 등)을 두 대상을 견주는 데 알맞게 1개 이상 썼으면 1. 한 대상 안의 두 특징을 '~지만'으로 이은 것은 인정하지 않음
- content(0~2): 메모와 맞는 내용을 3가지 이상 정확히 썼으면 2, 1~2가지이거나 메모와 다른 내용이 섞였으면 1, 없으면 0
다음 모양의 JSON 하나로만 답해: {"struct":정수,"signal":정수,"content":정수,"reason":"기준별 근거를 한국어로 짧게"}
학생 글:
${text}`;
}

function tAiScore(p) {
  guard_(p);
  const r = findBySid_(readRows_(book_(), 'responses'), clip(p.sid, 40));
  if (!r) return { ok: false, error: 'no_session' };
  const res = callLLM_({ turns: [{ role: 'user', text: scorePrompt_(clip(r.w_text, 2000)) }], json: true });
  if (!res) return { ok: false, error: 'off' };
  if (res.error) return { ok: false, error: res.error, detail: clip(res.detail, 300) };
  try {
    const j = JSON.parse(res.text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
    const s = {};
    Object.keys(RUBRIC_MAX).forEach(k => { s[k] = Math.max(0, Math.min(RUBRIC_MAX[k], Math.round(Number(j[k]) || 0))); });
    return { ok: true, s: s, reason: clip(j.reason, 600) };
  } catch (e) {
    return { ok: false, error: 'bad_response' };
  }
}

/* ═════════ AI 제공자 (진단·형성 앱과 같음) ═════════ */
function callLLM_(o) {
  const p = provider_();
  if (p === 'off') return null;
  if (p === 'gemini') return callGemini_(o);
  return { error: 'config', detail: '알 수 없는 AI_PROVIDER: ' + p };
}

function callGemini_(o) {
  const key = prop_('GEMINI_API_KEY');
  const model = prop_('GEMINI_MODEL');
  if (!key || !model) return { error: 'config', detail: 'GEMINI_API_KEY 또는 GEMINI_MODEL이 없습니다.' };
  const body = { contents: (o.turns || []).map(t => ({ role: t.role === 'model' ? 'model' : 'user', parts: [{ text: t.text }] })) };
  if (o.system) body.systemInstruction = { parts: [{ text: o.system }] };
  if (o.json) body.generationConfig = { responseMimeType: 'application/json' };
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  let res;
  try {
    res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
      payload: JSON.stringify(body), muteHttpExceptions: true
    });
  } catch (e) {
    return { error: 'network', detail: String(e) };
  }
  const st = res.getResponseCode();
  if (st === 429) return { error: 'rate_limited', detail: 'gemini 429' };
  if (st !== 200) return { error: 'http_' + st, detail: res.getContentText().slice(0, 300) };
  let j;
  try { j = JSON.parse(res.getContentText()); } catch (e) { return { error: 'bad_response', detail: 'JSON 아님' }; }
  const c = j.candidates && j.candidates[0];
  const text = c && c.content && c.content.parts ? c.content.parts.filter(x => !x.thought).map(x => x.text || '').join('') : '';
  if (!text.trim()) return { error: 'no_text', detail: (c && c.finishReason) || 'empty' };
  return { text: text };
}

/* ═════════ 관리용 (편집기에서 직접 실행) ═════════ */
// 탭과 머리글을 만들고 key 탭에 정답·배점을 쓴다. 비어 있는 설정 속성은 기본값으로 채운다.
function setup() {
  const ss = book_();
  Object.keys(TABS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ss.getSheetByName('codes').getRange('A:A').setNumberFormat('@');
  const key = tab_(ss, 'key');
  if (key.getLastRow() < 2) appendRows_(key, 'key', BLUEPRINT);
  const P = PropertiesService.getScriptProperties();
  const def = { TIME_LIMIT_MIN: '20', CUTS: DEFAULT_CUTS.join(','), AI_PROVIDER: 'off' };
  Object.keys(def).forEach(k => { if (!P.getProperty(k)) P.setProperty(k, def[k]); });
  if (!P.getProperty('TEACHER_CODE')) Logger.log('스크립트 속성 TEACHER_CODE를 정해 넣으세요. 이 코드로 교사 화면에 들어갑니다.');
  Logger.log('탭 준비 완료: ' + Object.keys(TABS).join(', '));
}

// 참여 코드 n개(최대 200)를 만든다. 헷갈리는 글자(0 O 1 I)는 빼고 6자리.
function generateCodes(n, group) {
  n = Math.min(Math.max(1, Math.floor(Number(n) || 30)), 200); // 웹에서 불려도 한 번에 너무 많이 만들지 못하게
  group = clip(group, 20);
  const sh = book_().getSheetByName('codes');
  const last = sh.getLastRow();
  const have = new Set(last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => normCode_(r[0])) : []);
  have.add(DEMO_CODE);
  const tc = prop_('TEACHER_CODE');
  if (tc) have.add(normCode_(tc));
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const out = [];
  while (out.length < n) {
    let c = '';
    for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
    if (!have.has(c)) { have.add(c); out.push([c, group, false, '']); }
  }
  sh.getRange(last + 1, 1, out.length, 4).setValues(out);
  Logger.log(out.map(r => r[0]).join('\n'));
  return out.map(r => r[0]);
}
