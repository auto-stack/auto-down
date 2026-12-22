---
plan_id: PLAN-090
status: archived
feature_name: publishing-long-manuscripts
author: [codex]
created_at: 2026-12-22
updated_at: 2026-12-23
plan_revision: 2
current_step: 4
total_steps: 4
depends_on: []
affects: [auto-down, auto-lang, auto-pub]
supersedes_spec_components: [docs/specs/publishing.md]
new_spec_components: []
touched_goals: []
---

# PLAN-090 · 长稿传输与 ACE 出版脚本执行预算

## 0. 变更摘要

本计划由 AutoDown 唯一登记，包含 AutoLang 修复、测试与交付。承接 [AutoPub 011](../../../../auto-pub/docs/plans/011-long-document-preview.md) 的 G-05、G-06。用户明确要求不在 AutoLang 建立另一份计划。该仓只提交对应代码、测试和必要的接口说明，不分配编号或更改计划计数器。

## 1. 目标

在 Windows x64 默认 ACE 出版流程中，短稿、中稿与长稿均完整进入模板，完成排版、实质修改和 PDF 输出。普通脚本保留既有资源限制。向 AutoPub 提供可复测的实际执行端与输入证据。

## 2. 架构方案

AutoDown 负责 UTF-8 正文、模板入口、执行策略选择和发布结果。AutoLang 负责多模块项目脚本预算的读取、范围检查及强制执行。AutoMan 使用现有脚本命令验证真实调用，不另建执行端。原生视口、热改与性能配对仍由 AutoPub 011 验收。

## 3. 技术栈

Windows x64、Node.js、Auto 模板、Rust、ACE、AutoMan、Typst、PDFium。下文出版目录指 `autodown/prototypes/publishing`。宿主和模板相对该目录。跨仓路径从各自仓库根起算。

## 4. 需求分析与背景调查

- 对照 [出版设计 §14–16](../../designs/10-autodown-publishing.md)、[路线的出版章节](../../designs/06-roadmap.md)、[出版规范](../../specs/publishing.md)。[088](../088-publishing-long-document-template-profiling.md) 仅分析 G-03 的耗时，保留它的独立范围。
- 立项检出 AutoDown 48cd962、AutoLang 9f8ae2feb3、AutoMan fab61ef、AutoPub 5db804e。联验使用包含 089 与静态网页的 AutoDown e26c895、AutoPub 011 分支 a749dde，分别复核与当前主线的差异。不得覆盖并行工作。
- AutoPub 011 的 `tests/check-wire-boundary.mjs` 与 `tests/fixtures/wire_length.at` 证明中稿 8,387 个 UTF-16 单位未达到读取上限，但执行超过 50,000,000 步。Windows 完整传递长稿，ACE 的 `stdlib/ace/sys/sysplat_win.at` 按 32,768 个单位读取，容量不足时 `env.get` 返回空串。长稿 90,091 个单位、154,783 字节。独立多模块 `tests/fixtures/ace_stdin` 已验证标准输入逐字节往返。以上为历史诊断，未证明正式模板可用。
- AutoDown `host/evaluate-publication.mjs` 通过环境变量传正文，`templates/main.at` 用 get 读取。AutoMan `crates/auto/src/ace_candidate.rs` 识别单个 str 参数并传入 request.input。AutoLang `crates/auto-lang-ace-host/src/project_script.rs` 的项目脚本运行器支持该输入，当前把步数下限设为 5000 万，未提供出版场景的选择入口。

## 5. 详细设计

1. ACE 默认出版使用单个 `str` 参数经标准输入接收完整正文。保留旧执行端的无参数入口，复用同一个解析、校验和渲染实现。检查预览、正式输出、打包或拼接入口与模板身份缓存。先核对现有调用方，再决定专用入口文件名。取消、提前退出、写管道失败和空输入要有可观察的失败结果。请求、样式和来源参数保持原语义，超限不能静默变为空串。
2. AutoLang 在项目脚本运行器接受宿主显式设置的有限步数。预算使用正整数、有硬上限，未设置沿用原值，错误值不得放宽限制。仅由受控宿主设置，稿件和模板参数不得决定预算。保留墙钟、取消、内存、控制台等限制。对因长稿出版 IR 实时槽数据超过默认 8 MiB 的场景，允许同一宿主按同一严格规则（正整数、硬上限、非法/未设置回退默认、仅本次局部 `ExecLimits`）显式设置有限槽预算，且 `SlotBytes` 检查仍对该预算强制生效、绝不关闭内存保护。按三档实测选择有限值并记录理由。检查其他脚本及并发执行不继承本次选择。避免改变通用环境变量 API 和全局 ExecLimits 默认值。
3. 若长稿仍失败，分离启动、解析、执行、序列化和布局阶段，循证处理阻断点。保留原有失败诊断、资源清理和上一成功版本。不得以切换旧 VM、截断样稿、模拟页面或关闭资源保护通过验收。

### 规范增量

| ID | 责任仓与位置 | 当前行为 → 目标行为 | 验收 |
| --- | --- | --- | --- |
| SD-01 | AutoDown `docs/specs/publishing.md` 新增长稿输入和资源限制小节 | 正文经环境变量 → 受检的 ACE 标准输入、明确兼容边界与失败语义 | AC-01、03 |
| SD-02 | AutoLang `crates/auto-lang-ace-host/src/project_script.rs` 项目脚本接口文档 | 固定项目脚本预算 → 受限、显式、可单独验证的宿主预算 | AC-02 |

通过后按实测更新 AutoDown 出版设计 §16 与路线的出版进度。AutoPub 011 保留独立的原生验收状态。

## 6. 测试设计

以下是本计划待执行的检查。开发与测试配置，先准备工具再运行用例。每轮记录提交、命令、耗时、结果和限制。独立性能实验与常规单测分列。

- V-01 用 `node tests/check-wire-boundary.mjs`（AutoPub）复核 32,767、32,768、非 BMP 字符与两份实际 wire。以拟增 `node --test scripts/long-manuscripts.test.mjs` 验证真实宿主的标准输入、旧入口、失败、取消及超限参数，断言字段和完整内容。包含随文档传入伪预算的反例。
- V-02 在 AutoLang 对项目脚本准备 `cargo test --no-run --offline -p auto-lang-ace-host --lib --test p006_c1_c2_link_and_runtime`，按预编译用例复核默认、合法、空值、负数、溢出、越界、步数耗尽、墙钟和取消。实际影响组由 `scripts/test-groups.toml` 的 `ace-facade` 起查，按仓库规则验证。验证无配置的其他脚本仍受原限制。
- V-03 使用同组 AutoMan 开发构建 `cargo build --offline -p auto --bin auto`。固定二进制、解析器、Python、Node 和模板版本，执行 AutoPub `node tests/perf.mjs <新报告>` 和 `node --test tests/session.test.mjs`。三档逐一核对 ACE、首尾内容、重复次数、页数、热改版本、PDF 和释放。故意失败一档，其他两档保留独立结果。再用 `node tests/prepare-long-manuscript.mjs <新目录>` 对实稿核对三个位置和 PDF 身份。演示样稿和真实长稿分列。
- V-04 对照相同模板、资源与工具检查短稿 PDF、脚注、颜色与来源。按实际依赖在 AutoPub 011 复测默认三档和 30–50 页实稿，记录首帧、缓存、内存及三轮配对。上游交付与消费端完整通过分开报告。

