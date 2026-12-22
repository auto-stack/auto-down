# PLAN-090 r2 · 长稿传输与 ACE 出版脚本执行预算

2026-12-23 · review_scope: final · verdict: pass。

## 基线与评审人

- 评审人身份与边界：Kimi Code 实施会话模型在 work 进入 `execution_done` 后独立复查，用户未另行指定独立评审人或分角色模型；沿用本仓 089 正式复审惯例（同会话冻结代码后独立核对与重放，`review_scope: final`）。评审阶段未修改任何实现代码或测试；所有 Review 探针与输出均放在计划暂存区 `D:/autostack/plan-artifacts/plan-090/`，未写入实现仓库未提交改动。
- Plan：`docs/plans/090-publishing-long-manuscripts.md`（AutoDown 唯一跨仓计划，AutoLang 不建计划、不取号）。`plan_revision: 2`（r2 为 work 阶段 §5.2 等价局部槽预算说明，理由见下）。评审进入时全文件 SHA-256 为 `eb570bb493ca29bf501c472c70ad7d43328a9a253aa3732bb96c6f5d510186a8`；状态仍为 `execution_done` 时、文件起始至 `## 9. 复审记录` 之前的字节（8,571 字节，含任务勾选与 r2 §5.2 合同文本）SHA-256 为 `21bda54d1a0892ef6136d046ee8fe44fc01bb1827a360d2756606c7b62e77185`。复核前后均逐字节复算一致。
- AutoDown 工作树/分支：`C:/Users/zhaop/.codex/worktrees/down-090/auto-down`，`codex/down-090-long-manuscripts`，base `e26c895`（该基线含并行 089/pub-010 提交，与 master `48cd962` 分叉自 `84f67df`），实现 `reviewed_commit` **`35ef4c2486282b8c455ae2f3eec0bd0b83b4f352`**（代码提交 `27f4352`、文档提交 `35ef4c2`），复核时工作树 clean，HEAD 与复审后实现提交保持不变。本 Review 文档单独作为纯文档提交落在同一工作树分支上，不改变 `reviewed_commit`。
- AutoLang 工作树/分支：`C:/Users/zhaop/.codex/worktrees/down-090/auto-lang`，`codex/down-090-ace-budget`，base `9f8ae2feb3`，`reviewed_commit` **`1108ec7755d167cccc873eac8e3b7a4acfbd1460`**（`da8382943e` 经 `rustfmt` 纯排版 amend 后的提交，`rustfmt --check` 通过），复核时工作树 clean。
- 依赖/工具身份：AutoMan base `fab61ef855f339363f39808d5bd959fe76b11762`（`cargo build --offline -p auto --bin auto` dev 构建，二进制 SHA-256 `f9a6c046eec03d7f341490d1e325b0b5a7dbbd98b4473f28d43f36e7c3d7a94d`）；同组只读 AutoWeb `41f490c`；AutoPub 011 工作树 `C:/Users/zhaop/.codex/worktrees/pub-011/auto-pub` base `a749dde`（复核时 clean、计划保持 `drafting` 未改）；Node v25.2.1；Python venv（Typst 0.15.2 / pdfium 5.15.2）；Typst CLI 0.15.1（`scripts/fetch-typst.mjs` 钉扎回退源码安装于 gitignored `tools/`）。

## 验收与不变量核对（AC 映射）

