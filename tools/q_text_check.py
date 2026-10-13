#!/usr/bin/env python3
"""읽기 9문항의 지문을 형태소 분석기(Kiwi)로 읽어, 지금 Q행렬과 견준 표를 만든다.
학생 응답은 쓰지 않는다. Q행렬을 고치지 않고 '다시 볼 칸'만 알려 준다.

    pip install kiwipiepy
    python3 tools/q_text_check.py          # tools/q_text_report.md를 새로 쓴다

보는 것
  1. 글이 주는 단서: 견주는 말(A2), 차례 말(A3), 중심 대상 수(A1), 연결어미의 두 가지 읽기
  2. 오답 코드와 Q행렬이 서로 맞는지(App.html의 MIS와 Q)
"""
import re, pathlib, collections
from kiwipiepy import Kiwi

root = pathlib.Path(__file__).resolve().parent.parent
app = (root / 'App.html').read_text(encoding='utf-8')
ATTR = ['A1', 'A2', 'A3', 'A4']
ATTR_NAME = {'A1': '대상 세기', 'A2': '같은 점·다른 점 말', 'A3': '차례 말', 'A4': '순서 바꿔도 되나'}
NAME = {'cmp': '비교·대조', 'seq': '순서', 'list': '열거', 'seq2': '두 과정 견주기', None: '-'}

# ── App.html에서 Q, MIS, 문항 읽기 ──
Q = {int(k): [int(x) for x in v.split(',')]
     for k, v in re.findall(r'(\d):\[([01],[01],[01],[01])\]', re.search(r'const Q=\{(.*?)\};', app).group(1))}
MIS = {}
for item, opt, code, a in re.findall(r'"(\d):(\w+)":\{code:"([^"]+)",a:(\w+)', app):
    MIS[(int(item), opt)] = (code, None if a == 'null' else int(a))
for item, opt in re.findall(r'"(\d):(\w+)":A1E\(', app):
    MIS[(int(item), opt)] = ('A1 오류', 0)
for item, opt in re.findall(r'"(\d):(\w+)":M2\b', app):
    MIS[(int(item), opt)] = ('M2', None)

items_src = app[app.index('const ITEMS={'):]
ITEMS = {}
for m in re.finditer(r'^(\d):\{set:"(\w)",kind:"(\w+)"', items_src, flags=re.M):
    n = int(m.group(1))
    if n in ITEMS:
        break
    nxt = re.search(r'^\d:\{set:', items_src[m.end():], flags=re.M)
    body = items_src[m.start(): m.end() + (nxt.start() if nxt else len(items_src) - m.end())]
    html = re.search(r'text:`(.*?)`', body, flags=re.S).group(1)
    ans = re.search(r'ans:"(\w+)"', body)
    ITEMS[n] = {
        'set': m.group(2), 'kind': m.group(3), 'ans': ans.group(1) if ans else None,
        'title': re.search(r'title:"([^"]+)"', body).group(1),
        'marked': re.findall(r'data-s="([^"]+)"', html),
        'text': re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', re.sub(r'</(li|p|div)>', '. ', html))).strip(),
    }

# ── 단서 사전 ──
CMP_WORDS = ['모두', '둘 다', '그러나', '반면에', '하지만', '마찬가지로', '똑같이', '이와 달리', '그와 달리']
SEQ_WORDS = ['먼저', '다음으로', '그런 다음', '그다음', '이어서', '마지막으로', '처음에', '끝으로']
ORD_WORDS = ['첫째', '둘째', '셋째', '넷째', '또한', '여러 가지']
LOOKALIKE = SEQ_WORDS + ['첫째', '둘째', '셋째', '넷째']  # 차례처럼 보이는 말
CAUSE_WORDS = ['그래서', '때문', '왜냐하면', '따라서']

kiwi = Kiwi()
for w in ['한지', '간수', '빨랫감', '빨랫돌', '콩물', '두유', '닥나무', '뒷다리', '세탁기', '건조기', '빨래대', '양서류']:
    kiwi.add_user_word(w, 'NNG')