## 7. 验收标准

| ID | 可观察条件 | owner_stage |
| --- | --- | --- |
| AC-01 | V-01 正文逐字节一致，旧入口保留，失败及取消无静默丢失或错误提交。 | work |
| AC-02 | V-02 只有显式合法预算可以提高项目脚本步数。默认、上限及其他限制的反例通过。 | review |
| AC-03 | V-03 正式 ACE 三档、热改与导出均通过。短稿回归不退化。V-04 明确交回 011 的真实输入、版本和待验范围。 | review |
| AC-04 | 在对应默认分支核对两个修复、规范、实际依赖和回归结果。仅归档这一份跨仓计划。 | merge |

## 8. 执行步骤

工作树组 `C:/Users/zhaop/.codex/worktrees/down-090`，分支 `codex/down-090-long-manuscripts` 和 `codex/down-090-ace-budget`。AutoMan 如需构建使用同组的只读基线。使用以下任务编号记录进度。

- [x] T-01 （owner_stage=work）复核基线、最小复现、模板消费者与执行入口，记录 G-05、G-06 各自的失败边界及证据。V-01、V-02，AC-01、02。
- [x] T-02 （owner_stage=work，依赖 T-01）在 AutoDown 实施标准输入、兼容入口、诊断与测试，覆盖预览和正式导出。V-01，AC-01。
- [x] T-03 （owner_stage=work，依赖 T-01）在 AutoLang 实施项目脚本有限预算与反例，在 AutoDown 指定出版策略并验证真实 AutoMan。V-02、V-03，AC-02、03。
- [x] T-04 （owner_stage=work，依赖 T-02、03）完成三档与独立稿联验、修订和导出核对，更新规范、证据，并交给 AutoPub 011。V-03、V-04，AC-03、04。

## 9. 复审记录

2026-12-22 · stage: new · PLAN-090 r1 · outcome: pass · next: work。用户指定本计划归 AutoDown，并明确纳入 AutoLang 的修复内容。沿用 AutoPub 011 的长稿目标及原有验收范围。未在 AutoLang 立项。

2026-12-22 · stage: work · 计划原始 SHA-256 d261c62415de49cdcf85219057e41cace959e60e1b3627c68d03e5c39b06eaf0。用户确认上一轮的长稿输入与显式有限预算修复由 AutoDown 统一立项。工作树按 §8 创建并关联当前对话。AutoDown e26c895、AutoLang 9f8ae2feb3、AutoMan fab61ef、只读 AutoWeb 41f490c。已恢复 AutoPub 011 的 a749dde。上游主检出的既有文档修改不纳入本次修复。

2026-12-22 · T-01 完成。5 处计划链接 0.1382336 秒。AutoWeb 为 AutoMan 的编译依赖，补齐同组后 cargo metadata --locked --offline 成功。解析器单独 esbuild 开发构建 0.4405257 秒。AutoPub 011 的 node tests/check-wire-boundary.mjs 4/4，0.5827382 秒，短边界 32,767 / 32,768 与中长稿 8,387 / 90,091 均完整到达子进程。宿主 execFile 现将正文置于 PLAN083_WIRE 并关闭 stdin，模板 get 容量不足时静默读空。ACE 已有项目脚本 request.input。预览对所有 .at 文件取哈希并复制，正式入口另支持 --auto-entry，拼接脚本不引入 main.at。实际预算和完整出版仍待验证。

2026-12-22 · work 接续进展（部分任务进行中，状态保持 `executing`）。AutoLang `project_script` 已实现宿主预算变量 `AUTO_ACE_PROJECT_MAX_STEPS`（纯 ASCII 正整数，当前硬上限初设 1,000,000,000；未设置、空串、零、负数、溢出、超上限均回退原 50,000,000 下限；每次运行独立局部 `ExecLimits`，不改全局默认值与宿主 `process.env`）。V-02 预编译命令 `cargo test --no-run --offline -p auto-lang-ace-host --lib --test p006_c1_c2_link_and_runtime` 退出码 0、耗时 287.754s；预编译定向用例 3 例（解析矩阵、环境预算覆盖与恢复、非法值回退与墙钟/取消）实测分别 11.206ms、333.122ms、663.809ms，`p006` 整二进制 6/6 通过（1.228s）。V-01 AutoPub `node tests/check-wire-boundary.mjs` 4/4 通过（0.365s，32,767/32,768 与 8,387/90,091 wire）。AutoMan 开发构建 `cargo build --offline -p auto --bin auto` 首轮增量 29.04s 通过；确认长稿 stdin 经 `fn main(wire str)` 进入 `request.input`，`stdin_bytes`=154,783 与 wire UTF-8 字节数一致（G-06 输入侧打通）。G-05 中稿实测在 1B 步预算下 67,947,560 步通过（超原 50M 下限）。

2026-12-22 · §5.3 阶段归因与阻断记录。长稿（25 份，wire 90,091 UTF-16 / 154,783 UTF-8）stdin 完整到达后，默认 8 MiB `max_slot_bytes` 触发 `SlotBytes`（保护仍有效），且步数超线性：分段收据实测 `parse_doc_with_sources` 289,963,614 步、`project_view` +0.72M、`build_academic` +3.45M、`assign_occurrences` +14.17M、`validate_refs` +6.26M、`nodes` +1.31M、`compose_styles` +19.63M、`match_log_of` +22.13M、`apply_render` +27.99M（至 `apply_render` 累计 385,860,118 步）；未改平衡拼接前的 `.join` 版全链路实测 2,287,483,494 步、JSON 输出 1,430,509 字节、206.13s 完成。微基准证实 `List.push` 为线性（10,000 次约 220k 步），而字符串 `+` 每次按 `joined.len()` 计入步数（`av.rs` `StrConcat`），语言级 `.join` 亦脱糖为左折叠 `out = out + ...` 循环，导致长列表序列化与长字段逐字符拼接呈 O(N²) 字节燃料。已将 `unescape`/`segs_plain` 及 `style.at`/`ir.at` 的数组/对象/信封序列化改为 `parts` 收集 + 平衡合并 `cat_parts`/`csv_parts`，并在不改 `render.at`/`academic.at` 构建语义下清理局部包装槽；短稿 `research.ad`、`paper.ad` 改写后输出与 HEAD 原模板 JSON 逐字节一致（分别 38,501、64,706 字符）。长稿最终所需有限步数与槽内存预算正在实测收敛；用于测界的临时诊断环境变量旁路（`P090_DIAG_*`）仅用于本地探针，提交前删除并核验 diff。统一 `ace-facade` 组与 `perf.mjs` 待机器并行编译/测试（观测到 `lang-1418`、`plan-108`、`plan-034`）让出窗口后按纪律执行。

