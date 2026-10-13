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
  const t = HtmlService.createTemplate(cleanHtml(HtmlService.createTemplateFromFile('Index').getRawContent()));
  t.cfg = JSON.stringify({ ai: provider() !== 'off', showNotes: prop('SHOW_NOTES', 'true') !== 'false' });
  return t.evaluate()
    .setTitle(TITLE)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

function include(name) {
  return cleanHtml(HtmlService.createHtmlOutputFromFile(name).getContent());
}

// 붙여 넣을 때 끼어든 보이지 않는 글자(폭 없는 공백 등)를 지우고, 줄바꿈 없는 공백은 보통 공백으로 바꾼다.
// 이런 글자가 코드 사이에 끼면 브라우저가 ‘Invalid or unexpected token’ 오류를 낸다. GitHub 원본에는 없다.
const INVISIBLE = /[\u200B\u200C\u200D\u2060\uFEFF]/g;
function cleanHtml(c) { return String(c).replace(INVISIBLE, '').replace(/\u00A0/g, ' '); }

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
// GitHub에 있는 HTML 파일의 줄마다 짧은 해시. HTML을 고치면 tools/fingerprint.py로 다시 만든다.
const FINGERPRINT = { Index: 'uujj5zj1rl4atqnt4e1vkcwympsg7r3xlulwmechl4n3pkji72ekyv9pn9jfsdry5mkf3rfr4ivvg82r9', Styles: 'iwgormloxsz2nq4a5tyt4psbtzvww9t200c0n2s60e3kkle8i5ln2s60e3kkgp90bjzcj5hefswlyj8smxddz5meklhdgrux4lwteqium2g0wr1rn6eflb316y6f3o4ye2933s55o1ujyc9erl2i6cqw525oi3ltvaco1augu2nt20ehjz79puhq0ew8yt0yiko0m1z7xx1t3efbdd99zvrlqnyr8ur14c2eknajzmwerzu2vxh1oihx2eyg4uaytd187ut11frephz6aele1v1v3db0gdxglt1oa7ax47ims0jy9zdkot3ikx7uq4r14muzk1sie7ilczw7umflivun6f0rti3x5ku7d8xkqpc52pwuxvyynoawrtol42rp32l903djcf3o09uaia9c0lfqzlpms9rotvhne9leyilfi2yv33fpa3sye60qrwlybh3krd7u2w0tvyq6bsmej7pfhv6se60yszk8jkcfe4l847k0czdytkqcvk0q8zihhsabc5laio81ktb8192raix4b72cl6n7yifhgtd8kol78r23239cbfbfobau95lffoiikgh5wixfo607ru5dbd5crrl2wofvmjmqwnlm7jm4vofygl60s9hyxronteki9jij2maw7p9w9gir4r9vbocbjfpx1vadh94jcl9z2lqts1hcufkcro4it31e38yrj9nausfzck677sqbaj8t20onwrm0lpeprkiue465dm379nvmjaohscnnz7q5v1xbmylhvh36mvmxv0tplf5m3pqe2a2gwquzfgu1qve7r4vnnyv5o24xs0gka9pj473pj9euidmgxwrh21mp023qb17g6sx0aq01qme3apc3brgzfp8mao00vw80h1gma2in8308g5mh7ht207h3mfp3botm9v9n2ukes6klsopadvrvgqizzhvlydk1of', App: 'hl4qml37hlzb2yyqu5ztdoydij75og4ynsc4p1charott8q3mpiqa9scyvk1qi1pvyabkwt5vr5wvlpx4bjldlj08hpdeofo5y8d80dxfvrklqvv6up6kqxpfemefxi7vmwrl3volc6zao7t5lz64whf4tt6kxfzf24ceegpedzf42erpvu4sbja3myys95ze6g769nr15rno2yfbf1ni5cfqacaejtkhuq5aeikcq1y0lag6vbilowgofaw1bhjbl0nq7y1oozcmjqvpciuiqetsw6z89eslsvffop0vsjms2uiijgsp7e1oz5tmt7yh5yqqc3wuvmlx6r4disjb6krp34bszwzoqjm2h9fjqxsapjh2qme2llj88yhurycxi76wn36cblmdfxpt2fee2yj916tn9d0a7amym1fvju8noq5f5t3l23rbly36pka0nq76qehya9gc5qoh6hjf7gcx0zzpejdqbpxn2oqe2f4pdi6e0nolu3p15frqskkhirv0zvlfucy1xry3bybho020dn5el8guu32t55o0qcnf0ms6c8q72ojvos7f3rzy138g9ocb9t9qsircfjstzp6jrrne5cq02z9n1pfp1yw9tyj8o943oq08fcn3dpcfhb47z60azcbi8pbcy47wxgcpdfs58nrqfnz89xs75v0zn161n6x830m1nbe24fnzoe77n2dbqbzd4njy0sccqqzeelsaaomel1sk40bjmuiv6muga8lvjy2grfx53mciepng50t4u751d1v0hoiva7eo8q487mlcru8678xkcao8s53jq5dsjj9gkcuwxxfaifzn8r1ohtoqyvrgrif0vw7uel0p98kq358f8phxkw7wazu7vw5os59q4r00pxnvzwypwvv2pphyo1239gart02sl7ms1h5861whi0o5m4ltd2dpjkxj1cjfyfnps9qrpi5aqupy2nby9wfmpm2klcjzwpj9v7gnhuic9aahfgj4f2rylrmud7rvr90pwi085e7b6rusqx86v4fja9p10dhpohsagec3lqh512o198lteafouaxm9nq9onjqz1jlvi9a2k69pyjdlogys2z5a7nmmx4gjn71up8yqv5sn6mwuc7af0npttzovnhd7prrmqvhldx8olgq2hsvt834d8rb2g3en2n68sffizax7f2w4r7xygjdyyhpqj7j0w73zk9ntcpqgbf9n91qttuq4evimujkfe7ygccjvg6xbta4uexygoqvhi61zuh2lvt5u6jjg8iynxygb47v8nz41x1vg6hhxzp5kwt5f6hkeriv675ws7kb0vu61pxcaj21ierobq0fgxbbvs7sqk6tc4834o5agh8mrfvt7ghtcqqf0s0iddma4n14n3nfha6ns9zwfqn1g82cexknxeb4ua4sdald1dzaxsx7ex4yziw0xfvnhsn6b136f7shxtlkkead86qhoaiih2t9g2gx90s4weqpestu4i32ghpuffwkc4366i08w2vnvbxmlfxwwpm01swlagwiwx0qgs5zgmof195ohm8dnvqrkf9mkmpkoc0ly1egweiv4ghm6mj9hbg05ui6ihyumps30gw1g3eapqrw4nb0zb0ardd6tgqj9amq4r5wkswldwmpn6lqv0gd0tviz09tozzz91apeze3zmhzjwsgbv0xwjw6fcdodxq6pqsbof0ii7oz8npeguvu1mrlbsjyft8na288mgqzi69bs41jff6cwzxb16yy8tipaw3vab4jcat5qrzbz1jcvxhdjs12fvnoovjvc36mf0um9g94koxd5yyjuujovd857een5k2u4dglljcrhh34nnp5ygk1bulq5hrza6zycmc1yryeymane2wisel298utji3m4whoc9hq77ml2ukbfk53fz7yidg9zqjkvqb37yr5ls068uzn4h18xofnq4voge5o0u6uzsj18klf4y97c9i49z5xfe5x0werbhi3qq4oldm5szbut7pzmxmji2m2ql3dju7ibndyg1tntyhfb7agkth2hm21a0n8iffynhwvk2u0mbjt0t7xkj8x26m029rp9x7i3euov1wpp7xbd26no7w6vk6x98ynqi1nd5h96762e756tjawoksn6p6z1gybr66i398zfg5y4lkf0mccrksjox4nylxpm0km5n7chl1mpnwcqpefdbbgihfhjavu9glesmzv9gzl0obw84j631m33jl502bydsuwhzpj461anok03ocx32el200oz9834p9ktr1cd7x1y8y54npdt594kvo8kh06s70s67rt5flycz53937c7t1sh6tr7j3bfms65iys20r8qumzali69gkfesqk8ew2cw7acfg3ya2lsuda7ylnc86p692nr3d3n97avfgqp8sm3bk9bzj8u51qd1myfgisgbtz28gfa5rbuaskcfo1pq6fgcetekk6se7wcrfzffmqnot201zprfr' };
function keepLine(t) { t = t.trim(); return !!t && !/^\/\//.test(t) && !/^\/\*.*\*\/$/.test(t); }
function lineHash(line) {
  const s = line.trim();
  let x = 5381;
  for (let i = 0; i < s.length; i++) x = ((x * 33) ^ s.charCodeAt(i)) >>> 0;
  return ('00' + (x % 46656).toString(36)).slice(-3);
}
// 붙여 넣은 파일에서 GitHub와 다른 첫 줄을 찾는다(빈 줄과 들여쓰기는 무시).
function firstDiff(name, c) {
  const fp = FINGERPRINT[name];
  if (!fp) return null;
  const lines = c.split('\n').map((t, i) => ({ t: t, n: i + 1 })).filter(x => keepLine(x.t));
  const want = fp.length / 3;
  for (let i = 0; i < Math.min(lines.length, want); i++) {
    if (lineHash(lines[i].t) !== fp.substr(i * 3, 3)) return lines[i];
  }
  if (lines.length !== want) return { n: lines.length ? lines[lines.length - 1].n : 0, t: '(줄 수가 다름: ' + lines.length + ' / ' + want + ')' };
  return null;
}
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
    let served;
    try { c = HtmlService.createTemplateFromFile(n).getRawContent(); served = cleanHtml(HtmlService.createHtmlOutputFromFile(n).getContent()).trim(); }
    catch (e) { out.push('✗ ' + n + '.html 파일이 없습니다. 이름을 정확히 ' + n + ' 로 만들어 주세요.'); return; }
    const hidden = (c.match(INVISIBLE) || []).length + (c.match(/\u00A0/g) || []).length;
    c = cleanHtml(c).trim();
    const bad = [];
    if (!c.startsWith(w.start)) bad.push('첫 줄이 ' + w.start + ' 가 아님');
    if (!c.endsWith(w.end)) bad.push('마지막 줄이 ' + w.end + ' 가 아님(끝이 잘렸을 수 있음)');
    if (c.indexOf(w.has) < 0) bad.push('최신 버전이 아님');
    if (c.length < w.size * 0.9) bad.push('길이 ' + c.length + '자, 기대 ' + w.size + '자 안팎(덜 붙여 넣었을 수 있음)');
    if ((c.match(/<!DOCTYPE/gi) || []).length > 1) bad.push('편집기 기본 틀이 남아 있음(전부 지우고 붙여 넣기)');
    if (/\u2026(?=[a-zA-Z_$])/.test(c)) bad.push('점 세 개(...)가 말줄임표(…)로 바뀐 곳이 있음: 스마트 구두점');
    const dash = (c.match(/[\u2013\u2014](?=[a-z(])/g) || []).length;
    if (dash) bad.push('하이픈 두 개(--)가 긴 줄표(—)로 바뀐 곳 ' + dash + '군데: 붙여 넣을 때 ‘스마트 대시’가 켜져 있었을 수 있음');
    if (n === 'App') {
      const js = served.replace(/^<script>/, '').replace(/<\/script>$/, '');
      try { new Function(js); } catch (e) { bad.push('문법 오류: ' + e.message); }
    }
    const d = firstDiff(n, c);
    if (d) {
      // 눈에 안 보이는 글자까지 드러내려고, 영문·숫자·기호가 아닌 글자는 코드로 적는다
      const odd = [];
      for (let i = 0; i < d.t.length && odd.length < 8; i++) {
        const k = d.t.charCodeAt(i);
        if ((k < 32 || k > 126) && !(k >= 0xAC00 && k <= 0xD7A3)) odd.push('U+' + ('000' + k.toString(16).toUpperCase()).slice(-4) + '@' + i);
      }
      bad.push('GitHub와 다른 첫 줄: ' + d.n + '번째 줄 「' + d.t.trim().slice(0, 120) + '」 (길이 ' + d.t.length + (odd.length ? ', 특수 글자 ' + odd.join(' ') : '') + ')');
    }
    out.push((bad.length ? '✗ ' : '✓ ') + n + '.html ' + c.length + '자' + (bad.length ? ' — ' + bad.join(', ') : '') +
      (hidden ? ' (보이지 않는 글자 ' + hidden + '개는 앱을 열 때 자동으로 지워요)' : ''));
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
  const gc = {};
  if (o.json) gc.responseMimeType = 'application/json';
  // 생각(thinking) 단계가 길면 대답이 느려진다. GEMINI_THINKING(minimal·low 등)을 넣었을 때만 보낸다.
  const think = String(prop('GEMINI_THINKING', 'default')).toLowerCase();
  if (think !== 'default') gc.thinkingConfig = { thinkingLevel: think };
  if (Object.keys(gc).length) body.generationConfig = gc;

  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  const send = () => UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
    payload: JSON.stringify(body), muteHttpExceptions: true
  });
  const t0 = Date.now();
  let res;
  try {
    res = send();
    // 모델이 생각 수준 설정을 받지 않으면 설정을 빼고 한 번 더 보낸다.
    if (res.getResponseCode() === 400 && gc.thinkingConfig) {
      console.warn('GEMINI_THINKING=' + think + ' 를 이 모델이 받지 않아 빼고 다시 보냅니다: ' + res.getContentText().slice(0, 200));
      delete gc.thinkingConfig;
      if (!Object.keys(gc).length) delete body.generationConfig;
      res = send();
    }
  } catch (e) {
    return { error: 'network', detail: String(e) };
  }
  console.log('gemini ' + model + ' ' + (Date.now() - t0) + 'ms' + (gc.thinkingConfig ? ' (thinking ' + think + ')' : ''));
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

