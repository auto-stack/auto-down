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

# Reject / accept batches (V-03) come from auto-jade's hand-written list so
# the jade cases and the engine corpus exercise the same inputs.
BATCHES = None


def load_batches(jade: Path):
    global BATCHES
    data = json.loads((jade / "tests/default-editor/042/batches.json").read_text(encoding="utf-8"))
    rejects = [(b["name"], b["file"], b["stale"], [tuple(p) for p in b["patches"]], b["errors"]) for b in data["reject"]]
    accepts = [(b["name"], b["file"], False, [tuple(p) for p in b["patches"]], []) for b in data["accept"]]
    return rejects, accepts


def esc(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)


def main() -> int:
    jade, down = Path(sys.argv[1]), Path(sys.argv[2])
    j042 = jade / "tests/default-editor/042"
    exp = json.loads((j042 / "expectations.json").read_text(encoding="utf-8"))
    rejects, accepts = load_batches(jade)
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
        batches = [(r, False) for r in rejects] + [(a, True) for a in accepts]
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
