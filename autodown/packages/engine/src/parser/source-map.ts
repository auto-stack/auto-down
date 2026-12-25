/**
 * AutoDown Core — source map and byte-range patch kernel (PLAN-042).
 *
 * GENERATED FILE — do not edit by hand.
 * Source: auto/source_map.at (Auto language). Regenerate with: pnpm gen
 * (see auto/README.md for the pipeline and the applied post-fixes)
 */

import { PreDoc, preprocessMarkdown, startsWithAt, findStr, findStrFrom, hasChar, trimStartStr } from "./ial.js";
import { scanBlockRows } from "./markdown-parser.js";




export class SrcSegment {
    kind: string;
    start: number;
    end: number;
    targetStart: number;
    targetEnd: number;
    target: string;
    block: number;

    constructor(kind: string, start: number, end: number, targetStart: number, targetEnd: number, target: string, block: number) {
        this.kind = kind;
        this.start = start;
        this.end = end;
        this.targetStart = targetStart;
        this.targetEnd = targetEnd;
        this.target = target;
        this.block = block;
    }
}

export class SrcBlock {
    kind: string;
    start: number;
    end: number;

    constructor(kind: string, start: number, end: number) {
        this.kind = kind;
        this.start = start;
        this.end = end;
    }
}

export class SrcDoc {
    format: string;
    version: string;
    byteLength: number;
    bomBytes: number;
    locatable: boolean;
    errors: string[];
    blocks: SrcBlock[];
    segments: SrcSegment[];

    constructor(format: string, version: string, byteLength: number, bomBytes: number, locatable: boolean, errors: string[], blocks: SrcBlock[], segments: SrcSegment[]) {
        this.format = format;
        this.version = version;
        this.byteLength = byteLength;
        this.bomBytes = bomBytes;
        this.locatable = locatable;
        this.errors = errors;
        this.blocks = blocks;
        this.segments = segments;
    }
}

export class SrcPatch {
    start: number;
    end: number;
    text: string;

    constructor(start: number, end: number, text: string) {
        this.start = start;
        this.end = end;
        this.text = text;
    }
}

export class SrcApplied {
    start: number;
    end: number;
    before: string;
    after: string;

    constructor(start: number, end: number, before: string, after: string) {
        this.start = start;
        this.end = end;
        this.before = before;
        this.after = after;
    }
}

export class SrcApply {
    ok: boolean;
    reason: string;
    errors: string[];
    text: string;
    version: string;
    applied: SrcApplied[];

    constructor(ok: boolean, reason: string, errors: string[], text: string, version: string, applied: SrcApplied[]) {
        this.ok = ok;
        this.reason = reason;
        this.errors = errors;
        this.text = text;
        this.version = version;
        this.applied = applied;
    }
}

export function charsOf(text: string): string[] {
    const raw = text.split("");
    const rawLen: number = Number(raw.length);
    let out: string[] = [];
    let i: number = 0;
    while (i < rawLen) {
        const p = raw[i];
        let step: number = 1;
        if (p != "") {
            let paired: boolean = false;
            const code = p.charCodeAt(0);
            if (code >= 55296) {
                if (code <= 56319) {
                    if (i + 1 < rawLen) {
                        const q = raw[i + 1];
                        const qc = q.charCodeAt(0);
                        if (qc >= 56320) {
                            if (qc <= 57343) {
                                out.push(p + q);
                                step = 2;
                                paired = true;
                            }
                        }
                    }
                }
            }
            if (!paired) {
                out.push(p);
            }
        }
        i += step;
    }
    return out;
}

export function charBytes(c: string): number {
    const code = c.charCodeAt(0);
    if (code < 128) {
        return 1;
    }
    if (code < 2048) {
        return 2;
    }
    if (code >= 55296) {
        if (code <= 56319) {
            return 4;
        }
    }
    if (code < 65536) {
        return 3;
    }
    return 4;
}

export function charUnits(c: string): number {
    const code = c.charCodeAt(0);
    if (code >= 55296) {
        if (code <= 56319) {
            return 2;
        }
    }
    return 1;
}

