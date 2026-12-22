---
plan_id: PLAN-089
status: archived
feature_name: inline-palette
author: [codex]
created_at: 2026-12-13
updated_at: 2026-12-23
plan_revision: 1
current_step: 2
total_steps: 2
depends_on: []
affects: [auto-down, auto-ui, auto-pub]
supersedes_spec_components: [docs/specs/publishing.md]
new_spec_components: []
touched_goals: []
---

# PLAN-089 · 行内文字与背景调色板

## 0. 变更摘要

为 AutoPub 009 提供可重读、可编辑、可出版的共享行内颜色。

## 1. 目标

同一份 .ad 的字色、底色独立设置和清除，嵌套强调、链接及未改内容保真。代码语法和私人批注保持独立。

## 2. 架构方案

沿用 InlineSpan.attrs。AutoDown 引擎负责行内语法、序列化和调色板，出版宿主按本次解析的具体段落传递样式。AutoUI 与 AutoPub 在消费端使用同一组属性，禁止按同名文字猜测着色位置。

## 3. 技术栈

Auto 源码，TypeScript、Rust 引擎，Node、ACE、Typst。下文 engine 为 autodown/packages/engine，publishing 为 autodown/prototypes/publishing。

## 4. 需求分析与背景调查

用户要求依次实施 AutoPub 008–012。[009 §10](../../../../auto-pub/docs/plans/009-color-and-block-tools.md) 要求先在上游立项。依据[设计 10](../../designs/10-autodown-publishing.md)的文本继承和输出模式，以及[出版规范](../../specs/publishing.md)。基线 84f67df。engine/auto/parser/block_model.at 的 Mark 与 InlineSpan 支持链接等属性。markdown_parser.at 和 serializer.at 没有调色板。publishing/host/doc-parse.mjs 平铺部分行内样式，emit-typst.mjs 接受结构化段。088 正在调查长稿性能，本计划不改变其测试。授权限于 009 的共享依赖、定向回归与本地交付。

## 5. 详细设计

- 新增显式限定样式 `==内容=={fg=red bg=yellow}`，可单独省略一个属性，两者均无时剥除外层。字色 red、blue、green，底色 yellow、pink、blue，均为封闭词表。仅识别完整且有效的限定符。没有限定符的等号、未知色和代码字面量不当作颜色。属性名为 fg、bg。保持链接地址、原有标记和多字节文本。命令必须能拒绝不可逆的范围。
- 先核对同源生成与读回。原生编辑器、模板无需解析拼出的 CSS。出版按同一内容和段落身份传递样式，内容不符或容器暂不支持时记录明确诊断。模板支持彩色和显式黑白映射。禁止将任意输入当作 Typst 或 CSS 执行。

### 规范增量

SD-01 对应 docs/specs/publishing.md 的行内语义，原有普通文字扩展为可选的前景与背景，写清支持范围、退化及标记语法，对应 AC-01、AC-02。设计 10 和路线 06 仅记实际交付范围，保留其他工单。

## 6. 测试设计

- V-01 在 engine 中用明确的 debug Auto 工具先生成并准备 TS、Rust 产物，执行 `cargo test --no-run --manifest-path rust/Cargo.toml --test inline_palette` 后单独运行测试程序，Node 单独执行 `node --test scripts/inline-palette.test.mjs`。覆盖中文、emoji、两种同字、加粗、链接、三色、单独清除、未知色、等号和代码。核对解析、再序列化、再读回的标记与地址。
- V-02 在 publishing 下用 `node --test scripts/inline-palette.test.mjs` 复核宿主到 Typst 的文字和封闭色表、重复段、缺失及黑白策略。PDF 成品与源文件由 AutoPub 009 V-03 复验，HTML 由 010 消费。以上尚未执行，新增测试分别计时且不在测试体编译。

## 7. 验收标准

- AC-01（work）两种引擎的 V-01 一致，不丢失未知内容和链接。
- AC-02（review）V-02 标记随实际内容传递，无误配，未支持样式有诊断，普通稿的出版不变。

## 8. 执行步骤

- [x] T-01（work，AC-01）在 engine 实现解析与回写，测试两端行为，为 AutoPub 009 提供第一份样稿证据。
- [x] T-02（work，依赖 T-01，AC-02）在 publishing 传递样式，完成测试与规范增量，复核 AutoPub 实际接入。

## 9. 复审记录

2026-12-13 · stage: new · PLAN-089 r1 · outcome: pass · next: work，配套 AutoPub 009。未交付前不开放消费端写入。

2026-12-13 · stage: work · T-01、AC-01。工作树 C:/Users/zhaop/.codex/worktrees/pub-009/auto-down，codex/pub-009-inline-palette，84f67df → 3b4579653f2901890b40e82f693ac8617e2ceeb2。