def find_words(text, words):
    out = []
    for w in words:
        out += [w] * len(re.findall(r'(?<![가-힣])' + re.escape(w), text))
    return out

ADJ = ('VA', 'VA-I', 'XSA', 'VCP')
VERB = ('VV', 'VV-I', 'VX', 'VX-I', 'VV-R', 'VA-R')

def endings(tokens):
    """연결어미를 찾아 읽기를 붙인다. 앞말이 형용사면 '까닭', 동사면 '차례'로 읽힐 가능성이 크다."""
    out = []
    for i, t in enumerate(tokens):
        if t.tag != 'EC' or i == 0:
            continue
        prev, nxt = tokens[i - 1], tokens[i + 1] if i + 1 < len(tokens) else None
        word = (tokens[i - 2].form if prev.tag in ('XSA', 'XSV') and i >= 2 else '') + prev.form
        adj = prev.tag in ADJ or prev.form in ('있', '없')  # ‘얽혀 있어’처럼 상태를 말하면 까닭 쪽
        f = t.form
        if f in ('어서', '아서', '여서') or (f in ('어', '아', '여') and nxt is not None and nxt.tag not in VERB):
            out.append((word + '·' + f, '까닭' if adj else '차례'))
        elif f == '고':
            out.append((word + '·고', '늘어놓기' if adj else '차례/늘어놓기'))
        elif f in ('지만', '으나', '나', '는데', 'ᆫ데'):
            out.append((word + '·' + f, '대조'))
        elif f in ('며', '으며', '면서', '으면서'):
            out.append((word + '·' + f, '늘어놓기/동시'))
    return out

def topics(tokens):
    """'○○은/는', '○○에는', '○○와 △△는/모두'로 쓰인 명사를 센다. 두 번 이상이면 중심 대상 후보."""
    cnt = collections.Counter()
    noun = lambda t: t.tag in ('NNG', 'NNP')
    for i, t in enumerate(tokens):
        if not noun(t) or i + 1 >= len(tokens):
            continue
        a = tokens[i + 1]
        b = tokens[i + 2] if i + 2 < len(tokens) else None
        if a.tag == 'JX' and a.form in ('은', '는'):
            cnt[t.form] += 1
        elif a.tag == 'JKB' and a.form == '에' and b is not None and b.tag == 'JX':
            cnt[t.form] += 1
        elif a.tag == 'JC' and b is not None and noun(b):
            c = tokens[i + 3] if i + 3 < len(tokens) else None
            if c is not None and ((c.tag == 'JX' and c.form in ('은', '는')) or c.form == '모두'):
                cnt[t.form] += 1
                cnt[b.form] += 1
    return cnt

# ── 문항별 분석 ──
rows = []
for n in sorted(ITEMS):
    it = ITEMS[n]
    toks = kiwi.tokenize(it['text'])
    tp = topics(toks)
    central = [w for w, c in tp.most_common() if c >= 2]
    rows.append({
        'n': n, 'it': it, 'q': Q[n],
        'cmp': find_words(it['text'], CMP_WORDS) + [e for e, r in endings(toks) if r == '대조'],
        'seq': find_words(it['text'], SEQ_WORDS),
        'ord': find_words(it['text'], ORD_WORDS),
        'cause': find_words(it['text'], CAUSE_WORDS) + [e for e, r in endings(toks) if r == '까닭'],
        'ends': endings(toks), 'central': central, 'topics': tp,
    })