2026-12-22 · r2 局部等价修正与 T-02 完成记录。r2 仅在 §5.2 明确与步数同规则、仍由 `SlotBytes` 强约束的宿主有限槽预算（不改 AC、不换执行端、不关闭内存保护）。提交身份：AutoDown `codex/down-090-long-manuscripts` 代码 `27f4352`、文档 `35ef4c2486282b8c455ae2f3eec0bd0b83b4f352`（工作树干净）；AutoLang `codex/down-090-ace-budget` `da8382943e4b5a9d1dd0c07c933bf0e2b692a449`（工作树干净）；AutoMan `fab61ef855f339363f39808d5bd959fe76b11762` 开发二进制已随干净 AutoLang 源码重建（`cargo build --offline -p auto --bin auto` 13.9905s 退出码 0；含槽预算后的 AutoLang 测试目标增量预编译 6.8923s 退出码 0）。

T-02 / V-01 / AC-01 完成证据：
- AutoPub `node tests/check-wire-boundary.mjs`（`AUTOPUB_AUTODOWN` 指向本工作树）：4/4 通过，0.3646s；32,767（`fixed=32767`）与 32,768（`fixed=32769` 表示缓冲不足）边界及两份 wire（`copies-2` 8,387、`copies-25` 90,091，UTF-16）核对通过。
- `PLAN082_AUTO` 指向上述开发 `auto.exe`，`node --test scripts/long-manuscripts.test.mjs`：退出码 0，9/9 通过，总耗时 28.532s；每例实测耗时：V-01a 5.665ms、V-01b 1532.162ms、V-01c 206.173ms、V-01d 6211.234ms、V-01e 6993.130ms、V-01f 6527.123ms、V-01g 241.764ms、V-01h 312.251ms、V-01i 6137.761ms，最大单例 6993.130ms（<=10s 门）。覆盖 >32,768 单位 90,000 字符真实 AutoMan stdin SHA-256 往返、宿主 4MB wire stdin 回执逐字节一致、预算环境隔离与伪预算文本反例、32,768 环境变量/NUL/空输入 `E_AUTO_INPUT` 拒绝、`main.at` 无参数环境入口与共享渲染一致、旧 `legacy` 执行端非零 `E_AUTO_RUN` 失败、非管道 `ace_entry.at` 拒绝、提前退出/破管/错误信封不提交 `onRaw`、预取消与运行中取消终止子进程且不提交、真实子进程空 stdin 非零退出。原始输出暂存于 `D:/autostack/plan-artifacts/plan-090/v01-node-test.tap`。
- V-02 干净预编译定向用例实测（每例 <10s）：`project_step_budget_parser_and_resolution_matrix` 10.252ms、`project_slot_budget_parser_and_resolution_matrix` 11.123ms、`project_step_budget_env_overrides_steps_and_restores_default` 329.512ms、`project_step_budget_invalid_values_fall_back_and_keep_wall_and_cancel` 797.009ms、`project_slot_budget_explicit_limit_still_enforces_memory_and_fallback` 437.921ms，全部退出码 0；`p006` 整二进制 7/7 通过（1.6458s）。`ace-facade` 固定组待机器占用清空后按 `--prepare-only` / 预编译运行。
- 正式 CLI 与预览冒烟：`node host/publish.mjs --source samples/research.ad --template academic --auto-engine ace --out <新目录>`（未传 `--auto-entry`）退出码 0，11.44s，PDF 141,056 字节，SHA-256 `573ef791...4fab` 与 `run-report.json` 一致；直接 `PreviewSession`（`autoEngine: 'ace'`）首版与热改版均 `success`、PDF 哈希随版本更新、`engine`/`manifestEngine` 为 `ace`、关闭清理通过（18.08s）。短稿配色 `node --test scripts/inline-palette.test.mjs` 2/2 通过（0.1446s）。
- Typst CLI 准备：GitHub release zip 直连两次传输重置，`scripts/fetch-typst.mjs` 按脚本自身回退执行 `cargo install typst-cli --version 0.15.1 --locked`，生成 `typst 0.15.1` 于 gitignored `tools/typst-0.15.1/typst.exe`（仅工具准备，不入库）。

2026-12-22 · V-03 三档与注入隔离完成（`v03-perf-verification.json` `all_pass: true`）。固定 AutoMan 开发二进制 `auto.exe` SHA-256 `272f1e4b4b88a3718560cbfb0aae13291f09874dd5e07875291d2430617895ec`（含 AutoLang `da8382943e`），AutoDown 代码 `27f4352`/`35ef4c2`，AutoPub 011 `a749dde`，Typst 0.15.1 CLI。`AUTOPUB_AUTO_ENGINE=ace`、`PLAN082_AUTO`/`AUTOPUB_ACE_AUTO` 固定该二进制，AutoPub `node tests/perf.mjs <新报告>` 退出码 0，总墙钟 625.650s（机器有其他 agent 并发测试/编译，墙钟含外部负载，步数与身份确定性不受影响）。三档结果：

| 档位 | engine | wire UTF-16 / 源字符 | 页数（PDF 核对一致） | 修订版本与状态 | open / 热改 / 未变重提交 ms | PDF `introCount` | 缓存 reuse hit | released |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `paper-4page` | ace | 4,839 / 3,002 | 4 | rev1–rev5 全 success | 12,517 / 10,994, 11,911, 11,180 / 188 | 1 | auto/emit/layout 均 true | true |
| `middle-2copy` | ace | 8,387 / 5,175 | 5 | rev1–rev4 全 success | 15,118 / 14,288, 13,816 / 186 | 3 | auto/emit/layout 均 true | true |
| `long-30page` | ace | 90,091 / 54,073 | 34 | rev1–rev4 全 success | 166,859 / 154,588, 210,699 / 250 | 31 | auto/emit/layout 均 true | true |

三档 `autoIdentity.sha256` 均等于上述 `auto.exe` 散列；PDF 首尾非空且末页页码标记与总页数一致；`wire.chars` 与 `check-wire-boundary.mjs` 两份 wire 长度（8,387 / 90,091）及边界探针精确一致。`introCount` 为 PDF 按行聚类文本中 `Introduction` 出现次数（源文本分别为 1/2/25，PDF 行重排与交叉引用影响子串计数，重复输入由精确 `wire.chars` 与 `chars` 锁定）。注入失败复跑 `node tests/perf.mjs <新报告> --fail=long-30page`：退出码 1（脚本按注入设计置非零），耗时 99.538s；`long-30page` 为 `error`/`injected`（0 次排版尝试），`paper-4page`（4 页）与 `middle-2copy`（5 页）均独立 `success` 且 `released=true`。正常报告、注入报告和核验 JSON 暂存 `D:/autostack/plan-artifacts/plan-090/`。