export function charCodePoint(c: string): number {
    const code = c.charCodeAt(0);
    if (code >= 55296) {
        if (code <= 56319) {
            const lo = c.charCodeAt(1);
            let hi: number = code - 55296;
            let t: number = hi * 1024;
            let cp: number = 65536 + t;
            cp += lo - 56320;
            return cp;
        }
        if (code <= 57343) {
            return 65533;
        }
    }
    return code;
}

export function byteLengthOf(text: string): number {
    let n: number = 0;
    const chars = charsOf(text);
    let i: number = 0;
    while (i < Number(chars.length)) {
        n += charBytes(chars[i]);
        i += 1;
    }
    return n;
}

export function unitOffsetOfByte(text: string, byteAt: number): number {
    if (byteAt < 0) {
        return -1;
    }
    let bp: number = 0;
    let u: number = 0;
    const chars = charsOf(text);
    let i: number = 0;
    while (i < Number(chars.length)) {
        if (bp == byteAt) {
            return u;
        }
        const cs = chars[i];
        bp += charBytes(cs);
        u += charUnits(cs);
        i += 1;
    }
    if (bp == byteAt) {
        return u;
    }
    return -1;
}

export function isByteBoundary(text: string, byteAt: number): boolean {
    const u = unitOffsetOfByte(text, byteAt);
    if (u == -1) {
        return false;
    }
    return true;
}

export function sliceBytes(text: string, a: number, b: number): string {
    if (a < 0) {
        return "";
    }
    if (a > b) {
        return "";
    }
    let out: string = "";
    let bp: number = 0;
    let started: boolean = false;
    let finished: boolean = false;
    const chars = charsOf(text);
    let i: number = 0;
    while (i < Number(chars.length)) {
        if (bp == a) {
            started = true;
        }
        if (bp == b) {
            finished = true;
            break;
        }
        const cs = chars[i];
        if (started) {
            out += cs;
        }
        bp += charBytes(cs);
        i += 1;
    }
    if (!started) {
        return "";
    }
    if (!finished) {
        if (bp != b) {
            return "";
        }
    }
    return out;
}

export function sourceVersion(src: string): string {
    let h1: number = 5381;
    let h2: number = 5381;
    const chars = charsOf(src);
    let i: number = 0;
    while (i < Number(chars.length)) {
        const cs = chars[i];
        const cp = charCodePoint(cs);
        let a: number = h1 * 131;
        let b: number = h2 * 137;
        a += cp;
        b += cp;
        h1 = a % 1000000007;
        h2 = b % 998244353;
        i += 1;
    }
    const total = byteLengthOf(src);
    const head: string = "b" + String(total) + ":";
    const tail: string = String(h1) + ":" + String(h2);
    return head + tail;
}

export function srcWithoutBom(src: string): string {
    return src.split(String.fromCharCode(65279)).join("");
}

export function bomBytesOf(src: string): number {
    if (Number(src.length) == 0) {
        return 0;
    }
    if (src.charCodeAt(0) == 65279) {
        return 3;
    }
    return 0;
}

export function isEscapableCode(c: number): boolean {
    if (c >= 32) {
        if (c <= 47) {
            return true;
        }
    }
    if (c >= 58) {
        if (c <= 64) {
            return true;
        }
    }
    if (c >= 91) {
        if (c <= 96) {
            return true;
        }
    }
    if (c >= 123) {
        if (c <= 126) {
            return true;
        }
    }
    return false;
}

export function findTickRun(line: string, from: number, count: number): number {
    let i: number = from;
    const n: number = Number(line.length);
    while (i < n) {
        if (line.charCodeAt(i) != 96) {
            i += 1;
            continue;
        }
        let run: number = 0;
        while (startsWithAt(line, "`", i + run)) {
            run += 1;
        }
        if (run == count) {
            return i;
        }
        i += run;
    }
    return -1;
}

