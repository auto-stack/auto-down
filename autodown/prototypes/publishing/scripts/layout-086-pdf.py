"""Independent PDFium text, glyph geometry, and bitmap oracle for PLAN-086."""
from contextlib import closing
from hashlib import sha256
import json
import sys

import pypdfium2 as pdfium


def indices(text, token):
    with closing(text.search(token, match_case=True)) as search:
        while (match := search.get_next()) is not None:
            yield match


def sample_boxes(text):
    starts = list(indices(text, "BOXBEGIN"))
    ends = list(indices(text, "BOXEND"))
    if len(starts) != len(ends):
        raise ValueError("Incomplete measurement sample in PDF")
    boxes = []
    for (first, _), (end, length) in zip(starts, ends):
        if first >= end:
            raise ValueError("Invalid measurement sample order in PDF")
        chars = [text.get_charbox(i) for i in range(first, end + length)
                 if text.get_text_range(i, 1).strip()]
        boxes.append({
            "size": pdfium.raw.FPDFText_GetFontSize(text, first),
            "width": max(c[2] for c in chars) - min(c[0] for c in chars),
            "height": max(c[3] for c in chars) - min(c[1] for c in chars),
        })
    return boxes


def inspect(file):
    pages = []
    with closing(pdfium.PdfDocument(file)) as doc:
        for index in range(len(doc)):
            with closing(doc[index]) as page, closing(page.get_textpage()) as text:
                with closing(page.render(scale=0.55)) as bitmap:
                    gray = bitmap.to_pil().convert("L")
                    minimum, maximum = gray.getextrema()
                    bitmap_hash = sha256(gray.tobytes()).hexdigest()
                width, height = page.get_size()
                pages.append({
                    "number": index + 1, "width": width, "height": height,
                    "text": text.get_text_range(), "samples": sample_boxes(text),
                    "raster": {"sha256": bitmap_hash, "minimum": minimum, "maximum": maximum},
                })
    return pages


if __name__ == "__main__":
    print(json.dumps(inspect(sys.argv[1])))
