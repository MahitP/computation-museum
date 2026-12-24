"""
Rounds off precision nobody can see, so the server's gzip has something to work with:

    python3 scripts/shrink.py public/env/studio_1k.hdr public/models/visitor.glb ...

Rewrites each file in place, same format, same layout. Run it once on a new asset.
  .hdr  the lowest two bits of each colour, under 2% and mostly sensor noise
  .glb  positions to 0.06 mm, normals to 0.1 degree, animation to 1/16384; texture
        coordinates go to zero in a model that carries no pictures
Needs numpy.
"""
import gzip
import json
import pathlib
import struct
import sys

import numpy as np

STEP = {'POSITION': 2**-14, 'NORMAL': 2**-9, 'TEXCOORD_0': 2**-13, 'WEIGHTS_0': 2**-9, 'ANIMATION': 2**-14}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
FLOAT = 5126


def glb(data):
    size = struct.unpack('<I', data[12:16])[0]
    doc, start = json.loads(data[20:20 + size]), 28 + size
    out = bytearray(data)
    role = {i: name for m in doc['meshes'] for p in m['primitives'] for name, i in p['attributes'].items()}
    role |= {s['output']: 'ANIMATION' for a in doc.get('animations', []) for s in a['samplers']}
    for i, a in enumerate(doc['accessors']):
        if a['componentType'] != FLOAT or role.get(i) not in STEP:
            continue
        view, width = doc['bufferViews'][a['bufferView']], WIDTH[a['type']]
        at = start + view.get('byteOffset', 0) + a.get('byteOffset', 0)
        values = np.ndarray((a['count'], width), '<f4', out, at, (view.get('byteStride') or width * 4, 4))
        if role[i] == 'TEXCOORD_0' and not doc.get('images'):
            values[:] = 0
        else:
            values[:] = np.round(values / STEP[role[i]]) * STEP[role[i]]
    return bytes(out)


def packed(row):
    """Radiance run lengths: a repeat of four or more is (128 + n, value), the rest (n, bytes)."""
    out, plain, x = bytearray(), bytearray(), 0
    while x < len(row):
        n = 1
        while n < 127 and x + n < len(row) and row[x + n] == row[x]:
            n += 1
        if n < 4:
            plain += row[x:x + n]
        if plain and (n >= 4 or len(plain) >= 125 or x + n == len(row)):
            out += bytes([len(plain)]) + plain
            plain.clear()
        if n >= 4:
            out += bytes([128 + n, row[x]])
        x += n
    return bytes(out)


def hdr(data):
    at = data.index(b'\n', data.index(b'\n\n') + 2) + 1
    _, height, _, width = data[:at].split(b'\n')[-2].split()
    height, width = int(height), int(width)
    out = [data[:at]]
    for _ in range(height):
        head, at = data[at:at + 4], at + 4
        assert head[:2] == b'\x02\x02', 'only the run-length form is read'
        out.append(head)
        for channel in range(4):
            row = bytearray()
            while len(row) < width:
                n, at = data[at], at + 1
                if n > 128:
                    row += data[at:at + 1] * (n - 128)
                    at += 1
                else:
                    row += data[at:at + n]
                    at += n
            if channel < 3:
                row = np.minimum((np.frombuffer(row, np.uint8).astype(int) + 2) // 4 * 4, 252).astype(np.uint8).tobytes()
            out.append(packed(bytes(row)))
    return b''.join(out)


for path in map(pathlib.Path, sys.argv[1:]):
    old = path.read_bytes()
    new = {'.glb': glb, '.hdr': hdr}[path.suffix](old)
    path.write_bytes(new)
    print(f'{path}: {len(gzip.compress(old, 6)) // 1000} KB -> {len(gzip.compress(new, 6)) // 1000} KB sent')