# ── 다시 볼 칸 찾기 ──
flags = collections.defaultdict(list)
for r in rows:
    n, q, it = r['n'], r['q'], r['it']
    if it['set'] == 'A':
        continue  # 1~4번은 질문이 속성 하나를 직접 묻는다. 지문 단서보다 질문이 기준이다
    if r['cmp'] and not q[1]:
        flags[n].append(f"견주는 말({', '.join(dict.fromkeys(r['cmp']))})이 있는데 A2가 0이에요. 정답이 비교·대조가 아니라면 이 말이 함정 역할을 하는지 확인해 보세요.")
    if not r['cmp'] and q[1]:
        flags[n].append('A2가 1인데 지문에 견주는 말이 없어요.')
    look = [w for w in dict.fromkeys(r['seq'] + r['ord']) if w in LOOKALIKE]
    if look and it['ans'] == 'list' and q[3]:
        flags[n].append(f"차례처럼 보이는 말({', '.join(look)})이 있지만 정답은 열거예요. 겉말과 구조가 어긋나서 A4가 필요해요. Q행렬과 맞아요.")
    if r['seq'] and not q[2]:
        flags[n].append(f"차례 말({', '.join(dict.fromkeys(r['seq']))})이 있는데 A3가 0이에요. 이 말을 ‘알아보는’ 능력(A3)이 아니라 ‘속지 않는’ 능력(A4)을 재려는 의도라면 그대로 둬도 돼요.")
    if r['cause']:
        flags[n].append(f"까닭으로 읽히는 말({', '.join(dict.fromkeys(r['cause']))})이 있어요. ‘원인과 결과’ 오답(M2)을 끌어당기는 곳이에요. 지금 Q행렬에는 이걸 거르는 능력이 없어요.")
    if len(r['central']) >= 2 and not q[0]:
        flags[n].append(f"중심 대상이 둘({', '.join(r['central'])})로 보이는데 A1이 0이에요.")
    if len(r['central']) == 1 and q[0] and it['ans'] != 'cmp':
        flags[n].append(f"중심 대상이 하나({r['central'][0]})예요. A1이 1인 것은 ‘하나뿐임을 알아보는 것’을 잰다는 뜻이에요. 6·8번도 한 가지(과정)만 다루는데 A1 칸이 0이라 서로 기준이 같은지 확인해 보세요.")

mis_flags = []
for (n, opt), (code, a) in sorted(MIS.items()):
    if a is not None and not Q[n][a]:
        mis_flags.append(f"{n}번 오답 ‘{NAME.get(opt, opt)}’를 **{code}**({ATTR[a]} 부족의 증거)로 기록하는데, {n}번 Q행에서 {ATTR[a]} 칸은 0이에요. "
                         f"‘{ATTR_NAME[ATTR[a]]}’를 못 해서 이 오답을 고른다면 {n}번에도 {ATTR[a]} 칸을 1로 해야 하고, 아니라면 이 오답을 {ATTR[a]} 증거로 쓰지 말아야 해요.")

# ── 보고서 ──
L = []
L.append('# 지문 분석으로 본 Q행렬 점검')
L.append('')
L.append('`python3 tools/q_text_check.py`로 만든 파일이에요. 학생 응답은 쓰지 않았고, 형태소 분석기(Kiwi)로 지문만 읽었어요. Q행렬을 고치지 않고 다시 볼 곳만 표시해요. 판단은 사람이 해요.')
L.append('')
L.append('## 1. 문항별로 글이 주는 단서')
L.append('')
L.append('| 문항 | 제목 | 정답 구조 | 지금 Q (A1 A2 A3 A4) | 중심 대상 | 견주는 말 (A2) | 차례 말 (A3) | 늘어놓는 말 | 까닭으로 읽히는 말 |')
L.append('|---|---|---|---|---|---|---|---|---|')
for r in rows:
    it = r['it']
    j = lambda xs: ', '.join(f'{w}×{c}' if c > 1 else w for w, c in collections.Counter(xs).items()) or '-'
    ans = NAME.get(it['ans'], '-') if it['set'] != 'A' else '(속성 직접 질문)'
    L.append(f"| {r['n']} | {it['title']} | {ans} | {' '.join(map(str, r['q']))} | {', '.join(r['central']) or '-'} | "
             f"{j(r['cmp'])} | {j(r['seq'])} | {j(r['ord'])} | {j(r['cause'])} |")