2026-12-22 · 短稿回归与短稿 PDF/脚注/颜色核对通过。AutoPub `node --test tests/session.test.mjs` 退出码 0，8/8 通过（P-01 双栏/单栏版式与文本保留 21.560s、P-02 版本竞争与身份绑定 39.773s、P-03 悬空引用保留上次成功版与 PDF 隔离及修复恢复 15.898s、P-04 页图/来源/PDF/清单关联与关闭回收重开 23.649s、P-05 图片/纸张/栏数资源与版式缓存 24.947s、T-01 toolinfo 0.408s、E-01 默认 ACE 身份 13.083s、E-02 ACE 故障隔离与负控 33.812s；整文件耗时 173.212s），测试内 `autoIdentity.sha256` 与上述固定 `auto.exe` 一致。AutoDown `node --test scripts/inline-palette.test.mjs` 2/2 通过（0.136s）。另做真实 ACE stdin 求值一次（`paper.ad` + 配色行）后按相同 Typst 0.15.1 编译彩色与单色预览 PDF：脚注 `footnote_def` 1 条且 PDF 文本含脚注短锚点（`退化模式`、`实测数据`），彩色 IR 含 `#174CA2`、单色 IR 含 `#E5E5E5`，两份 PDF SHA-256 不同（分别为 `d6f7a0b0...`、`5212f0b3...`），`sourceOrigins: true` 下内容块 39 个、PDF 4 页（`short-pdf-check.json` `ok: true`；注：Typst PDF 跨进程含时间戳等元数据，PDF 身份按同一会话/修订绑定，不要求跨进程字节相同）。

2026-12-23 · 实稿联验、补充包级测试与 011 交接包。独立实稿由 AutoPub `node tests/prepare-long-manuscript.mjs <新目录>` 生成（`reader.ad` 源 UTF-16 46,003 / UTF-8 95,444，wire UTF-16 **65,964** / UTF-8 115,467，wire SHA-256 `dbd3f355...fbeb116`，8 个固定历史 git blob，来源/三次位置标记全部核对；默认 academic 版式为 **24 页**，30–50 页页数区间由三档 `long-30page` 的 **34 页**覆盖）。通过 AutoPub `session-host`（默认 `engine=ace`）核对：首版 PDF 哈希与展示 `pdfHash` 一致且 PDF 含首中末三个标记；首中末三次修订（rev2/3/4，45,898ms / 80,324ms / 74,186ms，状态均 `success`）各自完成后立即导出 PDF，修订后标记在、旧标记不在、导出 `hash` 与 `display.pdfHash` 相等且四次 PDF 哈希互不相同；随后未变重提交 rev5 188ms 全缓存命中（`auto`/`emit`/`layout` hit=true）且导出 PDF 哈希与 rev4 完全相同；`close` 释放 `released=true`（汇总 `real-reader-final.json` `ok: true`；早期脚本把旧修订导出放在下一次提交之后触发过期版本拒绝，保留 `real-reader-3pos-evidence.json` 并修正顺序后整跑通过）。

补充零编译定向包级测试：`cargo test --offline -p auto-lang-ace-host --lib` 11/11 通过（命令墙钟 1.7427s，`compiled_any=false`），`--test p006_c1_c2_link_and_runtime` 7/7 通过（2.4402s）。统一 `ace-facade` 组已用 `cargo t ace-facade --select-only` 核对静态调用计划，并由占用守卫在确认连续 3 次（20s 间隔）无外部 Cargo/rustc 后执行 `--prepare-only` 与预编译运行；当前外部仍有 `ape-wave7b` 的 `cargo test --workspace`（自 2026-12-22 23:33 起）占用测试门，按测试纪律未抢跑、未终止他方进程。

V-04 交回 AutoPub 011 的结构化交接包已写入 `D:/autostack/plan-artifacts/plan-090/handoff-to-autopub-011.json`，包含本计划提交/二进制 SHA、7 个模板文件 SHA-256、三档与实稿真实输入尺寸与散列、预算常量、复现环境变量，以及明确由 011 自验的原生待验范围（011 计划保持 `drafting` 原状，原生 `wanted_pages`/`request_visible_pages` 窗口化、原生首帧/跳页/邻页/迟到响应/峰值内存/三轮中位数及 release 构建原生验收，011 合入 008/089/010 后的联验，Linux 004 平台项）。上游交付与消费端原生验收分开报告。

2026-12-23 · 格式健康修正与终验重绑定。对 `project_script.rs` 与 `p006_c1_c2_link_and_runtime.rs` 执行 `rustfmt` 后 `rustfmt --check` 通过（纯排版，无行为变更），AutoLang 分支 `codex/down-090-ace-budget` amend 后的**最终提交**为 `1108ec7755d167cccc873eac8e3b7a4acfbd1460`（取代 `da8382943e`，工作树干净）。AutoMan 开发二进制重建：`cargo build --offline -p auto --bin auto` 退出码 0（18.8972s），新二进制 SHA-256 **`f9a6c046eec03d7f341490d1e325b0b5a7dbbd98b4473f28d43f36e7c3d7a94d`**（取代 `272f1e4b...`）；V-02 预编译目标增量准备 7.5664s。新预编译产物上 5 个新预算用例定向复测全过（13.3ms / 12.6ms / 284.7ms / 803.3ms / 423.8ms），`--lib` 11/11 通过、`p006` 7/7 通过。AutoDown 代码/文档提交不变（`27f4352` / `35ef4c2`）。现已在 `f9a6c046...` 这一唯一二进制上串行重跑全部套件（V-01、wire 边界、V-03 正常与注入、短稿 `session.test`、配色、短稿 PDF/脚注/颜色、正式 CLI PDF、实稿三位置），完成后再在外部占用窗口内执行 `ace-facade` 两阶段组；本节之前的 `da8382943e`/`272f1e4b` 记录作为格式化前同逻辑版本历史保留，终验以本节最终哈希为准。

2026-12-23 · 最终二进制 `f9a6c046eec03d7f341490d1e325b0b5a7dbbd98b4473f28d43f36e7c3d7a94d`（AutoLang `1108ec7755`、AutoDown `27f4352`/`35ef4c2`）全套串行终验通过（非统一组部分，输出见 `final-suite-status.json` 与各报告）：
- V-01 `long-manuscripts.test.mjs` 9/9 通过（套件 21463ms，最大单例 5535.110ms < 10s）；`check-wire-boundary.mjs` 4/4（351ms）。
- V-03 `node tests/perf.mjs` 正常三档退出码 0，墙钟 327523ms：`paper`（4 页，open 9351ms，热改 [8899, 8672, 8564]ms，未变 189ms）、`middle`（5 页，open 11635ms，热改 [11559, 12874]ms，未变 186ms）、`long`（34 页，open 83943ms，热改 [84658, 84292]ms，未变 221ms）；三档均 `engine=ace`、`autoIdentity.sha256` 等于上述二进制、`released=true`、缓存复用命中、修订版本连续。注入 `--fail=long-30page` 退出码 1（墙钟 70896ms），`long` 注入失败而 `paper`/`middle` 独立通过并释放；`v03-perf-verification-final.json` `all_pass=true`。
- 短稿回归 `node --test tests/session.test.mjs` 8/8 通过（墙钟 150020ms），`inline-palette.test.mjs` 2/2 通过；短稿 PDF/脚注/颜色核对 `ok=true`（9509ms）；正式 CLI `publish.mjs --auto-engine ace` PDF 导出退出码 0（7664ms）。
- 独立实稿 `prepare-long-manuscript.mjs` 源（wire 65,964 UTF-16 / 115,467 UTF-8）复跑终验 `ok=true`：初版 24 页与 PDF 哈希/三锚点一致，rev2/3/4 三轮修订 [71550, 77186, 77488]ms 全过且 PDF 哈希互异并匹配展示，未变重提交 210ms 缓存命中且 PDF 哈希不变，`released=true`。`handoff-to-autopub-011.json` 已更新为该最终提交与二进制身份（V-04 交回 011 的输入、版本与原生待验范围齐备）。