- **AC-01（owner_stage=work）→ 满足。** 实际路径已核对：`evaluatePublication`（`host/evaluate-publication.mjs`）在 `engine==='ace'` 且显式 `stdin: true` 时通过 `publicationTransport` 仅向该子进程 `env` 注入出版预算、不设置 `PLAN083_WIRE`，经 `child.stdin.end(wire, 'utf8')` 发送完整 UTF-8 正文；`ace_entry.at` 的 `pub fn main(wire str)` 由 AutoMan 既有 `main_takes_single_str_param` 预读管道进入 `AceRequest.input` 与项目脚本文本入口 ABI。`publish.mjs` 仅在未显式传 `--auto-entry` 或显式等于自带 `ace_entry.at` 时选择 `stdin: true`；自定义 `--auto-entry` 与 `legacy` 保持环境变量合同（旧 `main.at` 无参数入口调用同一 `templates/publication.at` 的 `publish_wire`）。预览缓存键新增入口文件名，`templateHash` 仍覆盖全部 `.at` 模块。取消/破管/提前退出/空输入/超限环境变量均有具名失败且不提交成功结果；`child.stdin` 挂 `error` 监听避免破管崩溃。
- **AC-02（owner_stage=review）→ 满足。** `project_script.rs` 中 `parse_capped_budget` 仅接受非空纯 ASCII 十进制数字且值在 `1..=hard_cap`（步数 `1,000,000,000`；槽字节 `268,435,456` = 256 MiB），`u64::parse` 溢出返回 `None`。`resolve_project_max_steps` 对未设置/非法值使用 `base.max(50_000_000)`（与原行 `limits.max_steps.max(50_000_000)` 完全等价），只有显式合法预算能改变本次局部 `limits.max_steps`（超过 50M 只有合法预算可达）。`limits` 每次 `run` 由 `generation_limits(deadline)` 新建局部 `ExecLimits`；`ExecLimits::default()`、`process.env`（生产路径无 `set_var`）、墙钟 `deadline`、取消标志、帧限制和控制台预算（4 MiB/16 MiB 下限原样）均未改动。槽预算虽然新增为宿主局部可选覆盖，但 `SlotBytes` 检查仍按该有限值强制（有 64 KiB 触发 `SlotBytes` 的负控测试），未关闭内存保护、未改全局默认、不影响未设置环境变量的其他脚本。r2 对此的 §5.2 补述属于既定预算框架内的等价局部选择，不构成意图/兼容变更。
- **AC-03（owner_stage=review）→ 满足（上游部分），V-04 交接明确。** 固定同一 `f9a6c046...` dev `auto.exe` 下，正式 ACE 三档 `perf.mjs` 全过（4/5/34 页，热改版本连续，PDF 首尾与页数核对通过，`auto/emit/layout` 缓存命中，未变重提交 186–250ms 级，`released=true`），注入 `--fail=long-30page` 仅长档失败、另两档独立通过。短稿 `session.test.mjs` 8/8、配色 2/2、短稿 PDF/脚注/颜色核对通过；独立实稿（`prepare-long-manuscript.mjs`，wire 65,964 UTF-16）三位置三轮修订与 PDF 身份、未变重提交 PDF 哈希保持均通过。V-04 已明确交回 011：版本、模板/二进制/输入散列、预算常量、复现环境及留给 011 的原生待验范围见 `D:/autostack/plan-artifacts/plan-090/handoff-to-autopub-011.json` 与 §9 摘要；上游交付与消费端原生通过分开报告，未把 011 原生门写成已通过。
- **AC-04（owner_stage=merge）→ 留给 merge。** 尚未在默认分支落地与归档，符合阶段所有权划分。

## 本次 Review 实测与复用证据

复用 work 终验（冻结身份完全未变：AutoDown `35ef4c2`、AutoLang `1108ec7755`、`auto.exe` SHA-256 `f9a6c046...`、测试可执行文件在 Review 期间未重新编译）：

| 模块/范围 | 结果 | 准备/构建 | 测试/运行耗时 | 备注 |
| --- | --- | --- | --- | --- |
| `ace-facade` 固定组两阶段（`--prepare-only` + `--run-prepared` 归档回放） | `gate_passed=true`，`outcome=PASS`，执行 253 全 `ok`，`not_run=0`，`excluded` 5（原 `ignored`） | 180.3095s（dev/test 预准备，执行 0 测试体） | 无构建回放外层 74.042s（内层 `wall_seconds` 71.272s） | 运行前后 `checkout_state` 与清单一致，验证代码未变 |
| 新增 5 个原生预算用例（在 20 并发组内 `exec_time`） | 5/5 `ok` | 复用组准备 | 0.274s、0.375s、1.215s、2.096s、1.897s（均 ≤10s） | 单进程 `--exact` 墙钟另测为 13.3/12.6/284.7/803.3/423.8ms，亦全 ≤10s |
| `node --test scripts/long-manuscripts.test.mjs` | 9/9 pass | 复用预构建 `auto.exe` 与 parser dist | 套件 21.463s；9 例 duration_ms 为 5.457/0.826/0.077/5.153/5.535/4.497/0.210/0.305/4.697s（最大 5.535s ≤10s） | 清理含在各例 duration 内 |
| V-03 `perf.mjs` 正常三档 / 注入单档 | 正常 exit 0 三档全过；注入 exit 1（预期）、其余两档独立通过 | 复用预构建二进制 | 327.523s / 70.896s | 非新增测试文件，保留原样本规模，墙钟如实记录 |

本次 Review 新做的独立检查（不重跑统一组构建；机器当时外部 Cargo 占用不影响零构建定向运行）：