- 原始 .at 对照。006 的 debug e7f219c-dirty 无法转译原始 markdown_parser、serializer，四次共 1.5487248 秒。PATH 版仅能转 TS。采用 D:/autostack/.wt/pub-005-legacy/auto-man/target/debug/auto.exe，版本 dc6edc4，SHA256 E5B66B86500C706C605B890563876A8625E3DBEAC2C2F3108227C0A4B6CD0CFA。首次 markdown_parser Rust 对照 19.6229182 秒。基线和新 .at 各在独立目录按 block_model、serializer、markdown_parser 逐个执行 auto trans --path 文件.at ts／rust，Rust 再 rustfmt --edition 2021。用相同编译器前后输出的差量生成，避免将旧版切片和其他语法迁移带入仓库。对差量用原始片段和两侧唯一上下文精确匹配，TS 发布源沿用 gen.mjs 的 import 提升和 charCodeAt，去新增行末空格。生成配置及对照临时保存在 plan-009/autopub。
- 两轮生成分别 25.9829473 和 16.8126732 秒。修复保留字 spec。首次 cargo check 1.0317849 秒报 prop 借用和 lattrs 重用错误，改 Auto 源码后重生成 12.192206 秒，check 1.0566644 秒通过。TS esbuild 打包 0.2778185、0.0718926 秒，tsc --noEmit --skipLibCheck --target es2022 --module ESNext --moduleResolution Bundler src/parser/index.ts 1.2084237 秒通过。
- V-01 Rust test 准备 1.2212024 秒，2/2。literal_unknown_and_code_are_not_palette_commands 0.1010319 秒，palette_roundtrip_preserves_marks_links_and_independent_channels 0.2059699 秒。Node 指定 AUTODOWN_PARSER 为预构建 parser.mjs，inline-palette.test.mjs 2/2 共 0.3069961 秒，含启停清理，发现和清理未分计。两例正文时间分别为 0.0036196、0.0002787 秒，整组亦小于 10 秒。原文及未知色保护，三个前景和背景组合、同字、加粗、链接、emoji、分别清除与两次读回一致。

2026-12-13 · stage: work · execution_done · T-02 完成，AC-02 转 review。AutoDown 7e831c265ae3a7e688079d8278e2154501a33488。公布 parser.ts 出口，公开入口开发包 esbuild 0.1767725 秒，重跑两例通过，0.1887557 秒。V-02 的 node --test scripts/inline-palette.test.mjs 2/2 通过，墙钟 0.3034617 秒，含启动退出与清理，发现与清理未分计。限定同名段落字色 doc-wire 0.0063804 秒，空格、黑白策略和拒绝未知令牌 0.0006851 秒。整组低于 10 秒。

使用 AutoPub 009 的 tests/fixtures/color.ad 和出版会话实测。首次彩色导出 16.319902 秒失败，IR 拒绝色样间独立全角空格。仅在有颜色边界时允许非空的间隔字符。修正后彩色双栏 8.3159241 秒、黑白单栏 6.4179693 秒，均两页，PDFium 3 倍渲染及文本核对 0.317788 秒，实测记录归 AutoPub 009。原模板对普通强调与外链发出平铺诊断，黑白另有模式说明。SD-01 写入 docs/specs/publishing.md §29。主仓设计和路线已有其他未提交修改，交付时只补与本次有关的进度。

2026-12-13 · stage: review · PLAN-089 r1 · final pass。AC-01、02 和 SD-01，7e831c2，文档提交 8779427。复跑同名段落与公开出口，[正式复审](../../reviews/089-inline-palette.md)。next: merge，在 AutoPub 008 之后、009 之前。

2026-12-23 · stage: merge · PLAN-089 r1 · outcome: pass。先重基到含 PLAN-090 的 `master` `7f785b4`：原 `3b45796 → e8cf7ee`（range-diff `=`），`7e831c2 → 5189b3d`（仅冲突适配：`jseg` 的 `fg`/`bg` 改用 090 的 `parts.push` 平衡拼接，`docs/specs/publishing.md` 同时保留 §29 与 PLAN-090 章节），评审文档 `8779427 → 4ed4784`（`=`）。AutoPub 010 上游提交叠于其上（`01bff45`、`02f2a02`），AutoDown `master` 在主检出以 `git merge --ff-only` 从 `7f785b4` 快进到 `02f2a02aa832521cec6e077eadc2ab21a47f4758`；主检出原有未提交设计/路线 WIP 前后逐字节未变。AutoUI 009 调色板绘制 `88835fda` 重基到 `bf82ca836` 后为 `b16a0d81875afb8af166c92b46c865911fc5ec7a`（range-diff `=`）并已 `--ff-only` 合入 AutoUI `master`。

合并后集成复核（均 dev/日常或既有显式脚本，非新增长单测）：主检出 esbuild 0.28.1 重打 `dist/parser.js`（0.432s 含进程起止）；engine `node --test scripts/inline-palette.test.mjs` 2/2（套件 0.107s，进程墙钟 0.217s）；publishing `node --test scripts/inline-palette.test.mjs` 2/2（套件 0.117s，进程墙钟 0.254s）；`autodown-core` 预编译 `inline_palette` 测试二进制 2/2（测试内 0.01s，墙钟约 0.65s）；AutoUI 主检出预编译 `auto_ui_runtime` 核心测试模块 `ui::autodown_editor::core::tests` 128/128 通过（逐案独立进程 `--exact`，总运行 77.509s，发现 0.079s，最大单案墙钟 0.783s <10s）。交付报告：[../../reports/089-inline-palette.md](../../reports/089-inline-palette.md)。

## 10. 待澄清事项

以 T-01 实测确定生成器的可用版本。若上游工具不能生成两端一致的实现，保留原稿及失败证据，不能手改生成文件绕过。
