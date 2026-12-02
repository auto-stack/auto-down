---
plan_id: PLAN-085
status: archived
completion_kind: delivered
feature_name: live-pagination-preview-source-map
author: [codex]
created_at: 2026-11-14
updated_at: 2026-12-02
plan_revision: 2
current_step: 7
total_steps: 7
depends_on: [PLAN-082, PLAN-083]
supersedes_spec_components: [docs/specs/publishing.md §1/§2/§4/§10/§16（预览范围、入口与样式检查）]
new_spec_components: [docs/specs/publishing.md §22–§25]
touched_goals: []
affects: [auto-down]
---

# [PLAN-085] 实时分页预览、版本隔离与来源定位

> 依据：[Design 10](../../designs/10-autodown-publishing.md) §12–13、§14 的 P2。硬前置已满足，见 [082](082-auto-template-typst-prototype.md) 和 [083](083-document-style-render-rules.md)。会话与定位可先用 083 样例开发，[084](084-publication-templates-semantics.md) 用于扩展样例联验。本计划已交付。

## 0. 变更摘要

把一次性输出原型变为可实际修改正文/模板的分页预览：持久会话、revision 隔离、诊断、最近成功结果、导出一致和块级双向定位。

## 1. 目标与边界

- 修改正文、模板、参数能够刷新页面；旧任务不得覆盖新 revision。
- 语法或排版失败显示当前诊断，并保留可识别版本的上次成功页面。
- 同一次请求的预览与导出共享字体、资源、配置和出版 revision。
- 从预览定位到正文/模板来源，从源块定位到对应页面 occurrence。
- 采用独立原型壳，不改旧 jade-garden，不把分页图像称为完整页面内编辑器。
- 首期块级定位与语义/文本辅助层；字符级编辑、IME、跨页光标和完整辅助阅读另行扩展。

## 2. 架构方案

文档/参数编辑入口 → revision 调度 → Auto 求值 → 持久排版会话 → 页面资源/诊断 → 预览壳。Rust World 或现有预览部件在 T-00 比较后选定；依赖版本和许可证记录在案。

Typst 负责排版会话。预览壳先在 Windows 用 **ACE AV + 新版 AutoUI/AGE + Iced** 验证真实消费。按公开接口实测打开文件、编辑正文或参数、滚动或翻页、缩放后点击定位、关闭后释放会话。窗口、滚动、图像与事件能力按实际用到的部分核对。参见 [AutoUI 控件投影](../../../../auto-ui/docs/specs/runtime/ace-package-widgets.md) 与 [AutoUI 计划入口](../../../../auto-ui/docs/plans/README.md)。

以直接窗口验证首个原生路径。RQ 和新版 A2R GUI 按实际需求独立核验，不作为首个窗口或后台会话的前置。若页面显示、点击、输入或更新存在具体缺口，只替换受影响的接入层，必要时用现有 AutoUI 或 Web 壳运行同一页面数据、revision 与定位协议，记录负责方和复验条件。模板执行复用 084 §2.1 的结果。并行开发时可先用 083 已交入口提供真实 Typst 页面。

## 3. 详细设计

1. 请求分配单调 revision，结果附上实际 revision/资源清单哈希；成功、带警告、失败与正在运行分开。
2. debounce/合并输入，允许取消时取消；无法取消时在提交结果时丢弃旧版本。
3. 分开记录解析、Auto 求值、字体/资源、排版、页面呈现的缓存依赖；模板或字体更新使相应缓存失效。
4. 只更新变化页，优先可见页；局部修改可能重排后续页面，不承诺只计算一个块。普通缩放不重新求值文档，真实 flow 宽度变化单独处理。
5. 映射正文 Node/范围 → 模板调用/occurrence → Typst 源范围 → 页面坐标。合成节点返回真实模板来源。位置绑定文档修订，明确原文 UTF-8、编辑端 UTF-16 与页面坐标的转换。可按需复用 [1058 增量编辑原型](../../../../auto-lang/docs/specs/auto-syntax/autodown-mixed-editing.md) 的源范围与版本机制，Typst 页面映射仍由本计划验收。
6. SVG 字形轮廓不能单独承担文本选择/复制；选择查看方案时明确文本/语义映射能力，不能把网页中能显示误认为全部交互已具备。
7. 样式检查接口从 083 接入，参数面板只展示适合交互的 schema 字段。编辑仍经语义事务，不直接改输出字形。