/* ═════════ 예시 기록 (편집기에서 직접 실행) ═════════ */
// 리포트를 미리 보려고 가짜 참여자 10명의 기록을 시트에 넣는다. test=TRUE라서 리포트에서 ‘예시 기록도 보기’를 켜야 보인다.
// sid가 sample- 로 시작하므로 clearSampleData()로 언제든 지울 수 있다. 다시 실행하면 지우고 새로 넣는다.
const SAMPLE_Q = { 1: [1, 0, 0, 0], 2: [0, 1, 0, 0], 3: [0, 0, 1, 0], 4: [0, 0, 0, 1], 5: [1, 1, 0, 0], 6: [0, 0, 1, 1], 7: [1, 0, 0, 1], 8: [0, 0, 1, 1], 9: [1, 1, 1, 0] };
const SAMPLE_MIS = {
  5: [['M5', 0], ['M1', 0], ['M2', null]], 6: [['A1 오류', 0], ['A4 오류', 3], ['M2', null]],
  7: [['A1 오류', 0], ['M3', 3], ['M2', null]], 8: [['A1 오류', 0], ['M4', 3], ['M2', null]],
  9: [['A1 오류', 0], ['A3 미반영', 2], ['M1', 0], ['M2', null]]
};

function addSampleData() {
  clearSampleData();
  let seed = 20261013;
  const r = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  // [코드, 실제 속성 조합(A1~A4), 끝까지 마쳤는지]
  const people = [['SMP01', '1111', 1], ['SMP02', '1111', 1], ['SMP03', '1111', 1], ['SMP04', '1110', 1], ['SMP05', '1110', 1],
                  ['SMP06', '1110', 1], ['SMP07', '1010', 1], ['SMP08', '1100', 1], ['SMP09', '0010', 1], ['SMP10', '1111', 0]];
  const slip = { 8: 0.3 }, guess = { 7: 0.5 };
  const rows = { sessions: [], items: [], writing: [], talk: [] };
  const day = new Date(); day.setHours(14, 0, 0, 0);
  people.forEach(([code, truth, fin], n) => {
    const sid = 'sample-' + (n + 1);
    const al = truth.split('').map(Number);
    const ids = fin ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 2, 3, 4, 5, 6, 7];
    const X = {}, ev = [];
    ids.forEach(id => {
      const eta = SAMPLE_Q[id].every((q, k) => !q || al[k]) ? 1 : 0;
      const ok = eta ? r() > (slip[id] || 0.08) : r() < (guess[id] || 0.12);
      X[id] = ok ? 1 : 0;
      let mis = '';
      if (!ok && SAMPLE_MIS[id]) {
        const fit = SAMPLE_MIS[id].filter(m => m[1] !== null && !al[m[1]]);
        const pool = fit.length && r() < 0.8 ? fit : SAMPLE_MIS[id];
        const m = pool[Math.floor(r() * pool.length)];
        mis = m[0]; if (m[1] !== null) ev.push(m[1]);
      }
      rows.items.push({ code: code, item: id, set: id < 5 ? 'A' : id < 8 ? 'B' : 'C', first_ok: !!ok, tries: '', mis_code: mis,
        first_ms: Math.round(8000 + r() * 30000), total_ms: Math.round(20000 + r() * 90000), sid: sid });
    });
    const d = sampleClassify(X, ev);
    const A = d.alpha;
    const start = new Date(day.getTime() + n * 90000);
    rows.sessions.push({ code: code, test: true, started_at: start, finished_at: fin ? new Date(start.getTime() + (14 + r() * 12) * 60000) : '',
      predB: Math.floor(r() * 3), predC: Math.floor(r() * 3), agree: fin ? Math.floor(r() * 2) : '',
      rule_all: A.every(x => x) && !d.amb.length, rule_a4: A[3] === 0, rule_a1: A[0] === 0, rule_over: r() < 0.15,
      A1: A[0], A2: A[1], A3: A[2], A4: A[3], amb: d.amb.join(','), dist: d.dist, stage: fin ? 'final' : 'mid', sid: sid });
    if (fin) {
      rows.writing.push({ code: code, frame_tries: r() < 0.8 ? 'table' : 'seq1,table', place_checks: 1 + Math.floor(r() * 3), blank_checks: 1 + Math.floor(r() * 2), sid: sid });
      const same = r() < 0.85, diff = r() < 0.7;
      rows.talk.push({ code: code, turns_n: 3, same: same, diff: diff, signals: [same ? '둘 다' : '', diff ? '반면에' : '', r() < 0.4 ? '그러나' : ''].filter(Boolean).join(','), eval_source: 'local', sid: sid });
    }
  });
  const ss = book();
  Object.keys(rows).forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh) throw new Error('탭이 없습니다: ' + name + ' (setup()을 먼저 실행하세요)');
    const head = TABS[name];
    const vals = rows[name].map(o => head.map(h => cell(o[h])));
    if (vals.length) sh.getRange(sh.getLastRow() + 1, 1, vals.length, head.length).setValues(vals);
  });
  console.log('예시 기록을 넣었어요: 참여자 ' + people.length + '명. 리포트에서 ‘예시 기록도 보기’를 켜면 보여요.');
}

