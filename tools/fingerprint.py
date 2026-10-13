#!/usr/bin/env python3
"""Code.gs의 FINGERPRINT(줄마다 짧은 해시)를 지금 HTML 파일에 맞춰 다시 쓴다.
HTML 파일을 고친 뒤 실행한다: python3 tools/fingerprint.py
checkSetup이 이 값으로 편집기에 붙여 넣은 파일이 GitHub와 다른 첫 줄을 찾아 준다."""
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent

def h(line):
    s = line.strip(); x = 5381
    for ch in s.encode('utf-16-le').decode('utf-16-le'):
        for unit in ([ord(ch)] if ord(ch) < 0x10000 else [0xD800 + ((ord(ch) - 0x10000) >> 10), 0xDC00 + ((ord(ch) - 0x10000) & 0x3FF)]):
            x = ((x * 33) ^ unit) & 0xFFFFFFFF
    return format_b36(x % 46656)

def format_b36(n):
    d = '0123456789abcdefghijklmnopqrstuvwxyz'; s = ''
    for _ in range(3): s = d[n % 36] + s; n //= 36
    return s

fp = {}
for name in ['Index', 'Styles', 'App']:
    text = (root / f'{name}.html').read_text(encoding='utf-8')
    keep = lambda l: l.strip() and not l.strip().startswith('//') and not re.match(r'^/\*.*\*/$', l.strip())
    fp[name] = ''.join(h(l) for l in text.split('\n') if keep(l))
code = (root / 'Code.gs').read_text(encoding='utf-8')
line = 'const FINGERPRINT = ' + '{ ' + ', '.join(f"{k}: '{v}'" for k, v in fp.items()) + ' };'
code, n = re.subn(r'^const FINGERPRINT = .*$', lambda m: line, code, flags=re.M)
assert n == 1, 'Code.gs에 FINGERPRINT 줄이 없습니다'
(root / 'Code.gs').write_text(code, encoding='utf-8')
print('updated', {k: len(v) // 3 for k, v in fp.items()})
