# AutoDown Wiki 实施路线图

本路线图从“设计文档”走向“可运行的类 Obsidian 编辑器”，再逐步叠加 AI 和索引能力。

## Phase 0：设计与共识（当前）

- [x] 明确愿景：类 Obsidian 的 AutoDown 知识库编辑器
- [x] 确定 `.ad` 文件格式
- [x] 确定后端为 Rust + `auto-ai` 客户端
- [x] 梳理架构和索引调研
- [ ] 确认索引具体技术栈（LanceDB / petgraph / Neo4j 等）
- [ ] 确认 block ID 持久化方案

交付物：

- `docs/designs/01-vision.md`
- `docs/designs/02-ad-format.md`
- `docs/designs/03-architecture.md`
- `docs/designs/04-auto-ai-integration.md`
- `docs/designs/05-indexing-research.md`

## Phase 1：.ad 格式与解析器

目标：让 AutoDown 编辑器能够读写 `.ad` 文件。

- [x] 定义 `.ad` 文件的 canonical AST（**统一块模型**——修订：原决策
  "基于 ProseMirror JSON" 于 Plan 016 废止，ProseMirror 随 Tiptap 在
  Plan 018 全退役；块模型定义见 [09 §5](./09-unified-document-engine.md)）
- [x] 实现 parser：`text(.ad)` → 统一块模型（`@autodown/engine` ./parser，
  双端金标对拍 autodown-core crate）
- [x] 实现 serializer：统一块模型 → `.ad` text（roundtrip 测试在册）
- [ ] 处理 YAML frontmatter 的解析与保留
- [ ] 处理 `[[WikiLink]]` 和 `[[Title#block-id]]`
- [ ] 单元测试：roundtrip（解析后再序列化，结果一致）

交付物：

- `@autodown/engine`（`./parser` 出口）中的 `.ad` parser/serializer
- 测试用例覆盖常见 block

## Phase 2：类 Obsidian 编辑器 MVP

目标：一个能打开目录、编辑 `.ad`、预览 `.ad` 的最小可用工具。

- [ ] 新建 package/app：`apps/wiki` 或 `auto-down-wiki`
- [ ] Rust 后端骨架：axum + 文件读取
- [ ] Vue 前端骨架：文件树 + 编辑器 + 预览
- [ ] 集成 `@autodown/editor` 和 `@autodown/vue`
- [ ] 文件树：新建/重命名/删除 `.ad`
- [ ] 路由：点击文件树打开对应文档
- [ ] 保存：编辑器内容 → `.ad` 文件
- [ ] 内部链接：点击 `[[Topic]]` 打开对应文档

交付物：

- 可本地运行的 AutoDown Wiki 桌面/Web 应用
- 支持基础阅读和编辑

## Phase 3：auto-ai 集成与导入管道

目标：让 Wiki 能通过 LLM 自动把原始资料转成 `.ad`。

- [ ] Rust 后端链接 `auto-ai-client` + `auto-ai-agent`
- [ ] 实现 `skills/ingest-markitdown`
- [ ] 实现 `skills/convert-to-autodown`
- [ ] 文件监听器：`raw/` 变更触发 ingest
- [ ] 转换结果写入 `wiki/` 并更新 `log.ad`
- [ ] 前端显示处理进度/结果

交付物：

- 拖拽 PDF 到 `raw/`，自动生成对应的 `.ad` wiki 页

## Phase 4：向量索引与搜索

目标：用户可以通过语义搜索定位到具体 block。

- [ ] 选定 embedding 方案（本地模型或 `aaid` embedding 接口）
- [ ] block 级向量索引（LanceDB 或等价方案）
- [ ] 保存/更新 `.ad` 时增量更新索引
- [ ] 前端搜索面板：输入问题，返回 block 级结果
- [ ] 点击结果跳转到对应文档和 block

交付物：

- 语义搜索功能

## Phase 5：图索引与知识导航

目标：通过图结构发现关系和缺口。