export function tickRunAt(line: string, i: number): number {
    let run: number = 0;
    while (startsWithAt(line, "`", i + run)) {
        run += 1;
    }
    return run;
}

export function atByte(line: string, rowByte: number, unit: number): number {
    const head = line.slice(0, unit);
    const n = byteLengthOf(head);
    return rowByte + n;
}

export function pushSeg(segs: SrcSegment[], kind: string, start: number, end: number, targetStart: number, targetEnd: number, target: string, blockIdx: number): void {
    segs.push(new SrcSegment(kind, start, end, targetStart, targetEnd, target, blockIdx));
}

export function hrefPart(inner: string): string {
    const sp = findStr(inner, " ");
    let cut: number = sp;
    const tb = findStrFrom(inner, "\t", 0);
    if (cut == -1) {
        cut = tb;
    }
    if (cut == -1) {
        return inner;
    }
    return inner.slice(0, cut);
}

export function scanBracket(line: string, i: number, rowByte: number, blockIdx: number, segs: SrcSegment[]): number {
    const n: number = Number(line.length);
    let p: number = i;
    let isImage: boolean = false;
    if (line.charCodeAt(i) == 33) {
        if (i + 1 >= n) {
            return -1;
        }
        if (line.charCodeAt(i + 1) != 91) {
            return -1;
        }
        isImage = true;
        p = i + 1;
    }
    


    if (startsWithAt(line, "[[[", p)) {
        const closeT = findStrFrom(line, "]]]", p + 3);
        if (closeT != -1) {
            pushSeg(segs, "escape", atByte(line, rowByte, i), atByte(line, rowByte, closeT + 3), 0, 0, "", blockIdx);
            return closeT + 3;
        }
        return -1;
    }
    



    if (startsWithAt(line, "[[", p)) {
        const close = findStrFrom(line, "]]", p + 2);
        if (close != -1) {
            const inner = line.slice(p + 2, close);
            const t = trimAscii(inner);
            let ok: boolean = t != "";
            if (ok) {
                if (findStr(t, "|") != -1) {
                    ok = false;
                }
            }
            if (ok) {
                if (hasChar(t, 10)) {
                    ok = false;
                }
            }
            if (ok) {
                const lt = trimStartStr(inner);
                let lead: number = Number(inner.length);
                lead = lead - Number(lt.length);
                const ts = atByte(line, rowByte, p + 2 + lead);
                const te = ts + byteLengthOf(t);
                pushSeg(segs, "wiki_link", atByte(line, rowByte, i), atByte(line, rowByte, close + 2), ts, te, t, blockIdx);
                return close + 2;
            }
        }
        return -1;
    }
    




    let depth: number = 1;
    let j: number = p + 1;
    while (j < n) {
        const cj = line.charCodeAt(j);
        if (cj == 92) {
            j += 2;
            continue;
        }
        if (cj == 96) {
            const run = tickRunAt(line, j);
            const cl = findTickRun(line, j + run, run);
            if (cl != -1) {
                j = cl + run;
                continue;
            }
        }
        if (cj == 91) {
            depth += 1;
        }
        if (cj == 93) {
            depth -= 1;
            if (depth == 0) {
                break;
            }
        }
        j += 1;
    }
    if (j >= n) {
        return -1;
    }
    if (!startsWithAt(line, "(", j + 1)) {
        return -1;
    }
    let k: number = -1;
    let di: number = j + 2;
    let pdepth: number = 0;
    let inAngle: boolean = false;
    let inQuote: boolean = false;
    while (di < n) {
        const ch = line.charCodeAt(di);
        if (ch == 92) {
            di += 2;
            continue;
        }
        if (inAngle) {
            if (ch == 62) {
                inAngle = false;
            }
            di += 1;
            continue;
        }
        if (inQuote) {
            if (ch == 34) {
                inQuote = false;
            }
            di += 1;
            continue;
        }
        if (ch == 60) {
            if (di == j + 2) {
                inAngle = true;
                di += 1;
                continue;
            }
        }
        if (ch == 34) {
            inQuote = true;
            di += 1;
            continue;
        }
        if (ch == 40) {
            pdepth += 1;
            di += 1;
            continue;
        }
        if (ch == 41) {
            if (pdepth == 0) {
                k = di;
                break;
            }
            pdepth -= 1;
            di += 1;
            continue;
        }
        di += 1;
    }
    if (k == -1) {
        return -1;
    }
    const inner = line.slice(j + 2, k);
    const ltIn = trimStartStr(inner);
    let leadIn: number = Number(inner.length);
    leadIn = leadIn - Number(ltIn.length);
    let href: string = "";
    let hrefOff: number = leadIn;
    if (startsWithAt(ltIn, "<", 0)) {
        const gt = findStr(ltIn, ">");
        if (gt != -1) {
            href = ltIn.slice(1, gt);
            hrefOff = leadIn + 1;
        } else {
            href = hrefPart(ltIn);
        }
    } else {
        href = hrefPart(ltIn);
    }
    const ts = atByte(line, rowByte, j + 2 + hrefOff);
    const te = ts + byteLengthOf(href);
    const kind = linkKindOf(isImage);
    pushSeg(segs, kind, atByte(line, rowByte, i), atByte(line, rowByte, k + 1), ts, te, href, blockIdx);
    return k + 1;
}

