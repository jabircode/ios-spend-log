"""Asserts the dashboard's tiles agree with each other.

Reads the rendered HTML on stdin, so it tests what the user actually sees rather
than re-deriving the numbers from the database.

    printf '%s' "$HTML" | python3 test/net-invariant.py
"""

import re
import sys


def amount(text):
    t = text.replace('S$', '').replace(',', '').strip()
    if not t:
        return None
    neg = t.startswith('-')
    return -float(t.lstrip('-')) if neg else float(t)


html = sys.stdin.read()
pairs = re.findall(r'<div class="k">([^<]*)</div><div class="v">([^<]*)</div>', html)
tiles = {k.strip(): amount(v) for k, v in pairs}

needed = ['Spent', 'Income', 'Net', 'Cashback', 'Refunds']
missing = [n for n in needed if n not in tiles]
if missing:
    print(f'missing tiles: {missing}')
    sys.exit(1)

want = tiles['Income'] + tiles['Cashback'] + tiles['Refunds'] - tiles['Spent']
print(f"  net={tiles['Net']:.2f}  income+cashback+refunds-spend={want:.2f}")
sys.exit(0 if abs(want - tiles['Net']) < 0.005 else 1)
