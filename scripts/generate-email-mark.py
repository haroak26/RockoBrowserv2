#!/usr/bin/env python3
"""Regenerate the mark used inside transactional email.

Resamples the app's own mark (`client/public/WaitimoSymbol.png`, tight-cropped
by `scripts/generate-icons.py`) into `client/public/email-mark.png`, keeping its
transparent background. The size is 3x the 20px it is drawn at in the email
header so it stays sharp on Retina displays.

After changing the mark, re-embed the bytes for CID delivery:

    python3 scripts/generate-icons.py && python3 scripts/generate-email-mark.py && npm run email:mark
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "client" / "public" / "WaitimoSymbol.png"
TARGET = ROOT / "client" / "public" / "email-mark.png"
HEIGHT = 60  # 3x the 20px rendered height


def main() -> None:
    source = Image.open(SOURCE).convert("RGBA")
    mark = source.crop(source.getbbox())
    width = round(mark.width * HEIGHT / mark.height)
    mark = mark.resize((width, HEIGHT), Image.LANCZOS)
    mark.save(TARGET, optimize=True)
    print(f"wrote {TARGET.relative_to(ROOT)} ({width}x{HEIGHT})")


if __name__ == "__main__":
    main()