export function linkKindOf(isImage: boolean): string {
    if (isImage) {
        return "md_image";
    }
    return "md_link";
}

export function scanRowInline(line: string, rowByte: number, blockIdx: number, segs: SrcSegment[]): void {
    let i: number = 0;
    const n: number = Number(line.length);
    while (i < n) {
        const c = line.charCodeAt(i);
        if (c == 92) {
            if (i + 1 < n) {
                const nc = line.charCodeAt(i + 1);
                if (isEscapableCode(nc)) {
                    pushSeg(segs, "escape", atByte(line, rowByte, i), atByte(line, rowByte, i + 2), 0, 0, "", blockIdx);
                    i += 2;
                    continue;
                }
            }
            i += 1;
            continue;
        }
        if (c == 96) {
            const run = tickRunAt(line, i);
            const cl = findTickRun(line, i + run, run);
            if (cl != -1) {
                pushSeg(segs, "code", atByte(line, rowByte, i), atByte(line, rowByte, cl + run), 0, 0, "", blockIdx);
                i = cl + run;
                continue;
            }
            i += run;
            continue;
        }
        if (c == 91) {
            const nxt = scanBracket(line, i, rowByte, blockIdx, segs);
            if (nxt != -1) {
                i = nxt;
                continue;
            }
            i += 1;
            continue;
        }
        if (c == 33) {
            if (i + 1 < n) {
                if (line.charCodeAt(i + 1) == 91) {
                    const nx = scanBracket(line, i, rowByte, blockIdx, segs);
                    if (nx != -1) {
                        i = nx;
                        continue;
                    }
                }
            }
            i += 1;
            continue;
        }
        i += 1;
    }
}

export function rowTrimCR(line: string): string {
    const n: number = Number(line.length);
    if (n == 0) {
        return line;
    }
    if (line.charCodeAt(n - 1) == 13) {
        return line.slice(0, n - 1);
    }
    return line;
}

export function rowIsBlank(line: string): boolean {
    const t = rowTrimCR(line);
    if (trimAscii(t) == "") {
        return true;
    }
    return false;
}

export function rowIsIndented(line: string): boolean {
    let w: number = 0;
    let i: number = 0;
    const n: number = Number(line.length);
    while (i < n) {
        const c = line.charCodeAt(i);
        if (c == 32) {
            w += 1;
        } else {
            if (c == 9) {
                w += 4;
            } else {
                break;
            }
        }
        if (w >= 4) {
            return true;
        }
        i += 1;
    }
    return false;
}

export function rowKey(line: string): string {
    let t = rowTrimCR(line);
    const n: number = Number(t.length);
    if (n == 0) {
        return t;
    }
    if (t.charCodeAt(0) == 65279) {
        t = t.slice(1, n);
    }
    return t;
}

