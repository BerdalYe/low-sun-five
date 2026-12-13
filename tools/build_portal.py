"""Low Sun: a copy of the game for a game portal, as one ZIP to upload (index.html at the root of the ZIP).

    python tools/build_portal.py               all of them
    python tools/build_portal.py crazygames    one (crazygames, poki, itch, newgrounds)

Each ZIP is the game/ folder with one line added to index.html: window.LOWSUN_PORTAL = '<portal>'. The game reads it
(src/portal.js): the portal's SDK for crazygames and poki, no offline copy, no install button, and, where the portal's rules
ask for it, no links to the game's own site. The world leaderboard keeps working (the game calls low-sun.berdal.dev).
Output: dist/low-sun-<portal>.zip (dist/ is not in git and not on the site).
"""
import os
import sys
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
GAME, DIST = os.path.join(ROOT, 'game'), os.path.join(ROOT, 'dist')
PORTALS = ['crazygames', 'poki', 'itch', 'newgrounds']
SKIP = {'sw.js', 'manifest.webmanifest'}          # the offline copy and the install manifest: not used on a portal
MARK = '<head>'


def build(portal):
    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, f'low-sun-{portal}.zip')
    n, size = 0, 0
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for folder, _, files in os.walk(GAME):
            for f in sorted(files):
                path = os.path.join(folder, f)
                rel = os.path.relpath(path, GAME).replace(os.sep, '/')
                if rel in SKIP:
                    continue
                if rel == 'index.html':
                    html = open(path, encoding='utf-8').read()
                    assert html.count(MARK) == 1, 'index.html: <head> not found once'
                    html = html.replace(MARK, MARK + f"\n<script>window.LOWSUN_PORTAL = '{portal}';</script>", 1)
                    html = html.replace('<link rel="manifest" href="manifest.webmanifest">\n', '')
                    z.writestr(rel, html)
                else:
                    # already compressed files are stored as they are
                    z.write(path, rel, zipfile.ZIP_STORED if f.rsplit('.', 1)[-1] in ('mp3', 'jpg', 'png', 'webp', 'gz', 'pbz', 'woff', 'woff2') else zipfile.ZIP_DEFLATED)
                n += 1
                size += os.path.getsize(path)
    print(f'{portal:11} {n} files, {size / 1048576:.1f} MB of game, zip {os.path.getsize(out) / 1048576:.1f} MB -> {os.path.relpath(out, ROOT)}')


if __name__ == '__main__':
    wanted = sys.argv[1:] or PORTALS
    for p in wanted:
        if p not in PORTALS:
            sys.exit(f'unknown portal: {p} (one of {", ".join(PORTALS)})')
        build(p)