2026-12-23 · stage: work · PLAN-090 r2 · outcome: pass · next: review（`execution_done`）。T-01–T-04 全部完成（`current_step: 4 / total_steps: 4`）；AC-01（work）证据齐备，AC-02、AC-03（owner_stage=review）与 AC-04（owner_stage=merge）交由对应阶段独立裁定，不在 work 自判通过。工作树与分支：AutoDown `C:/Users/zhaop/.codex/worktrees/down-090/auto-down`（`codex/down-090-long-manuscripts`，代码 `27f4352`、文档 `35ef4c2486282b8c455ae2f3eec0bd0b83b4f352`，工作树 clean），AutoLang `C:/Users/zhaop/.codex/worktrees/down-090/auto-lang`（`codex/down-090-ace-budget`，`1108ec7755d167cccc873eac8e3b7a4acfbd1460`，工作树 clean、`rustfmt --check` 通过）。依赖与工具版本：AutoMan `fab61ef855f339363f39808d5bd959fe76b11762`（开发构建 dev 二进制 SHA-256 `f9a6c046eec03d7f341490d1e325b0b5a7dbbd98b4473f28d43f36e7c3d7a94d`），同组 AutoWeb `41f490c` 只读依赖，AutoPub 011 `a749dde`，Node v25.2.1，Python venv（Typst 预览库 0.15.2 / pdfium 5.15.2），Typst CLI 0.15.1。AutoDown 分支基线 `e26c895`（含 089/pub-010 提交）与 master `48cd962` 分叉；主检出存在其他会话的文档 WIP（`01-vision`、`06-roadmap`、`10-autodown-publishing`、`README`、`.next-id`），merge 只合入 PLAN-090 自身提交，不裹挟并行提交也不覆盖主检出 WIP。

本会话（最终冻结二进制 `f9a6c046...` 与提交）实际运行汇总（`--no-run` 准备与测试执行分列；`--run-prepared` 为无构建归档回放；占用等待单列）：

| 测试模块 / 实际范围 | 结果与执行/排除数 | 准备/构建 | 发现 | 测试/脚本 | 清理 | 总墙钟 |
| --- | --- | --- | --- | --- | --- | --- |
| V-02 预编译目标准备 `cargo test --no-run --offline -p auto-lang-ace-host --lib --test p006_c1_c2_link_and_runtime` | 构建成功 exit 0（未执行测试体） | 7.5664s | — | 0（准备阶段） | 0 | 7.5664s |
| V-02 定向包级 `cargo test --offline -p auto-lang-ace-host --lib` 与 `--test p006...`（格式化后重跑） | lib 11/11；p006 7/7；另 5 个新用例逐个 `--exact` 进程复测全过 | 复用上述准备（`compiled_any=false`） | 含于命令墙钟 | lib 测试体内 0.11s 级（命令墙钟 1.996s）；p006 测试体 1.57s 级（命令墙钟 2.216s） | 含于命令墙钟 | 1.996s / 2.216s（另 5 个单进程进程墙钟见下表） |
| AutoLang `ace-facade` 固定组两阶段：`fixed-tests.py ace-facade --prepare-only --timings` → `--run-prepared <manifest> --out <fresh> --timings` | `outcome=PASS`，`gate_passed=true`；执行 253 全 `ok`，`not_run=0`，`excluded` 5（原 `ignored`） | 180.3095s（`prepared_seconds` 179.293s） | 预编译与运行内完成（`discovery.command.json` 已存） | 无构建归档回放内层 71.272s（外层命令 74.042s） | 临时解包目录自动清理 | prep 180.3095s；run 74.042s；组 `wall_seconds` 71.272s |
| 统一组两次机器占用门等待（20s 采样，连续 3 次干净+即时复查） | 通过后启动，未终止任何他方进程 | — | — | — | — | prep 前 40.1s；run 前 41.0s（资源等待，非测试耗时） |
| V-01 `node --test scripts/long-manuscripts.test.mjs` | 9/9 pass，0 fail | 复用 dev `auto.exe` 与 parser dist | 含于 Node 运行 | 各例实测见下表（含子进程与清理） | 用例内 `rmSync`（含于各例） | 21.463s |
| V-01 AutoPub `node tests/check-wire-boundary.mjs` | 4/4 pass | 复用 Python | — | 4 次 Win32 读回 | 内建 | 0.351s |
| V-03 AutoPub `node tests/perf.mjs <normal.json>` | 3/3 档 success，verify 检查全过 | 复用预构建二进制与 Typst CLI 0.15.1 | — | 含于墙钟 | 每档 `close` 与样稿目录删除（含于墙钟） | 327.523s |
| V-03 `node tests/perf.mjs <inject.json> --fail=long-30page` | `long` error/`injected`；`paper`/`middle` 独立 success；预期 exit 1 | 复用 | — | 含于墙钟 | `paper`/`middle` released=true（含于墙钟） | 70.896s（预期非零） |
| V-03 双报告核验 `verify-perf-reports.py` | `all_pass=true` exit 0 | 纯脚本 | — | 0.132s | — | 0.132s |
| 短稿回归 AutoPub `node --test tests/session.test.mjs` | 8/8 pass，0 fail/0 skip | 复用预构建 | — | 8 个既有用例（含于墙钟） | 各用例关闭会话（含于墙钟） | 150.020s |
| 短稿配色 `node --test scripts/inline-palette.test.mjs` | 2/2 pass | 复用 parser dist | — | 2 个既有用例 | — | 0.138s |
| 短稿 PDF/脚注/颜色 `check-short-pdf.mjs`（一次 ACE stdin 求值 + color/mono Typst PDF） | `ok=true` exit 0 | 复用 Typst CLI 0.15.1 | — | 含于墙钟 | 临时目录删除 | 9.509s |
| 正式 CLI `publish.mjs --auto-engine ace` 全 PDF 导出 | `ok=true` exit 0，PDF 与 report SHA 一致 | 复用 Typst CLI | — | 含于墙钟 | 无残留子进程 | 7.664s |
| 实稿 `prepare-long-manuscript.mjs` + `verify-real-reader-v2.mjs` 三位置修订/PDF/缓存核对 | `ok=true` exit 0，`released=true` | 复用预构建（prepare 脚本同链前段已多次运行；本步输入复用源 SHA 已核对的 `reader.ad`） | — | open + 3 修订 + 1 未变重提交（含于墙钟） | 会话 `close` 已释放资源；末尾仅结束无子进程的空闲 sidecar 句柄使父 Node 正常 exit 0（含于墙钟） | 644.551s |

新增测试用例实测耗时与 <=10s 门（5 个原生用例取组内 nextest `exec_time` 并附单进程 `--exact` 进程墙钟；9 个 V-01 Node 用例取 `node --test` 单例 duration）：