// 앱의 읽기 진단과 같은 방법: 이상 응답과 가장 가까운 속성 조합, 같으면 오답 근거로 가르고, 그래도 갈리면 판단 보류.
function sampleClassify(X, ev) {
  const all = [];
  for (let p = 0; p < 16; p++) {
    const al = [(p >> 3) & 1, (p >> 2) & 1, (p >> 1) & 1, p & 1];
    let d = 0;
    Object.keys(X).forEach(id => { const eta = SAMPLE_Q[id].every((q, k) => !q || al[k]) ? 1 : 0; d += Math.abs(X[id] - eta); });
    all.push({ al: al, d: d, cons: ev.filter(a => al[a] === 0).length });
  }
  const minD = Math.min.apply(null, all.map(x => x.d));
  let tied = all.filter(x => x.d === minD);
  const maxC = Math.max.apply(null, tied.map(x => x.cons));
  tied = tied.filter(x => x.cons === maxC);
  const amb = [];
  [0, 1, 2, 3].forEach(k => {
    const split = new Set(tied.map(t => t.al[k])).size > 1;
    const few = Object.keys(X).filter(id => SAMPLE_Q[id][k]).length < 3;
    if (split || few) amb.push('A' + (k + 1));
  });
  const alpha = [0, 1, 2, 3].map(k => tied.filter(t => t.al[k]).length * 2 >= tied.length ? 1 : 0);
  return { alpha: alpha, amb: amb, dist: minD };
}

// addSampleData가 넣은 줄(sid가 sample- 로 시작)만 지운다.
function clearSampleData() {
  const ss = book();
  let n = 0;
  Object.keys(TABS).forEach(name => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    const col = TABS[name].indexOf('sid') + 1;
    const ids = sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues();
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      if (String(ids[i][0]).indexOf('sample-') !== 0) continue;
      let j = i;
      while (j - 1 >= 0 && String(ids[j - 1][0]).indexOf('sample-') === 0) j -= 1;
      sh.deleteRows(j + 2, i - j + 1);
      n += i - j + 1;
      i = j;
    }
  });
  console.log('예시 기록 ' + n + '줄을 지웠어요.');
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