## 4. 测试与验收标准

| 编号 | 场景 | 成功条件 |
| --- | --- | --- |
| AC-01 | 编辑正文、模板、参数 | 三类操作都能改变对应预览，无需手工重启每个请求 |
| AC-02 | 快速修改与逆序完成 | 旧任务晚结束也不能覆盖新结果；可重复的调度反例 |
| AC-03 | 语法错/排版错后修复 | 当前诊断可见，旧页面版本标注清楚，修复后正常更新 |
| AC-04 | 块级双向定位 | 正文/模板来源与页面 occurrence 正确；多次出现可区分 |
| AC-05 | 预览与导出 | 同 revision、字体、页数及关键几何一致；失败不能冒充新导出 |
| AC-06 | 资源/缓存变化 | 改字体、图片、模板会失效；缩放与真实布局输入区分 |
| AC-07 | 可用性与计时 | 一次真实编辑往返和人工观察；冷/热各阶段耗时有条件记录 |
| AC-08 | 新版预览接入 | 实跑滚动、缩放后定位、更新与关闭重开，记录工具和呈现路径。采用旧版时单列新版缺口与复验条件 |

单元验证集中在真正存在风险的 revision 竞争、缓存失效和映射歧义；集成验证必须连接真实 Auto 与 Typst。热更新小于 1 秒作为初始观察目标，先报告实测分布与文档规模，不伪造性能保证。

## 5. 规范沉淀

更新 `docs/specs/publishing.md` 的会话、revision、诊断、来源映射和预览/导出合同。记录显示层实际支持的文本选择、辅助阅读和定位范围；未实现项保留明确差额。

## 6. 任务清单

- [x] T-00：核对 Typst 会话、字体与许可，按 §2 探测新版 AV/AGE 的页面显示、滚动、输入及点击接口。 证据：Typst World 同进程两次编译，PDF 文本更新并查得 1/2 页真实 pt 坐标。选用 typst-py 0.15.2（Apache-2.0）、pypdfium2 5.15.2（BSD-3-Clause/Apache-2.0 及 PDFium 随附许可）、Pillow 12.3.0（MIT-CMU）。新版原生探针见 §7。
- [x] T-01：实现请求 revision、状态、旧结果隔离与错误恢复。 证据：`RevisionQueue` 150ms 量级合并、Auto 取消信号、结果提交代际检查。V-01 强制新任务先完成，随后旧成功和旧错误到达，当前结果保持不变。V-06/V-09 验证错误保留与版本导出门。
- [x] T-02：实现持久会话、资源依赖与页面更新缓存。 证据：每会话一个持久 Typst World 与 PDFium 句柄。V-03 检查当前 PDF 字节与页面输入一致，V-07/V-08 验证资源和字体失效。按可见页光栅化，ETag 复用相同页面字节。
- [x] T-03：实现正文/模板/参数编辑到分页预览的原型壳，按实测选择新版接入或局部回退。 证据：由回环 Web 壳实现正文、模板源码及版式字段编辑，缩放与上下页，诊断、样式查看、PDF 提取文本与导出。浏览器真实往返和新版原生坐标边界见 §7。
- [x] T-04：实现块级来源映射与双向定位，标识合成节点。 证据：现有解析器块扫描映射 CRLF/UTF-8/UTF-16，Typst 标签/元数据记录真实页坐标。V-02/V-04/V-10 覆盖表 IAL、模板合成及重复出现。修复复用的图和公式的标签冲突，标签按 occurrence 编码。
- [x] T-05：验证真实编辑、竞争、资源更新、预览/导出一致与计时。证据：V-01–V-11、五模板矩阵、真实浏览器往返，见 §7。
- [x] T-06：复审并沉淀实际合同，核对 084/086 的后续集成点。依冻结实现和反例核对出版规范 §22–§25、现状表和入口，见 §9。

## 7. 验证记录

