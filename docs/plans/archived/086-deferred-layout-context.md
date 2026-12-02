---
plan_id: PLAN-086
status: archived
completion_kind: delivered
feature_name: deferred-layout-context
author: [codex]
created_at: 2026-11-14
updated_at: 2026-12-02
plan_revision: 2
current_step: 7
total_steps: 7
depends_on: [PLAN-083, PLAN-084]
supersedes_spec_components: [docs/specs/publishing.md 导语及 §1/§2/§10/§18/§25（现行范围与入口和历史交接）]
new_spec_components: [docs/specs/publishing.md §26–§28]
touched_goals: []
affects: [auto-down]
---

# [PLAN-086] 普通 Auto 延迟布局回调、测量与上下文查询

> 依据：[Design 10](../../designs/10-autodown-publishing.md) §9–10、§14 的 P3 布局部分。硬前置为 [083](083-document-style-render-rules.md)（已交）与 [084](084-publication-templates-semantics.md) 的交付。[085](085-live-pagination-preview-source-map.md) 供交互集成。执行状态见 frontmatter。

## 0. 变更摘要

在标准文档语义之上，验证普通 Auto 函数如何作为延迟内容使用，并开放明确范围的布局上下文、测量、计数器与查询。模板仍写 Auto，不另造给作者使用的脚本语言。

## 1. 目标与边界

- 明确排版前普通函数与排版中的纯回调两个阶段，保留一套语言语义/类型检查。
- contextual/layout 等库 API 接收回调；支持集内的表达式经可观察 IR 映射到 Typst。
- 使用实际布局信息生成内容，验证宽度相关排布、页码/总页数和至少一个自定义查询/目录场景。
- 未支持的函数调用/捕获/副作用给定位与能力错误；不能把固定页码节点说成任意 Auto 回调支持。
- 不默认标准 Typst 提供任意 Auto 宿主回调，不将修改 Typst 内核、自研排版或全部 Typst 包兼容混入本批。

## 2. 架构方案

普通 Auto 函数经现有语义/类型路径检查 → 支持能力分析 → LayoutExpr 数据 IR → Typst context/layout/query/counter/measure 结构。排版前的完整 Auto 模板继续正常求值。

LayoutExpr 是内部边界 IR，不要求用户书写它，不以另一个字符串 eval 解释器实现。若现有公共 AST/类型接口不足，最小反例交 AutoLang owner；本计划不在其他仓主检出临时改变编译器。

优先用 ACE 受检前端获得带类型与源范围的函数表示，通过实际可消费的公共接口检查布局能力并降为 `LayoutExpr`。T-00 用一条依据可用宽度生成内容的回调和一条超出能力的回调，核实类型、捕获、调用与源位置所需数据。模板运行端复用 084 的结论。布局表达式由 Typst 在分页时执行，CLI 即可做功能验收。

若公共受检接口缺项，交 AutoLang 最小回调样例和缺失字段，同时推进布局 IR、Typst 发射和内置上下文等独立工作。普通模板求值可沿用 084 验过的旧版路径。自定义回调的验收仍要求真实受检函数输入及其正反例。AGE 通过 085 消费最终页面和定位数据。

## 3. 详细设计

1. 先核定支持集：常量、可序列化只读捕获、上下文字段、长度/数值运算、比较、if、内容构造、标准计数器与引用。是否支持迭代/集合查询取决于实际 lowering，必须明确列出。
2. 回调按 occurrence 和实际插入环境延迟执行；同一个 Content 用两次，不得提前固化一个通用页码/宽度结果。
3. LayoutContext 提供受限的样式、尺寸、位置、测量与索引服务；外部数据在排版前读取，回调不依赖写文件、请求网络或外部可变计数器。
4. 编号/状态以出版树逻辑阅读顺序及位置读取；不能用回调执行次数实现文档编号。
5. query 语义对象与已知结构复用 084 的索引，位置由后端延迟取得。动态增加可查询语义节点首期可明确拒绝；装饰内容不默认污染目录。
6. 保留后端迭代与不收敛警告，宿主加请求/展开预算；不外套无界“直到成功”循环。结果携带 revision 与状态。
7. 不支持的布局回调使用稳定诊断类别，例如 E_LAYOUT_CALLBACK_UNSUPPORTED，包含源位置、原因与支持范围。

### 规范增量