export function isBlankCode(c: number): boolean {
    if (c == 32) {
        return true;
    }
    if (c == 9) {
        return true;
    }
    if (c == 10) {
        return true;
    }
    if (c == 13) {
        return true;
    }
    return false;
}

export function trimAscii(text: string): string {
    const n: number = Number(text.length);
    let a: number = 0;
    while (a < n) {
        if (!isBlankCode(text.charCodeAt(a))) {
            break;
        }
        a += 1;
    }
    let b: number = n;
    while (b > a) {
        if (!isBlankCode(text.charCodeAt(b - 1))) {
            break;
        }
        b -= 1;
    }
    if (a == 0) {
        if (b == n) {
            return text;
        }
    }
    return text.slice(a, b);
}

export function indentOf(line: string): number {
    let w: number = 0;
    let i: number = 0;
    const n: number = Number(line.length);
    while (i < n) {
        const c = line.charCodeAt(i);
        if (c == 32) {
            w += 1;
        } else {
            if (c == 9) {
                w += 4;
            } else {
                break;
            }
        }
        i += 1;
    }
    return w;
}

export function containerIndent(line: string): number {
    const w = indentOf(line);
    const n: number = Number(line.length);
    let i: number = 0;
    let mark: number = 0;
    

    while (i < n) {
        const c = line.charCodeAt(i);
        if (c != 32) {
            if (c != 9) {
                break;
            }
        }
        i += 1;
    }
    if (i >= n) {
        return w;
    }
    const c0 = line.charCodeAt(i);
    if (c0 == 45) {
        mark = 1;
    } else {
        if (c0 == 42) {
            mark = 1;
        } else {
            if (c0 == 43) {
                mark = 1;
            }
        }
    }
    let j: number = i;
    if (mark == 1) {
        j = i + 1;
    } else {
        

        let k: number = i;
        while (k < n) {
            const d = line.charCodeAt(k);
            if (d < 48) {
                break;
            }
            if (d > 57) {
                break;
            }
            k += 1;
        }
        if (k > i) {
            if (k < n) {
                const e = line.charCodeAt(k);
                if (e == 46) {
                    j = k + 1;
                }
                if (e == 41) {
                    j = k + 1;
                }
            }
        }
    }
    if (j == i) {
        return w;
    }
    

    let mw: number = 0;
    let q: number = i;
    while (q < j) {
        const c = line.charCodeAt(q);
        if (c == 9) {
            mw += 4;
        } else {
            mw += 1;
        }
        q += 1;
    }
    let content: number = w + mw;
    

    while (j < n) {
        const c = line.charCodeAt(j);
        if (c == 32) {
            content += 1;
        } else {
            if (c == 9) {
                content += 4;
            } else {
                break;
            }
        }
        j += 1;
    }
    return content;
}

export function unquote(key: string): string {
    const n: number = Number(key.length);
    if (n == 0) {
        return key;
    }
    if (key.charCodeAt(0) != 62) {
        return key;
    }
    let cut: number = 1;
    if (n > 1) {
        const c = key.charCodeAt(1);
        if (c == 32) {
            cut = 2;
        }
        if (c == 9) {
            cut = 2;
        }
    }
    return key.slice(cut, n);
}

export function fenceMarkOf(key: string, base: number): number {
    let rel = indentOf(key);
    rel -= base;
    if (rel > 3) {
        return 0;
    }
    const t = trimAscii(key);
    const n: number = Number(t.length);
    if (n < 3) {
        return 0;
    }
    const first = t.charCodeAt(0);
    if (first != 96) {
        if (first != 126) {
            return 0;
        }
    }
    if (t.charCodeAt(1) != first) {
        return 0;
    }
    if (t.charCodeAt(2) != first) {
        return 0;
    }
    return first;
}