| 新用例 ID | 断言行为与预言机 | profile | 实测秒数 | <=10s 结果 |
| --- | --- | --- | --- | --- |
| `project_script::tests::project_step_budget_parser_and_resolution_matrix` | 步数解析合法/空/负/0/溢出/超 1B 上限回退矩阵与全局默认不变 | cargo test dev（组内为 nextest 归档回放） | 0.274s（单进程 0.013s） | Pass |
| `project_script::tests::project_slot_budget_parser_and_resolution_matrix` | 槽预算 1..=256MiB 矩阵与非法回退 8MiB 默认 | cargo test dev（组内为 nextest 归档回放） | 0.375s（单进程 0.013s） | Pass |
| `project_step_budget_env_overrides_steps_and_restores_default` | 真实 run 10k 步耗尽 `InstrSteps`、2M 完成且步数>10k、环境恢复默认且不篡改 env | cargo test dev（组内为 nextest 归档回放） | 1.215s（单进程 0.285s） | Pass |
| `project_step_budget_invalid_values_fall_back_and_keep_wall_and_cancel` | 6 种非法值回退默认成功；500M 步预算下 300ms 墙钟仍拒、定时取消仍生效 | cargo test dev（组内为 nextest 归档回放） | 2.096s（单进程 0.803s） | Pass |
| `project_slot_budget_explicit_limit_still_enforces_memory_and_fallback` | 默认 8MiB 成功、64KiB 触发 `SlotBytes`（内存保护未关闭）、非法槽值回退默认成功 | cargo test dev（组内为 nextest 归档回放） | 1.897s（单进程 0.424s） | Pass |
| V-01a 入口/传输/预算隔离与 32,768/NUL/空输入拒绝矩阵 | 预算只注入自带 ACE 管道子进程、父 env 不变、伪预算字段无效、32,767 通过/32,768 拒 | node --test（dev 子进程） | 0.005s | Pass |
| V-01b 真实 AutoMan 90,000 UTF-16 stdin 逐字节往返 | SHA-256 与 UTF-8 字节全等，超 32,768 上限 | node --test（dev 子进程） | 0.826s | Pass |
| V-01c 宿主 >4MB stdin 管道 SHA-256 回执 | `evaluatePublication` 发送字节与子进程接收 SHA 全等 | node --test（dev 子进程） | 0.077s | Pass |
| V-01d 自带 `ace_entry.at` 完整 publication 断言 | 完整段落逐字相等、非 BMP 与伪预算文本完整 | node --test（dev 子进程） | 5.153s | Pass |
| V-01e 旧 `main.at` 无参数入口与 legacy 具名失败 | 共享渲染结果一致；退役 legacy VM 非零 `E_AUTO_RUN` | node --test（dev 子进程） | 5.535s | Pass |
| V-01f 非管道 `ace_entry.at` 反例 | 不偷读 env wire，具名失败 | node --test（dev 子进程） | 4.497s | Pass |
| V-01g 提前退出/破管/错误信封零提交 | 破管不崩宿主、`E_AUTO_RUN`/`E_IR_MISSING`/模板码透传、无 `onRaw` 误提交 | node --test（dev 子进程） | 0.210s | Pass |
| V-01h 预取消与运行中取消 | 预取消不 spawn；live abort 杀子进程、PID 消失、零提交 | node --test（dev 子进程） | 0.305s | Pass |
| V-01i 真实子进程空 stdin 失败 | 真实 AutoMan 非零退出且无 `ok:true` | node --test（dev 子进程） | 4.697s | Pass |

V-04 交回 AutoPub 011 的最终交接数据位于 `D:/autostack/plan-artifacts/plan-090/handoff-to-autopub-011.json`（已绑定最终 `1108ec7755` / `35ef4c2` / `f9a6c046` 与最终重跑指标；merge 时保留摘要后按策略清理 plan-artifacts）。实稿（wire 65,964 UTF-16 / 115,467 UTF-8、源 46,003 UTF-16 / 95,444 UTF-8、源 SHA-256 已核对）在默认 academic 为 24 页，三位置三轮修订 PDF 与未变重提交身份已验；30–50 页区间由 `long-30page` 34 页覆盖。原生首帧、视口邻页/迟到响应/有界缓存、原生峰值内存、release `auto-pub.exe` 三轮中位数与 011 自身的 V-01/V-02/V-03 原生门均明确留给 011（011 仍 `drafting`，其工作树干净未改），Linux 平台腿归 004。复审通过后合并只交付 AutoDown 这一份跨仓计划；AutoLang 不建计划、不归档本计划文件。
2026-12-23 · stage: review · PLAN-090 r2 · review_scope: final · outcome: pass · next: merge。评审基线：AutoDown 实现 `reviewed_commit` `35ef4c2486282b8c455ae2f3eec0bd0b83b4f352`（base `e26c895`，工作树干净；Review 文档单独以纯文档提交 `3dd56b5` 提交于同分支，不改实现提交）；AutoLang `reviewed_commit` `1108ec7755d167cccc873eac8e3b7a4acfbd1460`（base `9f8ae2feb3`，工作树干净、`rustfmt --check` 通过）。语义基线 SHA-256：`execution_done` 状态下文件起始至 §9 前 `21bda54d1a0892ef6136d046ee8fe44fc01bb1827a360d2756606c7b62e77185`（评审进入全文件 `eb570bb493ca29bf501c472c70ad7d43328a9a253aa3732bb96c6f5d510186a8`）；本次仅将 frontmatter `status` 改为 `reviewed` 并追加 §9 收据，`reviewed` 状态下 §9 前哈希为 `a4d13a9f379e4e4770001849af80256fecef34d4c95b919e98b37e1d79dbef7e`。评审人：同实施会话 Kimi Code（未指定另行评审人，沿用 089 final 复审惯例）。核对结果：AC-01、AC-02、AC-03（上游部分及 V-04 交接）通过，AC-04 与合入/归档/清理明确留给 merge；SD-01、SD-02 与 Design/Roadmap 增量核对通过；`supersedes_spec_components: [docs/specs/publishing.md]`、`new_spec_components`/`touched_goals` 为空、无 `specs.json` 写入。Review 独立重放预编译 `p006`（2.2921s，7/7）与 lib 预算单测（0.063s，2/2）、五类模板公开签名核对、其余四模板逐字节一致性及 Windows 大小写环境反例全部通过；复用冻结身份的 `ace-facade` 组 PASS（253 ok）、终版 V-01/V-03/短稿/实稿指标与 10s 门数据。正式 Review：[../reviews/090-publishing-long-manuscripts.md](../../reviews/090-publishing-long-manuscripts.md)。merge 须只合入 PLAN-090 自身提交（不裹挟 089/pub-010 祖先），保护主检出其他会话 WIP，在默认分支核对两仓修复与受影响回归，仅归档本计划并清理工作树与 `plan-artifacts/plan-090`（AutoLang 不归档计划）。