本计划的规范目标是 [出版原型合同](../../specs/publishing.md)，基线 blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc`（PLAN-085 后）。不另立模块，不改变普通 Auto 模板、无布局源的 CLI/预览路径或既有 revision 协议。

| 操作 | 目标位置 | 从旧规则到交付规则 | 验收 |
|---|---|---|---|
| 改写 | 导语、§1/§2/§10 与 §18 编号说明 | 去掉旧前瞻，更新现行能力表、CLI/预览入口和 084 历史边界，均指向有限能力细则；保持既有编号机制 | AC-01、AC-03、AC-07；§9 规范一致性对照 |
| 改写 | §25 末尾的 PLAN-086 前瞻 | 将复用 PLAN-085 的版本隔离及收敛条件落成 §28 的失败、恢复与导出约束 | AC-06、AC-07 |
| 新增 | §26 排版前与延迟布局 | 普通 Auto `.at` 经 ACE 受检后降为数据；可选 `--layout`，不增加语言或运行期回调桥接 | AC-01、AC-02、AC-05、AC-07 |
| 新增 | §27 LayoutContext、可移植回调与编号 | 列举只读捕获、整数/布尔/纯文本、实际栏宽测量、页码/查询/标题顺序及观测证据 | AC-01–AC-05 |
| 新增 | §28 有界失败与版本提交 | 由失败诊断、资源上限与收敛证据决定提交；预览失败不推进接受状态，同 revision 导出 | AC-05–AC-07 |

没有增删或改写独立 Goal 对象；交付范围只改变出版模块合同，`touched_goals` 保持空。

## 4. 测试与验收标准

执行授权：`/goal 完成计划086` 批准本仓工作树执行、独立复审、合同内修复、合并及规范核验、归档和清理；不改变下列验收、预算或仓库范围。

| 编号 | 场景 | 成功条件 |
| --- | --- | --- |
| AC-01 | 普通 Auto 函数参与延迟布局 | 实际经语言检查和 lowering，输出不是硬编码的同一结果 |
| AC-02 | 同一内容置于不同宽度/位置 | 尺寸相关结果分别正确，测量使用真实上下文 |
| AC-03 | 页码、总页数与查询 | 自定义页脚/目录或统计示例正确，引用到已支持位置 |
| AC-04 | 重排与计数器 | 编号依最终逻辑顺序，多次求值不累加错误状态 |
| AC-05 | 不支持捕获/调用/副作用 | 给 Auto 源位置和能力错误，不静默执行或丢弃 |
| AC-06 | 不收敛/超预算 | 明确诊断与真实失败/警告状态，不把旧结果冒充新成功 |
| AC-07 | 与既有路线集成 | 082/084 样例可迁移；085 已就绪时验证同 revision 预览/导出 |

测量与查询应有两个以上上下文对照，不只检查生成字符串包含某个 Typst 函数名。正例与拒绝例共同定义实际支持范围。

## 5. 规范沉淀

更新 `docs/specs/publishing.md` 的阶段、LayoutContext、可移植表达式支持矩阵、计数器/查询与诊断。明确“常见模板能力对齐”与“完整任意 Auto/Typst 表达力”的差额。

## 6. 任务清单

- [x] T-00：复核 083/084 合同，针对实际回调勘定 ACE 受检前端公共接口、支持集与最小缺口。
- [x] T-01：建立阶段/效果检查与可序列化捕获规则。
- [x] T-02：实现 LayoutExpr lowering 与 Typst 上下文接入。
- [x] T-03：实现 contextual/layout/measure 和所需位置/查询服务。
- [x] T-04：核对计数器顺序、occurrence 与后端迭代诊断（§7 `frozen01`）。
- [x] T-05：运行尺寸/位置对照、正反例及现有模板集成验证（§9 第 19 轮 `repair03`：v2 显式准备、门禁正反例及九项产品回放通过；§7 旧路径兼容证据有限复用）。
- [x] T-06：复审、沉淀支持矩阵，记录宿主回调或自研后端的真实后续问题（§9 r2 独立终审 `pass`；规范 §§26–28 核对通过。落地及归档清理由 merge 门禁单列）。

## 7. 验证记录

- T-00：独立 Rust 消费者调用 ACE `compile_language_source`，直接读取 `CheckedModule::bundle()`。AutoLang `8278ba098b30f74fffabecbb00d4870008fc4ecd`（实际依赖路径无本地改动），rustc 1.98.0 x86_64-pc-windows-msvc，`cargo build --offline --manifest-path <probe>/Cargo.toml -j 3`，debug/incremental，退出 0，准备 39.162s（不在用例中构建）；`layout-hir-probe.exe layout.at`，退出 0，1/1，跳过 0，含进程和输出 0.288s，发现/清理未单列。临时证据 `D:/autostack/plan-artifacts/plan-086/auto-down/probe/check-01.log` SHA-256 `a2bef1708d31126e0acef8f26c4f4f2275342446395fb450bbb8b08bb1d8d2dc`，源码 `layout.at` SHA-256 `f288c9a093139d5d624053a9c77eeaac8b68c816c74a98dfd3d1c52b0517b49e`。
  正例：真实 `layout(responsive)` 的 `Call` 指向库契约定义，绑定 `param:0 -> arg:0`，实参 `ReadLocal` 指向 `CreateClosure(DefId(4))`；`Move LocalId(0)` 对应非可变 `cutoff: int = 500`，回调形参 `LayoutContext`、返回 `Content`，`ctx.width < cutoff` 的 Auto 字节范围 `[408,426)`。反例：`layout(rejected)` 同样受检通过，回调中的 `Call DefId(1)` 解析为普通 `checked_reject`，`[226,251)` 精确切回 `checked_reject(ctx.width)`，应由布局阶段拒绝而非假报语言错误。原始 HIR 有表达式、函数、局部与块范围，无逐语句范围；突变可定位 place/右值，循环可定位块。无需 AutoLang 改动；普通 Auto 的函数值不作为 Content 字段或 HIR 序列化，布局伴随源码由受检导出注册点提取，预排版模板继续走 084 路径。

### T-01–T-05 开发与准备证据（不计入验收用例时间）

以下临时收据相对于 `D:/autostack/plan-artifacts/plan-086/auto-down`；SHA-256 留档，原始临时文件不入 Git。主产品执行路径不构建前置工具。

| 准备/探针 | 退出与实际墙钟 | 证据 |
| --- | --- | --- |
| 依赖安装 / engine parser debug 前置准备 | 0 / 4.975s；0 / 34.323s；发现、清理未单列 | `parser-deps-prep.log` `89d04b6f83b37709ea99a92c637eccca4aa838bc74098f60371ad3c74edf69b1`，`parser-build-prep.log` `74f4cd633851775e98e82507360447ee96264b2c95639948439e8371576d36c3`；dist stamp `0da7913b16bbc5bc36e88dd4f605f391d1c37a4badf36c7dc025365cf8cd00aa` |
| Typst CLI 0.15.1 下载、镜像尝试 | 各 28，23.062s / 45.583s（网络超时） | `typst-prep.log` `95da4a64c12cf3ecef606032224493f6b4095f5b99ba90e8c43839ee91d034fe`；`typst-mirror-prep.log` `43de30216a236c4c05cf2798d569af4b30efbb2f8e37fb06349308e0b7e4de6a` |
| Cargo 离线 debug Typst CLI 0.15.1 | 0 / 86.218s | `typst-cargo-prep.log` `4f9ae4bc9e710f627f79bc55ee450d0b12fcb88ad3c1a7a174d49744a448caf6`；`typst-cargo/bin/typst.exe` `56a55deaf22e4448e2917b4ecd0c22333a977f9c1993497dda8de38e09d58b46` |
| Python venv / wheels 前置安装 | 0 / 10.072s | `python-prep.log` `3a10326dd343e7e320533df31fe6567f031bf43717cd7d095c83b2d124b44b54`；`preview-venv/Scripts/python.exe` `e725f520cfbb2e4844fe0a9fc8949236f20b0d67e470d1232618b99504a0691a`（批次原始收据与当前文件一致）；Python 3.14.2，`typst==0.15.2`、`pypdfium2==5.15.2`、`Pillow==12.3.0` |
| `node scripts/prepare-layout-checker.mjs D:/autostack/auto-lang <scratch>/probe`，debug/incremental `--offline -j 2` | #01 1 / 0.639s（TypeId、Str、可变借用）；#02 0 / 3.727s；#03 0 / 0.848s（解析 `sf_` 合同）；#04 0 / 1.666s（受检 BorrowView 和闭包复用）；#05 0 / 2.207s（拥有捕获、文本预算） | `checker-build-01.log`–`checker-build-05.log`；最终日志 `d5ba4fb7a09483c47feed65d83159c21dbc3b669635f1114e605c919d438ed17`，`probe/target/debug/autodown-layout-checker.exe` `6013b96ada5f83941ca8ca2bf2d95397436de2dd0416136e7e6c97c876d77ecc`。AutoLang `a1b29a738567c4b694f2837f71cded800e106889`，ACE 树 `a9f254f58c5f7d99c43c5bcaa5ce64c099413df2`，依赖路径无本地改动；`probe/Cargo.lock` `dddb1029c3c83f434bb219de910af7d82d66d780297f7fe1c9b4b8b7884d9545`。 |

以上各准备阶段未单列发现/清理。环境 Node 25.2.1、pnpm 11.6.0、rustc 1.98.0、Windows x86-64，预排版旧版 Auto 可执行文件 `D:/autostack/auto-man/target/debug/auto.exe`（`0.1.0+plan-890-verified-r7-t19-116-gc879b3e`，SHA-256 `eddb2cce50fd8afe08cd26959c2fe52e090eb833b5c8b9a3f27538b28d947fcf`）。

T-04 的直接对照：重排 Alpha/Beta 后真实页位置 `[2,3] → [3,2]`，逻辑编号 `[1,2] → [2,1]`，原样重放 PDF 哈希不变。原生不收敛用例页计数交替 `1,4,2,4,2`，无发布 PDF；预览超时回收解释器，拒绝失败 revision 导出、保留最后接受页、后续 revision 可恢复并导出原字节。

开发期 T-05 分次尝试：`node scripts/test-layout.mjs <单一 ID>`，起止含 Node 启动和清理，非同一冻结版本的验证。每次选择 1 项、排除另 8 项，准备 0、发现未单列。表中各单元为 `attempt` 序号、墙钟秒数、结果；原始记录命名 `t05-<去掉编号中首个连字符的 ID>-attempt<N>.log`。

| 场景 | 按顺序记录的尝试 |
| --- | --- |
| AC-01 | #1 5.807s 通过；#2 9.535s 通过（改用拥有的 `Str` 捕获，实际工作+清理 7.200s，外层有并发等待） |
| AC-02 | #1 3.124s 通过 |
| AC-03 | #1 4.863s 失败（目录也包含标题文本）；#2 4.585s 通过（用原生编号标题判定页） |
| AC-04 | #1 5.775s 失败（重排夹具重复 Beta）；#2 5.072s 通过 |
| AC-05 | #1 4.966s 通过（当时普通调用和语言类型错误；冻结验证增加可变捕获） |
| AC-06 | #1 2.989s 失败（页 1 阈值收敛）；#2 5.010s 失败（诊断读取不移动页，修正正文页阈值及诊断对照）；#3 2.213s 通过（冻结验证增加文本展开预算） |
| AC-06-timeout | #1 9.379s 失败（恢复预算）；#2 5.491s 通过（重试同一内容，非复用旧件） |
| AC-07 | #1 3.706s 通过 |
| AC-07-legacy | #1 3.612s 失败（目录重复正文标题）；#2 8.585s 通过 |

失败日志 SHA-256（依上表从左到右、从上到下）：`a5b2e5bcfb922b35732ed06f8cd4d2370bfaedb13e0854c419642a06dcb5680a`、`9916af5e07ca0fef56034865331b303f2e308c66298a9df184f23928389ba3df`、`c8305f0474ab20edcc62f79dc75d5859b804b4454f41085a6e2cc4dc9c78dcfa`、`307f6aade7f8135fa51ad28178ceb9925d301cb2e006b7a5d1d242afbba16739`、`0f96f639218ffab858e3f9b34f46c8b576b093eb75027f46b66b423d9fd0f642`、`496ffdc5020d97c14b51e7e923e9d5ad39779afab717814f361625f28bc7f332`。

验收候选已提交为 `03d10b95dcc7f15c39850ab090c743895925120c`（树 `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe`），暂存 diff、受影响 JS 的 `node --check`、checker `rustfmt --check --edition 2024` 通过。候选运行验证尚未完成；截至 2026-12-02 15:19 +08:00 的占用复查仍观测到 AutoTodo `verify_basic.py --api-only`（PID 61456 / PPID 66652，15:13:13 启动）、PLAN-1103 `node2d-lower`（PID 54548 / PPID 56884，15:17:44 启动）和 AutoUI `ace-bridge`（PID 20324 / PPID 61020，15:19:32 启动），等待不计入测试时间，未启动候选验收。期间 AutoLang 主 HEAD 变化仅含文档，`experimental/ace` 和 `crates` 与准备时一致。

冻结候选定向补验（2026-12-02 15:34 +08:00，`03d10b95dcc7f15c39850ab090c743895925120c`，树 `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe`）：仅运行冻结后新增断言所在的两个选择器，彼此串行；机器仍有外部任务，**不作为独占整批收据**。工具沿用上述 debug/incremental 制品，准备构建未运行；每项前后四个二进制、解析器和锁文件散列一致。发现未单列；case 时间含运行子进程、preflight、断言与子进程退出，外层墙钟含 Node 启停及清理。两项执行 2/2，通过 2，失败 0，跳过 0，另 7 个布局选择器和 6 个兼容选择器本次未执行。

| 命令 | 观察 | 准备 / case / 清理（ms） | Node 内部 / 外层墙钟（ms） | 状态 / 10s |
| --- | --- | ---: | ---: | --- |
| `node scripts/test-layout.mjs AC-05` | 普通调用能力拒绝 `[190,209)`；ACE 绑定类型错误 `[124,139)`；可变捕获能力拒绝 `[102,113)` | 243.790 / 5802.083 / 4.053 | 6049.931 / 6107.188 | 0 / pass |
| `node scripts/test-layout.mjs AC-06` | 原生页计数振荡 `[1,4,2,4,2]`，无发布 PDF；文本展开超预算定位 `[81,90)` | 209.175 / 2602.614 / 1.965 | 2813.768 / 2867.390 | 0 / pass |

临时原始收据位于 `D:/autostack/plan-artifacts/plan-086/auto-down/`：`targeted01-AC-05.log` SHA-256 `31acb57dd5c7d4e172625fd2771d5e1b46fbb7ccec5c861e7e77bec83e904f18`；`targeted01-AC-06.log` SHA-256 `bcfe0fb46f9200d3d2c03a7691715535ef864678bcf72693cfeee2d822198207`。

旧版队列定向补验（2026-12-02 15:39:03 +08:00，冻结提交 `03d10b95dcc7f15c39850ab090c743895925120c`，共享机器，非独占整批收据）：`node --test --test-reporter=tap --test-name-pattern="^V-01 " scripts/test-preview.mjs`，Node 25.2.1，退出 0，选择 1/13、通过 1、失败/跳过 0、未选择 12。V-01 验证未使用布局文件时合并草稿、丢弃晚到成功与失败、仅推进当前 artifact，并在关闭时释放。无准备构建和渲染子进程；发现及清理未单列；TAP case 147.4824 ms、TAP 总计 238.9767 ms、外层总计 294.387 ms。`dist/parser.js` 散列前后一致。临时收据 `D:/autostack/plan-artifacts/plan-086/auto-down/targeted02-V-01.log` SHA-256 `7ab2ef3790764014e5f4f3a442c3bcf663e5dc83348b1653867b2465fe3fb944`。

冻结选择器与落地准备核对（2026-12-02，候选 `03d10b95dcc7f15c39850ab090c743895925120c`）：`node scripts/test-layout.mjs --list` 退出 0，列出 9 个预期 ID，墙钟 63.730 ms（仅清单发现，未执行用例、无准备/清理）。主检出和候选的 engine 源树同为 `8663c36196bfc0dd8eb64411176919231a6a806b`，包与锁文件未改；`node packages/engine/scripts/assert-dist-fresh.mjs` 在主检出退出 1（stamped `237505cb8a84d56b…` ≠ current `0da7913b16bbc5bc…`），在候选退出 0。不得把主检出现有 `dist/parser.js`（`abad9ec356890bdd25a50e000204b0beab0b084918031d539e9579dbf595e8b2`）用于落地验收；先明确准备并校验。候选解析器另外两个可达 JS 块 SHA-256：`serializer-BGYoNL3Z.js` `c661bace69a3e621a92a85003f5d49e7a3fdaea83aa5cf6814f7cca29afbc724`，`book-reading-B7Xm_Wf0.js` `4683a99a0fada3819dea1e5218d52f897d5269478e9d2ba938f49a05fcadee73`。原准备日志含声明插件的 Vue 模块诊断，但命令退出 0、`assert-parser-pure`/`assert-no-tiptap`/`assert-editor-gen`/写戳均通过；此证据只承诺发布所消费的解析器，不声称编辑器声明构建无诊断。同候选清空准备环境变量后执行 `node scripts/test-layout.mjs AC-01`，预期退出 1，返回 `E_PLAN086_PREPARE: PLAN086_LAYOUT_CHECKER must name an explicit absolute path`；实际 `setupMs:null`、`caseMs:null`、清理 0.001 ms、内部总计 25.908 ms、外层 69.650 ms。未运行 AC-01 主体，也未尝试构建前置工具。

冻结新增用例清单（对比基线 `ae969d001e7bdab4271017f98d3b621da9c53561`，不把发现/静态核对当运行）：

| 单一入口 `node scripts/test-layout.mjs <ID>` | 真实断言 / 观测基准 |
| --- | --- |
| AC-01 | checked lowering 的放置与表达式；两种列宽、不同实际页、独立 PDF 文本和 A5 版面 |
| AC-02 | 110/210 pt 同字号和 10/18 pt 同宽，对照同一文本的实际 PDF 字形边界及 Typst 测量值 |
| AC-03 | 两处目录对照 PDF 中紧邻正文段落的真实标题页；所有页脚的页码/总数对照 PDF |
| AC-04 | 以 AC-03 同源同布局的预览对照标题位置和序号；重排、重放时序号与 PDF/manifest 哈希 |
| AC-05 | 受检普通调用 UTF-8 精确字节半开区间、ACE 类型错误区分、可变捕获拒绝 |
| AC-06 | 原生页计数迭代振荡和不发布 PDF；有真实源范围的文本展开预算拒绝 |
| AC-06-timeout | 注入修订 2 超时，回收进程、保留修订 1、拒绝失败导出、恢复及验证修订 3 的导出哈希 |
| AC-07 | 未修改的 084 paper 输入，接入自定义页脚，PDF 文本/原点与预览及同修订导出对照 |
| AC-07-legacy | 同 084 输入省略布局源，校验旧原点、同修订导出和无布局字段 |

每项单独启动并同时受内部及外层墙钟约束，不并入一个新测试 wrapper。兼容回归 V-01/V-03/V-06/V-09/V-11/V-12 使用 `node --test --test-reporter=tap --test-name-pattern="^V-XX " scripts/test-preview.mjs`；基线、候选的套件 blob 同为 `9661fa4ea55d73a9d6a0466bcf9599ead34ca3ba`（共 13 项，每次选择 1、排除 12），不是新增义务。

准备链接清理（候选 `03d10b95dcc7f15c39850ab090c743895925120c`）：首次只读 `wt-guard.ps1` 退出 1、661.967 ms，报告 1083 个 pnpm 准备产生的链接（`wt-guard-preflight.log` SHA-256 `f07e16e51767407a83d115595884da15179a5566b94ea5b0509f5327e38054a3`）。全量非递归跟随清点确认 1083 个均为该候选的未跟踪 `autodown/**/node_modules/*` 目录链接，目标均在该工作树，非本计划链接 0，跟踪文件 0。使用 `[IO.Directory]::Delete(entry, $false)` 仅摘除链接，1083/1083，含扫描、校验和清单 939.896 ms（清单 `wt-prep-links.log` SHA-256 `e9aab7256e468478c1a87fdaacbed9b63d532e0623cdee531e32dc432e325d94`）。重新运行 `wt-guard.ps1` 退出 0（`wt-guard-after-detach.log` SHA-256 `4d6534c0d1a9d206e7d26f34b6ead05a86ba19474cfdf668d833ebe64a3283e2`），三个 parser 文件 SHA-256 保持不变，生成戳与实际 `loadEngineParser()` 导入均通过，Git 状态干净。没有重装、编译或执行验收用例；落地清理时仍须重新扫描。

### T-04/T-05 冻结候选验收（`frozen01`）

2026-12-02 15:55:04–15:55:50 +08:00 首次等待仍有外部任务（未启动）；15:57:10 复查空闲，脚本于取样工具指纹前后再过门禁，15:57:11 启动。此前等待不计入测试；只记录启动门禁，不声称监控了批次内全程占用。候选 `03d10b95dcc7f15c39850ab090c743895925120c` / 树 `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe`，从候选 publishing 目录执行 `& 'D:/autostack/plan-artifacts/plan-086/auto-down/run-frozen.ps1' -Batch frozen01 -Stage work`。15 项分别启动，退出 0，整批实际墙钟 56,585.368 ms（仅串行调度与验收，不是单个测试）。没有前置构建；复用前述 debug/incremental 制品，批次前后 6 项工具/解析器/锁文件散列一致。实际 ACE 输入复核（251.335 ms）：主 HEAD `6b29a7a887dc97397036cfc1a62aa7a115bded89` 的 `experimental/ace` 和 `crates` 相对准备版本无变更，依赖路径 clean。`probe/Cargo.toml` SHA-256 `54920eca02332a298be5e773570760a20437fcc9231a2b862a90ba98064c6125` 和编译 depfile SHA-256 `fb750a506861e4bbacc2f788ab7d1d8e0486dfc1d2bb08881163e67d4103e945` 绑定实际 AutoLang 和候选 checker 源（blob `14ee757786b2f68a7b593fe64bdbbe047045619c`）。批次总收据 `frozen01-run.log` SHA-256 `fe9a690f9bb5ee38b3a06702cf9bc7d5d3c77398233d86ef802fdda562f81a74`。

布局：执行 `node scripts/test-layout.mjs <ID>`，9/9 通过，失败/跳过 0，每个进程选择 1 项、排除 8 项；发现未单列。setup 为准备环境核验与 scratch，case 含子进程启动、前置制品探测及实际断言，cleanup 含清理；外层墙钟包含整个 Node 启停。每项退出 0，内外均 ≤10,000 ms。下表散列均为 SHA-256，文件名 `frozen01-<ID>.log`（外部准备目录）。

| ID | setup / case / cleanup (ms) | 内部 / 外层 (ms) | 结果摘要 | SHA-256 |
| --- | ---: | ---: | --- | --- |
| AC-01 | 24.040 / 5011.324 / 5.114 | 5040.482 / 5071.030 | 110/210 pt 实际页 2/3，四页 A5 约 419.528 pt | `64b56f8234a66aa2a88618d28fb318c6794b3282fecbaca5e9381e7dc8ddbb83` |
| AC-02 | 25.525 / 2784.209 / 1.432 | 2811.169 / 2831.115 | native 75/34/136 pt 对照 PDF 字形高度 79.21/38.14/142.58 pt，字号 10/10/18 pt | `32e2426f57e1fc1839b377858a070f26a39ab1a3f7fc1ae9a87b8abd8d85a758` |
| AC-03 | 22.909 / 7627.546 / 561.229 | 8211.689 / 8235.987 | 两处目录实际 294 pt，标题页 `[2,3]`、编号 `[1,2]`，四个页脚与 PDF 一致 | `135aaed378d594957667739de7e8155a3498f24d597e3f242a1520f3c143e95a` |
| AC-04 | 671.770 / 6260.049 / 1.038 | 6932.863 / 6959.121 | 重排后 `[3,2]` / `[2,1]`；修订 3 重放 PDF/manifest 稳定，PDF `e95c8dcb…` | `39ac23d1a6674f4eed99cf6ccaed0758a6c9520da317563f00e0753d79d3565c` |
| AC-05 | 25.085 / 5658.854 / 2.604 | 5686.547 / 5710.359 | 能力拒绝 `[190,209)`、ACE 类型错误 `[124,139)`、可变捕获 `[102,113)` | `d4d764119d878f6155c29884bc3f3982d05b60a14978667884dfc40596dd0ce7` |
| AC-06 | 29.055 / 2140.525 / 1.516 | 2171.099 / 2192.619 | 原生警告振荡 `[1,4,2,4,2]`，`E_LAYOUT_NONCONVERGENCE`，无提交 PDF；预算拒绝 `[81,90)` | `adac540aacbe4e4bef743324b03ac274b881a53f03c41b902c6767fb288c5445` |
| AC-06-timeout | 31.870 / 4828.726 / 0.796 | 4861.396 / 4887.500 | 修订 2 1600 ms 超时，PID 34344 回收；显示保留 1，修订 2 不可导出，修订 3 用 PID 48348 并导出同字节 | `b3b1b53b08dcd06773ea0e605903dc0436a4777982f7bde468808ef726f472fa` |
| AC-07 | 25.556 / 2867.099 / 0.767 | 2893.424 / 2915.724 | paper 布局五页均含 `PUBLISHING FOLIO … METHOD 3`，修订 1 PDF/manifest 同导出 `f8a1b6a8…` / `33e1b7d1…` | `d5eb53b594d9d6dc97c80c910678055e809ac9fafb322303f7cacd42afc53624` |
| AC-07-legacy | 23.259 / 2694.870 / 0.796 | 2718.927 / 2739.034 | 无布局六页，旧原点保留；修订 1 PDF/manifest 同导出 `04e737fd…` / `8ea711a4…` | `4ecca969576d9ae2526f03c031c96300abc93a78635f547c4771e31b894c128e` |

兼容项：按上文 TAP 命令分别运行，6/6 通过；每次执行 1/13、未选择 12、失败/跳过 0，退出 0。全套中未纳入 7 个旧 ID；不声称运行全集。准备构建 0、发现与清理未独立计时。

| ID | 行为 | TAP case / TAP 合计 / 外层 (ms) | SHA-256 |
| --- | --- | ---: | --- |
| V-01 | 草稿合并，淘汰过时成功和错误 | 153.8415 / 225.6559 / 266.912 | `051ad68af68d556e5227c3bfb086f616924e1c0443b0b425d722699037f22a9d` |
| V-03 | 正文修改绑定实际渲染/导出字节 | 2166.3573 / 2231.2598 / 2269.990 | `b579949fddb2159ee8721f8c6cd70f6df67ed56d7c8e5175f5ffd21d1357949f` |
| V-06 | 当前解析或 Typst 错误保留旧页，禁止导出 | 3354.8839 / 3425.7045 / 3465.628 | `a1f4bc79e2f79458d31a27efcad0d6322e16cbd93f227253816abf0f119299a9` |
| V-09 | HTTP 顺序、精确导出、关闭重开隔离 | 1471.6538 / 1561.8439 / 1611.721 | `731c0d7760472a1e58d5ee72d23ee0aa049ead756b741e378b4bef1baed15fe4` |
| V-11 | 中途关闭回收渲染进程、拒绝草稿 | 47.0410 / 146.3438 / 192.864 | `c036e8e87fe6e7a233a7e554c16a4972731044fa5de8433822e20ab445a9f5a4` |
| V-12 | 源字体变化时仍绑定传入 Typst 的字体字节 | 7029.6625 / 7121.7412 / 7171.722 | `301980b920cc4f8799ce1da1e1d499b9f85c6b25b0847230fa6d325450247e23` |

批次后候选 clean；此为 Windows 运行证据，不覆盖 POSIX 进程树回收。T-06 的独立复审、Spec 沉淀、落地验证和最终清理未执行。

## 8. 风险与决策点

若 lowering 成本远高于原型收益，应以实测反例调整支持集或验证宿主桥接，更新计划与设计，不能把语言不支持与适配层不支持混为一谈。效果限制需要在发布能力矩阵可见，而非在内部注释中隐藏。

## 9. 复审记录

复审重点：实际回调范围、效果约束、位置语义与错误路径。

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | 授权：`/goal 完成计划086` 授权执行、独立复审、合同内限定修复及合并归档；无需逐阶段重复授权。T-00 开始。
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | dependency_revisions: §7 | task_ids: T-00–T-03 完成；T-04/T-05 候选整体验证待跑 | evidence: §7（开发期单项及准备）；已固定树 `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe` | pending: 共享机器仍有 AutoTodo API 测试及其他 Rust 构建，等待不要求用户决策；不能替代候选分项收据 | next: work（运行冻结验收）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | task_ids: T-04/T-05 | evidence: 2026-12-02 15:23:43–15:28:53 +08:00 分次等候和复查，候选用例 0/9、旧版 0/6（均 NOT_RUN），没有重建；外部 `run-frozen.ps1` SHA-256 `83e470199c641846ca72120d88215a789a665425a3626be97efe576475c28071` 已验证 PowerShell 语法及运行计数/空收据判定，运行前后比对工具、依赖锁与 `dist/parser.js`，每项外层独立计时并拒绝 >10s；解析器 SHA-256 `000eb311794f1178afb4183f8d136334da2c6967197d9c806cb148c6e7a0e316`，引擎树 `8663c36196bfc0dd8eb64411176919231a6a806b`。AutoLang HEAD `1805fd22a2739dfecbdc57c0aecfe6b215d66ffe` 与准备版本的实际依赖目录一致 | pending: AutoTodo API 测试 PID 61456 / 父 66652 已从 v1 升级推进至关系回归；PLAN-1103 G10 测试 PID 54864 / 父 37612 自 15:28:48 启动；未发现共享测试租约 | next: work（待并发任务结束后复检并启动）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | task_ids: T-04/T-05 | evidence: §7，同候选冻结后新增断言定向 2/2（AC-05、AC-06），墙钟 6.107188s、2.867390s，无构建或指纹漂移；工作树 clean、diff check 通过。`current_step` 校正为四个已完成任务，不变更任务或合同 | pending: 2026-12-02 15:30:16–15:35:32 +08:00 分次复查，整批布局 0/9、兼容 0/6（NOT_RUN）。初始 AutoTodo API PID 61456 与 AutoUI 测试已退场；新 AutoTodo `--profile vue` PID 43628 / 父 53276（15:33:07）、PLAN-1103 G11 2D PID 39796 / 父 59640（15:34:45）和 PLAN-1182 `ash` 构建链接仍在运行；没有公用租约可用，不中止外部进程 | next: work（重新核验空闲后执行冻结验收）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | task_ids: T-04/T-05 | evidence: §7，V-01 定向通过 1/1（外层 294.387 ms，非整批）；分支基线、ACE 依赖目录及解析器、checker、锁文件、批次脚本指纹复验不变；Spec 提议 blob `e829d4223251ef6a3d10b999442c7f5f05391c6b` | pending: 2026-12-02 15:36:04–15:40:59 +08:00 多次核对占用，整批 0/9 布局、0/6 兼容（NOT_RUN）。最后活跃任务包括 PLAN-1105 `ace-native --prepare-only` PID 40092 / 父 30080（15:36:07）及 ABI 编译、AutoTodo Vue UI PID 41708 / 父 65524（15:36:49）及后端编译、PLAN-1103 G12 PID 48296 / 父 3456（15:40:37）；等待属资源门禁，不修改范围、不要求用户决策 | next: work（共享机退场后重验并启动冻结批次）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | task_ids: T-04/T-05 | evidence: §7，预期 9 项选择器可发现；缺 checker 在用例之前明确拒绝，不懒构建；候选 parser 及其两个可达块验证，主检出 parser 的过期戳需在落地验证前处理 | pending: 2026-12-02 15:41:36–15:47:26 +08:00 分次核对，未找到共享租约，布局 0/9 及兼容 0/6（NOT_RUN）。Vue UI 已退场，PLAN-1105 由 `store-gc` 编译转入 `ace-native --run-prepared` PID 37912 / 父 54652（15:47:22）；AutoUI `cargo check` PID 25372 / 父 31304（15:46:34）与另一路离线库构建仍活跃 | next: work（待其他构建和测试停止后重验空闲并运行冻结验收）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | task_ids: T-04/T-05 | evidence: §7，冻结新增义务与未修改兼容套件清单；摘除已验证的 1083 个准备目录链接后 guard 通过，parser 指纹/生成戳/实际导入通过，候选 clean | pending: 2026-12-02 15:48:12–15:54:18 +08:00 分次复查，整批 0/9 布局、0/6 兼容（NOT_RUN）。PLAN-1105 已退场；最后仍有 AutoTodo Vue UI PID 53520 / 父 66712（15:47:54）、PLAN-1103 G11 2D PID 41900 / 父 64432（15:52:48）、AutoUI `cargo check` PID 18180 / 父 17596（15:53:00）及 PLAN-1182 `ash` PID 61936 / 父 49032（15:54:09） | next: work（待空闲后执行冻结批次）
- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: pass | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | dependency_revisions: §7（实际 AutoLang/ACE 输入、checker、parser、Typst、Auto、Python/lock） | task_ids: T-00–T-05 已完成（6/7）；T-06 待独立复审与沉淀 | evidence: §7 `frozen01`，布局 9/9、兼容 6/6，失败/跳过 0，外层最长新增 8235.987 ms，整批 56585.368 ms；候选 clean、tree `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe`；拟议 Spec `docs/specs/publishing.md` §§26–28 blob `e829d4223251ef6a3d10b999442c7f5f05391c6b` | blockers: 无；不遗留实施写入或并发构建；未覆盖 POSIX worker 回收；落地前须准备主检出过期 parser | next_responsible_role: 独立 final reviewer（同一候选工作树，按 r2 与 exact commit 核对证据、代码、Spec，实施暂停写入）；落地验证/清理由 merge 承担。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 7 | from: work | to: review | status: execution_done | outcome: pass | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `03d10b95dcc7f15c39850ab090c743895925120c` | next: review

### 独立终审一：`needs_fix`

- stage: review | review_scope: final | reviewer_identity/limitations: 独立只读子代理 `review086`，未参与实施，无构建、无产品用例、无候选写入 | plan_id: PLAN-086 | plan_revision: r2 | outcome: needs_fix | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | reviewed_commit: `03d10b95dcc7f15c39850ab090c743895925120c` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | tree: `fd4020905ea5145218ded04bb4f1b70dcfc6a5fe` | dependency_revisions: §7；复核时 AutoLang HEAD `b79be8b6ec45ef15f1669141d2e86c44403c9005` 在实际依赖 `experimental/ace`/`crates` 内与准备基线一致且干净；检查器/Typst/Auto/Python/锁、parser 与两个可达块 SHA-256 一致 | spec_inputs: canonical [publishing](../../specs/publishing.md) blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc`，候选 §§26–28 blob `e829d4223251ef6a3d10b999442c7f5f05391c6b` | acceptance_results: §7 冻结的 AC-01–07 操作行为/指定兼容证据仍成立；T-05 的基础设施准备门禁未过，全部 9 个布局选择器的新入口证据待补 | pending_closeout_gates: 独立复审通过后检查 canonical Spec、准备主检出的过期 parser、做落地回放、归档及 owned cleanup | next: work（修复 R-086-01）。

**R-086-01（阻断，原测试合同缺口，T-05／AC-01–07）**：候选 `autodown/prototypes/publishing/scripts/layout-086-cases.mjs:73–90` 只导入 parser，不走既有 `autodown/packages/engine/scripts/assert-dist-fresh.mjs:12–25`；`scripts/test-layout.mjs:18–35` 对 checker 只验绝对路径/文件，不验准备产物和已检源码的对应关系。违反测试纪律 `references/test-discipline.md:39–42`：缺失或过期准备产物须在用例主体前失败，不得在测试中构建。§7 已实测主检出有过期而可加载的 parser（戳 `237505cb8a84d56b…`，源码要求 `0da7913b16bbc5bc…`）；根据代码，旧入口未读该戳。可加载的旧 checker 同样缺判定；没有将静态结果冒充复现用例。`frozen01` 外部工具指纹足以绑定当时的输入，不能替代日常单项入口门禁。

**最小回放与关闭条件**：从出版原型目录，用 `node scripts/test-layout.mjs AC-01`，其余准备工具正常，分别提供（1）保持可加载的过期 parser（独立测试夹具或可回滚的自有生成戳，勿改主检出）；（2）源码/准备身份不匹配而仍可执行的 checker。预期均在主体前报告 `E_PLAN086_PREPARE`、没有构建、`caseMs:null`，无泄漏；同命令配当前准备物通过，完整时间 ≤10.000s。修复复用 parser 源码戳并提供源码绑定的 checker 准备凭证；不得把生产运行改成懒构建。共用入口覆盖其它布局选择器，最终须补新基线全部受影响用例的实测成本；旧版六项与生产路径若保持不变可复用。整套未选旧版回归不是此修复的默认范围。

**评审证据与成本**：`review086` 静审 2026-12-02 16:01:59.912–16:06:46.119 +08:00（286207 ms，含读证据/源与归因，未分别测准备、用例或清理）；lead 对 Git 差异/Spec 146.580 ms、身份/文件列表 327.475 ms、工具及 ACE 依赖 754.991 ms。16 份冻结原始日志散列一致；未添加或执行任何产品用例，复用 §7 的分项行为与时间表（9/9 布局、6/6 旧版、零失败/跳过；新增最长 8235.987 ms，旧版选中最长 7171.722 ms）。静审覆盖真实 HIR/绑定 API、冻结拥有捕获与范围、原生 occurrence/测量/计数、收敛/回收/revision/导出及旧路径，未见第二个明确合同违例；未实测已有 CLI PDF 时的失败、preview 原生振荡、超时后未缓存旧页读取、POSIX 回收、其余七项旧版和 UI。已有旧 PDF 不被失败请求覆盖，不表示该请求成功。Windows 启动占用门禁不是全程隔离证明。

- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 8 | from: review | to: work | status: executing | outcome: needs_fix | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `03d10b95dcc7f15c39850ab090c743895925120c` | next: R-086-01 限定修复（第 1 个修复周期；未授权更改产品合同或验收阈值）。

### R-086-01：准备门禁修复与复验

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `2dcd25ae46c38284d5599b6f03199a2b47f3eff8` | tree: `0db66f58b7ab98a388fc8603f62999c8321a6254` | task_ids: T-05/R-086-01；T-06 保持未完成 | dependency_revisions: §7 冻结工具未变；新 checker 收据尚未生成；拟议 Spec blob 不变 | evidence: 4 文件，仅准备工具、测试入口和夹具说明；主检出只有本 Plan 更新，候选 clean；`git diff --check`、3 脚本语法（194.822 ms）、选择器发现 9/9（48.721 ms）通过；不改产品路径、不改测试预算。单项入口重算既有 engine 源戳，并校验由显式 Cargo 离线 dev 准备写出的 checker 收据（本地 checker/实际 Cargo 图中的 AutoLang 路径包源码、工具版本/目标/档位/特性记录、生成 manifest／锁／二进制散列）。次级加载、版本探针仍在用例进程中且先于场景主体，无构建。 | next: 显式准备、两项过期回放、9 个有界布局选择器；不重跑未改旧版选择器。

- 定向负例 `R-086-01/stale-parser`（Windows/Node 25.2.1，2026-12-02 16:14:30.141 +08:00）：将主检出过期戳字节暂时复制到候选的既有 parser 旁，保持实际可加载 parser 不变。PATH 为空、绝对 Node 执行 `node scripts/test-layout.mjs AC-01`，预期退出 1，实际 `E_PLAN086_PREPARE: engine parser missing or stale`，`setupMs:null, caseMs:null, cleanupMs:0.001, totalMs:51.437`，外层 88.660 ms，未出现用例产物或目录漂移，不依赖任何构建工具。原戳字节已恢复，独立 `assert-dist-fresh` 退出 0。原始临时收据 `repair01-early-stale-parser.log` SHA-256 `e54161efb9985856181ec978c06942cf344c0544b2923d6679a736411e722620`。这是入口定向验证，不是 AC-01 场景通过；完整复验须在当前 checker 收据生成后再分别提供过期 parser、过期 checker，随后新鲜产物通过。
- 资源占用与下一轮重放：16:11–16:15 +08:00 分次复查，所有显式准备尝试均在机器占用检查退出 42，未启动 Cargo 或联合测试（无公用租约）；PLAN-141 初始 `auto-ui-tools --no-run` PID 28736/父 63200 已退场，最后 16:15:16 仍有 PLAN-1103 `plan1103_g12_hud_full` PID 2632/父 50492（16:14:50）及 PLAN-1182 `cargo nextest run -p ash --test ace_script --test examples_av --test examples_parity` PID 25192/父 22056（16:15:06，编译中）。`run-repair-prep.ps1` SHA-256 `57f62e496c978c7a9318aedf64d8dba7fe1b94295474c0af3d3907cda4965b96`；准备通过后 `run-prepare-negatives.ps1` SHA-256 `e55bd8aae9cd7e36fe595a75190238d8e2c4b0fff1f7e5014acb330523977724` 在同一出版目录执行（PowerShell 语法已检查）。检查器过期回放和修复提交的 9 个布局用例均 NOT_RUN；不引用老提交的时间代替新入口证据。

- 显式准备实际窗口 2026-12-02 16:17:01.800 +08:00（此前 16:16:52 尚占用；开跑复查为空，无租约）。`node scripts/prepare-layout-checker.mjs D:/autostack/auto-lang <scratch>/probe`，离线、锁定、原生 dev/incremental、默认特性、Cargo/Rust 1.98.0、`x86_64-pc-windows-msvc`。外层 813.893 ms，Cargo build 0.10 s、ACE 核心 25 条沿用警告、退出 0；日志 `repair01-prep.log` SHA-256 `3307b3e2a8ad5a1a9f076ed1ab558c3a46742a617e930912e3bd1abc3dbf0336`。准备时 AutoLang HEAD `1646b74029d412955bf0bbba3f79962ff46b05c8`，`experimental/ace`/`crates` 树 `a9f254f58c5f7d99c43c5bcaa5ce64c099413df2`/`cc899901f2ef8f208228744ce67dec45cb19ac23`，内容干净；checker 与 lock 同 §7，新增旁车收据 SHA-256 `8f35d0fd5bb0a475682ac2de30faeca10b0692f0afb53d642c954762c31fcdec`，引用 7 个本地路径包及其内容戳。
- 准备门禁回放：独立导入 parser 与运行原 checker 编译 `responsive.at` 均成功；负例分别暂置旧 parser 戳和给候选 checker 源 manifest 追加注释（并不改二进制），其余准备正常。恢复在 `finally`，并复核 5 个文件的散列、scratch 目录集合均未漂移。每个入口独立测量（Windows/Node 25.2.1，PATH 为空，未做编译）；4 次子命令均退出 1、`setupMs:null, caseMs:null`，只发对应 artifact 的 `E_PLAN086_PREPARE`，未见场景 evidence 或 scratch 泄漏。第一次包装器误沿用负例退出 1，断言本身 2/2；修正包装器显式退出 0，复验 2/2。包装器当前 SHA-256 `315f8af912e3bbfa5d19caac58d72dc06847f6d61f7f1ecc35ff13949e4e8467`。

| 负例（`node scripts/test-layout.mjs AC-01`） | 内部总计 / 清理 ms | 外层 ms（≤10.000 s） | 日志 SHA-256 |
|---|---:|---:|---|
| `repair01-stale-parser`（过期戳） | 64.957 / 0.001 | 107.574 | `32984647955beebb40f38c8be51730ad554113ed8b57d65514af0aed440a730f` |
| `repair01-stale-checker`（旧源码绑定） | 86.899 / 0.002 | 104.470 | `3b34e0476a730ab9aa3d7de80537f19c9591f3433e93cab1d19993a3c6b8f1d7` |
| `repair01-confirm-stale-parser` | 50.326 / 0.001 | 67.334 | `dded6fa418ae7734f1215f48f9ca5eb78473c92a08ac6df3d593600272fe4bfd` |
| `repair01-confirm-stale-checker` | 84.981 / 0.001 | 102.036 | `14be5ee545367dd7e3c5094735e0b52711344e607da6fec235fdf6dad0728149` |

- 新鲜布局验收 `repair01`（开跑 2026-12-02 16:17:38.293 +08:00；准备后、哈希前后占用均清，未保证全程独占），候选 `2dcd25ae46c38284d5599b6f03199a2b47f3eff8`、树 `0db66f58b7ab98a388fc8603f62999c8321a6254`、Spec blob `e829d4223251ef6a3d10b999442c7f5f05391c6b`。运行脚本 `run-repaired.ps1 -Batch repair01 -Stage work`（SHA-256 `03ff6927385c5a943ea3d13e3f0889cd47d32b31146dee5f87d81103cca8ba53`）；串行独立执行 `node scripts/test-layout.mjs <ID>`，每次选择 1 项、排除其它 8 项，9/9 通过、选中失败 0、跳过 0，union 37562.421 ms，退出 0。发现未单列，独立准备见上（用例中 0 构建），内部 setup 含读戳、源码/二进制校验、scratch 分配，case 含子进程依赖探针与场景断言，外层含 Node 进程启停和清理。未更改用例 oracle（见 §7），`WORK_MS=8500` 和 10 s 硬门保留。checker／准备收据／engine 戳文件（SHA-256 `392eb71725ed781a64e247e2441dc434c7a97bdae86c1f58a13384f35cd0bce8`，内容 §7）／Typst CLI／Python／Auto／parser／Cargo.lock 前后一致。批次日志 `repair01-run.log` SHA-256 `5d356ebdf826879517e20ffdcfffcd24c384024d7354a28f53f2e6da0069318f`；无新常驻测试选择器。仅复用 §7 的旧版 V-01/V-03/V-06/V-09/V-11/V-12，修复未改旧版入口、生产代码、夹具行为或依赖；未重跑，不推及未选的 7 项。

| 布局选择器 | setup / case / cleanup ms | 内部 / 外层 ms | 退出 / 10 秒 | `repair01-<ID>.log` SHA-256 |
|---|---:|---:|---|---|
| AC-01 | 98.049 / 4512.797 / 2.300 | 4613.150 / 4644.990 | 0 / pass | `9033d3a68ccb0c552809ce79e546f027bae49faedcda0df4828d06283225b431` |
| AC-02 | 84.984 / 2869.361 / 1.511 | 2955.859 / 2977.930 | 0 / pass | `09b31175418c7a6bff4aa6d6f574bbeb2083a3ec3efab0cb60ae374c55118f1c` |
| AC-03 | 83.879 / 4325.054 / 2.838 | 4411.775 / 4435.950 | 0 / pass | `079f8862873083758734e97affdbab759bb3caa37a2d1272cff6cca55dadf618` |
| AC-04 | 103.299 / 5125.129 / 0.798 | 5229.230 / 5260.763 | 0 / pass | `5c8694162c30801acda265d925beedf29806d0f507e833377d0774783c5b383f` |
| AC-05 | 84.141 / 4743.575 / 2.823 | 4830.543 / 4857.089 | 0 / pass | `316f837499f41cdf8f75926f79e8f65bd5e7b6f890a6bc9cf728e8fb380647a1` |
| AC-06 | 91.311 / 2123.075 / 1.782 | 2216.172 / 2238.097 | 0 / pass | `15fb2c9c35153e251da0f73eadb3c4a5a37b02237a404e8ee337cffa381879bc` |
| AC-06-timeout | 93.214 / 5542.193 / 0.779 | 5636.191 / 5660.320 | 0 / pass | `90f89f25048faaf172478e771e2229a624e7b84374a5c6d16ae0d93d11f7b41f` |
| AC-07 | 119.886 / 3406.721 / 1.644 | 3528.255 / 3555.063 | 0 / pass | `4fff680a0266db2a9a70b0675e47e89be8a53fc32bca91d6f8b410fcded14103` |
| AC-07-legacy | 130.612 / 3713.052 / 1.583 | 3845.253 / 3870.584 | 0 / pass | `4611f0ea65db539a56bdda65d01a560a34a2a49fdc72bb76beb7562dc53f65ee` |

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | status: execution_done | outcome: pass | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `2dcd25ae46c38284d5599b6f03199a2b47f3eff8` | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | task_ids: T-05/R-086-01 | evidence: 新鲜 9/9 和过期两类拒绝，Spec 不变 | next: 独立终审绑定新提交；未经 pass 不合并。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 9 | from: work | to: review | status: execution_done | outcome: pass | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `2dcd25ae46c38284d5599b6f03199a2b47f3eff8` | next: 独立复审第 1 个限定修复周期，复核 R-086-01 与未改验收/Spec。

### 独立终审二：`needs_fix`（仅规范一致性）

- stage: review | review_scope: final | reviewer_identity/limitations: 独立只读子代理 `review086`，未参与实施，无构建、无产品用例、无候选写入；其补充 `needs_fix` 取代审查过程中的整体 `pass` | plan_id: PLAN-086 | plan_revision: r2 | outcome: needs_fix | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | reviewed_commit: `2dcd25ae46c38284d5599b6f03199a2b47f3eff8` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | tree: `0db66f58b7ab98a388fc8603f62999c8321a6254` | dependency_revisions: §7／§9 `repair01`；集成核对时 AutoLang HEAD `7584419990fa38b55e8ee2d45052b11eab5400e5`，收据内七个本地包相对准备基线无改动、干净，Node 25.2.1、旧版入口 blob `9661fa4ea55d73a9d6a0466bcf9599ead34ca3ba` | spec_inputs: canonical [publishing](../../specs/publishing.md) blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc`，候选 blob `e829d4223251ef6a3d10b999442c7f5f05391c6b`（§25 尾段及 §26–§28），§3 规则增量已补记，待修复后定稿影响字段 | acceptance_results: R-086-01 关闭；采信 §9 `repair01` 9/9，及 §7 `frozen01` 未变兼容选择器 6/6，未重跑或外推 | findings: R-086-02（T-06） | pending_closeout_gates: 独立复审通过、快进、核验 canonical 规范、准备主检出的过期 parser 并执行落地行为回放、归档、owned cleanup | next: work（第 2 个限定修复周期）。

| 验收 → 已通过任务 | 复审核对的实现路径（出版原型相对路径） | 采信的 `repair01` 观察 / 外层 ms（上限 10000） |
|---|---|---|
| AC-01、AC-02 → T-00–T-03、T-05 | `layout-checker/src/main.rs` 受检 HIR → `host/evaluate-publication.mjs` → `host/layout-typst.mjs` 的实际块宽与继承文本测量 | 110/210 pt → 第 2/3 页；75/34/136 pt，独立 PDF 检查 / 4644.990、2977.930 |
| AC-03、AC-04 → T-02–T-05 | `host/layout-typst.mjs` 的查询、页计数和最终出版树标题顺序 → `host/preview-session.mjs` 的重排版本 | 查页 2/3、序号 1/2、四个页脚；重排为 3/2、2/1、rev3 稳定 / 4435.950、5260.763 |
| AC-05 → T-00–T-02、T-05 | `layout-checker/src/main.rs` 可信绑定、受检捕获与源范围 | 能力调用 `[190,209)`、类型 `[124,139)`、可变捕获 `[102,113)` / 4857.089 |
| AC-06、AC-06-timeout → T-02、T-04–T-05 | `host/typst.mjs`／`host/layout-diagnostics.mjs` 拒绝不收敛，`host/preview-session.mjs`／`host/preview-layout.py` 的超时隔离与回收 | 原生页数振荡含 `[1,4,2,4,2]`、预算 `[81,90)`、失败不提交新 PDF；1600 ms 的 rev2 失败，原 PID 10288 回收，rev1 保留，rev3 由 PID 27800 接受 / 2238.097、5660.320 |
| AC-07、AC-07-legacy → T-03–T-05 | `host/publish.mjs` 与 `host/preview-session.mjs` 的证据和同 revision 导出 | 新版出版样例 5 页，零布局兼容 6 页，均复用准确接受版本 / 3555.063、3870.584 |

- 独立只读核验窗口：2026-12-02 16:20:07.569–16:21:43.390 +08:00（约 95.8 s，非用例计时），复审结束候选 clean。复审者核对 25 个证据文件/脚本散列，重新计算 parser 源戳、读验 checker 凭证，并核对 manifest、lock、exe、Typst、Python、Auto、parser 及两个可达 chunk 散列；同时验证 §7 所选六项的入口在基线、旧审和当前候选逐字节一致。复审窗口内 AutoLang HEAD `7a19f7a4645c46b866f2251fefe5a509acd2059e`，两个输入树和实际七包内容不漂移。
- R-086-01 按正常/过期对照关闭：外层 `test-layout.mjs:37–41,95–101` 先比 parser 源戳和 checker 收据；四次过期回放 §9 皆无 case、无构建、无残留。worker 的 `layout-086-cases.mjs:73–90,405–408` 在场景前实际导入 parser，并探测 Typst、Python、Auto；正确戳下缺入口或被静态导入的 chunk 仍在场景前报 `E_PLAN086_PREPARE`，但已启动 worker，可有非空 `caseMs`（路径静态确认，未移走文件实测）。复审未新增或执行产品用例；集成方只读匹配 32 个冻结日志 SHA、基线祖先和 Spec（178.868 ms），抽查九项实际 oracle 输出（42.436 ms），核对依赖与旧版入口（537.761 ms），无准备、子进程场景或清理成本。复用不涵盖 7 个未选旧版选择器、POSIX 进程树、预存在目标 PDF、原生预览振荡、超时后的未缓存旧页栅格或 UI。

**R-086-02（阻断，现行规范一致性，T-06；产品证据有效）**：候选 [出版规范:3–6](../../specs/publishing.md#L3-L6) 宣称记录已交付合同，摘要和 [§1:14–19](../../specs/publishing.md#L14-L19) 仍称延迟布局“由 PLAN-086 承接”。[§10:157–166](../../specs/publishing.md#L157-L166) 的“原型现状（085 后）”仍说“无 LayoutExpr”，且未明确标识为 086 交付前的历史截面；与候选 §26–§28 的 LayoutExpr 交付相冲突。复现：在 `2dcd25ae…` 对同一文件定位上述四处，对照两套互斥描述；`git diff <base> HEAD -- docs/specs/publishing.md` 亦显示只替换了 §25 尾段并追加末尾。触及的既有要求为 §5 的阶段/API/支持矩阵沉淀，以及 canonical 文档如实描述现行合同。

**最小修复与关闭判据**：在本工作树只改 canonical 候选文档，把导语与 §1 更新为 086 已交付有限延迟布局，§2 CLI/预览表交叉引用 `--layout`，§10 明确当前有限 LayoutExpr、Typst 原生求值、不支持任意 Auto／宿主回调。审查现行概述、范围、入口、差额、版本交接与细则是否一致，明确保留 084/085 历史边界与受限范围；冻结新 commit/树/Spec blob，验证补丁仅规范且无产品、oracle 或依赖变化，独立复审再绑定新提交。纯一致性修订不改 r2 合同，不需重跑九项，也不追加产品选择器。拟定 Spec 影响：覆盖 §25 尾段、导语、§1/§2/§10；新增 §26–§28；无 Goal 对象。最终以新 diff 核对。

- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 10 | from: review | to: work | status: executing | outcome: needs_fix | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `2dcd25ae46c38284d5599b6f03199a2b47f3eff8` | next: 终审连续两次未过，先在 §9 记录诊断与覆盖调整，再修 R-086-02；R-086-01 保持关闭，T-00–T-05 保留，未合并。

### 连续两次终审未过：诊断与验证调整

两次失守是不同的不变量。第一次只凭外层冻结散列与“工件可加载/可执行”验证准备状态，漏查了绕开批次包装而直接运行单项的路径；R-086-01 已用同一单项入口上的过期拒绝/新鲜通过对照关闭，保留该门禁、证据和产品覆盖。第二次只逐行审查新增段落与着陆差异，未检查候选整文的现行简表和旧前瞻；末尾增量正确并不保证其摘要、入口、能力表和历史章节没有互斥陈述。剩余不变量：同一出版规范的现行入口及能力摘要必须反映有限布局、两阶段和无宿主回调，且不得把 084/085 时点的限制写成现行缺口。

调整覆盖：不再只校对后缀。逐一检查导语、§1、§2 两个入口、§10 现状表、§18 历史编号说明、§22–§25 预览和交接、§26–§28 已交付细则。以旧候选为负对照（矛盾文本、缺入口引用），新候选为正对照（文档概述、受限能力和 CLI/预览均指向同一合同），并对照实际选项入口、历史能力行、已交付细则的逐字节身份和范围外文件。边界仅限本标的出版规范，不新增产品场景、规则、承诺或测试用例。若任一身份或一致性断言不成立，不移交终审。

### R-086-02 修订已冻结，待独立复审

- 2026-12-02 +08:00，提交 `a876fa137e5aaea4fcde037d15c598977a96f353`，树 `d7e52d4cc9ddf5d0a97ee4cd2991bed8d7f63511`，Spec blob `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`。相对上一候选仅改 [出版规范](../../specs/publishing.md)（+15/−12）；相对基线该规范 +72/−14。更新导语、范围、CLI/预览两个入口、能力差额表，补 §18 编号和 §25 会话交接的准确交叉引用。§19–§24、§26–§28 文本保持不变，产物路径、oracle、测试和依赖无变更。保留既有字符级定位、任意回调桥接、自研后端等边界。

| 本轮实际验证范围 | 结果／覆盖边界 | 准备／发现／清理 | 外层 ms |
|---|---|---|---:|
| 旧／新出版规范、章节与设计链接、修复差异 | 退出 0：旧 blob 有两处未来式和“无 LayoutExpr”；新文档正对照通过，§2 两个 `--layout` 与实际参数路径静审一致，§26–§28 和 §19–§24 未改；唯一变化为该 Spec，`git diff --check` 通过 | 不适用 | 317.030 |
| checker 准备凭证、七个 AutoLang 包、两批行为日志 | 退出 0：`assertPreparedChecker` 通过；AutoLang HEAD `b558bf7fa07d474a7adb9e9044d3a48a40bed6c3`，七包对准备基线无变更/干净。`repair01-run.log`、`frozen01-run.log` 散列匹配 | 不适用／无构建 | 424.524 |
| 工作树提交、祖先与身份检查 | 退出 0：唯一 Spec 改动，父提交 `2dcd25ae46c38284d5599b6f03199a2b47f3eff8`，基线未变，提交后 clean | 不适用 | 590.497 |
| 布局产品回归／旧版兼容 | 本轮 NOT_RUN；0 个新增选择器。对产品、输入、依赖均未改的提交复用 §9 `repair01` 9/9 和 §7 `frozen01` 6/6；未选七项不在范围 | 无 | 不适用 |

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | status: execution_done | outcome: pass | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | dependency_revisions: §7、§9 准备凭证与本轮七包复核 | task_ids: R-086-02 的文档调整，T-06 独立复审仍未完成 | evidence: 上表及 §3 规范增量；无 work 所属的未决覆盖、合同或实现问题 | pending_closeout_gates: 独立终审确认 R-086-02、确认最终规范范围，快进、落地准备和回放、canonical 验证、归档与清理 | next: review（无新增或变更产品测试用例）。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 11 | from: work | to: review | status: execution_done | outcome: pass | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | next: 独立终审绑定本提交；未经 pass 不合并。

### 第三次终审：规范修复通过，实际依赖暂阻断（第 12 轮）

- stage: review | review_scope: final | reviewer_identity/limitations: `review086` 独立只读复审，未参与实施；本轮无构建、无产品用例、无候选写入 | plan_id: PLAN-086 | plan_revision: r2 | outcome: blocked | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | reviewed_commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | tree: `d7e52d4cc9ddf5d0a97ee4cd2991bed8d7f63511` | spec_inputs: 基线 blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc`、候选 blob `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`、§3 实际影响 | dependency_revisions: §7/§9 冻结输入仍有效；当前共享 AutoLang `2f74b5c9134f61c6ec164c2245f8eaa8c09bccd0` 的七包提交树虽与准备基线相同，实际 `ace-core` 路径不再与准备凭证匹配 | acceptance_results: R-086-02 规范修订通过，R-086-01 保持关闭；AC-01–07 的九项和六项既有兼容仅对原冻结输入有效；当前依赖不签发 AC 整体验收通过 | findings: 无新增产品修复项，外部依赖阻断见 §10 | pending_closeout_gates: 恢复或固定稳定依赖，版本绑定终审 pass、快进、主检出解析器准备和落地回放、canonical 规范验证、归档与 owned cleanup | next: review（恢复依赖后）。

| 本轮核对 | 实际结果与界限 | 外层 ms |
|---|---|---:|
| `git worktree list --porcelain`；`git diff --check`；上一候选至新候选的路径差异 | 权威工作树干净、基线/提交/树/Spec blob 匹配，仅出版规范改动；独立审查确认 R-086-02 通过，未修改候选 | 未单列 |
| `repair01`/`frozen01` 散列、命令结果与未变的 `test-preview.mjs` | 退出 0；9 个布局、6 个既有兼容的历史结果及签名匹配，仅核对、未重跑 | 197.445 |
| `assertPreparedChecker`，七包 Git 工作树与冻结准备基线 | 独立 16:32:37、16:34:01 +08:00，凭证不匹配、退出 1。集成 16:33:56 和 16:34:20 +08:00 复查一致：12 项 staged、3 项未合并，七包提交树差异 0，实际 `ace-core` 散列不同。最后一次退出 1，`checker or AutoLang source identity changed` | 369.827（集成复查） |
| 主检出 `assert-dist-fresh.mjs` | 仍过期，退出 1，旧戳 `237505cb8a84d56b…` 对 `0da7913b16bbc5bc…`；尚未着陆准备 | 300.040 |
| 产品回归与准备构建 | NOT_RUN；新增选择器 0，执行 0，未等待或启动本计划构建。同期观测 PLAN-1105 `ace-native --prepare-only` PID 44132（父 26444，16:31:31 +08:00）、`p1182_shell_language` Nextest PID 65396（父 42252，16:33:11 +08:00）及 Vue UI 验证；作为占用观测，不作依赖变动归因 | 不适用 |

- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 12 | from: review | to: review | status: execution_done | outcome: blocked | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | next: review（§10 仅暂态依赖阻断；尚无用户决策项，不改产品、不合并）。

### 终审补证：R-086-03，包外编译输入未参与单项前置校验（第 13 轮）

- stage: review | review_scope: final | reviewer_identity/limitations: 独立 `review086`，未参与实施，只读核对源码、Git 和恢复后快照，无构建／产品回放 | plan_id: PLAN-086 | plan_revision: r2 | outcome: needs_fix | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | reviewed_commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | tree: `d7e52d4cc9ddf5d0a97ee4cd2991bed8d7f63511` | spec_inputs: 同第 12 轮，R-086-02 仍通过 | dependency_revisions: 冻结 `1646b74029d412955bf0bbba3f79962ff46b05c8`；当前 `c8ff003bf8f14b0b3477e82c7004cdac267d8727`，16:39:04 +08:00 实际相关输入干净但不同 | acceptance_results: 原过期 parser、包内 checker 拒绝仍有效；包外编译输入过期未能拒绝；`repair01` 9/9 和 `frozen01` 6/6 仅涵盖原输入，不签发当前组合通过 | findings: R-086-03（T-05；R-086-01 的同机制边界） | pending_closeout_gates: 定向修复、固定完整稳定输入、显式准备、受影响验收、独立终审、后续落地归档清理 | next: work（第 3 个限定修复周期）。

| 定向核查 | 结果 | 外层 ms |
|---|---|---:|
| `git status --porcelain=v2`、对冻结提交的路径差异与实际准备凭证 | 16:36:01 +08:00 共享检出仍有 3 未合并、凭证退出 1（473.868 ms）；16:39:04 未合并清零、凭证仍退出 1；15 个 `ace-core` 包内文件及包外 `experimental/ace/grammars/auto-source.at` 和 `stdlib/ace/asm/text.at` 已变。两个工作空间 manifest 的冻结/当前 blob 未变。 | 457.165（后一次） |
| `git archive` 七个路径包到本计划 scratch，然后以生产 `checkerInputs` 比对原凭证 | 593 文件、9,284,622 字节，无链接、无第二检出；七包与 checker 散列全匹配，压缩前 tar SHA-256 `608377893b51903f8f1b0ab574866404b2ebeae080a19e8c2e5ad272f1c86dc1`。仅诊断快照，未作为构建输入；七包不足以覆盖实际编译。 | 405.686 |
| 解析冻结 `ace_core-6bed17776ec43876.d` 的 AutoLang 本地路径；对照 `include_str!` 和 workspace 继承 | 112 个唯一编译输入，35 个在 receipt 的包根以外（1 个语法，34 个 `stdlib/ace`）。`auto-atom`/`auto-val` manifest 另继承 workspace dependencies。 | 153.617 |
| R-086-03 单变量对照：仅在诊断快照以当前提交字节替换包外 `auto-source.at`，再还原 | 文件 SHA-256 `8cd7815959646be221448f110cfe70c1e1a09fce8b47b8e19adce01998c7da17` → `76abda974bf2c5d8c531d39b964c3e284ddfaf4bbf82fbc74d878b74fd7f072d`，`checkerInputs` 前后均匹配真正的冻结凭证；生产 `assertPreparedChecker` 不另读此输入，故保持其余字段与实际文件不变时无法发现过期。未伪造发布凭证、未运行产品。复审者 16:40:23.701 +08:00 独立确认源码、分支及恢复后快照/当前共享检出的散列结果。 | 700.893 |

**修复与验收范围**：在同一权威树修复准备/前置身份校验，绑定同一套实际构建输入，至少覆盖七个包、包外编译期语法/标准库及实际生效的 workspace 构建配置。准备前后核对，旧格式不得误判可用，校验不启动 Cargo 或 worker。不改变 r2 合同、用例或预算。闭合以新鲜控制、原有准备拒绝以及分别改变一个包外语法文件、一个包外标准库文件的独立 `E_PLAN086_PREPARE`（`setupMs:null,caseMs:null`、无构建/场景/残留）为准，亦验证缺输入。相对旧裁决，这是已观测的不同依赖与可复现的新边界，不重复提交同一失败候选。新准备选用经核对干净且固定完整身份的依赖，保留旧凭证及证据；受影响九项各自 ≤10 s，兼容六项仅在证明其路径及冻结工具未变后复用，不重跑全仓。`Auto`/Typst/Python 和旧 checker/receipt/lock 六个字节散列仍与 §7/§9 一致。构建与产品回放均 NOT_RUN；16:36:59–16:37:40 复查机器在跑 `cargo build --locked -p auto --bin auto --features mpv-widget`（PID 26460／父 60188，16:36:04.599）及 `cargo build -p ash -j 8`（PID 58480／父 63780，16:37:28.118），新准备前重新检查，不干预其他作业。

- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 13 | from: review | to: work | status: executing | outcome: needs_fix | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `a876fa137e5aaea4fcde037d15c598977a96f353` | next: 限定修复 R-086-03，绑定实际编译输入并获得新证据；不得合并旧候选。

### R-086-03：版本化准备凭证及定向核对（第 14 轮）

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: in_progress | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | tree: `941f7acdb7c1b0057c544c0914b896b6c46ac170` | task_ids: T-05/R-086-03；T-06 仍未开始 | dependency_revisions: 下列稳定快照待显式准备；§7 冻结旧 checker/收据原样保留 | evidence: 2 文件，仅准备身份和夹具说明；凭证升级到 v2，准备前后和测试前继续共用 `checkerInputs`，绑定 ACE 路径包、`experimental/ace/grammars` 与 `stdlib/ace`、AutoLang 根与 ACE workspace manifests；不是产品协议变更，未改用例选择器／门槛／Spec；候选 clean，`git diff --check`、3 脚本语法、9/9 选择器发现通过（组合 362.449 ms） | next: 显式准备、真实 v2 正反例与 9 项回放后独立终审。

- 从冻结提交 `1646b74029d412955bf0bbba3f79962ff46b05c8` 给第 13 轮七包快照补入两棵嵌入源树和两个 workspace manifests；只写本计划 scratch，未更改外部检出。65 个补充文件，最终 658 个正规文件、10,098,856 字节、无重解析点，tar `ace-support-1646b740.tar` SHA-256 `7139ed09b08de6b480ec87bcb80001118986b67b1529680850c85c04b994add8`，559.660 ms。`checkerInputs` 七包和 checker 仍与真正 v1 收据逐值相同；语法树／标准库树 SHA-256 `ac557198379237c8bf4987c997b881cee1e2a5f44bbaf6c0ccc09247eb1139dd`／`533b954d89a236d8d0d652d93206933849b38d1bdf3fff076cc29acc3f2c142e`，两 manifest SHA-256 `c0b919fc481a4ce422506fb6d659f1e72a649d5fb0906147785ca37c5a180857`／`e9cfbe2cd3513ecb7a97f7068f93412abb06304c697dcfbd4593ea3c88724918`。当时共享检出继续移动（16:47:44 +08:00 HEAD `79ce464e1754a869aa9c41ea29f68a8ff6fbf5f8`），不作为新准备输入。未验证裁剪快照的 Cargo 解析，若报真正缺项按同一冻结提交补足；不修改导出的 manifest 字节、不放松离线锁定构建。
- 定向身份校验：独立追加并恢复快照的语法、标准库和根 manifest 各一个文件。只对应身份字段发生变化（其余字段不变、恢复后完整一致），3/3，内部含恢复和重算 52.275/49.701/55.066 ms，外层 388.194 ms，日志 `repair03-identity-static.log` SHA-256 `f281a59613e5647e0c0d0363944e0a4bb2ff0d44417c41fe6cbb2ae0351b8614`。此处验证身份函数，未伪造新收据，也未替代正式入口反例。
- 旧格式拒绝：绝对 Node、空 PATH，真实 v1 binary/sidecar 原封不动进入 `node scripts/test-layout.mjs AC-01`；退出 1、`E_PLAN086_PREPARE … (invalid build identity)`，`setupMs:null,caseMs:null,cleanupMs:0.001,totalMs:114.239`，外层 174.197 ms；未启动场景或构建、scratch 集合无漂移。`repair03-old-receipt.log` SHA-256 `eed1494833e0448d6f3c7fc5d0b8b3a16d82f4c01a776da79f46c2b423ee699e`。
- 显式准备配方（语法检查通过）`<scratch>/run-repair03-prep.ps1` SHA-256 `8a6fa4bd7b2ce8f6530750c40acbc7dbefcd98056dbd7ec18be14ef25449cad0`，从候选出版目录运行，以独立 `probe-1646b740-v2` 和旧消费者 lock 的原字节准备新工件，不覆盖旧证据。16:43 +08:00 Vue 测试与 mpv Auto 构建；16:47:44 Vue 与 PLAN-064 OS 构建；16:49:27 +08:00 进程检查 8 命中（PLAN-064 的 `auto-ui-tools --features ace-vue --lib ace_entry` PID 60276／父 35064，16:48:17，link 56044；PLAN-1182 `nextest run -p auto-lang-ace-host --test p1182_shell_language` PID 63700／父 58388，16:49:24；另有 Vue 基础测试 PID 40876）。配方按占用退出 42，未创建输出目录、启动 Cargo 或运行产品。16:51:32 +08:00 复查仍有 4 命中，Vue 基础测试 PID 40876／父 61320，另有 `cargo test -p auto-ui-runtime --features ui-iced,ace-bridge --lib -- launch_ace …` PID 58100／父 63092（16:49:33）；v2 输出不存在。真实 v2 正反例配方 `run-repair03-negatives.ps1`（语法通过，SHA-256 `02d6d31a24ff62f400f9222933efafadd7613f09e7a53ef418a6af014b8e6723`）在准备并验证凭证后从同一候选目录运行；逐一恢复输入及 mtime、比较散列和 scratch 集合。v2 实际准备、定向入口负例和 9 项产品回放仍 NOT_RUN。候选 Spec blob 仍为 `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`。

### R-086-03：冻结编译输入覆盖及回放入口（第 15 轮）

- `83ce16f8482dcfe04217067504b4b09dde9b4197` / tree `941f7acdb7c1b0057c544c0914b896b6c46ac170` 无漂移，仍为唯一权属候选；主检出 `master` 仍为 `ae969d001e7bdab4271017f98d3b621da9c53561`，仅 Plan 记账改动。只读复核冻结 checker 七个 Rust 路径依赖的 `.d` 文件，逐文件核对快照存在和 v2 输入范围：core/foreign/semantics/syntax-grammar/syntax-runtime/atom/val 各 112/11/5/1/15/4/20 个源输入，合计 168 个唯一文件；其中 35 个包外嵌入文件全部被新范围覆盖（未覆盖 0），另绑定两个 workspace manifests。退出 0、外层 253.847 ms，`repair03-dep-info.log` SHA-256 `4d5edb11c57ed2f054acacdd1cf76fccd8e89b4b3c6b751543e9700e0e4ad75e`。这是冻结编译覆盖检查，不是新构建结果。
- 新的 `<scratch>/run-repair03-cases.ps1` 通过 PowerShell 语法解析，SHA-256 `9dac2d8ce72aeda5de65a963e561e6267edd3fa318c40d0c4b59e934d52f6909`。从候选出版目录 `-Batch repair03 -Stage work` 九项；后续仅在精确快进及主检出显式准备后从主出版目录 `-Batch landed03 -Stage landed` 运行三项。入口/结束验证真实 v2 凭证及 checker、消费者 lock、parser/stamp/chunks、Typst/Python/Auto 字节，失败即记账，不覆写旧证据，逐独立启动测全程且不改 8.5 s/10 s 合同。准备脚本仅缩短了占用进程显示，语法通过，现 SHA-256 `f82599d6d22d64509903638f727622e01b3e66e71a78e7dd11c683f65fdcd4a9`。
- 并行作业占用（等待与验证计时分开）：16:52:08 +08:00 PLAN-064 `cargo test -p auto-ui-runtime --features ui-iced,ace-bridge --lib -- launch_ace …` PID 58100／父 63092，rustc PID 58604；16:53:06 PLAN-064 `cargo test -p os-desktop --locked` PID 50644／父 20204；16:55:00 Vue 基础测试 PID 53736／父 50424；16:55:19 同时有新的 OS 测试 PID 49692／父 52120、Cargo 构建 `auto-todo-57df9a6e-back` PID 43004／父 31380 及编译子进程（共 8）。未发现可用共享租约。门禁退出 42，未启动本计划构建和产品用例；工作继续等待空闲，不请求改变测试预算、并行执行或停止他人任务。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 15 | from: work | to: work | status: executing | outcome: in_progress | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | next: work（空闲后实际准备 v2、回放定向入口正反例和九项）

### R-086-03：准备配置与原有工件复查（第 16 轮）

- 候选 `83ce16f8482dcfe04217067504b4b09dde9b4197` 和主检出 `ae969d001e7bdab4271017f98d3b621da9c53561` 不变；v2 输出此前仍不存在。对固定日志 `repair01-run.log` 先校验其已记录 SHA-256，再逐项重算 8 个旧工件的实际散列（v1 checker、sidecar、消费者 lock、parser/stamp、Typst/Python/Auto），8/8 不变，298.474 ms。首次手抄 Auto SHA 预期值误漏一个字符，失败即停；改用原日志而非修改工件，复核通过。旧资产仍是只读参考，不拿 v1 替代 v2。
- Cargo 配置静态检查：候选出版目录到盘根未发现 `.cargo/config[.toml]`；AutoLang 根的仓库 `.cargo` 不是调用工作目录祖先。只发现 `$CARGO_HOME/config.toml`（本机散列 `dbcf8092e8c55c9b6bbaf4ed2155d959b0986c1c2dd92f4605e503d9f0695966`）和 `RUSTC_WRAPPER` 环境变量；未泄露环境值。`repair03-cargo-config-static.log` SHA-256 `b56d677a301655f65aae6488eb6d99d0f8fba67035bf118422b79568e0511bf2`。这是调用环境清点，不声称启动 Cargo 或改变源码绑定合同。
- 门禁配方新增「缺失 parser stamp」及「缺失 checker executable」独立控制，预计 8 个入口反例及前后各一次只读正例；PowerShell 语法、4 个 Windows 权属路径／4 组参数检查通过，修订 `run-repair03-negatives.ps1` SHA-256 `3c95903381690ac4a639c91ececd482b4aa9455a0bf053f05617a770f68c2d9d`。真实 v2 反例尚 NOT_RUN。
- 机器占用 16:56:12／16:56:59／16:58:18 +08:00 分别 4／3／10 命中，均门禁退出 42。16:58 包括 Vue 基础测试 PID 53736／父 50424，PLAN-064 `cargo test -p os-desktop --features ace-min --locked` PID 19400／父 40532（16:57:07），`cargo build -p ash -j 8` PID 29176／父 63680（16:57:40），另有 PLAN-984 ACE 编译（rustc PID 56064／父 55508 等）；短等待 32 s 不计入验收。16:59:39 再查 11 命中（Vue runner 已结束，OS/ash/PLAN-984 仍在，新增 PLAN-1103 `cargo test --offline --test plan1103_g09_a2r p1103_g09_atlas_a2r -- --test-threads=1` PID 46364／父 49044），再次退出 42。状态仍执行中，不抢占同机测试、不重新绑定旧验收。下一空闲窗口执行 v2 准备和回放；本轮未启动构建、产品例或终审。

### R-086-03：冻结快照独立逐文件复核（第 17 轮）

- `node <scratch>/verify-repair03-snapshot.mjs` 对 AutoLang 冻结提交 `1646b74029d412955bf0bbba3f79962ff46b05c8` 的 11 个输入范围执行 `git ls-tree -r -z`，比较实际文件清单并重算每个 Git blob OID（含文件头），不读取共享检出的工作文件。658/658 常规文件、10,098,856 B、缺项/额外文件/链接均 0，输入清单 SHA-256 `30ba4698568e856b7c0dfa1791eca566157aa432327340b8d2fd83f8d824450f`，退出 0，内部 215.458 ms、外层 449.794 ms。配方 SHA-256 `1b1560eb54875dbdbf03eea3c194435577995f5ebe0fa8dd892204e0dd6fd52b`，`repair03-snapshot-git.log` SHA-256 `c08f5e5794d3247bd278165ebdda348b0df3d3ec922114f78fd109c4128ae26c`。
- `python -I -B <scratch>/verify-repair03-manifests.py` 静态解析冻结 TOML/lock，7/7 路径包名和版本已锁、8 条本地常规/build 路径依赖完整、8 项 workspace 继承可查。刻意精简的冻结子树不含 29 个 AutoLang、41 个 ACE 的显式 workspace members；另有 `ace-core` 的 dev-only 路径 `crates/auto-tool-execution` 未取。若实际 Cargo metadata 点名缺项，按同一冻结 Git 提交补齐对应输入，不改 manifests，不假报 Cargo 已通过。退出 0，内部 19.586 ms、外层 185.346 ms；`repair03-manifest-static.log` SHA-256 `32dbe6cccb08e67690ffc38c73a247e069e6566036373187087cc768082ecac1`。
- 16:59:58 +08:00 门禁 17 命中：PLAN-064 OS PID 19400（父 40532）、PLAN-984 `cargo build -p ash -j 8` PID 29176（父 63680）、PLAN-1103 G09 PID 46364（父 49044）。17:02:21 +08:00 门禁 22 命中：VM 基础测试 PID 50112（父 47512；17:00:08）、`cargo build -p ace-core -j 8` PID 66216（父 42936；17:01:46）、PLAN-1103 G09 新 PID 61404（父 30848；17:02:08）和 `autographics-auto-driver` 编译链接。两次均退出 42，没有本计划 Cargo、产品测试或终审，继续等候机器空闲。

### R-086-03：回放工件范围核对（第 18 轮）

- 复核本地回放配方时发现旧 `chunk-*.js` glob 不匹配发布解析器实际导入的两个 Rollup 块。修正纯 scratch 的 `run-repair03-cases.ps1`，启动前后散列 parser、戳及其余全部生成 JS，并保留缺失、无效或无计时用例凭证的原始输出与失败结论。未改候选提交、产品用例、预算或 oracle。新配方 SHA-256 `fe8651cfac75eaf005ab0d96701fc63cfb4390ea560e5e72d4457bba7a7c7707`；PowerShell 语法通过，在候选读取 9 个生成 JS，两个实际导入块散列与 §7 完全一致；用合成输出核对凭证正例、JSON 截断、缺凭证、缺计时 4/4，未执行产品。
- 机器占用 17:02:56／17:03:30／17:03:51 +08:00 分别 5／5／29 命中，门禁退出 42。主要为 VM UI 基础测试 PID 50112／父 47512（17:00:08），PLAN-984 `cargo build -p ash -j 8` 新批次 PID 63580／父 59876（17:03:30），PLAN-1103 `cargo test --offline --test plan1103_g10_animation --no-run` PID 28400／父 34432（17:03:29，rustc PID 66220／父 16392、link PID 25992／父 66220）及同批驱动程序链接。17:04:24 编译进程已退出，但 AutoTodo 的 VM 基础测试仍在，已核实父 shell 的工作目录及子进程 `auto.exe run -r vm -B 12252 -F 5185` PID 53460／父 50112（17:02:45），不是遗留空闲 shell。未启动本计划 v2 构建和用例；等待空闲再进 T-05。

### R-086-03：v2 显式准备和入口门禁回放（第 19 轮）

- `python -I -B <scratch>/verify-repair03-preview-env.py` 只读核对冻结 venv 中 typst 0.15.2（10 文件）、pypdfium2 5.15.2（92 文件）、Pillow 12.3.0（122 文件）已安装文件的 wheel RECORD 大小和散列，224/224 通过，未导入三包或运行产品。退出 0，内部 194.280 ms、外层 296.688 ms；`repair03-preview-env-static.log` SHA-256 `7a6b7c0317c8214411db7c46612d6f9b7e6f62a439f03cf7e75f460c0e005be0`。这是当前安装一致性检查，不是历史 wheel 来源验证。
- 17:04:46 +08:00 门禁退出 42（仅 AutoTodo VM 测试 PID 50112）；17:05:15 门禁通过，执行 `node scripts/prepare-layout-checker.mjs <scratch>/ace-input-1646b740 <scratch>/probe-1646b740-v2`。冻结精简输入无需补文件即可完成实际离线 metadata 与显式 `--locked --profile dev -j 2` 增量构建；Cargo 31.33 s、外层 32,123.411 ms、退出 0。ACE 源有既存编译警告，不声称无警告。v2 凭证随构建生成并通过独立读取检查，checker SHA-256 `766c7bcb1d0d98a2b98220b3d33cabd35a220f2eddda35db52d16aa980de36e3`、凭证 SHA-256 `2d5cc91bf2d050653b47a23ed9c1b462cf59fe3a494d5049ea982287a9ad2bf9`、消费 lock SHA-256 `dddb1029c3c83f434bb219de910af7d82d66d780297f7fe1c9b4b8b7884d9545`（不变）；`repair03-prep.log` SHA-256 `45966b14447da60a199a13b559549a2019f49e15ff4e030f3544d7f5d697e7c7`。准备不计入用例预算。
- 17:05:58 +08:00 门禁通过，从候选运行 `run-repair03-negatives.ps1`（SHA-256 `452117668d2923d9e506b5f3e8aec01e4be9f91aef4d3dbe316a3558d8ca54d2`）。空 PATH，分别对陈旧 parser、checker、grammar、stdlib、workspace，以及缺失 workspace、parser 戳、checker 二进制回放：预期退出 1 和 `E_PLAN086_PREPARE`，实测 8/8，`setupMs:null`、`caseMs:null`、场景目录集合不变；外层分别 166.439、123.157、145.482、130.222、120.557、124.295、57.954、59.262 ms；前后只读正例 2/2，扰动输入均恢复。九项产品回放另记。

### R-086-03：九项候选回放与复审移交（第 19 轮）

17:06:00 +08:00 启动前两次占用检查均通过（未找到共享租约；不声明全程独占）。在权属候选运行 `run-repair03-cases.ps1 -Batch repair03 -Stage work`，每个选择器分别执行 `node scripts/test-layout.mjs <ID>`，发现未单列，准备构建 0；9/9 通过、失败/跳过 0，所有内外墙钟（含清理）≤10,000 ms，外层最长 5,185.971 ms，串行整批 36,727.249 ms，退出 0。新 checker、凭证、锁、parser 戳、9 个 dist JS、Auto/Typst/Python 的散列前后均一致，候选 clean。`repair03-run.log` SHA-256 `ff4ba278d84dcf7a0603bf0d6b6f968beea2e03381a9fdbaf65c46f3b985d3ed`。分项证据 `repair03-<ID>.log`：

| ID | setup / case / cleanup (ms) | 内部 / 外层 (ms) | oracle 摘要 |
| --- | ---: | ---: | --- |
| AC-01 | 92.684 / 4849.647 / 3.701 | 4946.035 / 4966.233 | 受检回调；110/210 pt、实际页 2/3 |
| AC-02 | 111.301 / 3077.912 / 2.549 | 3191.768 / 3217.207 | 实测 75/34/136 pt，对照 PDF 字形边界 |
| AC-03 | 96.521 / 4411.014 / 3.206 | 4510.748 / 4537.498 | 标题页 [2,3]，编号 [1,2]，四页页脚 |
| AC-04 | 93.214 / 4960.037 / 0.921 | 5054.176 / 5080.525 | 重排 [3,2]/[2,1]，rev3 重放稳定 |
| AC-05 | 89.968 / 5068.634 / 2.597 | 5161.204 / 5185.971 | 普通调用/类型错误/可变捕获范围 [190,209)/[124,139)/[102,113) |
| AC-06 | 123.705 / 2338.728 / 1.521 | 2463.958 / 2488.928 | 原生页计数振荡 [1,4,2,4,2]、无新发布 PDF；超预算 [81,90) |
| AC-06-timeout | 111.131 / 4904.844 / 0.918 | 5016.898 / 5040.995 | rev2 1600 ms 超时、回收 PID 27764、保留 rev1、恢复 rev3（PID 43996） |
| AC-07 | 99.642 / 3066.124 / 1.654 | 3167.425 / 3195.462 | 084 paper 布局五页；同 revision PDF/manifest 精确导出 |
| AC-07-legacy | 110.441 / 2852.174 / 1.052 | 2963.670 / 2990.585 | 无布局六页、旧原点、同 revision PDF/manifest 精确导出 |

九份分项日志 SHA-256（按上表顺序）：`d0b6745c30d203db0842318b694967e09b2941596f9be1519ebec83a5522d1a7`、`f0c5a62d501e20f23099949bbe7e1dcb59e0f9e736053461c659027d00feee0c`、`45a299560a93a75ceef8cdeee8082d6ed33820e38f130f2cedf60fd08e159e48`、`0bc92d30e97e81382fc3a4700e5f56710885312d82c6ee5d8eac2509cf1ad54b`、`b487474fe1a1e3a40a2e369b98c7f5486179250731752719c1898908850b315c`、`3d14b65d70410b89199d68074855781cf46f7a870b2d6a687e4360200de0f368`、`e1d000a6c484d1294c5e363181292cdca3a774fc599609e4cb32ecce8683e9c1`、`f3de7ba90cbe9aa58528ad11a8a2cfbbf2863f4e74e119ccce22d96b53464d93`、`03a3269ee237da0576572573984c54027c548fb7709e3ec3b980ad1c12a315e4`。

兼容 V-01/V-03/V-06/V-09/V-11/V-12 沿用 §7 `frozen01` 对同一产品运行路径的独立 6/6 证据，不声称在此轮重跑或运行其余七项。`git diff --name-only 03d10b95..83ce16f` 只改变布局验收入口、显式 checker 准备及凭证、布局样例说明和规范；旧预览套件 blob `9661fa4ea55d73a9d6a0466bcf9599ead34ca3ba`、engine 树 `8663c36196bfc0dd8eb64411176919231a6a806b` 均未变。该套件不调用本次变化的 checker/布局测试入口；发布与旧预览的产品实现未变，且再次核对 `frozen01-run.log` 指纹一致和当下 parser/外部工具散列。Windows 行为证据不外推到 POSIX 回收或未选用例。

- stage: work | plan_id: PLAN-086 | plan_revision: r2 | outcome: pass | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | code_commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | tree: `941f7acdb7c1b0057c544c0914b896b6c46ac170` | task_ids: T-00–T-05 (6/7) | evidence: §9 第 19 轮 v2 真实准备、正/反例 2/2+8/8、布局 9/9、§7 旧路径兼容 6/6 的有限复用 | spec_inputs: `docs/specs/publishing.md` 基线 blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc` → 候选 `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711` | pending: T-06 独立终审、经审候选快进、落地行为和 canonical Spec 核验、归档清理 | next: review（实施冻结，不并发写入候选）。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | round: 19 | from: work | to: review | status: execution_done | outcome: pass | worktree: `D:/autostack/.wt/down-086/auto-down` | commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | next: review

### R-086-03 关闭：r2 独立终审

- stage: review | review_scope: final | reviewer_identity/limitations: `review086` 独立只读复审，2026-12-02 17:08:45–17:10:17.316 +08:00，约 92 s（静态/收据核验，未运行产品或 Cargo，未写入 Plan/工作树） | plan_id: PLAN-086 | plan_revision: r2 | outcome: pass | worktree_path: `D:/autostack/.wt/down-086/auto-down` | branch: `plan-086-dev` | reviewed_commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | tree: `941f7acdb7c1b0057c544c0914b896b6c46ac170` | base_commit: `ae969d001e7bdab4271017f98d3b621da9c53561` | dependency_revisions: 冻结 AutoLang `1646b74029d412955bf0bbba3f79962ff46b05c8`；Windows x86-64、Node 25.2.1、Cargo/rustc 1.98.0；`repair03-run.log` 的 16 个工件散列 | spec_inputs: canonical [出版规范](../../specs/publishing.md) `63055a5be66a7a592cc2dfc029f8059e6ffefbcc` → `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`，符合 §3 | acceptance_results: AC-01–07 与 timeout/legacy 9/9（内部最大 5,161.204 ms，外部最大 5,185.971 ms），准备门禁 8 负例 + 2 正控，旧兼容 6/6 有限复用 | findings: R-086-01/02 保持关闭，R-086-03 关闭，无未关闭实施发现 | pending_closeout_gates: 精确快进、显式主检出 parser 准备、AC-01/03/07-legacy、canonical Spec 核验、归档及 owned cleanup | next: merge。
- 独立重算冻结快照 658 文件与 Git blob 一致，检查新 `.d`：七包 168 个唯一输入，其中包外嵌入 35、未覆盖 0；真实 v2 凭证与回放 16 个工件散列相符。正确戳但缺 parser 入口/静态依赖块由 worker 场景前 import 失败，静态核对，不计入 8/8。总览第 19 行为旧导航，不是相冲突的行为规则。没有通过 UI、POSIX 回收、原生 preview 振荡、超时后未缓存旧页栅格、已有 CLI 目标 PDF 或未选的旧回归。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | from: review | to: merge | status: reviewed | outcome: pass | commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | next: merge

### `PLAN-086:r2` 沉淀收据

- `prepared`：独立终审通过 `83ce16f8482dcfe04217067504b4b09dde9b4197`／树 `941f7acdb7c1b0057c544c0914b896b6c46ac170`；主检出 `master` 基线 `ae969d001e7bdab4271017f98d3b621da9c53561` 即 merge-base，无需改写候选历史。纯 Plan 状态记录留主检出；候选 clean、`git diff --check` 和 `wt-guard` 预检通过。唯一规范写入 [出版规范](../../specs/publishing.md)，预期 `63055a5be66a7a592cc2dfc029f8059e6ffefbcc` → `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`；`touched_goals: []`。尚未宣称落地回放、归档或清理通过。

- `ff_tip_verified`：2026-12-02 17:11:32.028 +08:00，`git merge --ff-only 83ce16f8482dcfe04217067504b4b09dde9b4197` 退出 0，实际由 `ae969d0` 快进到审核原提交、树一致，未改写、无 merge commit。仅 Plan 台账仍在主检出工作区。落地行为回放尚未完成，暂不记 `landed` 全门禁通过。
- `canonical_verified`：在实际主检出重读 [出版规范](../../specs/publishing.md) §§26–28，核对导语/§1/2/10/18/25 与 §3 影响清单；`git rev-parse HEAD:docs/specs/publishing.md` 和工作文件的 `git hash-object --path=…` 均为审核 blob `7eebec9e0e214c90b6dfbd520d8f4aa0672e8711`，规范根目录的增量仅此文件，`git diff --check` 通过。未写派生索引或旧账本。
- 17:11:36.190 +08:00 主检出准备门禁退出 42：AutoTodo `verify_basic.py --ui-only --profile vm` PID 67068/PPID 64952（17:07:37），子进程 54776；AutoLang `cargo nextest run -p auto-lang-ace-host --test p1182_shell_language` PID 50792/PPID 65716（17:10:15），其 Cargo/no-run 子链仍活动。未启动本计划构建或用例；占用等待与验收计时分开。
- 占用短轮复查（均退出 42、未启动计划构建）：17:12:21 主 VM PID 67068/子 PID 55456；17:13:08 同 VM 及 `lang-984` AV 探针 PID 65204；17:13:58 和 17:14:45 为 `lang-984` `cargo nextest run -p ash --test ace_script --test examples_parity` PID 34300/PPID 17364（17:13:25），后者已到测试/主程序链接（PID 49852、58132）；17:15:51 是 AutoTodo 重跑 PID 65596/PPID 56216（17:15:04）与 AutoShell 同组选例的运行阶段 PID 50676；17:16:28 仅前者；17:17:18 扩至 AutoShell `--test examples_av --test ace_script --test examples_parity` PID 48536/PPID 3088（17:17:13）和 AutoTodo `create` 子进程 33912。未打断他仓进程。
- 17:18:11 占用仍为 VM 65596/33912；17:18:19.242 门禁空闲、无已知共享租约，距首次拒绝 403.052 s。显式运行 `pnpm --filter @autodown/engine build`，墙钟 13,218.597 ms、退出 0；Vite 部分 5.48 s，parser purity 3 个可达模块、no-Tiptap、生成桥和 freshness 检查及真实 `loadEngineParser()` import 通过。`unplugin:dts` 打印 Vue 模块 TS2307，未声称声明产物无错。engine 树 `8663c36196bfc0dd8eb64411176919231a6a806b`、内容戳 `0da7913b16bbc5bc36e88dd4f605f391d1c37a4badf36c7dc025365cf8cd00aa`；parser SHA-256 `000eb311794f1178afb4183f8d136334da2c6967197d9c806cb148c6e7a0e316`，可达的 book-reading/serializer SHA-256 `4683a99a0fada3819dea1e5218d52f897d5269478e9d2ba938f49a05fcadee73` / `c661bace69a3e621a92a85003f5d49e7a3fdaea83aa5cf6814f7cca29afbc724`，与已验候选一致。准备日志 `repair03-landed-parser-prep.log` SHA-256 `c5cbca63a9207f82d95fa8db645737e5d3bd3faf30093c965e67a1f7d1aae4f2`；独立准备不计入用例预算。
- 17:18:40.500 落地三项回放的启动门禁退出 42，AutoTodo 又起 VM PID 60740/PPID 42620（17:18:21）；AutoLang `p1182_shell_language` 在编译 PID 46260/PPID 47780（17:18:28，rustc 子链）。此次未运行三项场景。17:20:02 复查仍有 VM 60740 与 AutoShell `examples_av`、`ace_script` 编译/链接 PID 44436（PPID 18384，17:19:35）；17:21:00 仅 VM 及 `workbench` 子进程 20412；17:22:02 仅 VM 60740，回放继续等待。
- `landed`：17:23:03 复查仍仅 VM 60740；17:23:34.939 +08:00 通过两次进程门禁，无已知共享租约。距首次落地回放拒绝 294.439 s（单列，不计入测试）。在 `master` 的精确审核提交和树上运行 `run-repair03-cases.ps1 -Batch repair03-landed -Stage landed`，调用 `node scripts/test-layout.mjs <selector>`，3/3、无跳过、退出 0；合计墙钟 12,661.122 ms（逐项顺序运行及记录），前后 16 个工具工件身份一致，复用 v2 checker、无重编。规范 HEAD/工作文件又核对一致。没有重跑其余六项布局用例或旧兼容选择集。

| 落地选择器 | 退出 | 准备 / 用例 / 清理（ms） | 内部总计 / 外部墙钟（ms） | 实际断言与逐项日志 SHA-256 |
| --- | ---: | ---: | ---: | --- |
| AC-01 | 0 | 177.562 / 4750.816 / 4.430 | 4932.812 / 4967.131 | `110/210 pt` → 页 `2/3`，四页栅格；`cc5c8530a008e056178fc93c30604018db9ebfe69e03c2a55c2e36b29c4842c2` |
| AC-03 | 0 | 98.367 / 4448.001 / 2.473 | 4548.846 / 4580.842 | 两处稳定返回标题页 `[2,3]`、发布序号 `[1,2]`，页脚 `1 OF 4`…`4 OF 4`；`e39559aadff4c06308b3e8055a3af849d3437b5bf86b3a9f29635df35a8073e3` |
| AC-07-legacy | 0 | 97.540 / 2953.056 / 1.504 | 3052.105 / 3076.956 | 无布局 revision 1 六页，精确版本导出；`4af272be9905b5941eb58a58183473e139cd5655cea43377b2959b522ed93fe7` |

- `repair03-landed-run.log` SHA-256 `a140c8d8a2e5ba5062afa8d9b752279858832ff476a6a5fbbd3e2352318aaa53`。AC-07-legacy PDF/manifest SHA-256 `96f9143c833fc1bdb1990b40f4bbc80a8ffd61b825ac51598090be92b91369a5` / `8ea711a4db1c4430eb8b7d5d29d4e9d7be647fb476c3057946e91ea2cec5fe91`；各项均包含临时用例清理且低于 10 s，全批不是单项时限。
- 暂存登记新建 `auto-down/PLAN-086` 的已核权属条目，仅 `D:/autostack/plan-artifacts/plan-086/auto-down`；同号 `auto-os/PLAN-086` 为另一个 owner 的独立 hold，记录及目录必须保留。

- `archived`：在实际 `master` 使用 `git mv`，frontmatter `status: archived`、`completion_kind: delivered`；T-00…06 为 7/7，14 个归档内文件链接已解析，计划索引与路线图两处入口指向本归档，canonical blob 原样，暂存与工作区 diff check 通过（退出 0，323.919 ms，只有 CRLF 转换提示）。提交文档收尾后，再清理专属工作树、分支和工件；此检查点不声称清理已完成。

- `cleaned`：在干净 `master` 的归档提交 `c77fe87e1a8fb6cb65c7ba5d980cc08c464fb41e` 上核对候选仍为已落地的 `83ce16f…`、工作树 clean 且无未合入提交。立即运行 `wt-guard.ps1`（无 reparse point），非强制 `git worktree remove`、`git branch -d plan-086-dev`，仅移除空的 `down-086` 组；退出 0，8,051.492 ms，17:25:24.793 +08:00。登记和磁盘上的该工作树、组及分支均已消失；未触及其他工作树。
- 已折叠证据后，重新解析绝对路径并通过 `wt-guard`，仅将 `D:/autostack/plan-artifacts/plan-086/auto-down`（8,438 文件、3,594,795,726 B）送入 Windows 回收站，退出 0，1,149.402 ms，17:25:46.876 +08:00。原路径不存在，无本 Plan 工件 hold；同号 `auto-os` 子目录和 hold 原样保留。`artifact-retention/v2` 回读本条目 `deleted-at-merge`，唯一 records/merge_closeouts 收据绑定归档提交及清理前归档 SHA-256 `1cebd816ef844d339acff07a4b8f4a29f7e14026a3188970b0fca36985c4645d`。
- 发布面检查：审核增量只涉及出版原型及其规范，未修改生产应用或发布包；用于回放的主检出 parser 已核对 freshness，不是发布产物。无 release/package 构建、部署、服务重启、推送或全量批回归。
- stage: goal | plan_id: PLAN-086 | plan_revision: r2 | from: merge | to: done | status: archived | outcome: pass | commit: `83ce16f8482dcfe04217067504b4b09dde9b4197` | archive_commit: `c77fe87e1a8fb6cb65c7ba5d980cc08c464fb41e` | next: done

## 10. 阻断与恢复

2026-12-02 16:34:20 +08:00：共享 AutoLang 检出在途，`ace-core` 有未合并输入且 checker 准备凭证拒绝；详见 §9 第 12 轮。16:39:04 +08:00，未合并状态解除，但实际输入已变化。复查发现准备凭证未包含包外编译输入，不能用原候选重新签发通过结论；按 §9 第 13 轮转入限定修复。未经版本绑定终审 pass 不得快进、归档或清理。
