"""Low Sun: packs the 3D models into smaller files for the web (run again after changing a model).

    python tools/pack_models.py

- game/car/coupe.glb        -> game/car/coupe.glb.gz       (gzip; the browser unpacks it with DecompressionStream)
- game/persos/<name>.bin    -> game/persos/<name>.pbz      (pose positions stored as differences from the previous pose,
                                                            bytes regrouped low/high, then gzip; see src/unpack.js)

Both are lossless: the game rebuilds exactly the original bytes. The originals stay next to them, for browsers
without DecompressionStream (and as the source of truth).
"""
import array
import gzip
import glob
import os
import struct

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'game')


def write(path, data):
    with open(path, 'wb') as f:
        f.write(data)


def pack_car():
    src = os.path.join(ROOT, 'car', 'coupe.glb')
    raw = open(src, 'rb').read()
    out = gzip.compress(raw, 9, mtime=0)
    write(src + '.gz', out)
    return src, len(raw), len(out)


def pack_pedestrian(src):
    b = open(src, 'rb').read()
    magic, nV, nT, nP = struct.unpack('<IIII', b[:16])
    assert magic == 0x314F5350, 'not a pedestrian file: ' + src      # "PSO1"
    o, n = 44, nV * 3
    L = (nP + 1) * n * 2
    pos = array.array('H', b[o:o + L])
    d = array.array('H', pos)
    for p in range(nP, 0, -1):                     # each pose minus the one before it (the first pose stays as it is)
        a, c = p * n, (p - 1) * n
        for k in range(n):
            d[a + k] = (pos[a + k] - pos[c + k]) & 0xFFFF
    raw = d.tobytes()
    shuffled = raw[0::2] + raw[1::2]               # all the low bytes, then all the high bytes
    body = struct.pack('<I', 0x324F5350) + b[4:o] + shuffled + b[o + L:]      # "PSO2": same layout, packed positions
    out = gzip.compress(body, 9, mtime=0)
    dst = src[:-4] + '.pbz'
    write(dst, out)
    return src, len(b), len(out)


if __name__ == '__main__':
    rows = [pack_car()] + [pack_pedestrian(f) for f in sorted(glob.glob(os.path.join(ROOT, 'persos', '*.bin')))]
    t0 = t1 = 0
    for path, a, b in rows:
        t0 += a; t1 += b
        print(f'{os.path.relpath(path, ROOT):28} {a / 1024:7.0f} KB -> {b / 1024:6.0f} KB')
    print(f'{"total":28} {t0 / 1024:7.0f} KB -> {t1 / 1024:6.0f} KB')