2026-12-23 · merge checkpoints `landed` 与 `canonical_verified`（AC-04 默认分支核对部分）：
- AutoLang 在分支工作树 rebase 到 `master` `796cca39`：`range-diff` 1:1 补丁等价（`1108ec7755` → `e8fbe95a9e78b7f9b661f975b921f305cfa050dc`），刷新合并门：`cargo t ace-facade --prepare-only --timings`（72.3678s）与 `cargo t ace-facade --run-prepared <manifest> --out <fresh> --timings`（65.3941s，内层 `wall_seconds` 63.125s，`gate_passed=true`、253 全 `ok`、5 个原 `ignored` 排除、5 个新用例组内 `exec_time` 0.160s/0.282s/1.050s/1.146s/1.664s 均 <10s；两次外部占用门等待分别 40.9s、40.4s）。AutoMan dev 二进制按该提交重建 66.1641s（SHA-256 `87c1b5f5f4a5035e1afd6450f0c12dfacd3c4cf38f0e6cae2e8dad03bd76f19e`）。随后 AutoLang `master` 在主检出以 `git merge --ff-only` 从 `796cca39` 快进到 `e8fbe95a9e78b7f9b661f975b921f305cfa050dc`，主检出 WIP `status --porcelain` 前后逐字相同。
- AutoDown 为避免夹带 089/pub-010 祖先，在基于 `48cd962` 的隔离分支 `codex/down-090-master` 移植 PLAN-090 三个提交：`27f4352` → `cf76cb7`（`ir.at` 冲突以 master `ir.at` 为底应用同一序列化函数替换，断言除 `jseg` 按函数体等价排除 089 两行外所有替换函数体与 `27f4352` 逐字节相等）、`35ef4c2` → `e5ce0ba`（规范小节无编号追加到 master 版末尾）、Review `3dd56b5` → `5217a42`。随后在主检出 `git merge --ff-only codex/down-090-master` 将 `master` 从 `48cd962` 快进到 `5217a42f7515ac8374030d831acdd8411c7c15ea`；主检出 2 个重叠 WIP 文件（`06-roadmap.md`、`10-autodown-publishing.md`）经 `git apply` + 反向 `git apply --check -R` 代数证明精确恢复原 WIP 补丁，其余脏文件字节散列不变。
- 默认分支 `canonical_verified`（均在主检出 `D:/autostack/auto-down` 字面路径执行，`PLAN082_AUTO` 指向上述 `87c1b5f5...` 二进制；主检出 parser 用 esbuild 0.28.1 显式准备 99.1ms，准备前后 `git status --porcelain` 不变）：V-01 `node --test scripts/long-manuscripts.test.mjs` 9/9 pass（套件 31.034s，最大单例 7565.453ms <10s）；V-03 `node tests/perf.mjs` 三档全 success（4/5/34 页，`engine=ace`，`autoIdentity.sha256` 全等于该二进制，`released=true`，wire 4,839/8,387/90,091，墙钟 456.557s）；短稿回归 `node --test tests/session.test.mjs` exit 0（8/8 pass，212.562s）；正式 CLI `publish.mjs --auto-engine ace` PDF 导出 exit 0 且 `run-report.ok=true`（11.170s）。跑完全套后主检出 `git status --porcelain` 与运行前一致（`porcelain_unchanged_after_tests=true`）。AutoLang 主检出 `master`=`e8fbe95a9`，`auto-lang-ace-host` 目录与 HEAD diff 为空。
- 仅归档本计划到 AutoDown `docs/plans/archived/` 并提交本仓 `docs/reports/090-publishing-long-manuscripts.md` 报告；AutoLang 不建、不移、不归档任何计划文件，不修改 AutoLang `.next-id`。AutoPub 011 计划保持 `drafting` 原状，其原生验收按 §9 交接范围跟进。最终 `archived` 提交哈希与 `cleaned` 清理/守卫/证据折叠记录在合并后的路径限定提交中补齐。

2026-12-23 · merge `cleaned` 前置证据折叠（在删除 `plan-artifacts` 与暂存工作树前折叠进本归档计划，全部摘要已入 Git）：

- V-04 交回 AutoPub 011 的持久交接数据（替代原暂存文件路径 `plan-artifacts/plan-090/handoff-to-autopub-011.json`；二进制为 AutoMan `fab61ef` 源在合并后 AutoLang `master` `e8fbe95a9` 下 dev 构建，SHA-256 `87c1b5f5f4a5035e1afd6450f0c12dfacd3c4cf38f0e6cae2e8dad03bd76f19e`）：
  - 最终交付提交：AutoDown `master` 代码/文档/Review 落地至 `5217a42`（本归档与报告提交 `673be35`）、AutoLang `master` `e8fbe95a9e78b7f9b661f975b921f305cfa050dc`；AutoPub 011 观测基线 `a749dde`（工作树 `C:/Users/zhaop/.codex/worktrees/pub-011/auto-pub`，保持 `drafting`）。
  - 模板文件 SHA-256（交付版）：`ace_entry.at` = `b8b147c9420290f0f8fca97defe200f47d1296ad29f2b800ec2c71204e0bcaec`；`publication.at` = `00435af86133829702d5178ff52a6e17141a0bc6ee26be1b2a44328df5800d89`；`main.at` = `1d30b8ebe3583df902248ebba3e37491502fab5b1ddd092eda912bbf8709eeae`（`ir.at`/`style.at` 在 master 与含 089 分支上因 089 行存在哈希差异，master 文件哈希由 `git rev-parse master:autodown/prototypes/publishing/templates/<名>` 直接取得）。
  - 三档输入确定性指纹：`paper` wire UTF-16 4,839 / 源字符 3,002；`middle` wire UTF-16 8,387（UTF-8 14,291，wire SHA-256 `31d131ca...e54a73`）/ 源字符 5,175；`long` wire UTF-16 90,091（UTF-8 154,783，wire SHA-256 `37cb6d15...985031`）/ 源字符 54,073；PDF 页数 4 / 5 / 34。
  - 独立实稿 `prepare-long-manuscript.mjs`（8 个固定 git blob：`e8f052feb8df, 3c636bafcf75, f4d9f11e6789, 1f3b2ee24dd5, 14e1352babe9, e794197bf4c6, c0a42f8e2884, 602c649491f3`）：源 UTF-16 46003 / UTF-8 95444 / SHA-256 `3795068ac645a945b7f5050055a8cdac27785e0ef371041f9e3b53b6d73b3730`；wire UTF-16 65964 / UTF-8 115467 / SHA-256 `dbd3f355dbd3429b529c0802d276f7ebf926784ac6fbbe2d783853edf2beb116`；默认 academic 24 页。
  - 宿主预算常量与传输合同：自带 `ace_entry.at` 单 `str` stdin（`AceRequest.input`）；`PUBLICATION_ACE_MAX_STEPS=800000000`、`PUBLICATION_ACE_MAX_SLOT_BYTES=67108864`、`PUBLICATION_ACE_WALL_MS=240000`（宿主环境 `AUTODOWN_ACE_WALL_MS` 可调）；AutoLang 范围 1..=1,000,000,000 步与 1..=268,435,456 槽字节，非法/未设置回退 50M 步与 8 MiB 槽，仅改本次局部 `ExecLimits`。
  - 复现命令与环境：`AUTOPUB_AUTODOWN` 指交付后 AutoDown `autodown/prototypes/publishing`（主检出或对应 master 提交检出），`PLAN082_AUTO`/`AUTOPUB_ACE_AUTO` 指以合并后 AutoLang `master` 构建的 AutoMan dev `auto.exe`（`cargo build --offline -p auto --bin auto`），`AUTOPUB_AUTO_ENGINE=ace`，`PLAN085_PYTHON` 指 AutoPub `.tools/venv` Python；随后运行 AutoPub `node tests/perf.mjs <新报告>`、`node --test tests/session.test.mjs`、`node tests/prepare-long-manuscript.mjs <新目录>`；AutoLang 运行 `cargo t ace-facade`（先 `--prepare-only` 再 `--run-prepared`）。
  - 明确留给 AutoPub 011 的待验项（011 原生完整通过 ≠ 上游 090 已验项）：
    - AutoPub 011 remains status: drafting and untouched (native wanted_pages/request_visible_pages and V-02 window/cache/late-response behavior not claimed by 090).
    - Native V-01/V-02/V-03 on 011 own branch: build 011 release auto-pub.exe, run node tests/perf.mjs and node --test tests/session.test.mjs on merged AutoDown master (090 + 089 + 010 integration per order), native first-visible-frame timing, viewport +/-1 neighbor loading, page jumping/late response/cache bound, peak RSS and exit release.
    - 30-50 page native real-manuscript V-03: 3-round performance medians, native scroll/first-frame/position/restore/export PDF identity and 008 integration after merge.
    - Linux native/platform verification stays under 004; PDF byte hashes are session/revision-bound (Typst embeds build timestamp so cross-process PDF bytes differ).