- [ ] 实体抽取（LLM 或 NER）
- [ ] 图索引（petgraph / NetworkX / Neo4j）
- [ ] 反向链接面板：谁引用了当前文档/block
- [ ] 图视图：文档/实体关系可视化
- [ ] 相关推荐：基于图邻近度的“你可能还想看”

交付物：

- 图视图 + 相关推荐

## Phase 6：高级功能

- [ ] MCP Server：让 Claude Code / Codex 能读写 Wiki
- [ ] Chrome/Web 剪藏：网页一键导入 raw/
- [ ] 版本对比与 diff 视图
- [ ] 多人协作（可选）：Git 同步 + 冲突解决
- [ ] 移动端阅读器

## 近期下一步建议

1. **确认 `.ad` parser/serializer 放在哪里**：
   - 选项 A：在 `@autodown/core` 里扩展；
   - 选项 B：在 Rust 后端里实现，前端只接收 ProseMirror JSON。
2. **确认工作区目录结构**：是否每个 Wiki 一个 `.autodown/` 目录。
3. **确认是否立即启动 `apps/wiki` 工程**：如果是，需要先决定用 Tauri（桌面）还是纯 Web。

## v0.6 并行方向：文档排版与普通 Auto 模板（2026-11-20）

本节是独立于上文历史 Wiki 阶段的新增设计路线，详见 [Design 10](10-autodown-publishing.md)。与 ACE、AGE、AutoOS Linux 发行版等目标并行。后续模板优先验 ACE AV 和新版 A2R，预览优先验新版 AutoUI/AGE，Typst 负责专业分页与输出。真实缺口可在适配层显式回退，并交对应仓处理。

- [x] P0（082）：用普通 Auto fn/type/控制流构造内容并导出原型出版数据。
- [x] P1（082）：一份正文通过普通 Auto 模板生成论文、办公书籍 PDF。更完整的编号与引用语义由 084 承接。
- [ ] P1b：补出版书籍、基础报纸与静态演示，形成五类真实输出对比。
- [ ] P2：模板/正文实时更新、版本隔离、诊断、块级双向定位，与正式输出保持同 revision。
- [x] P3 样式部分（083）：结构化 Style、作用域、选择器与呈现规则。
- [x] P3 布局部分（086）：已交付受检函数、布局回调子集、测量和查询。

P0–P3 为原型阶段标识。先用原型评估输出效果、书写简洁度、错误定位和热更新周转，再调整 API 与分解正式任务。DOCX/PPTX 可编辑输出、任意文本框串文和完整页面内编辑不作为首轮原型结果宣称。


当前计划状态见[实施计划入口](../plans/README.md)。

| 计划 | 范围 | 前置 |
| --- | --- | --- |
| [082](../plans/archived/082-auto-template-typst-prototype.md)（已交付） | 普通 Auto 模板与两种 Typst PDF 的最小原型 | 现有工具与解析器 |
| [083](../plans/archived/083-document-style-render-rules.md)（已交付） | 结构化样式、作用域与呈现规则 | 082 已满足 |
| [084](../plans/archived/084-publication-templates-semantics.md) | 五类模板、编号引用与资源语义 | 082、083 |
| [085](../plans/archived/085-live-pagination-preview-source-map.md) | 实时分页预览、版本隔离与定位 | 082、083 |
| [086](../plans/archived/086-deferred-layout-context.md)（已交付） | 延迟布局回调、测量与查询 | 083、084 已满足 |

084、085 和 086 已交付。086 接续文档语义、定位和同版本导出协议，验证范围见[出版规范](../specs/publishing.md) §26–§28。

PLAN-090 承接长稿传输与 ACE 出版脚本执行预算：ACE 出版默认入口 `ace_entry.at` 经标准输入接收完整正文（`main.at` 保留无参数环境变量入口），AutoLang 项目脚本预算由受控宿主按次显式设置并受硬上限与非法值回退约束，详见[出版规范](../specs/publishing.md)“长稿输入与 ACE 资源限制”小节。上游长稿传输与执行预算（[PLAN-090](../plans/archived/090-publishing-long-manuscripts.md)，已交付）已完成默认分支联验，AutoPub 011 原生视口验收仍待 011 实施。