export function fenceRunOf(key: string): number {
    const t = trimAscii(key);
    let run: number = 0;
    const n: number = Number(t.length);
    while (run < n) {
        if (t.charCodeAt(run) != t.charCodeAt(0)) {
            break;
        }
        run += 1;
    }
    return run;
}

export function fenceCloses(key: string, base: number, mark: number, run: number): boolean {
    let rel = indentOf(key);
    rel -= base;
    if (rel > 3) {
        return false;
    }
    const t = trimAscii(key);
    const n: number = Number(t.length);
    if (n < run) {
        return false;
    }
    let i: number = 0;
    while (i < n) {
        if (t.charCodeAt(i) != mark) {
            return false;
        }
        i += 1;
    }
    return true;
}

export function isUnknownExtRow(line: string, blockKind: string): boolean {
    if (blockKind != "paragraph") {
        return false;
    }
    const t = trimAscii(rowKey(line));
    if (!startsWithAt(t, "$", 0)) {
        return false;
    }
    if (Number(t.length) < 3) {
        return false;
    }
    const c = t.charCodeAt(1);
    if (c < 65) {
        return false;
    }
    if (findStr(t, "(") == -1) {
        return false;
    }
    return true;
}

export function lineStartBytes(lines: string[]): number[] {
    let out: number[] = [];
    let pos: number = 0;
    let i: number = 0;
    while (i < Number(lines.length)) {
        out.push(pos);
        const w = byteLengthOf(lines[i]);
        pos += w;
        pos += 1;
        i += 1;
    }
    return out;
}

export function blockKindIsCode(kind: string): boolean {
    if (kind == "code_block") {
        return true;
    }
    if (kind == "mermaid") {
        return true;
    }
    if (kind == "math_block") {
        return true;
    }
    return false;
}

export function blockKindIsUnknown(kind: string): boolean {
    if (kind == "query") {
        return true;
    }
    if (kind == "embed") {
        return true;
    }
    return false;
}