工作树 `D:/autostack/.wt/down-085/auto-down`，基线 `456c86a`，实现 `2f7ff10`。
Windows / Node v25.2.1 / Auto `0.1.0+plan-890-verified-r7-t19-116-gc879b3e`
（显式 `AUTO_ACE_CANDIDATE=0`），预览 typst-py 0.15.2，既有导出 CLI Typst 0.15.1（9dfd3a08）。
T-05 证据以本节验收结果为准。

- Windows 原生接入探针。AutoUI 源规格检查从 `6ae1b982` 到 `fee0f651`，AutoLang 基线 `3c0dd1f1bb`。
  使用已备 `auto-ui/target/debug/examples/ace_node_desktop_window.exe`（SHA-256 `e6d242f7d94a…`），
  在独立 scratch 运行 `--prep-only` 后用 `ACE_NODE_DESKTOP_PREPARED_RUSTC` 命中已准备的 ui980 provider。
  `--project <app.at> --instances 1 --hold-ms 7000 --min-frames 8 --script 14:pagetype:0:0:edited,27:clickmsg:0:Zoom,39:clickmsg:0:Locate,51:close,66:reopen`
  投影 `textarea`、`scroll` 与含真实 Typst raster 的 `imagesurface`，45 帧、Zoom/Locate 命名事件终态 Ok，
  会话 1 关闭后建立会话 2。直接输入脚本未观察到 Edit 事件。坐标反例将图像绑定改成
  `on_double_click: .Locate` 并声明 `Locate(float,float)`，35 帧的受检动作表中仅保留 Edit 和 Zoom。
  AutoUI `image_surface_input.rs` 的公开载荷只导出滚轮增量、拖动位移与阶段、双击零参数。受检 MouseArea 的鼠标移动可提供坐标，点击仍为独立的无位置激活动作。
  由 AutoUI AGE/Iced 负责复验图像局部点及帧代际投影。原生试验使用预览 PDF 中的实际光栅页。正式会话协议由 Web 壳消费。
  收据 `plan-artifacts/plan-085/auto-down/ace-preview-{positive,coordinate}.json`，SHA-256 `b3a31a98b4ee… / 3465fc686f30…`。
- 浏览器人工观察。Windows Chromium 1400×950，左侧正文/模板编辑器，右侧页像。
  论文第 2 页于 125% 点击 sec-intro，定位到正文「# 引言 Introduction ^sec-intro」，
  从选区定位回第 2 页，同次缩放前后保持版本 1。正文修改后页面文本可读到新标题。
  参数改成 A5 后 CSS 页面变窄。将办公模板前言改为「序章定位验证」后，第 2 页按钮选中
  `office_book.at` 第 68 行；故意写坏函数时显示版本 6 错误并保留页面版本 5，
  点击模板锚点显示版本 5 的只读来源，当前导出按钮禁用。修复后版本 7 下载 11 页、
  首页面框 419.52756 × 595.2756 pt（独立 `pypdf`），PDF SHA-256 `98ff82613045…`。
  可直接滚动、翻页、切换页面文本。关闭后页面清空，重开以磁盘正文建立版本 1。
  截图 `browser-located-final.png`、`browser-diagnostic-final.png` 摘要如上，SHA-256 `f9d1a77cef8c… / 7101a61e1dad…`。
  首次页面 3.701s，正文 2.733s、参数 2.954s、模板选择 2.664s、模板源码 2.746s、修复缓存 0.922s，含浏览器和轮询。
  按 §4 将小于 1 秒作为观察值，正文、参数及模板冷求值的交互往返仍高于此值。

| AC | 实际验收证据（工作阶段） |
| --- | --- |
| AC-01 | V-03/V-04/V-05 走真实 Auto+Typst，浏览器正文、模板/源码及纸张操作到版本 2–5。 |
| AC-02 | V-01 旧成功和旧错误均晚于当前提交，旧产物释放。V-09 HTTP 乱序请求拒绝。 |
| AC-03 | V-06 正文语法错误及 Typst 编译错误均保留上次成功的 PDF，浏览器另有模板语法错、只读来源和修复控制。 |
| AC-04 | V-02 CRLF/emoji/IAL 字节与 UTF-16 双切片，V-04 前言声明及实际页面，V-10 重复内容 occurrence，浏览器双向定位。 |
| AC-05 | V-03/V-09 当期字节哈希、资源清单哈希及旧版拒绝。浏览器下载 PDF 页数和独立几何核对。 |
| AC-06 | V-07 图片字节变化引发真实 PNG 变化，V-08 字体变化重建 World，V-04 模板失效，浏览器缩放维持版本而 A5 创建新版本。 |
| AC-07 | 浏览器人工观察及计时见上。五模板使用前置 `paper.ad` 同一份正文，计时见下。 |
| AC-08 | Windows 直接窗口和明确局部坐标缺口，浏览器实际滚动、缩放定位、编辑、关闭重开。V-09/V-11 校验工作进程和临时目录释放。 |

