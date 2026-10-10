/* 설명하는 글 구조 평가 앱(진단·형성·총괄) — 서버
 * 화면은 Index.html(+Styles, App). 비밀값과 설정은 모두 스크립트 속성에 둔다(README 참고).
 */

const TITLE = '설명하는 글 구조 진단 세트';
const DEMO_CODE = 'DEMO';
const REPLY_PER_MIN = 6;
const KEEP_TURNS = 8;

// 응답 시트 탭과 머리글. sid는 한 번 풀이를 가리키는 값으로, 중간 저장과 최종 저장을 같은 줄로 합치는 데 쓴다.
const TABS = {
  codes:    ['code', 'group', 'used', 'used_at'],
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

function findCode(code) {
  const sh = book().getSheetByName('codes');
  const last = sh.getLastRow();
  if (last < 2) return null;
  const v = sh.getRange(2, 1, last - 1, TABS.codes.length).getValues();
  for (let i = 0; i < v.length; i++) {
    if (normCode(v[i][0]) === code) {
      const u = v[i][2];
      return { row: i + 2, used: u === true || String(u).toUpperCase() === 'TRUE' };
    }
  }
  return null;
}

// 화면에서 코드를 넣을 때 부른다. 제출을 마친 코드는 다시 쓸 수 없다.
function checkCode(raw) {
  const code = normCode(raw);
  if (!code) return { ok: false, reason: 'none' };
  if (code === DEMO_CODE) return { ok: true, code: code, test: true };
  const f = findCode(code);
  if (!f) return { ok: false, reason: 'none' };
  if (f.used) return { ok: false, reason: 'used' };
  return { ok: true, code: code, test: false };
}

// 저장·AI 호출 때 확인. 이미 쓴 코드도 통과시킨다(돌아보기의 자기 평가를 제출 뒤에 다시 저장하므로).
function validCode(code) {
  if (!code) return false;
  if (code === DEMO_CODE) return true;
  const cache = CacheService.getScriptCache();
  if (cache.get('ok:' + code)) return true;
  const ok = !!findCode(code);
  if (ok) cache.put('ok:' + code, '1', 600);
  return ok;
}

/* ═════════ 기록 ═════════ */
function submitAll(p) {
  p = p || {};
  const code = normCode(p.code);
  if (!validCode(code)) return { ok: false, error: 'bad_code' };
  const sid = clip(p.sid, 40);
  if (!sid) return { ok: false, error: 'no_sid' };
  const test = code === DEMO_CODE;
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
      if (!test) markUsed(ss, code);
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

function markUsed(ss, code) {
  const f = findCode(code);
  if (!f || f.used) return;
  ss.getSheetByName('codes').getRange(f.row, 3, 1, 2).setValues([[true, new Date()]]);
}

/* ═════════ 관리용 (편집기에서 직접 실행) ═════════ */
// 탭과 머리글을 만든다. 이미 있으면 머리글만 다시 쓴다. 비어 있는 설정 속성은 안전한 기본값으로 채운다.
function setup() {
  const ss = book();
  Object.keys(TABS).forEach(name => {
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    sh.getRange(1, 1, 1, TABS[name].length).setValues([TABS[name]]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  ss.getSheetByName('codes').getRange('A:A').setNumberFormat('@');
  const P = PropertiesService.getScriptProperties();
  const def = { AI_PROVIDER: 'off', SAVE_TRANSCRIPT: 'false', SHOW_NOTES: 'true' };
  Object.keys(def).forEach(k => { if (!P.getProperty(k)) P.setProperty(k, def[k]); });
  Logger.log('탭 준비 완료: ' + Object.keys(TABS).join(', '));
}

// 참여 코드 n개를 만든다. 헷갈리는 글자(0 O 1 I)는 빼고 6자리.
function generateCodes(n, group) {
  n = n || 30;
  group = group || '';
  const sh = book().getSheetByName('codes');
  const last = sh.getLastRow();
  const have = new Set(last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(r => normCode(r[0])) : []);
  have.add(DEMO_CODE);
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
  const key = 'rl:' + (code === DEMO_CODE ? code + ':' + sid : code);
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