export function parseSourceMap(src: string, format: string): SrcDoc {
    let errors: string[] = [];
    let blocks: SrcBlock[] = [];
    let segs: SrcSegment[] = [];
    const bom: number = bomBytesOf(src);
    const lines = src.split("\n");
    const starts = lineStartBytes(lines);
    



    const scan = srcWithoutBom(src);
    const pd = preprocessMarkdown(scan);
    const mlines = pd.md.split("\n");
    const rows = scanBlockRows(mlines);
    const rowCount: number = Number(lines.length);
    if (Number(pd.sourceRows.length) != Number(mlines.length)) {
        errors.push("source_rows_mismatch");
    }
    


    const kept = keptRows(pd, rowCount);
    const total = byteLengthOf(src);
    



    let fmEnd: number = -1;
    if (rowCount > 0) {
        if (rowKey(lines[0]) == "---") {
            let f: number = 1;
            while (f < rowCount) {
                if (rowKey(lines[f]) == "---") {
                    fmEnd = f;
                    break;
                }
                f += 1;
            }
        }
    }
    let fmLimit: number = -1;
    if (fmEnd != -1) {
        let end: number = total;
        if (fmEnd + 1 < rowCount) {
            end = starts[fmEnd + 1];
        }
        segs.push(new SrcSegment("unknown", 0, end, 0, 0, "", -1));
        fmLimit = fmEnd + 1;
    }
    


    const mapOk: boolean = Number(pd.sourceRows.length) == Number(mlines.length);
    let passed: number = fmLimit + 1;
    let bi: number = 0;
    while (bi < Number(rows.length)) {
        if (mapOk) {
            const r = rows[bi];
            const firstRow = pd.sourceRows[r.first];
            let endRow = pd.sourceRows[r.end - 1];
            while (endRow > firstRow) {
                if (!rowIsBlank(lines[endRow])) {
                    break;
                }
                endRow -= 1;
            }
            flushUnkept(segs, kept, starts, lines, passed, firstRow);
            passed = endRow + 1;
            const bStart = starts[firstRow];
            let bEnd = starts[endRow];
            bEnd += byteLengthOf(rowTrimCR(lines[endRow]));
            const blockIdx: number = Number(blocks.length);
            blocks.push(new SrcBlock(r.kind, bStart, bEnd));
            if (blockKindIsCode(r.kind)) {
                pushSeg(segs, "code", bStart, bEnd, 0, 0, "", blockIdx);
            } else {
                if (blockKindIsUnknown(r.kind)) {
                    pushSeg(segs, "unknown", bStart, bEnd, 0, 0, "", blockIdx);
                } else {
                    let guarded: boolean = false;
                    if (r.kind == "paragraph") {
                        if (rowIsIndented(lines[firstRow])) {
                            guarded = true;
                        }
                    }
                    if (guarded) {
                        pushSeg(segs, "code", bStart, bEnd, 0, 0, "", blockIdx);
                    } else {
                        




                        let lr: number = firstRow;
                        const base = containerIndent(lines[firstRow]);
                        let fenceMark: number = 0;
                        let fenceRun: number = 0;
                        while (lr <= endRow) {
                            const row = lines[lr];
                            const key = unquote(rowKey(row));
                            let rowEnd = starts[lr];
                            rowEnd += byteLengthOf(rowTrimCR(row));
                            if (fenceMark != 0) {
                                pushSeg(segs, "code", starts[lr], rowEnd, 0, 0, "", blockIdx);
                                if (fenceCloses(key, base, fenceMark, fenceRun)) {
                                    fenceMark = 0;
                                }
                            } else {
                                const mark = fenceMarkOf(key, base);
                                let extra = indentOf(key);
                                extra -= base;
                                if (mark != 0) {
                                    pushSeg(segs, "code", starts[lr], rowEnd, 0, 0, "", blockIdx);
                                    fenceMark = mark;
                                    fenceRun = fenceRunOf(key);
                                } else {
                                    if (extra >= 4) {
                                        pushSeg(segs, "code", starts[lr], rowEnd, 0, 0, "", blockIdx);
                                    } else {
                                        if (isUnknownExtRow(row, r.kind)) {
                                            pushSeg(segs, "unknown", starts[lr], rowEnd, 0, 0, "", blockIdx);
                                        } else {
                                            scanRowInline(row, starts[lr], blockIdx, segs);
                                        }
                                    }
                                }
                            }
                            lr += 1;
                        }
                    }
                }
            }
        }
        bi += 1;
    }
    flushUnkept(segs, kept, starts, lines, passed, rowCount);
    

    const version = sourceVersion(src);
    let locatable: boolean = true;
    if (Number(errors.length) > 0) {
        locatable = false;
    }
    return new SrcDoc(format, version, total, bom, locatable, errors, blocks, segs);
}

export function flushUnkept(segs: SrcSegment[], kept: boolean[], starts: number[], lines: string[], from: number, limit: number): void {
    let i: number = from;
    if (i < 0) {
        i = 0;
    }
    while (i < limit) {
        if (!kept[i]) {
            const s = starts[i];
            let e = s;
            e += byteLengthOf(rowTrimCR(lines[i]));
            segs.push(new SrcSegment("unknown", s, e, 0, 0, "", -1));
        }
        i += 1;
    }
}

export function keptRows(pd: PreDoc, rowCount: number): boolean[] {
    let out: boolean[] = [];
    let i: number = 0;
    while (i < rowCount) {
        out.push(false);
        i += 1;
    }
    let k: number = 0;
    while (k < Number(pd.sourceRows.length)) {
        const sr = pd.sourceRows[k];
        if (sr >= 0) {
            if (sr < rowCount) {
                out[sr] = true;
            }
        }
        k += 1;
    }
    return out;
}

export function containsInt(xs: number[], v: number): boolean {
    let i: number = 0;
    while (i < Number(xs.length)) {
        if (xs[i] == v) {
            return true;
        }
        i += 1;
    }
    return false;
}

