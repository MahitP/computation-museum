"""
Makes the two faces the museum's 3D lettering uses, from the upstream variable fonts:

    python3 scripts/fonts.py path/to/Inter.ttf public/fonts/Inter-Regular.ttf
    python3 scripts/fonts.py path/to/JetBrainsMono.ttf public/fonts/JetBrainsMono-Regular.ttf

Three things happen to each:
  - it is pinned to its default (Regular) weight;
  - it keeps only the characters below, about a tenth of the file;
  - each letter's overlapping shapes are merged into one outline. A variable font draws
    a "t" as a stem and a separate bar, and troika's distance field puts a faint line
    along every buried edge, which shows on lettering metres high.

Needs macOS (CoreGraphics does the merging) and fontTools.
"""
import ctypes as C
import pathlib
import sys

from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Latin with accents, punctuation, currency, arrows, mathematics, boxes and shapes, plus
# whatever else the source spells out. tests/cores/Fonts.test.js holds this to the source.
RANGES = [(0x20, 0x17F), (0x2010, 0x2044), (0x20A0, 0x20BF), (0x2190, 0x2199), (0x2200, 0x2265), (0x2500, 0x25FF)]
KEEP = {c for a, b in RANGES for c in range(a, b + 1)}
KEEP |= {ord(ch) for f in (ROOT / 'src').rglob('*.js') for ch in f.read_text()}

cg = C.CDLL('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
P, D = C.c_void_p, C.c_double
for name, res, args in [
    ('CGPathCreateMutable', P, []), ('CGPathRelease', None, [P]), ('CGPathCloseSubpath', None, [P]),
    ('CGPathMoveToPoint', None, [P, P, D, D]), ('CGPathAddLineToPoint', None, [P, P, D, D]),
    ('CGPathAddQuadCurveToPoint', None, [P, P, D, D, D, D]),
    ('CGPathCreateCopyByNormalizing', P, [P, C.c_bool]), ('CGPathApply', None, [P, P, P]),
]:
    fn = getattr(cg, name)
    fn.restype, fn.argtypes = res, args


class Element(C.Structure):
    _fields_ = [('type', C.c_int32), ('points', C.POINTER(D))]


def merged(glyphs, name):
    """Glyph `name` as pen calls for one outline with no overlaps."""
    pen = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(pen)
    path, at = cg.CGPathCreateMutable(), None
    for op, pts in pen.value:
        if op == 'moveTo':
            cg.CGPathMoveToPoint(path, None, *pts[0])
        elif op == 'lineTo':
            cg.CGPathAddLineToPoint(path, None, *pts[0])
        elif op == 'qCurveTo' and pts[-1] is not None:
            for control, end in decomposeQuadraticSegment(pts):
                cg.CGPathAddQuadCurveToPoint(path, None, *control, *end)
        elif op == 'closePath':
            cg.CGPathCloseSubpath(path)
        else:
            raise SystemExit(f'{name}: cannot merge a {op}')
    clean, calls = cg.CGPathCreateCopyByNormalizing(path, False), []

    def take(_, element):
        e = element.contents
        count = [1, 1, 2, 3, 0][e.type]
        points = tuple((e.points[2 * i], e.points[2 * i + 1]) for i in range(count))
        calls.append((['moveTo', 'lineTo', 'qCurveTo', 'curveTo', 'closePath'][e.type], points))

    cg.CGPathApply(clean, None, C.cast(C.CFUNCTYPE(None, P, C.POINTER(Element))(take), P))
    cg.CGPathRelease(clean)
    cg.CGPathRelease(path)
    return calls


def main(source, target):
    font = TTFont(source)
    if 'fvar' in font:
        font = instancer.instantiateVariableFont(font, {a.axisTag: a.defaultValue for a in font['fvar'].axes})
    options = subset.Options(hinting=False, notdef_outline=True, name_IDs=['*'])
    cut = subset.Subsetter(options)
    cut.populate(unicodes=KEEP)
    cut.subset(font)

    glyphs, before, after, outlines = font.getGlyphSet(), 0, 0, {}
    for name in font.getGlyphOrder():
        before += font['glyf'][name].numberOfContours if font['glyf'][name].numberOfContours > 0 else 0
        pen = TTGlyphPen(None)
        # TrueType wants outer contours clockwise; CoreGraphics returns them the other way.
        quad = Cu2QuPen(pen, 0.5, reverse_direction=True)
        for op, pts in merged(glyphs, name):
            getattr(quad, op)(*pts)
        outlines[name] = pen.glyph()
    for name, glyph in outlines.items():
        after += max(0, glyph.numberOfContours)
        font['glyf'][name] = glyph
    font.save(target)
    print(f'{target}: {len(outlines)} glyphs, {pathlib.Path(target).stat().st_size} bytes, contours {before} -> {after}')


main(*sys.argv[1:])