冻结实现 `2f7ff10`。`node --test --test-concurrency=1 scripts/test-preview.mjs` 退出 0，
11/11，跳过 0，21.299s（Node 只上报含准备与清理的用例时间，发现阶段未单列）。
V-01 合并/乱序 0.149s，V-02 CRLF/UTF-8/UTF-16 0.006s，V-03 正文更新和 PDF 2.875s，
V-04 合成来源 2.250s，V-05 参数几何 2.170s，V-06 两类错误及恢复 3.789s，
V-07 图片失效 1.682s，V-08 字体 World 失效 1.715s，V-09 HTTP 生命周期 2.107s，
V-10 occurrence 4.011s，V-11 运行中关闭 0.402s。依赖提前在 scratch 准备，
parser 源 stamp `88c5651c7bfb4095…`，Python wheels 定版，测试不构建依赖。

| paper.ad 模板 | 页 / 实际锚点 | 解析 / Auto / 资源 / 布局 / 首定位页光栅化（ms） | 请求流水线总时长 |
| --- | --- | --- | --- |
| 学术 | 4 / 47 | 13.59 / 7839.39 / 614.22 / 2513.60 / 331.74 | 11.120s |
| 办公 | 9 / 49 | 0.11 / 3796.79 / 829.45 / 347.20 / 47.17 | 4.992s |
| 出版 | 9 / 50 | 0.20 / 4975.97 / 516.18 / 393.50 / 54.13 | 5.897s |
| 报纸 | 2 / 40 | 0.13 / 6404.70 / 927.96 / 367.23 / 104.97 | 7.711s |
| 演示 | 6 / 11 | 0.09 / 2632.03 / 707.88 / 240.45 / 30.98 | 3.586s |
| 演示原样再提交 | 6 / 11 | 0.10 / 0.01 / 933.34 / 0.00 / 页像保留 | 0.936s |

矩阵独立于新增日常用例，排版与渲染测试时同机有 PLAN-1183 编译和测试。
五模板 PNG 与导出按同一资源清单，演示 841.8898 × 473.5630 pt。学术首请求排版
分解为字体 1142.12ms、编译 739.13ms、查询 0.91ms、PDF 检视 225.56ms。

### 规范增量

对 `docs/specs/publishing.md` 增 §22 会话与版本（AC-01–03）、§23 排版资源及页面缓存
（AC-05–07，含显式字体快照）、§24 双向来源、提取文本与坐标（AC-04）、§25 原生接入与后续交接（AC-08）。
§4 的预览占位改为已验证的块级能力及字符级边界。§24 记载预览请求专用的 IR `source_index`，记录适配后的输入块位置。

## 8. 风险与决策点

如果标准后端无法精确提供某类来源映射，先明确现有块级范围并保留真实诊断，不能凭布局位置猜造来源。普通 PDF 自动刷新可作为初期观察工具，但不能替代 revision 隔离与来源定位验收。

## 9. 复审记录

待实际实施后的复审；核对旧页面状态、失败导出和真实定位，而不只看界面能打开。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: work / plan_id: PLAN-085 / plan_revision: r2 / outcome: in_progress / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / base: `456c86a` / `/goal 完成计划085` 授权执行、复审、限定修复和合并。T-00 已开始。|

| 2026-12-02 | stage: work / plan_id: PLAN-085 / plan_revision: r2 / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / base_commit: 456c86a / code_commit: 2f7ff10 / task_ids: T-00–T-05 / evidence: §7 V-01–V-11 与完整样稿矩阵、浏览器编辑和导出往返 / dependency_revisions: §7 / blockers: 无 / next: final review，T-06 与已有出版回归待核。|
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 1 / from: work / to: review / status: execution_done / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: 2f7ff10 / next: review |

