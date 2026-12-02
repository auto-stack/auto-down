# Deferred layout acceptance fixtures (PLAN-086)

Run from the publishing prototype on Windows **after** preparing the tools. No case installs, builds, or downloads dependencies. All temporary files go in a private directory under `PLAN086_SCRATCH` and are removed on completion. It must name an existing absolute directory outside the worktree.

| Environment | Prepared dependency |
| --- | --- |
| `PLAN086_LAYOUT_CHECKER` | Absolute path to the bridge executable from `node scripts/prepare-layout-checker.mjs`; retain its adjacent `.prepared.json` and the preparation directory. |
| `PLAN082_TYPST` | Absolute path to Typst CLI 0.15.1. |
| `PLAN085_PYTHON` | Absolute path to the preview Python environment with Typst 0.15.2, pypdfium2, and Pillow available. |
| `PLAN086_SCRATCH` | Existing absolute scratch directory outside the worktree. |
| `PLAN082_AUTO` | Auto VM executable, if not already on `PATH`. |

The AutoDown engine parser module and its current `dist/.dist-stamp` must already be available. Before starting a case, the runner checks that stamp and the checker preparation receipt against the current sources and artifacts. The receipt binds the AutoLang path packages, the grammar and standard-library trees embedded by ACE, and the AutoLang workspace manifests. Receipts made before these inputs were tracked must be regenerated with explicit preparation. A missing or stale prerequisite reports `E_PLAN086_PREPARE`; rerun the explicit preparation, not the test. The Windows runner enforces a case work deadline at 8.5 seconds using `taskkill /T /F`, leaving time for cleanup; a result beyond 10 seconds is a failure. Its JSON summary records setup, case (including tool checks), cleanup, and total time in milliseconds. Measure the complete command externally when recording acceptance evidence. `--list` only enumerates cases; pass exactly one case ID per invocation.

```powershell
node scripts/test-layout.mjs --list
node scripts/test-layout.mjs AC-02
```

| Selector | Evidence |
| --- | --- |
| `AC-01` | `responsive.at` registers the same ordinary Auto closure with a frozen integer and owned `Str` at two widths and on two actual body pages. The PDF text must match the checker-lowered placements and the Typst observations. |
| `AC-02` | `measure.at` measures the same text at two real slot widths, then at the wider slot with a larger font. PDFium independently verifies the printed font sizes, widths and heights. |
| `AC-03` | `headings.at` queries two headings from two directory placements and supplies the footer on each page. Tests locate the actual headings beside their body anchors (not the academic outline copies). |
| `AC-04` | The preview reorders the two sections in `contexts.ad` and then repeats that exact input. The headings' actual pages and logical numbers swap, then the native PDF, observations and manifest stabilize. |
| `AC-05` | `unsupported-call.at` gives a precise UTF-8 span for a checked ordinary call; `type-error.at` produces a distinct ordinary language diagnostic. `mutable-capture.at` checks the rejection of a mutable placement input. |
| `AC-06` | `oscillating.at` changes a late heading's actual page on successive Typst passes. The native nonconvergence fails publication without accepting a PDF. `over-budget.at` separately hits the checked text expansion limit at the callback. |
| `AC-06-timeout` | `timeout-worker.py` delays only revision 2 inside the real preview worker. The case checks timeout diagnostics, process exit, prior display retention without stale export, and successful retry with a new worker. This injection is not evidence of native nonconvergence. |
| `AC-07` | `migrate-paper.at` adds a deferred footer to the existing `samples/paper.ad`, retaining source mapping and exporting the same revision that rendered the preview. |
| `AC-07-legacy` | The same paper still renders, maps headings, and exports without a layout program. |