- 删除前暂存区 `D:/autostack/plan-artifacts/plan-090` 实测统计：320 个文件、7054681 字节；关键报告内容已在本计划 §9 表格与上文中完整摘要，正式 Review 与交付报告已分别在 Git `docs/reviews/090-publishing-long-manuscripts.md` 与 `docs/reports/090-publishing-long-manuscripts.md` 中。清理明细与保留索引更新在随后的 `cleaned` 路径限定收据提交中记录。

2026-12-23 · merge `stage: merge` · checkpoint `cleaned` · outcome: pass（PLAN-090 交付与清理完成）：

- 默认分支落地与归档链：AutoDown `master` 代码/文档/Review 落地 `5217a42` → 归档与报告提交 `673be35` → 证据折叠提交 `a57a5d015414bf75cbf4fa2c1a2a1d633a5b5ac9`；AutoLang `master` `e8fbe95a9e78b7f9b661f975b921f305cfa050dc`（`--ff-only`，主检出 WIP 逐字未变，未改 AutoLang 任何计划文件/编号/`.next-id`）。本计划为 AutoDown 唯一跨仓计划，`status: archived`、`current_step: 4 / total_steps: 4`、T-01–T-04 共 4 个 `[x]`；Review 在 `docs/reviews/090-publishing-long-manuscripts.md`，交付报告在 `docs/reports/090-publishing-long-manuscripts.md`。AutoPub 011 原生验收范围已按上文交接清单交回 011，011 计划保持 `drafting` 原状。
- 工作树清理前 5 个路径全部通过 `pwsh -NoProfile -File D:/autostack/wt-guard.ps1 <path>` 只读链接扫描（均 exit 0、输出 `clean`、0 个 reparse point；耗时分别为 1221, 2329, 1663, 871, 852 ms）。移除结果：
  - `C:\Users\zhaop\.codex\worktrees\down-090\auto-down`：已移除（git worktree remove，840ms）；
  - `C:\Users\zhaop\.codex\worktrees\down-090\auto-lang`：已移除（git worktree remove，24734ms）；
  - `C:\Users\zhaop\.codex\worktrees\down-090\auto-man`：已移除（git worktree remove，10515ms）；
  - `C:\Users\zhaop\.codex\worktrees\down-090\auto-web`：已移除（git worktree remove，548ms）；
  - `D:\autostack\.wt\down-090-land\auto-down`：已移除（git worktree remove，632ms）；
- 分支删除（4 个 `-d` 已确认是各自仓 `master` 祖先；原评审分支 `codex/down-090-long-manuscripts` 经 cherry-pick 移植等价验证——7 个代码/测试/模板 blob 与 master 完全一致、`preview-session.mjs` 与分支差异严格等于 089 差集、`ir.at` 函数体等价且 master 不含 089 行——安全 `-D` 删除）：
  - `codex/down-090-master`（`D:\autostack\auto-down`，`branch -d` exit 0）
  - `codex/down-090-long-manuscripts`（`D:\autostack\auto-down`，`branch -D` exit 0）
  - `codex/down-090-ace-budget`（`D:\autostack\auto-lang`，`branch -d` exit 0）
  - `codex/down-090-cli-baseline`（`D:\autostack\auto-man`，`branch -d` exit 0）
  - `codex/down-090-web-baseline`（`D:\autostack\auto-web`，`branch -d` exit 0）
- 空组目录清理（仅在目录为空时 `rmdir`，非空未动）：
  - `C:\Users\zhaop\.codex\worktrees\down-090`：已删除空目录
  - `D:\autostack\.wt\down-090-land`：已删除空目录
- 统一暂存区 `D:/autostack/plan-artifacts/plan-090`：删除前复核无其他进程占用该目录 cwd/执行脚本，确认非符号链接/非 reparse 后整目录删除；实测删除前文件数 323、字节数 7070352，删除后路径已不存在（其他计划暂存目录未触碰）。
- 保留策略索引已原子刷新并回读验证：`D:/autostack/.retention/policy.json` 中本计划 `plan-090` 条目更新为 `status: deleted-at-merge` 并记录文件/字节/归档哈希；`D:/autostack/plan-artifacts/.retention/policy.json` 中新增独立键 `down-090-long-manuscripts`（`status: deleted-at-merge`、`remaining_bytes: 0`），未覆盖同名的 AutoUI 历史 `plan-090` 键（回读比对原值完全一致）。
- AutoLang 批量回归 due-check：上次收据提交 `2da71f3864`（`covered_commit=3d0aafb6`、`last_covered_plan_id=1400`）的 `covered_commit` 正是 PLAN-1401 W4 里程碑签收候选 `3d0aafb6`（该里程碑已被上次批量覆盖）；`2da71f3864..master` 窗口内 `docs/plans/archive/` 新增 11 个归档文件中无任何编号能被 10 整除（脚本核对结果 `[]`），本计划 AutoLang 交付无 AutoLang 计划编号、无新里程碑签收，故无新增到期批量，不触发 `cargo t all`；当前机器亦无其他批量回归进程在跑。
- 路径限定提交纪律：merge 全程在主检出的提交均使用文件路径限定提交，主检出他人 WIP（`01-vision.md`、`06-roadmap.md`、`10-autodown-publishing.md`、`designs/README.md`、`.next-id`、`plans/README.md` 以及未跟踪 `089`/`__pycache__`）保持未提交且字节不变；索引无残留暂存项。

## 10. 待澄清事项

T-01 确认旧入口、当前 AutoMan 及同组依赖可用性。T-03 用实测选定有限步数和墙钟策略。若必须放宽其他全局约束，先记录阻塞和原因，保持现有保护。