| 2026-12-02 | stage: review / review_scope: final / reviewer: 实现会话内，依冻结代码、真实 holdout 及既有独立 PDF 读数重建结论 / plan_id: PLAN-085 / plan_revision: r2 / outcome: needs_fix / worktree_path: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / reviewed_commit: `2f7ff10240f8209a22138c4557194080c9239a3e` / base: `456c86a` / spec SHA-256: `6f4700f8199b…` / acceptance_results: AC-04、AC-05、AC-06 有反例，其余沿用 §7 有效证据 / unified_gate: 未运行（PLAN-1183 的 cargo t auto-ape ace-ape ace-av ace-source 运行中，PID 65304；当前版本已有须修复项） / findings: F085-R1-01、F085-R1-02 / next: work |

- F085-R1-01（AC-05/06，T-02/05）。真实 `PreviewSession` 读 `--font-path` 中的 Arial 文件并计算 `edfbd22a3d08…`；在实际 `worker.send('layout')` 边界将同名文件替换成 Calibri。发布清单仍是 `edfbd22a3d08…`，命令传给 Typst Fonts 的路径已变成 `57e93ff14357…`（2.221s，反例退出 1）。关闭条件为编译器读取和资源清单都使用同一显式字体快照，下一版本重读已变化的字体。
- F085-R1-02（AC-04，T-04/05）。真实 lecture 输入中同一分镜含两图，行 5 `![one](figure.svg) First caption ^same`，行 7 `![two](figure.svg) Second caption ^same`。原始 `same / same#2` 定位行 5/7，复用 `same#3 / same#4` 都跳行 5，后者错误（1.824s，反例退出 1）。现有 Auto 模板按输入顺序复用前两图，但出版 IR 仅保留重复语义 ID，宿主按首个来源回退。关闭条件为源条目身份经真实适配、模板投影和复用传递，四个出现分别指向行 5/7/5/7，含相同正文文本也能区分。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 2 / from: review / to: work / status: executing / outcome: needs_fix / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: 2f7ff10 / next: work |

| 2026-12-02 | stage: work / plan_id: PLAN-085 / plan_revision: r2 / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / base: 456c86a / code_commit: `6df3a8b10eab4b10f39d7f5b7c8f59bddc068c36` / closure: F085-R1-01 显式字体输入先按实际字节写只读快照目录，V-08/V-12 检查失效及两次哈希匹配。F085-R1-02 源槽位经 DocBlock → PubBlock → project/copy → IR → makeMap，V-10/V-13 检查普通复用、重复且相同文本、丢弃的预分镜源。T-02/04/05 恢复完成 / next: final re-review，统一回归仍待空闲 |

修复期间运行 `node --test --test-concurrency=1 --test-name-pattern 'V-02|V-03|V-04|V-07|V-08|V-10|V-12|V-13' scripts/test-preview.mjs`，
8/8、跳过 0，12.918s。V-02 0.017s、V-03 2.898s、V-04 2.767s、V-07 1.335s、
V-08 1.413s、V-10 1.598s、V-12 1.451s、V-13 1.235s。前六为受影响控制，后两为本轮新增反例。
准备复用 §7 固定依赖，单例内含清理，发现未单列。旧发行回归新增 `PLAN082_VERIFY_SCRATCH` 只选择外部新建的报告目录。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 3 / from: work / to: review / status: execution_done / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: 6df3a8b / next: review |

| 2026-12-02 | stage: review / review_scope: final / reviewer: 实现会话内，依据冻结提交、实际反例命令和独立 PDF 读数重建验收；复审上下文独立性有限 / plan_id: PLAN-085 / plan_revision: r2 / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / reviewed_commit: `25b7db4d1b10910396b727f4de5e68e111b005ba` / base: 456c86a / dependency_revisions: §7，解析产物 `f4c32b97f30e…`，PowerShell/Node debug 调用无隐式依赖构建 / spec_inputs: `docs/specs/publishing.md` SHA-256 `ddfb983883491e8a9a5caea2b36cf142c3f803d9f4e563a53b422f556b7849db`；与修复提交相比仅现状范围/入口和规格段落一致性变化 / acceptance_results: AC-04–06 按 F085-R1-01/02 复验通过，§7 的 AC-01–03、AC-07/08 工作证据及真实窗口记录适用。保留预览编辑超过 1s 的实测和原生坐标边界 / findings: 两项关闭，无未处理的验收项 / pending_closeout_gates: 合并前冻结版 `node scripts/verify.mjs` 旧出版回归，合并后主检出预览 smoke、归档和清理 / next: merge |

