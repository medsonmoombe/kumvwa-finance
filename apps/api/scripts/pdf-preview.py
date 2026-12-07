#!/usr/bin/env python
"""
Rasterise generated PDFs so they can be inspected visually.

    python apps/api/scripts/pdf-preview.py apps/api/tmp/pdf-samples

Writes `<name>/page-1.png` ... beside each input (or into `--out DIR`) at
`--dpi` (default 120). Needs PyMuPDF (`pip install pymupdf`); it is a review
tool only and is not part of the application's runtime dependencies.
"""

from __future__ import annotations

import argparse
import pathlib

import pymupdf


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("source", help="PDF file or directory of PDFs")
    parser.add_argument("--out", default=None, help="output directory")
    parser.add_argument("--dpi", type=int, default=120)
    args = parser.parse_args()

    source = pathlib.Path(args.source)
    pdfs = [source] if source.is_file() else sorted(source.glob("*.pdf"))
    if not pdfs:
        raise SystemExit(f"no PDFs found under {source}")

    for pdf_path in pdfs:
        out_dir = (
            pathlib.Path(args.out) / pdf_path.stem
            if args.out
            else pdf_path.parent / "previews" / pdf_path.stem
        )
        out_dir.mkdir(parents=True, exist_ok=True)

        with pymupdf.open(pdf_path) as doc:
            for index, page in enumerate(doc, start=1):
                pix = page.get_pixmap(dpi=args.dpi)
                pix.save(out_dir / f"page-{index}.png")
            print(f"{pdf_path.name}: {doc.page_count} page(s) -> {out_dir}")


if __name__ == "__main__":
    main()