| Review 检查（命令/入口） | 结果与实测 | 判据 |
| --- | --- | --- |
| 直接运行预编译 `p006_c1_c2_link_and_runtime-*.exe`（`--test-threads=1`，无 Cargo） | exit 0，进程墙钟 **2,292.1ms**（7/7 pass） | 独立复核 `p006` 含 3 个新预算用例与全部原有用例 |
| 直接运行预编译 `auto_lang_ace_host-*.exe project_script::tests:: --test-threads=1`（无 Cargo） | exit 0，进程墙钟 **63.0ms**（2/2 pass） | 独立复核解析/上限矩阵 2 个新单测 |
| `ir.at`/`style.at` `pub fn` 签名集合脚本对比（`e26c895` 原文件 vs 改写文件） | `removed=[]`、`changed=[]`；`ir.at` 新增公开符号 0，`style.at` 仅新增 `cat_parts`/`csv_parts`/`jarr` 3 个助手 | 公开模板模块 API 零破坏，供 089/010 并行线兼容 |
| Review 新增区分性检查：4 个其余模板（`style-demo.ad`）HEAD 原 `main.at` 与改写后 `main.at` 逐字节比较 | `office_book`（22,009 字符）、`press_book`（21,881）、`news`（17,974）、`lecture`（114）全部 `raw_line_identical=true`、`parsed_identical=true`，两进程并行墙钟分别 18.72s/19.09s/18.19s/17.10s | 序列化平衡拼接与入口抽取在所有五类模板均保持字节等价 |
| Review 新增反例：Windows 大小写混合环境污染下真实子进程继承检查（父 `process.env` 置小写 `auto_ace_project_max_steps=7`、混合大小写 `Auto_Ace_Project_Max_Slot_Bytes=9`、小写 `plan083_wire`，经 `evaluatePublication` spawn `node.exe` 子进程读取真实 OS 环境变量键） | 0.2s 级两子进程完成；管道子进程键集合恰为 `AUTO_ACE_PROJECT_MAX_SLOT_BYTES=67108864`、`AUTO_ACE_PROJECT_MAX_STEPS=800000000` 两项，非管道子进程键集合为 `[]`，`pass=true` | 排除大小写变体残留或跨入口预算泄漏 |
| 健康扫描：两仓 `git status`、`git diff --name-only`、`console.log` 扫描、`ace-facade-prep.log` 警告扫描、`rustfmt --check` | 工作树均 clean，HEAD 未变；`.autoos/specs.json` 未动；新增行无 `console.log`；`project_script`/`p006` 无编译警告；`rustfmt --check` 干净 | 符合 AutoLang AGENTS.md 健康检查与计划证据纪律 |

原始 JSON 探针记录存于 `review-independent-replays.json`。V-01 既有测试 `verify.mjs` 中的旧 `ace` 预期失败分支属 084 时期历史断言，不在本计划 V-01–V-04 指定门内，未以其替代指定检查。

## 规范与文档增量核对（SD-*）

- **SD-01 → 通过。** `docs/specs/publishing.md` 新增无编号小节“长稿输入与 ACE 资源限制（PLAN-090）”（采用无编号标题可避免 master 尚无 §29/§30 时移植撞号），位置 `docs/specs/publishing.md` 即 frontmatter `supersedes_spec_components` 所列路径。逐条核对正文与代码一致：入口选择、管道 `stdin: true` 条件、`main.at`/自定义入口 env 合同、`E_AUTO_INPUT` 触发条件（NUL、≥32,768 单位、空 stdin）、`E_AUTO_RUN`/`AbortError` 语义、`details.from` 相对入口路径、预算常量 `800000000` / `67108864` / 默认墙钟 `240,000` ms、AutoLang 合法范围与回退规则、`SlotBytes` 仍强制。选用依据中的实测数字（558,924,526 步、36–40 MiB 区间、中稿 67,947,560 步）与实测收据一致。
- **SD-02 → 通过。** AutoLang `crates/auto-lang-ace-host/src/project_script.rs` 模块常量、`project_max_steps_from`、`project_max_slot_bytes_from` 与 `run` 的 rustdoc 明确声明宿主变量名、正整数硬上限、非法/未设置回退、不改 `ExecLimits::default()` 与全局 env、每次调用独立 `limits` 且保留墙钟/取消/槽内存/控制台限制；与实际代码逐行一致。
- Design/Roadmap 状态核对：`10-autodown-publishing.md` §16 仅补职责与预算边界说明（数字与合同一致），`06-roadmap.md` 出版段仅补机制与规范指针，未虚报 AutoPub 011 原生状态已交付。`new_spec_components: []`、`touched_goals: []` 与无目标/新规范文件事实一致。未写旧 `specs.json`。发布到默认分支留给 merge。

## 非阻塞说明与已知边界（非 090 缺陷，不转为延期债务）