复审执行 `node --test --test-concurrency=1 --test-name-pattern 'V-08|V-10|V-12|V-13' scripts/test-preview.mjs`，
4/4、跳过 0、17.196s。逐项（含准备与清理，发现未单列）为 V-08 1.844s、V-10 4.920s、
V-12 7.501s、V-13 2.539s。V-12 的实际后端路径在源字体替换后的两个版本分别读取正确快照，
V-13 验证相同内容、同名锚点、前置投影剔除的组合，没有按文本或原名单猜测位置。
本轮无新增用例。旧版统一回归等待后续进程资源，未混入本表执行时间。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 4 / from: review / to: merge / status: reviewed / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: 25b7db4 / next: merge |

| 2026-12-02 | stage: merge / PLAN-085:r2 / outcome: needs_fix / inputs: 25b7db4 与固定旧版 Typst CLI / regression: `node scripts/verify.mjs` 25/27，退出 1，241.950s（含 P-08 的阻塞诊断时间），资源等待 123.040s / findings: F085-M1-01、F085-M1-02 / next: work；尚未合并 |

- F085-M1-01（AC-04/07 的既有单次出版兼容，`verify.mjs AC-04b`）。原单次 CLI 的 block 负载仅排除 occurrence 元数据后须与 parser 结果逐项一致。复修版本给默认 IR 也添加 source_index，`block-0` 负载比较失败。只在预览请求启用来源索引，旧输出按原合同复验。
- F085-M1-02（AC-08 与 PLAN-084 的执行端边界，`verify.mjs P-08`）。经新 execFile 封装启动的 ACE sys 进程读取 piped stdin 到 EOF（`auto-man/crates/auto/src/ace_candidate.rs:414–420,527`），父进程保持 stdin 写端，PID 60424 无 CPU 进展。独立对照保留 stdin 800ms 仍无退出，调用 `stdin.end()` 后同一进程退出 1 并报告 `ace.sys/text/source.syntax`。只终止了已核对父子链的本计划进程，使汇总出具原始失败。结束无输入的 stdin 后回归默认与 ACE 两条路径。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 5 / from: merge / to: work / status: executing / outcome: needs_fix / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: 25b7db4 / next: work |

| 2026-12-02 | stage: work / PLAN-085:r2 / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / code_commit: `f800b9b9dddb184c6beb90daafdf09feb56cb713` / closure: F085-M1-01 仅预览请求携带来源索引，默认单次出版 IR 继续满足逐块等值；F085-M1-02 在 Auto 异步进程启动后立即结束空 stdin，ACE sys 返回具名诊断 / next: final re-review |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 6 / from: work / to: review / status: execution_done / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: f800b9b / next: review |
| 2026-12-02 | stage: review / scope: final / PLAN-085:r2 / reviewer: 实现会话内，独立构造 EOF 对照及逐块对比 / outcome: pass / reviewed_commit: `f800b9b9dddb184c6beb90daafdf09feb56cb713` / base: 456c86a / worktree: `D:/autostack/.wt/down-085/auto-down` / branch: `plan-085-dev` / dependencies: §7 与固定 Typst CLI / spec: SHA-256 `3151bf4c58831a411a27c8c0127d16b27561525ded86acb21d5f720082d68f24`，只预览需来源槽位 / evidence: `publish.mjs --source samples/escape.ad --template academic` 8 块逐项与解析器一致，4.723s；同入口 `--skip-pdf --auto-engine ace` 退出 1、具名 `ace.sys`，0.349s。受影响 V-04/V-10/V-13 3/3、跳过 0、合计 6.041s（2.902/1.650/1.380s），同版重复来源仍定位正确。无新增用例，准备复用 §7 固定依赖 / pending_closeout_gates: 冻结统一回归及主检出验证 / next: merge |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 7 / from: review / to: merge / status: reviewed / outcome: pass / worktree: `D:/autostack/.wt/down-085/auto-down` / commit: f800b9b / next: merge |

