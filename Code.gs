/* 설명하는 글 구조 평가 앱(진단·형성·총괄) — 서버
 * 화면은 Index.html(+Styles, App). 비밀값과 설정은 모두 스크립트 속성에 둔다(README 참고).
 */

const TITLE = '설명하는 글 구조 진단 세트';
const DEMO_CODE = 'DEMO';          // 관리자 코드 기본값. 스크립트 속성 ADMIN_CODE로 바꿀 수 있다
const CODE_RE = /^[A-Z0-9가-힣]{5}$/; // 참여자 코드: 글자·숫자 5개, 참여자가 직접 정한다
const REPLY_PER_MIN = 6;
const KEEP_TURNS = 8;

// 응답 시트 탭과 머리글. sid는 한 번 풀이를 가리키는 값으로, 중간 저장과 최종 저장을 같은 줄로 합치는 데 쓴다.
const TABS = {
  sessions: ['code', 'test', 'started_at', 'finished_at', 'predB', 'predC', 'agree',
             'rule_all', 'rule_a4', 'rule_a1', 'rule_over', 'A1', 'A2', 'A3', 'A4', 'amb', 'dist', 'stage', 'sid'],
  items:    ['code', 'item', 'set', 'first_ok', 'tries', 'mis_code', 'hits_n', 'misses_n', 'skipped', 'swap', 'count',
             'first_ms', 'total_ms', 'sid'],
  writing:  ['code', 'frame_tries', 'place_checks', 'place_final', 'blank_checks', 'blanks_final', 'sid'],
  talk:     ['code', 'turns_n', 'same', 'diff', 'signals', 'eval_source', 'transcript', 'sid']
};

/* ═════════ 웹앱 ═════════ */
function doGet() {
  const t = HtmlService.createTemplateFromFile('Index');
  t.cfg = JSON.stringify({ ai: provider() !== 'off', showNotes: prop('SHOW_NOTES', 'true') !== 'false' });
  return t.evaluate()
    .setTitle(TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function include(name) {
  return HtmlService.createHtmlOutputFromFile(name).getContent();
}

/* ═════════ 설정 ═════════ */
function prop(name, def) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  return v === null || v === '' ? (def === undefined ? null : def) : v.trim();
}
function provider() { return String(prop('AI_PROVIDER', 'off')).toLowerCase(); }
function book() {
  const id = prop('SHEET_ID');
  if (!id) throw new Error('스크립트 속성 SHEET_ID가 없습니다.');
  return SpreadsheetApp.openById(id);
}
const clip = (s, n) => String(s === null || s === undefined ? '' : s).slice(0, n);

/* ═════════ 참여 코드 ═════════ */
function normCode(c) { return String(c || '').replace(/\s+/g, '').toUpperCase().slice(0, 12); }
function adminCode() { return normCode(prop('ADMIN_CODE', DEMO_CODE)); }
function isAdmin(code) { return !!code && code === adminCode(); }

// 화면에서 코드를 넣을 때 부른다. 관리자 코드이거나, 참여자가 정한 5글자 코드면 들어간다.
function checkCode(raw) {
  const code = normCode(raw);
  if (!code) return { ok: false, reason: 'none' };
  if (isAdmin(code)) return { ok: true, code: code, test: true };
  if (CODE_RE.test(code)) return { ok: true, code: code, test: false };
  return { ok: false, reason: 'format' };
}

// 저장·AI 호출 때 확인한다.
function validCode(code) { return isAdmin(code) || CODE_RE.test(code || ''); }

/* ═════════ 기록 ═════════ */
function submitAll(p) {
  p = p || {};
  const code = normCode(p.code);
  if (!validCode(code)) return { ok: false, error: 'bad_code' };
  const sid = clip(p.sid, 40);
  if (!sid) return { ok: false, error: 'no_sid' };
  const test = isAdmin(code);
  const stage = p.stage === 'final' ? 'final' : 'mid';
  const base = { code: code, sid: sid };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = book();
    upsert(ss, 'sessions', sid, [Object.assign({}, p.session, base, {
      test: test, started_at: toDate(p.started_at), finished_at: toDate(p.finished_at), stage: stage })]);
    upsert(ss, 'items', sid, (p.items || []).map(it => Object.assign({}, it, base)));
    if (stage === 'final') {
      if (p.writing) upsert(ss, 'writing', sid, [Object.assign({}, p.writing, base)]);
      if (p.talk) {
        const t = Object.assign({}, p.talk, base);
        if (prop('SAVE_TRANSCRIPT', 'false') !== 'true') t.transcript = '';
        upsert(ss, 'talk', sid, [t]);
      }
    }
    return { ok: true };
  } catch (e) {
    console.error('submitAll', e);
    return { ok: false, error: String(e && e.message || e) };
  } finally {
    lock.releaseLock();
  }
}

