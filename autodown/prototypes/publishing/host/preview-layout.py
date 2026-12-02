"""JSON-lines worker keeping a Typst World and PDF pages alive per session."""
import contextlib
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import sys
import time

import pypdfium2 as pdfium
import typst


class Layout:
    def __init__(self, root):
        self.root = root
        self.compiler = None
        self.font_key = None
        self.documents = {}

    def compile(self, request):
        timings = {}
        start = time.perf_counter()
        if self.font_key != request["fontKey"]:
            fonts = typst.Fonts(font_paths=request["fontPaths"])
            self.compiler = typst.Compiler(self.root / "publication.typ", root=self.root, font_paths=fonts)
            self.font_key = request["fontKey"]
            self.families = set(fonts.families())
        timings["fonts"] = elapsed(start)
        start = time.perf_counter()
        pdf, warnings = self.compiler.compile_with_warnings()
        timings["compile"] = elapsed(start)
        start = time.perf_counter()
        positions = json.loads(self.compiler.query("<preview-anchor>", field="value"))
        timings["query"] = elapsed(start)
        start = time.perf_counter()
        doc = pdfium.PdfDocument(pdf)
        try:
            pages = []
            used_fonts = set()
            for index in range(len(doc)):
                with contextlib.closing(doc[index]) as page:
                    width, height = page.get_size()
                    with contextlib.closing(page.get_textpage()) as text_page:
                        page_text = text_page.get_text_range().replace("\r\n", "\n")
                    pages.append({"number": index + 1, "width": width, "height": height, "text": page_text})
                    used_fonts.update(obj.get_font().get_family_name()
                                      for obj in page.get_objects() if isinstance(obj, pdfium.PdfTextObj))
            revision = request["revision"]
            (self.root / f"{revision}.pdf").write_bytes(pdf)
            self.documents[revision] = doc
        except Exception:
            doc.close()
            raise
        timings["inspect"] = elapsed(start)
        return {
            "pages": pages, "positions": positions, "sha256": hashlib.sha256(pdf).hexdigest(),
            "fonts": sorted(used_fonts), "missingFonts": sorted(set(request["requestedFonts"]) - self.families),
            "warnings": [str(warning) for warning in warnings], "timings": timings,
            "tool": {"typst": typst.__version__, "pdfium": version("pypdfium2")},
        }

    def page(self, request):
        revision, number = request["revision"], request["number"]
        if revision not in self.documents:
            raise ValueError("Preview revision was released")
        path = self.root / f"{revision}-{number}.png"
        if not path.exists():
            with contextlib.closing(self.documents[revision][number - 1]) as page:
                with contextlib.closing(page.render(scale=1.3)) as bitmap:
                    bitmap.to_pil().save(path)
        return {"sha256": hashlib.sha256(path.read_bytes()).hexdigest()}

    def release(self, revision):
        doc = self.documents.pop(revision, None)
        if doc is not None:
            doc.close()
        (self.root / f"{revision}.pdf").unlink(missing_ok=True)
        for resource in self.root.glob(f"{revision}-*.png"):
            resource.unlink()

    def close(self):
        for revision in list(self.documents):
            self.release(revision)


def elapsed(start):
    return round((time.perf_counter() - start) * 1000, 2)


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    layout = Layout(Path(sys.argv[1]))
    try:
        for line in sys.stdin:
            request = json.loads(line)
            op = request["op"]
            response = {"id": request["id"]}
            try:
                if op == "layout":
                    response["result"] = layout.compile(request)
                elif op == "page":
                    response["result"] = layout.page(request)
                elif op == "release":
                    layout.release(request["revision"])
                elif op != "close":
                    raise ValueError(f"Unknown layout operation {op}")
            except Exception as error:
                response["error"] = {
                    "code": "E_TYPST_COMPILE" if op == "layout" else "E_PREVIEW_PAGE",
                    "message": str(error),
                    "details": str(getattr(error, "diagnostic", error)),
                }
            print(json.dumps(response, ensure_ascii=True), flush=True)
            if op == "close":
                break
    finally:
        layout.close()


if __name__ == "__main__":
    main()