| 2026-12-02 | stage: merge / PLAN-085:r2 / checkpoint: prepared → landed → canonical_verified / outcome: pass pending archive cleanup / reviewed_and_delivery_commit: `f800b9b9dddb184c6beb90daafdf09feb56cb713` / default: master / worktree rebase: up to date / landing: `git merge --ff-only plan-085-dev` / canonical: `docs/specs/publishing.md` Git blob `63055a5be66a7a592cc2dfc029f8059e6ffefbcc`，主检出与工作树按 LF 归一的 SHA-256 均为 `505be3fa8aa9caf8cc5772e1f8fc86c79d4c06a3d884dd266f690e2d0dd3f654` / archive: 本文件；7/7，已交付，清理待执行 |

| 合并验证范围 | 实际结果与时间 |
| --- | --- |
| `node scripts/verify.mjs` | 27/27，失败 0，跳过 0，71.694s。AC-04b 比对 8 块；AC-06 parser/serializer 109 用例通过；P-08 ACE 保留具名诊断。固定 Auto、Typst CLI 0.15.1、Node 25.2.1，依赖准备独立完成。原始报告 SHA-256 `2f5a31603383…`。 |
| `node --test --test-concurrency=1 scripts/test-preview.mjs` | 13/13，失败 0，跳过 0，总墙钟 16.724s（Node 计时 16.672s）。逐项见下。 |
| 主检出预览 smoke | 从已落地的主检出源码独立打包 parser 至 scratch 并绑定到原预览入口，parser SHA-256 `f4c32b97f30e…`。报纸 2 页、40 个锚点，首图请求成功，导出 PDF 哈希 `d7ba42d9eb3e…` 与界面一致，资源清单 `ff187a5fa8d8…`，关闭后状态入口 404。HTTP 往返 2.538s，排版管线 2.377s。 |
| 资源等待 | 最终回归前 12.680s，检查同机活跃 test/build 及其子进程。第一次尝试的等待和失败时间见历史收据。发现与单项清理时间未另行上报。 |

最终冻结版本逐项计时（每项含其准备和清理，均低于 10s）：
V-01 合并、乱序 0.145s，V-02 原文范围 0.005s，V-03 正文及 PDF 1.995s，
V-04 模板编辑 2.080s，V-05 版式参数 2.025s，V-06 错误保留和修复 2.838s，
V-07 图片失效 1.172s，V-08 字体失效 1.247s，V-09 HTTP 交互 1.273s，
V-10 occurrence 1.371s，V-11 运行中关闭 0.142s，V-12 字体快照 1.192s，
V-13 来源槽位与投影 1.113s。本轮未增加新用例。

当前主检出既有 engine `dist/.dist-stamp` 构建于 2026-11-22，stamp `237505cb…`，
与此版 parser 源 stamp `88c5651c…` 不同。主检出 smoke 使用与源码绑定的临时解析器。
预览壳为独立本机原型，用户运行前按 README 准备 engine 与预览依赖。

| 日期 | 记录 |
| --- | --- |
| 2026-12-02 | stage: merge / PLAN-085:r2 / outcome: pass / prepared/landed/canonical_verified: `f800b9b`，快进；发布规范和主检出 smoke 证据见上 / archived: `335c04e`，status archived + completion_kind delivered，7/7，七个归档内链接和三个导航入口已核对 / cleaned: 再次 `wt-guard.ps1` clean，`git worktree remove` 和 `git branch -d` 完成，空组移除；AutoDown 的 `plan-085/auto-down` 7,849 文件、338,731,420 字节送入 Windows 回收站，登记 `auto-down/PLAN-085`，同号其他仓库 scope 保留 / landing: 主检出 2 页、40 锚点、同版本 PDF 哈希核对通过；既有 engine 构建 2026-11-22，重建要求见运行说明 / batch: 本仓无 auto-lang 批量门 |
| 2026-12-02 | stage: goal / plan_id: PLAN-085 / plan_revision: r2 / round: 8 / from: merge / to: done / status: archived / outcome: pass / worktree: removed / commit: f800b9b（交付）+ 335c04e（归档） / next: done |