// 같은 sid의 줄을 지우고 새로 쓴다.
function upsert(ss, name, sid, objs) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw new Error('탭이 없습니다: ' + name + ' (setup()을 먼저 실행하세요)');
  const head = TABS[name];
  const col = head.indexOf('sid') + 1;
  const last = sh.getLastRow();
  if (last > 1) {
    const ids = sh.getRange(2, col, last - 1, 1).getValues();
    // 아래에서부터 이어진 묶음 단위로 지운다
    let i = ids.length - 1;
    while (i >= 0) {
      if (ids[i][0] !== sid) { i--; continue; }
      let j = i;
      while (j - 1 >= 0 && ids[j - 1][0] === sid) j--;
      sh.deleteRows(j + 2, i - j + 1);
      i = j - 1;
    }
  }
  const rows = objs.map(o => head.map(h => cell(o[h])));
  if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, head.length).setValues(rows);
}

function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean' || typeof v === 'number' || v instanceof Date) return v;
  let s = clip(v, 45000);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // 학생 입력이 수식으로 해석되지 않게
  return s;
}

function toDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
}

/* ═════════ 관리용 (편집기에서 직접 실행) ═════════ */
// 화면이 비어 나올 때 실행한다. 세 HTML 파일이 제자리에 온전히 들어갔는지와 시트 설정을 실행 로그에 적는다.
function checkSetup() {
  const want = {
    Index: { start: '<!DOCTYPE html>', end: '</html>', has: "include('App')", size: 1000 },
    Styles: { start: '<style>', end: '</style>', has: '--st-good', size: 23000 },
    App: { start: '<script>', end: '</script>', has: 'function renderReport', size: 85000 }
  };
  const out = [];
  Object.keys(want).forEach(n => {
    const w = want[n];
    let c;
    try { c = HtmlService.createHtmlOutputFromFile(n).getContent().trim(); }
    catch (e) { out.push('✗ ' + n + '.html 파일이 없습니다. 이름을 정확히 ' + n + ' 로 만들어 주세요.'); return; }
    const bad = [];
    if (!c.startsWith(w.start)) bad.push('첫 줄이 ' + w.start + ' 가 아님');
    if (!c.endsWith(w.end)) bad.push('마지막 줄이 ' + w.end + ' 가 아님(끝이 잘렸을 수 있음)');
    if (c.indexOf(w.has) < 0) bad.push('최신 버전이 아님');
    if (c.length < w.size * 0.9) bad.push('길이 ' + c.length + '자, 기대 ' + w.size + '자 안팎(덜 붙여 넣었을 수 있음)');
    if ((c.match(/<!DOCTYPE/gi) || []).length > 1) bad.push('편집기 기본 틀이 남아 있음(전부 지우고 붙여 넣기)');
    const dash = (c.match(/[\u2013\u2014](?=[a-z(])/g) || []).length;
    if (dash) bad.push('하이픈 두 개(--)가 긴 줄표(—)로 바뀐 곳 ' + dash + '군데: 붙여 넣을 때 ‘스마트 대시’가 켜져 있었을 수 있음');
    out.push((bad.length ? '✗ ' : '✓ ') + n + '.html ' + c.length + '자' + (bad.length ? ' — ' + bad.join(', ') : ''));
  });
  out.push(prop('SHEET_ID') ? '✓ SHEET_ID 있음' : '✗ 스크립트 속성 SHEET_ID가 없습니다');
  out.push('· AI_PROVIDER = ' + provider());
  console.log(out.join('\n'));
  return out;
}

// 탭과 머리글을 만든다. 이미 있으면 머리글만 다시 쓴다. 비어 있는 설정 속성은 안전한 기본값으로 채운다.
function setup() {
  const ss = book();
  Object.keys(TABS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const P = PropertiesService.getScriptProperties();
  const def = { AI_PROVIDER: 'off', SAVE_TRANSCRIPT: 'false', SHOW_NOTES: 'true' };
  Object.keys(def).forEach(k => { if (!P.getProperty(k)) P.setProperty(k, def[k]); });
  Logger.log('탭 준비 완료: ' + Object.keys(TABS).join(', '));
}


/* ═════════ 말하기 (문구는 시안 그대로) ═════════ */
const T_GREET = '안녕! 나는 궁금이야. 연필이랑 볼펜, 둘 다 글씨 쓰는 거잖아. 그런데 뭐가 같고 뭐가 달라? 설명해 줄래?';

function talkRules(essay) {
  return `너는 초등학교 5학년 학생 '궁금이'야. 같은 반 친구가 국어 시간에 배운 '설명하는 글'을 바탕으로 연필과 볼펜이 어떻게 같고 다른지 말로 설명해 주고 있어. 친구의 말은 음성을 글자로 바꾼 것이라 띄어쓰기나 맞춤법이 틀릴 수 있으니 신경 쓰지 마.
지켜야 할 것:
- 한국어 반말로, 5학년 친구처럼 짧게 1~3문장으로 답해.
- 친구 설명에서 잘한 점을 하나 짚고, 질문은 하나만 해.
- 질문은 친구가 같은 점과 다른 점을 나누어 말하거나 '둘 다', '그러나', '반면에' 같은 말을 써 보도록 이끌어.
- 정답을 대신 말해 주지 마. 틀린 내용이 있으면 '그런데 ~는 어떨까?'처럼 부드럽게 다시 생각하게 해.
- 연필과 볼펜이 아닌 이야기가 나오면 부드럽게 연필과 볼펜 이야기로 돌아와.
- 이모지, 영어, 어려운 낱말은 쓰지 마.
참고로 친구가 앞에서 쓴 글은 이래:
${essay}`;
}

function evalPrompt(said) {
  return `아래는 초등학교 5학년 학생이 연필과 볼펜이 어떻게 같고 다른지 친구에게 말로 설명한 내용이야. 음성을 글자로 바꾼 것이라 맞춤법은 보지 마.
다음 모양의 JSON 하나로만 답해:
{"same": 같은 점을 하나 이상 말했으면 true 아니면 false, "diff": 다른 점을 하나 이상 말했으면 true 아니면 false, "signals": 학생이 실제로 쓴 견주는 말의 배열(예: "둘 다","모두","그러나","반면에","하지만","~지만"), "praise": 학생에게 해요체로 잘한 점 한 문장, "next": 학생에게 해요체로 다음에 해 볼 점 한 문장}
학생이 한 말:
${said}`;
}

// 시안의 localEval()과 같은 낱말 찾기
function localEval(said) {
  said = String(said || '');
  const sigs = ['둘 다', '모두', '그러나', '반면에', '하지만', '그런데'].filter(w => said.indexOf(w) >= 0);
  if (/[가-힣]지만/.test(said)) sigs.push('~지만');
  return {
    same: /둘 다|모두|똑같|같은 점|같아/.test(said),
    diff: /다르|다른 점|반면|하지만|그러나|[가-힣]지만/.test(said),
    signals: sigs, praise: '', next: '', local: true
  };
}

// 같은 참여 코드에서 1분에 REPLY_PER_MIN번까지. DEMO는 여러 사람이 함께 쓰므로 풀이(sid)마다 센다.
function allowReply(code, sid) {
  const key = 'rl:' + (isAdmin(code) ? code + ':' + sid : code);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return false;
  try {
    const cache = CacheService.getScriptCache();
    const now = Date.now();
    const hits = JSON.parse(cache.get(key) || '[]').filter(t => now - t < 60000);
    if (hits.length >= REPLY_PER_MIN) return false;
    hits.push(now);
    cache.put(key, JSON.stringify(hits), 120);
    return true;
  } finally {
    lock.releaseLock();
  }
}

function talkReply(p) {
  p = p || {};
  const code = normCode(p.code);
  if (!validCode(code)) return { ok: false, code: 'bad_code' };
  if (provider() === 'off') return { ok: false, code: 'off' };
  if (!allowReply(code, clip(p.sid, 40))) return { ok: false, code: 'rate_limited' };
  const turns = (Array.isArray(p.turns) ? p.turns : []).slice(-KEEP_TURNS)
    .map(t => ({ role: t && t.role === 'model' ? 'model' : 'user', text: clip(t && t.text, 1000).trim() }))
    .filter(t => t.text);
  const r = callLLM({ system: talkRules(clip(p.essay, 2000)), turns: [{ role: 'model', text: T_GREET }].concat(turns) });
  if (!r) return { ok: false, code: 'off' };
  if (r.error) {
    console.error('talkReply', r.error, r.detail);
    return { ok: false, code: r.error, detail: clip(r.detail, 300) };
  }
  return { ok: true, text: r.text.trim() };
}

// 실패하거나 JSON이 아니면 낱말 찾기 결과를 돌려준다.
function talkEval(p) {
  p = p || {};
  const said = clip(p.said, 4000);
  const local = localEval(said);
  if (!validCode(normCode(p.code)) || provider() === 'off') return local;
  const r = callLLM({ turns: [{ role: 'user', text: evalPrompt(said) }], json: true });
  if (!r || r.error) {
    if (r) console.error('talkEval', r.error, r.detail);
    return local;
  }
  try {
    const j = JSON.parse(r.text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
    if (!j || typeof j !== 'object') return local;
    return {
      same: j.same === true, diff: j.diff === true,
      signals: Array.isArray(j.signals) ? j.signals.map(String).slice(0, 6) : [],
      praise: String(j.praise || ''), next: String(j.next || ''), local: false
    };
  } catch (e) {
    return local;
  }
}

/* ═════════ AI 제공자 ═════════
 * callLLM({system, turns:[{role:'user'|'model', text}], json})
 *  → null(AI_PROVIDER=off) | {text} | {error, detail}
 * 다른 제공자는 여기에 분기를 더한다.
 */
function callLLM(o) {
  const p = provider();
  if (p === 'off') return null;
  if (p === 'gemini') return callGemini(o);
  return { error: 'config', detail: '알 수 없는 AI_PROVIDER: ' + p };
}

function callGemini(o) {
  const key = prop('GEMINI_API_KEY');
  const model = prop('GEMINI_MODEL');
  if (!key || !model) return { error: 'config', detail: 'GEMINI_API_KEY 또는 GEMINI_MODEL이 없습니다.' };

  // 같은 역할이 이어지면 합친다(앞 대답이 실패해 학생 말이 두 번 이어진 경우).
  const contents = [];
  (o.turns || []).forEach(t => {
    const role = t.role === 'model' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts[0].text += '\n' + t.text;
    else contents.push({ role: role, parts: [{ text: t.text }] });
  });
  // 대화는 user 차례로 시작하게 한다. 궁금이 인사말이 맨 앞이면 친구의 짧은 인사를 앞에 둔다.
  if (contents.length && contents[0].role === 'model') contents.unshift({ role: 'user', parts: [{ text: '안녕!' }] });

  const body = { contents: contents };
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

/* ═════════ 우리 반 리포트 (관리자 화면) ═════════ */
// 시트의 기록을 그대로 돌려준다. 집계는 화면에서 한다. 관리자 코드로 들어왔을 때만 읽을 수 있다.
// 말하기 원문(transcript)은 보내지 않는다.
function classReport(p) {
  p = p || {};
  if (!isAdmin(normCode(p.code))) return { ok: false, error: 'not_admin' };
  const ss = book();
  const read = name => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return [];
    const head = TABS[name];
    return sh.getRange(2, 1, sh.getLastRow() - 1, head.length).getValues().map(r => {
      const o = {};
      head.forEach((h, i) => { const v = r[i]; o[h] = v instanceof Date ? v.toISOString() : v; });
      return o;
    });
  };
  const isTrue = v => v === true || String(v).toUpperCase() === 'TRUE';
  const sessions = read('sessions').filter(r => r.sid && (p.includeTest || !isTrue(r.test)));
  const sids = new Set(sessions.map(r => r.sid));
  const pick = name => read(name).filter(r => sids.has(r.sid));
  const talk = pick('talk');
  talk.forEach(t => { delete t.transcript; });
  return { ok: true, now: new Date().toISOString(), sessions: sessions, items: pick('items'), writing: pick('writing'), talk: talk };
}
