# PLAN-089 r1 · AutoDown 行内颜色

2026-12-13 · review_scope: final · verdict: pass。由实施会话的 Codex 冻结代码后复查，无另行指定评审人。计划执行完成时文件起始至 §9 前的 SHA-256 为 3c94ef76fb9cc9d0fac54a3e10a473c9e31d269fcba9f768f68bddc2abc143d7，任务勾选计入。工作树 `C:/Users/zhaop/.codex/worktrees/pub-009/auto-down`，分支 codex/pub-009-inline-palette，84f67df7be8546eaece576146506f46a5fa128b2 → reviewed_commit `7e831c265ae3a7e688079d8278e2154501a33488`，复核时干净。

- AC-01 复核 Auto 源、生成的两种解析器与 serializer。未知令牌不转为调色板，withPalette 仅改选中 span 的指定属性。复用 V-01 两端各 2/2，Rust 准备 1.2212024 秒、分别 0.1010319 和 0.2059699 秒。公开 TypeScript 入口准备 0.1767725 秒，整组 0.1887557 秒。生成器版本、失败、对照与其他耗时见计划 §9。补跑公共出口 tsc --noEmit 0.5476946 秒通过。
- AC-02 复查 doc-parse.mjs、wire.mjs、templates/ir.at、emit-typst.mjs、preview-session.mjs。背景和前景通过位置对应的段传递，模式纳入发射缓存。选择同名段落的单例重跑 1/1，另 1 项未选。墙钟 0.2216233 秒，测试体 0.0076667 秒。复用 host 2/2 共 0.3034617 秒，含仿造令牌、原始空格和黑白对照。无新用例。发现、清理未分计。AutoPub 009 的实际导出与 PDFium 色值核验见[消费端证据](../../../auto-pub/docs/plans/evidence/009-results.md)，同提交 8 项会话回归均通过。
- SD-01 仅 docs/specs/publishing.md §29，supersedes_spec_components 为该路径，new_spec_components、touched_goals 为空。保留标题等容器退化诊断。合入需核对本地设计文档并保持既有修改，开发包要匹配当前引擎源码。依赖交付排在 AutoPub 008 之后、009 之前。