L.append('')
L.append('- **중심 대상**: ‘○○은/는’, ‘○○에는’, ‘○○와 △△는’처럼 주제로 두 번 이상 쓰인 명사예요. 비어 있으면 뚜렷한 주제 명사가 없다는 뜻이에요.')
L.append('- 낱말 뒤 `·지만`, `·어서`처럼 점이 있는 것은 **연결어미**예요. ‘반면에’ 같은 낱말보다 눈에 덜 띄어요.')
L.append('')
L.append('## 2. 국어라서 생기는 단서: 연결어미의 두 가지 읽기')
L.append('')
L.append('같은 어미라도 앞말이 형용사(길다, 짧다)면 **까닭**, 동사(불리다, 끓이다)면 **차례**로 읽히기 쉬워요. 아이가 이걸 헷갈리면 ‘원인과 결과’나 ‘순서’ 오답을 고를 수 있어요.')
L.append('')
L.append('| 문항 | 찾은 연결어미 → 읽기 |')
L.append('|---|---|')
for r in rows:
    if r['ends']:
        L.append(f"| {r['n']} | {', '.join(f'{e} → {k}' for e, k in r['ends'])} |")
L.append('')
L.append('## 3. 다시 볼 칸')
L.append('')
L.append('### 오답 코드와 Q행렬이 맞지 않는 곳')
L.append('')
if mis_flags:
    L += [f'- {x}' for x in mis_flags]
    L.append('')
    L.append('지금 진단(`diagnose`)은 거리가 같은 조합을 오답 코드로 가르므로, 이 오답을 고른 학생은 Q행렬과 상관없이 그 속성이 부족한 쪽으로 분류가 기울어요.')
else:
    L.append('- 없음')
L.append('')
L.append('### 지문 단서와 Q행렬 (5~9번)')
L.append('')
for n in sorted(flags):
    L.append(f"**{n}번 {ITEMS[n]['title']}**")
    L.append('')
    L += [f'- {x}' for x in flags[n]]
    L.append('')
L.append('### 설계자가 표시한 신호어와 컴퓨터가 찾은 말')
L.append('')
L.append('오른쪽이 ‘-’이면 컴퓨터가 찾은 신호어가 설계자가 표시한 것과 같다는 뜻이에요.')
L.append('')
L.append('| 문항 | 설계자 표시 (`data-s`) | 표시하지 않았지만 찾은 말 |')
L.append('|---|---|---|')
for r in rows:
    if r['it']['set'] == 'A':
        continue  # 세트 A는 신호어를 눌러 찾는 화면이 없다
    marked = set(r['it']['marked'])
    found = list(dict.fromkeys(r['cmp'] + r['seq'] + r['ord']))
    extra = [w for w in found if w not in marked and not any(w.endswith(m.lstrip('~')) for m in marked if m.startswith('~'))]
    if marked or extra:
        L.append(f"| {r['n']} | {', '.join(dict.fromkeys(r['it']['marked'])) or '-'} | {', '.join(extra) or '-'} |")
L.append('')
L.append('## 4. 이 분석이 못 하는 것')
L.append('')
L.append('- **A4(순서를 바꿔도 되나)**는 글에 쓰인 말이 아니라 내용을 따져야 알 수 있어서, 지문 분석으로는 직접 잴 수 없어요. 차례 말과 정답이 어긋나는지만 봐요.')
L.append('- 중심 대상 세기와 어미 읽기는 규칙으로 어림한 것이에요. 틀릴 수 있으니 표를 보고 사람이 확인해요.')
L.append('- 실제로 아이들이 이 단서 때문에 틀리는지는 응답 기록(오답 코드, 신호어 누름, 시간)과 ‘풀면서 소리 내어 생각하기’로 확인해야 해요.')
L.append('')
out = root / 'tools' / 'q_text_report.md'
out.write_text('\n'.join(L), encoding='utf-8')
print('wrote', out.relative_to(root), '| flags:', {n: len(v) for n, v in flags.items()}, '| mis:', len(mis_flags))
