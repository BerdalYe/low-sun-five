"""Low Sun: builds the language tables the game loads (game/src/lang/<code>.js) from tools/lang/*.tsv.

    python tools/build_langs.py

tools/lang/en.tsv numbers every English text of the interface ("<n><TAB>text"); each <code>.tsv gives the translation of the
same numbers. A number missing from a language stays in English. {0}, {1}… stand for numbers or names and must be kept.
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SRC, OUT = os.path.join(HERE, 'lang'), os.path.join(HERE, '..', 'game', 'src', 'lang')


def read(path):
    rows = {}
    for line in open(path, encoding='utf-8'):
        line = line.rstrip('\n')
        if not line.strip():
            continue
        n, _, text = line.partition('\t')
        rows[int(n)] = text
    return rows


def main():
    en = read(os.path.join(SRC, 'en.tsv'))
    ok = True
    for name in sorted(os.listdir(SRC)):
        code = name[:-4]
        if not name.endswith('.tsv') or code == 'en':
            continue
        tr = read(os.path.join(SRC, name))
        table, missing = {}, []
        for n, src in en.items():
            t = tr.get(n)
            if not t:
                missing.append(n)
                continue
            if sorted(re.findall(r'\{\d\}', src)) != sorted(re.findall(r'\{\d\}', t)):
                print(f'{code} #{n}: placeholders differ: {src!r} -> {t!r}')
                ok = False
            table[src] = t
        extra = sorted(set(tr) - set(en))
        with open(os.path.join(OUT, code + '.js'), 'w', encoding='utf-8', newline='\n') as f:
            f.write('// Low Sun: interface in ' + code + '. Built by tools/build_langs.py from tools/lang/' + name + ': edit that file, not this one.\n')
            f.write('export default ' + json.dumps(table, ensure_ascii=False, indent=1) + ';\n')
        print(f'{code}: {len(table)} texts, {len(missing)} missing{", unknown numbers " + str(extra) if extra else ""}')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
