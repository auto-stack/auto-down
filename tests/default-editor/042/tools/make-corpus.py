#!/usr/bin/env python3
"""PLAN-042: derive the engine's shared TS/Rust corpus from the auto-jade
independent expectations (tests/default-editor/042/expectations.json).

Usage: make-corpus.py <auto-jade-repo> <auto-down-repo>

Writes <auto-down>/tests/default-editor/042/{corpus.txt, directed/*.ad}.
The directed inputs are byte-for-byte copies of the jade fixtures; corpus
records use JSON string escaping for text fields (raw UTF-8, \\ \n \r \t only).
"""
import json
import shutil
import sys
from pathlib import Path

# Hand-written reject batches (V-03): name -> (file, stale?, patches, errors)
REJECTS = [
    ("stale-version", "05-trailing-blank.ad", True, [(2, 2, "X")], ["stale_version"]),
    ("out-of-range", "16-no-final-newline.ad", False, [(0, 1000000, "y")], ["out_of_range@0"]),
    ("negative-start", "16-no-final-newline.ad", False, [(-1, 1, "y")], ["out_of_range@0"]),
    ("start-after-end", "16-no-final-newline.ad", False, [(2, 1, "y")], ["out_of_range@0"]),
    ("cut-into-emoji", "15-emoji-pair.ad", False, [(1, 4, "x")], ["cut_codepoint@0"]),
    ("insert-inside-emoji", "15-emoji-pair.ad", False, [(2, 2, "x")], ["cut_codepoint@0"]),
    ("cut-cjk", "02-cjk-emoji.ad", False, [(0, 2, "x")], ["cut_codepoint@0"]),
    ("overlap", "02-cjk-emoji.ad", False, [(32, 36, "a"), (34, 38, "b")], ["overlap@1"]),
    ("two-insertions-same-offset", "05-trailing-blank.ad", False, [(2, 2, "a"), (2, 2, "b")], ["overlap@1"]),
    ("legal-plus-invalid", "15-emoji-pair.ad", False, [(0, 4, "a"), (1, 2, "b")], ["cut_codepoint@1"]),
    ("legal-plus-stale", "15-emoji-pair.ad", True, [(0, 4, "a")], ["stale_version"]),
    ("bom-insert-at-0", "14-bom.ad", False, [(0, 0, "x")], ["bom_range@0"]),
    ("bom-insert-inside", "14-bom.ad", False, [(2, 2, "x")], ["bom_range@0"]),
    ("bom-delete-across", "03-bom-yaml-crlf-two-links.ad", False, [(1, 8, "x")], ["bom_range@0"]),
    ("two-errors-reported", "15-emoji-pair.ad", True, [(1, 2, "a"), (0, 4, "b")], ["cut_codepoint@0", "stale_version"]),
]
ACCEPTS = [
    ("bom-insert-after", "14-bom.ad", [(3, 3, "x")]),
    ("empty-no-op", "01-empty.ad", []),
    ("unsorted-disjoint", "02-cjk-emoji.ad", [(32, 60, "U"), (0, 3, "你")]),
    ("insert-then-replace-at-same-offset", "02-cjk-emoji.ad", [(32, 60, "U"), (32, 32, "V")]),
    ("replace-then-insert-at-end", "02-cjk-emoji.ad", [(32, 60, "U"), (60, 60, "V")]),
    ("append-at-end", "16-no-final-newline.ad", [(3, 3, "d")]),
]


def esc(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)


def main() -> int:
    jade, down = Path(sys.argv[1]), Path(sys.argv[2])
    j042 = jade / "tests/default-editor/042"
    exp = json.loads((j042 / "expectations.json").read_text(encoding="utf-8"))
    out = down / "tests/default-editor/042"
    (out / "directed").mkdir(parents=True, exist_ok=True)
    lines = ["# PLAN-042 engine corpus — derived from auto-jade tests/default-editor/042/expectations.json",
             "# (tools/make-corpus.py). Text fields are JSON-escaped strings. Offsets: UTF-8 bytes, half-open."]
    for name, e in exp["directed"].items():
        shutil.copyfile(j042 / "fixtures/directed" / name, out / "directed" / name)
        lines.append(f"CASE {name}")
        if e.get("bomBytes"):
            lines.append(f"BOM {e['bomBytes']}")
        for kind, s, en, ts, te, target in e["segments"]:
            lines.append(f"SEG {kind} {s} {en} {ts} {te} {esc(target)}")
        for ed in e["edits"]:
            lines.append(f"BATCH edit:{ed['name']}")
            lines.append("P %d %d %s" % (ed["start"], ed["end"], esc(ed["text"])))
            lines.append(f"EXPECT ok before={esc(ed['before'])}")
            lines.append("INVERT")
        accepts = [(n, f, False, p, []) for n, f, p in ACCEPTS]
        batches = [(r, False) for r in REJECTS] + [(a, True) for a in accepts]
        for item, accepted in batches:
            rname, rfile = item[0], item[1]
            if rfile != name:
                continue
            stale, patches = item[2], item[3]
            lines.append(f"BATCH {rname}")
            if stale:
                lines.append("STALE")
            for s, en, text in patches:
                lines.append("P %d %d %s" % (s, en, esc(text)))
            if accepted:
                lines.append("EXPECT ok")
                lines.append("INVERT")
            else:
                lines.append("EXPECT fail " + "|".join(item[4]))
        lines.append("END")
    (out / "corpus.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("cases", len(exp["directed"]), "lines", len(lines))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