- `evaluate-publication.mjs` 常量块上方注释只提到步数上限 10 亿，紧随其后的槽常量注释已单独注明 64 MiB 与 256 MiB 上限；纯注释完整性小提示，不影响代码或规范正确性，不在 Review 阶段改代码。
- 默认预算未放宽时的失败诊断仍由运行时原样给出（如 `SlotBytes`/`InstrSteps` 消息），测试覆盖证明保护未被关闭。
- 旧执行端 `engine='legacy'`（`AUTO_ACE_CANDIDATE=0`）在当前 Windows AutoMan 因 PLAN-1274/1317 退役旧 VM 而具名失败，与基线行为及 AutoPub `session.test.mjs` E-02 预期一致；无参数 `main.at` 本身的 env 合同已在支持它的通道下实测等价。
- 长稿模板在 dev/debug 构建下的求值墙钟（约 84s–210s 级，随并发负载波动）属既有模板耗时画像问题，由独立的 088（G-03）范围跟进；090 证明的是有限预算下完整求值、热改与导出正确性。Typst PDF 跨进程含元数据差异，PDF 身份按会话/修订绑定，已在交接中提示 011。
- AutoLang 无计划归档义务（用户裁定归 AutoDown 统一登记）；合并后 AutoLang 不创建/移动任何计划文件，也不改其 `.next-id`。

## Merge 待办与关闭门（AC-04 及收尾）

1. **默认分支合入（两仓）**：
   - AutoLang：在 AutoLang 默认分支（`master`）合入 `codex/down-090-ace-budget` 的 `1108ec7755`（仅该提交，保留 `1108ec7755` 或 cherry-pick 后记录新提交 SHA）；合入前确认 AutoLang 主检出状态与当前 master HEAD，按仓库规则在默认分支（或按仓库 merge 规则的隔离分支后落 master）验证并跑冻结受影响固定组（`ace-facade`）/必要消费者组（merge 拥有 frozen affected union；若机器有外部构建/测试占用须按测试纪律等窗）。不更改 AutoLang 计划编号、计划文档或 `.next-id`。
   - AutoDown：分支基于 `e26c895`（含 089/pub-010 祖先提交），**不得把 089 与 pub-010 的祖先提交直接 merge 带进 master**，只把 PLAN-090 的 `27f4352`（代码/测试/模板）与文档/Review 提交移植到 `master`（当前 `48cd962`）。`preview-session.mjs` 的 PLAN-090 hunk 位于 `autoKey`/`evaluatePublication` 调用段，与 089 的 `colorMode` hunk 不重叠；`evaluate-publication.mjs`、`publish.mjs`、`main.at` 在 `48cd962` 与 `e26c895` 间一致；`ir.at`（以及 `style.at` 上下文）在 `e26c895` 上比 master 多 089 的 palette 字段改动（如 `jseg` 的 `fg`/`bg` 行）。因此移植 `27f4352` 时若 `cherry-pick` 在 `ir.at` 冲突，须以目标分支当时的 `ir.at` 为底重放序列化/拼接函数替换并保留 089 已落地的 palette 行（若 089 先行合入 master 则以三方合并保留双方改动），合并后重跑受影响核对，避免丢失 089 列字段或重复函数。
   - 主检出 `D:/autostack/auto-down` 存在其他会话未提交文档 WIP（`01-vision.md`、`06-roadmap.md`、`10-autodown-publishing.md`、`README.md`、`.next-id`、`docs/plans/README.md`），merge 不得把这些 WIP 一并提交或覆盖；必要时用隔离工作树生成干净落点并按仓库安全方式更新 master，同时让计划归档/索引行更新避开未提交 WIP 冲突。落地后按 AC-04 核对两仓默认分支上的代码、规范、实际依赖与回归。
2. **归档与计划簿记**：仅归档 AutoDown `docs/plans/090-publishing-long-manuscripts.md`（移至 `docs/plans/archived/`，frontmatter `status: archived`），更新 `docs/plans/README.md` 中 090 行为归档链接（保留该行之外的既有修改）；在归档前把仍需保留的交接关键摘要（最终 master 提交 SHA、AutoLang master 提交 SHA、关键报告数字与 PDF/二进制指纹）折叠进本计划 §7/§9。AutoPub 011 的草稿计划与原生状态不代为修改。
3. **工作树与材料清理**：按仓库 guard 清理本组工作树（`down-090` 组下 `auto-down`、`auto-lang`，以及本计划 T-01 创建的只读/基线兄弟工作树 `auto-man`、`auto-web` 对应分支 `codex/down-090-cli-baseline`、`codex/down-090-web-baseline`；若并行 `pub-010` 仍在使用 `C:/Users/zhaop/.codex/worktrees/pub-011` 则不动 `pub-011` 工作树）。删除前对工作树运行 `pwsh -NoProfile -File D:/autostack/wt-guard.ps1 <路径>` 确认 clean（且无 junction/symlink）。摘要折叠后删除 `D:/autostack/plan-artifacts/plan-090/` 整个目录并在 `D:/autostack/.retention/policy.json` 把 `plan-090` scope 更新为已删除/已释放。注意不要误删 `pub-011` 或其他计划目录。
