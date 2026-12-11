#!/usr/bin/env python3
"""Regenerate the Waitimo brand assets: logo lockups, favicon / app-icon set.

Master artworks live in the repo root:

  * ``waitimofullgreen``   -- the horizontal Waitimo lockup (mark + wordmark)
  * ``waitimosymbolgreen`` -- the square Waitimo symbol (mark disc + white glyph)
  * ``WaitBaseFull``       -- the horizontal WaitBase lockup
  * ``WaitBaseSymbol``     -- the square WaitBase symbol

The Waitimo masters are already drawn in the current brand green.

This script crops the lockups tight and writes the web-sized logo assets into
``client/public`` and ``client/tenant/public``. It also derives white-wordmark
variants for dark surfaces and renders every favicon / launcher / tile size
from the symbol.

``favicon.svg`` mirrors the symbol as three vector primitives (brand disc,
white disc, brand half-disc) so browsers draw it at native resolution instead
of upscaling a bitmap.

Run:  python3 scripts/generate-icons.py
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent.parent

FULL_MASTER = ROOT / "waitimofullgreen"
SYMBOL_MASTER = ROOT / "waitimosymbolgreen"
STACK_FULL_MASTER = ROOT / "WaitBaseFull"
STACK_SYMBOL_MASTER = ROOT / "WaitBaseSymbol"

# Brand colour applied to the Waitimo mark.
BRAND = (46, 147, 60, 255)  # #2E933C
WHITE = (255, 255, 255, 255)

MARK_SIZE = 1024  # side of WaitimoSymbol.png
FULL_WIDTH = 2400  # width of WaitimoFull.png (height follows the aspect ratio)
STACK_WIDTH = 2400  # width of StackLogoFull.png

# (filename, pixel size, plate colour)
# Browser icons keep transparent corners. Launcher and tile surfaces flatten
# the symbol onto a white plate with breathing room so Android, iOS and Windows
# masks never clip the brand disc.
FAVICON_RASTERS = [
    ("favicon-16.png", 16, None),
    ("favicon-32.png", 32, None),
    ("favicon-48.png", 48, None),
    ("favicon.png", 64, None),
    ("symbol-mask.png", 512, None),
    ("apple-touch-icon.png", 180, WHITE),
    ("icon-192.png", 192, WHITE),
    ("icon-512.png", 512, WHITE),
    ("icon-maskable-192.png", 192, WHITE),
    ("icon-maskable-512.png", 512, WHITE),
    ("mstile-150x150.png", 150, WHITE),
]

ICO_SIZES = [(16, 16), (32, 32), (48, 48)]

STACK_FAVICON_RASTERS = [
    ("stack-favicon-16.png", 16, None),
    ("stack-favicon-32.png", 32, None),
    ("stack-favicon-48.png", 48, None),
    ("stack-favicon.png", 64, None),
    ("stack-apple-touch-icon.png", 180, WHITE),
    ("stack-icon-192.png", 192, WHITE),
    ("stack-icon-512.png", 512, WHITE),
    ("stack-icon-maskable-192.png", 192, WHITE),
    ("stack-icon-maskable-512.png", 512, WHITE),
    ("stack-mstile-150x150.png", 150, WHITE),
]

OG_SIZE = (1200, 630)
OG_LOGO_WIDTH = 660


def crop(path: Path) -> Image.Image:
    image = Image.open(path).convert("RGBA")
    return image.crop(image.getbbox())


def white_wordmark(full: Image.Image) -> Image.Image:
    """Repaint the wordmark white; leave the brand mark tile alone."""
    out = full.copy()
    alpha = out.getchannel("A")
    aw = alpha.load()
    width, height = out.size
    blank = [all(aw[x, y] == 0 for y in range(height)) for x in range(width)]

    # The mark is the first opaque block; the wordmark starts after the
    # transparent gutter that follows it.
    first = blank.index(False)
    gutter = next(x for x in range(first, width) if blank[x])

    px = out.load()
    for y in range(height):
        for x in range(gutter, width):
            r, g, b, a = px[x, y]
            if a:
                px[x, y] = (255, 255, 255, a)
    return out


def render_favicon(favicon: Image.Image, size: int, plate) -> Image.Image:
    """Resize the favicon art, flattening it onto `plate` when one is given.

    Plated icons get a small safe-area inset so launcher masks never crop the
    disc. Browser icons stay tight so the mark is legible at 16px.
    """
    if plate is not None:
        canvas = Image.new("RGBA", (size, size), plate)
        inset = round(size * 0.12)
        inner = size - inset * 2
        art = favicon.resize((inner, inner), Image.LANCZOS)
        canvas.alpha_composite(art, (inset, inset))
        return canvas
    return favicon.resize((size, size), Image.LANCZOS)


def favicon_svg(favicon: Image.Image) -> str:
    """Build a crisp SVG from the favicon art.

    The symbol is a brand disc with a white glyph cut out of the left half, so
    the vector is exactly three primitives: brand disc, white disc and brand
    half-disc. Reading the geometry from the artwork keeps spacing and radii in
    step with the bitmap set.
    """
    bbox = favicon.getchannel("A").getbbox()
    if bbox is None:
        raise ValueError("the favicon artwork has no visible pixels")
    left, top, right, bottom = bbox
    cx, cy = (left + right) / 2, (top + bottom) / 2
    r_outer = (right - left) / 2

    red, green, blue, alpha = favicon.split()
    visible = alpha.point(lambda value: 255 if value > 128 else 0)
    white = ImageChops.multiply(
        ImageChops.multiply(
            red.point(lambda value: 255 if value > 200 else 0),
            green.point(lambda value: 255 if value > 200 else 0),
        ),
        ImageChops.multiply(
            blue.point(lambda value: 255 if value > 200 else 0),
            visible,
        ),
    )
    wl, wt, wr, wb = white.getbbox()
    r_white = (wr - wl) / 2
    wcx, wcy = (wl + wr) / 2, (wt + wb) / 2

    # The glyph's flat edge sits on the vertical centre line, so the rightmost
    # white pixel in the centre row marks the inner brand half-disc's radius.
    row = white.crop((left, int(cy), int(cx), int(cy) + 1))
    r_inner = cx - (left + row.getbbox()[2])

    fill = "#%02X%02X%02X" % BRAND[:3]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {favicon.width} {favicon.height}" '
        'role="img" aria-label="Waitimo">'
        f'<circle cx="{cx:g}" cy="{cy:g}" r="{r_outer:g}" fill="{fill}"/>'
        f'<circle cx="{wcx:g}" cy="{wcy:g}" r="{r_white:g}" fill="#FFFFFF"/>'
        f'<path d="M{cx:g} {cy - r_inner:g} A{r_inner:g} {r_inner:g} 0 0 0 '
        f'{cx:g} {cy + r_inner:g} Z" fill="{fill}"/>'
        "</svg>\n"
    )


def stack_favicon_svg() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="WaitBase">'
        '<circle cx="32" cy="32" r="30" fill="#2E933C"/>'
        '<circle cx="32" cy="32" r="21" fill="#FFFFFF"/>'
        '<path d="M11 32 A21 21 0 0 0 53 32 Z" fill="#2E933C"/>'
        "</svg>\n"
    )


def write(
    target: Path,
    symbol: Image.Image,
    full: Image.Image,
    full_white: Image.Image,
    stack: Image.Image,
    stack_white: Image.Image,
    stack_symbol: Image.Image,
    favicon: Image.Image,
) -> None:
    target.mkdir(parents=True, exist_ok=True)

    symbol.resize((MARK_SIZE, MARK_SIZE), Image.LANCZOS).save(
        target / "WaitimoSymbol.png", optimize=True
    )
    full.resize((FULL_WIDTH, round(full.height * FULL_WIDTH / full.width)), Image.LANCZOS).save(
        target / "WaitimoFull.png", optimize=True
    )
    full_white.resize(
        (FULL_WIDTH, round(full_white.height * FULL_WIDTH / full_white.width)), Image.LANCZOS
    ).save(target / "WaitimoFullWhite.png", optimize=True)
    stack.resize(
        (
            STACK_WIDTH,
            round(stack.height * STACK_WIDTH / stack.width),
        ),
        Image.LANCZOS,
    ).save(target / "StackLogoFull.png", optimize=True)
    stack.resize(
        (1200, round(stack.height * 1200 / stack.width)),
        Image.LANCZOS,
    ).save(target / "StackLogoFull.webp", format="WEBP", quality=88, method=6)
    stack_white.resize(
        (
            STACK_WIDTH,
            round(stack_white.height * STACK_WIDTH / stack_white.width),
        ),
        Image.LANCZOS,
    ).save(target / "StackLogoFullWhite.png", optimize=True)
    stack_white.resize(
        (1200, round(stack_white.height * 1200 / stack_white.width)),
        Image.LANCZOS,
    ).save(target / "StackLogoFullWhite.webp", format="WEBP", quality=88, method=6)
    stack_symbol.resize((MARK_SIZE, MARK_SIZE), Image.LANCZOS).save(
        target / "StackSymbol.png", optimize=True
    )
    stack_symbol.resize((512, 512), Image.LANCZOS).save(
        target / "StackSymbol.webp", format="WEBP", quality=88, method=6
    )

    # Flattened icons fill the tile with the brand disc; browser icons keep the
    # artwork's transparent corners.
    for name, size, plate in FAVICON_RASTERS:
        render_favicon(favicon, size, plate).save(target / name, optimize=True)
        print(f"  {name:<26} {size}x{size}")

    # ICO wants one source image it can downscale into each frame, so render at
    # the largest frame's 2x and let Pillow do the resampling.
    ico = render_favicon(favicon, ICO_SIZES[-1][0] * 2, None)
    ico.save(target / "favicon.ico", format="ICO", sizes=ICO_SIZES)
    print(f"  {'favicon.ico':<26} {'/'.join(str(s) for s, _ in ICO_SIZES)}")

    (target / "favicon.svg").write_text(favicon_svg(favicon))
    print(f"  {'favicon.svg':<26} vector")

    for name, size, plate in STACK_FAVICON_RASTERS:
        render_favicon(stack_symbol, size, plate).save(target / name, optimize=True)
        print(f"  {name:<26} {size}x{size}")

    stack_ico = render_favicon(stack_symbol, ICO_SIZES[-1][0] * 2, None)
    stack_ico.save(target / "stack-favicon.ico", format="ICO", sizes=ICO_SIZES)
    print(f"  {'stack-favicon.ico':<26} {'/'.join(str(s) for s, _ in ICO_SIZES)}")

    (target / "stack-favicon.svg").write_text(stack_favicon_svg())
    print(f"  {'stack-favicon.svg':<26} vector")


def write_og(full: Image.Image) -> None:
    logo = full.resize(
        (OG_LOGO_WIDTH, round(full.height * OG_LOGO_WIDTH / full.width)), Image.LANCZOS
    )
    canvas = Image.new("RGBA", OG_SIZE, (255, 255, 255, 255))
    canvas.alpha_composite(logo, ((OG_SIZE[0] - logo.width) // 2, (OG_SIZE[1] - logo.height) // 2))
    target = ROOT / "client" / "public" / "og-image.png"
    canvas.convert("RGB").save(target, optimize=True)
    print(f"  {'og-image.png':<26} {OG_SIZE[0]}x{OG_SIZE[1]}")


def main() -> None:
    for master in (FULL_MASTER, SYMBOL_MASTER, STACK_FULL_MASTER, STACK_SYMBOL_MASTER):
        if not master.exists():
            sys.exit(f"missing master artwork: {master.name}")

    full = crop(FULL_MASTER)
    symbol = crop(SYMBOL_MASTER)
    full_white = white_wordmark(full)
    stack = crop(STACK_FULL_MASTER)
    stack_white = white_wordmark(stack)
    stack_symbol = crop(STACK_SYMBOL_MASTER)

    for target in (ROOT / "client" / "public", ROOT / "client" / "tenant" / "public"):
        print(f"{os.path.relpath(target, ROOT)}:")
        write(target, symbol, full, full_white, stack, stack_white, stack_symbol, symbol)

    write_og(full)


if __name__ == "__main__":
    main()
