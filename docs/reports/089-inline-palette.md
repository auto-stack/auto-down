# PLAN-089 交付报告 · 行内文字与背景调色板

2026-12-23 · 状态：已交付（archived）。Plan r1（归档：[../plans/archived/089-inline-palette.md](../plans/archived/089-inline-palette.md)），正式复审：[../reviews/089-inline-palette.md](../reviews/089-inline-palette.md)，规范：`docs/specs/publishing.md` §29。上游 HTML 静态正文边界同时由 `docs/specs/publishing.md` §30 固化，供 AutoPub 010 消费。

## 交付范围与提交

- 共享语法：`==文字=={fg=red bg=yellow}`（属性可单独省略），封闭色表：前景 `red`/`green`/`blue`，背景 `yellow`/`pink`/`blue`。未知值、不完整限定符、普通等号与代码字面量保持原文。`InlineSpan.attrs` 在 Auto、TypeScript、Rust 三端统一承载 `fg`、`bg`，支持单 span 独立设置与清除。
- 出版链路：DOCWIRE 2 行内 text 尾部可选前景、背景两列（无颜色沿用原行），IR `text` 段按需带 `fg`/`bg` 并校验词表；Typst 仅使用固定色表与文本编码。`params.colorMode` 支持 `color`（默认）与 `mono`（字色改下划线、色块改 `#E5E5E5`，附 `I_INLINE_PALETTE_MONO`），模式进入缓存键且不改正文。不支持配色的容器给出 `W_INLINE_PALETTE_UNSUPPORTED`。
- AutoDown 提交：在含 PLAN-090 的 `master` `7f785b4` 之上，089 三提交重基为 `e8cf7ee`、`5189b3d`、`4ed4784`；010 静态网页上游两提交 `01bff45`（`autodown/prototypes/publishing/host/static-html.mjs`）与 `02f2a02`（§30 规范）叠于其上。`master` 经 `--ff-only` 从 `7f785b4` 快进到交付顶端 `02f2a02aa832521cec6e077eadc2ab21a47f4758`。冲突仅限 `ir.at` 的 `jseg` JSON 拼接与 `publishing.md` 追加位置，已按 090 的平衡拼接融合配色字段，并保留 090 全部输入与预算合同。
- 配套 AutoUI：009 调色板绘制提交 `f70c5c05` 重基后为 `88835fda`，本次再重基到含 008 选区修复的 `bf82ca836` 之上为 `b16a0d81875afb8af166c92b46c865911fc5ec7a`（`range-diff` 均为 `=`），已 `--ff-only` 合入 AutoUI `master`。AutoUI `core.rs` 未引入第二套颜色解析。
- AutoMan 工具：按 AutoMan `fab61ef855f339363f39808d5bd959fe76b11762` 与 AutoLang `master` `e8fbe95a9e78b7f9b661f975b921f305cfa050dc` 重建 dev `auto.exe`（隔离 `CARGO_TARGET_DIR`，不覆盖其他在途测试占用的 `target/debug/auto.exe`），SHA-256 `fadea01a717b2863773e6749d6b1c3258116e8708668f3223f2d97e5eb2478cb`，版本 `auto 0.1.0+v0.6-pre-1277-legacy-retire-80-gfab61ef-dirty`。

## 合并后验证与耗时

| 范围 | 命令 / 配置 | 结果与单例耗时 | 总耗时 / 说明 |
| --- | --- | --- | --- |
| parser dist 准备 | engine `esbuild src/parser.ts --bundle --format=esm --platform=node`（0.28.1） | 产出 117.3kb，git status 无新增变更（dist 已忽略） | esbuild 25ms，进程墙钟 0.432s |
| engine 调色板 Node | `node --test scripts/inline-palette.test.mjs`（dev） | 2/2 pass（套件内 4.11ms、0.34ms） | 套件 0.1066s，进程墙钟 0.217s；无新用例 |
| publishing 调色板 Node | `node --test scripts/inline-palette.test.mjs`（dev） | 2/2 pass（13.74ms、1.17ms） | 套件 0.1173s，进程墙钟 0.254s；无新用例 |
| `autodown-core` Rust | 预编译 `inline_palette` 二进制 `--test-threads=1` | 2/2 pass（未知色/代码反例与三通道往返） | 测试内 0.01s，进程墙钟约 0.65s；准备此前 `cargo test --no-run --offline` 1.84s |
| AutoUI 编辑器核心 | 预编译 `auto_ui_runtime` lib 测试（features `autodown,age-renderqueue`），逐案 `--exact` | `ui::autodown_editor::core::tests` 128/128 pass，含配色绘制、008 原生范围、斜杠与输入；最大单案 0.782618s <10s | 发现 0.079s，逐案进程总墙钟 77.509s；测试预编译准备 473.6s（含多工作区 lib） |
| AutoPub 网页色样 | AutoPub `node --test tests/web-export.test.mjs` 与 `tools/check-web-layout.mjs`（离线 Chromium） | Node 3/3 pass（94.65ms、25.31ms、70.70ms）；浏览器 8/8 组合（375/1280 × classic/modern/technical/color）蓝 `rgb(23, 76, 162)`、黄 `rgb(255, 238, 153)`、无横溢、无外部请求 | Node 墙钟 0.710s；浏览器脚本总墙钟 12.105s（含启动与截图） |

复用历史证据（输入与代码身份未变部分）：原复审冻结 `7e831c2`/`8779427` 的 Auto 源生成差量、公开解析器 `tsc --noEmit` 0.5477s、以及 AutoPub 009 V-03 彩色双栏与黑白单栏 PDF（各 2 页，PDFium 色样核对，见 AutoPub `docs/plans/evidence/009-results.md`）。本次合并后另在 AutoPub 侧对最终整合代码复跑 PDF 会话回归与长稿 V-01/V-03，记录于 AutoPub 对应计划证据。

## 剩余限制

- 正文配色覆盖普通段落；标题、列表、表格等容器及结构化引用不支持时给出可见诊断，不静默染色。普通行内强调与外链沿用既有平铺规则与诊断。
- 黑白映射只作用于正文调色板，不改图片与主题色；HTML 只保留语义 `fg`/`bg` 类，由 AutoPub CSS 呈现。
- 长稿实时编辑性能（34 页热改数十秒）仍归 AutoDown 088 跟踪；Linux 桌面实机验证仍归 AutoPub 004。