export function patchEarlier(patches: SrcPatch[], a: number, b: number): boolean {
    if (patches[a].start != patches[b].start) {
        return patches[a].start < patches[b].start;
    }
    if (patches[a].end != patches[b].end) {
        return patches[a].end < patches[b].end;
    }
    return a < b;
}

export function sortPatches(patches: SrcPatch[]): number[] {
    let order: number[] = [];
    const n: number = Number(patches.length);
    while (Number(order.length) < n) {
        let best: number = -1;
        let i: number = 0;
        while (i < n) {
            if (!containsInt(order, i)) {
                if (best == -1) {
                    best = i;
                } else {
                    if (patchEarlier(patches, i, best)) {
                        best = i;
                    }
                }
            }
            i += 1;
        }
        order.push(best);
    }
    return order;
}

export function applySourcePatches(src: string, baseVersion: string, patches: SrcPatch[]): SrcApply {
    let errors: string[] = [];
    const version = sourceVersion(src);
    const total = byteLengthOf(src);
    const bom = bomBytesOf(src);
    const order = sortPatches(patches);
    let prevStart: number = -1;
    let prevEnd: number = -1;
    let hasPrev: boolean = false;
    let oi: number = 0;
    while (oi < Number(order.length)) {
        const idx = order[oi];
        const ps = patches[idx].start;
        const pe = patches[idx].end;
        let bad: string = "";
        if (ps < 0) {
            bad = "out_of_range";
        }
        if (ps > pe) {
            bad = "out_of_range";
        }
        if (pe > total) {
            bad = "out_of_range";
        }
        if (bad == "") {
            if (bom > 0) {
                if (ps < bom) {
                    bad = "bom_range";
                }
            }
        }
        if (bad == "") {
            if (!isByteBoundary(src, ps)) {
                bad = "cut_codepoint";
            }
            if (!isByteBoundary(src, pe)) {
                bad = "cut_codepoint";
            }
        }
        if (bad == "") {
            if (hasPrev) {
                if (ps < prevEnd) {
                    bad = "overlap";
                }
                if (ps == prevEnd) {
                    if (prevStart == prevEnd) {
                        if (ps == pe) {
                            bad = "overlap";
                        }
                    }
                }
            }
        }
        if (bad != "") {
            errors.push(bad + "@" + String(idx));
        }
        prevStart = ps;
        prevEnd = pe;
        hasPrev = true;
        oi += 1;
    }
    if (baseVersion != version) {
        errors.push("stale_version");
    }
    if (Number(errors.length) > 0) {
        let reason: string = errors[0];
        return new SrcApply(false, reason, errors, src, version, []);
    }
    

    let out: string = "";
    let applied: SrcApplied[] = [];
    let cursor: number = 0;
    let delta: number = 0;
    let ai: number = 0;
    while (ai < Number(order.length)) {
        const idx2 = order[ai];
        const s = patches[idx2].start;
        const e = patches[idx2].end;
        const txt = patches[idx2].text;
        out += sliceBytes(src, cursor, s);
        out += txt;
        cursor = e;
        const before = sliceBytes(src, s, e);
        applied.push(new SrcApplied(s, e, before, txt));
        const gained = byteLengthOf(txt);
        let lost: number = e;
        lost -= s;
        let grown: number = gained;
        grown -= lost;
        delta += grown;
        ai += 1;
    }
    out += sliceBytes(src, cursor, total);
    const newVersion = sourceVersion(out);
    return new SrcApply(true, "", errors, out, newVersion, applied);
}

export function invertPatches(applied: SrcApplied[]): SrcPatch[] {
    let out: SrcPatch[] = [];
    let delta: number = 0;
    let i: number = 0;
    while (i < Number(applied.length)) {
        const a = applied[i];
        const afterLen = byteLengthOf(a.after);
        let ns: number = a.start + delta;
        const ne: number = ns + afterLen;
        out.push(new SrcPatch(ns, ne, a.before));
        let d: number = afterLen;
        let lost: number = a.end;
        lost -= a.start;
        d -= lost;
        delta += d;
        i += 1;
    }
    return out;
}