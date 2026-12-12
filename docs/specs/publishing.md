# 出版原型合同（PLAN-082 / PLAN-083 / PLAN-084 / publication-prototype-v2）

> 状态：原型交付（082：2026-11-14；083 样式与呈现规则：2026-11-17；084 五类模板与
> 编号/引用/脚注/公式/资源语义：2026-11-22；085 分页预览与块级定位：2026-12-02；
> 086 有限延迟布局：2026-12-02）。本文件记录**已交付的原型合同与边界**，不是最终产品规范；
> 目标设计见 [Design 10](../designs/10-autodown-publishing.md)。分页预览、版本隔离和块级定位
> 见 §22–§25；受检 Auto 回调的有限延迟布局见 §26–§28。

## 1. 范围

已交付一条可运行的最小闭环：`.ad` 正文 → 现有 engine parser → doc-wire v2（兼容 v1）→ 普通 Auto 模板求值
→ 版本化出版 IR → Typst 源与来源映射 → 固定版本 Typst CLI → PDF。入口在
`autodown/prototypes/publishing/`（实验目录，不是新的 engine 出口）。

084 已交付（见 §17–§21）：五类输出形态（academic / office_book / press_book / news /
lecture）、视图（article/book/newspaper/slides）、occurrence 与文档索引、引用/脚注/
文献/公式/图片节点、资源清单与执行端矩阵。085 交付实时分页预览、版本隔离、块级
双向定位和同版本 PDF 导出（§22–§25）。086 交付可选的延迟布局：由普通 Auto 伴随文件
提供受检回调，降为有限的布局表达式，在 Typst 分页时求值（§26–§28）。行内普通标记
（加粗、斜体、行内代码）压平并诊断；字符级定位由后续编辑面承接。
（083 已交付样式作用域、选择器及呈现规则，见 §11–§16。）

## 2. 入口

| 命令 | 作用 |
| --- | --- |
| `node host/publish.mjs --source <ad> --template <academic\|office_book\|press_book\|news\|lecture> --out <dir> [--layout <file.at>]` | 一次出版运行；其它参数 `--view/--font-size/--columns/--paper/--margin/--header-text/--auto-engine`；可选布局源见 §26–§28 |
| `node host/stitch-entry.mjs --mode a2r --out <entry.at>` | 多模块模板缝合为单文件薄入口（A2R 执行端适配，见 §20） |
| `node host/preview.mjs --source <ad> [--layout <file.at>]` | 启动分页预览会话（§22–§25）；可选布局源及版本约束见 §26–§28 |
| `node scripts/verify.mjs` | AC-01..AC-07 + S-01..S-07 + P-01..P-08 验收，产物 `out/verify/report.json` |
| `node scripts/fetch-typst.mjs` | 准备固定版本 Typst CLI（0.15.1，sha256 校验；失败退回 `cargo install`） |

`publish.mjs` 不因模板名做特殊分支：模板选择与投影发生在 Auto（`templates/main.at` → 模板函数）。

## 3. doc-wire v1（宿主 → Auto）

UTF-8 行协议，一行一条记录，`TAB` 分隔字段。字段内 `\` `\t` `\n` `\r` 转义；其余控制字符归一为
空格（不静默改写正文，宿主给出诊断）。

v2（PLAN-084，默认）在 v1 行之上追加（v1 仍被接受——082 样例兼容）：

```
DOCWIRE 2
meta    <title|abstract|lang|source|author>  <value>
block   heading          <id> <level> <text>
block   paragraph        <id>                    <- 正文在随后的 inline 行
inline   text|ref|cite|footnote|math  <pid> <index> <payload...>
block   figure           <id> <src> <caption>
block   equation         <id> <dialect> <source>
block   footnote_def     <id> <label> <text>
block   bib_entry        <id> <key> <text>
block   thematic_break / list / list_item / table / table_row / callout / callout_paragraph
end
```

- `inline ref <pid> <i> <target-id> <target-occ-or-empty> <display>`：ref 的消歧出现序
  由宿主结构化携带（`#id#N` 的 N 独立字段）——运行期不做字符串拆分（VM 误编译规避，见 §16f）。
- 首个非空行不是 `DOCWIRE 1|2` 时，Auto 返回 `E_DOC_WIRE_VERSION`；计数与实际行数不符
  返回 `E_DOC_WIRE_COUNT`；未知块类型返回 `E_NODE_UNSUPPORTED`；v1 线上的新块种类返回
  `E_NODE_UNSUPPORTED`。宿主与 Auto 各持一份实现：`host/wire.mjs`（编码）与
  `templates/ir.at:parse_doc`（解码）。

## 4. publication-ir（v2，PLAN-084 起；v1 见 083 归档）

v2 相对 v1：`schema_version = publication-ir-v2`；新增 `view`、`bib_title`、
`page.h1_span_columns`、`references[]`；`content[]` 语义 id 可重复但 `occ`（occurrence）
唯一（见 §17）；`computed/presentation` 按 `occ` 对齐（presentation 条目字段
`occurrence_id`）；paragraph 携带 `segments[]`（行内语义段）；新增块种类
figure/equation/footnote_def/bib_entry；origin 追加 `template-reuse`（模板复用源块，
AC-04 的可见标记）。其余字段与 v1 相同。

Auto 产出 `{"ok":true,"publication":{…}}`（v1 起打印到 stdout，宿主捕获校验后 pretty 写
`publication.json`）；失败信封是 `{"ok":false,"error":{"code":…,"message":…}}`。宿主校验失败返回
`E_IR_SCHEMA` 并指出 JSON 路径。

v1 相对 v0：删除扁平 `style` 组（迁移为规则系统，见 §11–§14）；新增 `styles.rules` /
`styles.explicit` / `styles.match_log` / `styles.render_rules`、`computed`、`presentation`、
`render_diags`；`document` / `page` / `outline` / `content` 保持原字段。

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `schema_version` | str | 必须为 `publication-ir-v1` |
| `template` | str | `academic` 或 `office_book` |
| `document` | obj | `title`、`authors[]`、`abstract`、`lang`（非空）、`source` |
| `page` | obj | `paper` ∈ {a4,a5,iso-b5,us-letter}（与 Typst 0.15.1 实测允许集一致）；`margin.{top,bottom,left,right}` 为长度（pt/mm/cm/in/em）；`columns` 1..3；`font_size` 长度；`font_family` 非空数组；`header_text`；`page_numbers` bool |
| `style` | obj | `heading_numbering`（空串表示不编号）、`first_line_indent` 长度、`chapter_pagebreak` bool、`justify` bool、`title_size` 长度、`abstract_style` ∈ {boxed,plain} |
| `outline` | obj | `depth` 0..3、`title`、`entries[{id,level,title}]`；entry 必须指向同 publication 中的 heading |
| `content` | array | 非空；每项含 `id`、`kind`、`origin`（`source`\|`template`），kind 见下 |

`content` 块类型：

| kind | 必填字段 |
| --- | --- |
| `heading` | `level` 1..6、`text` |
| `paragraph` | `text` |
| `list` | `ordered` bool、`items[]`（非空） |
| `table` | `cols` 1..8、`rows[][]`（每行 `cols` 个字符串） |
| `callout` | `callout_type`、`title`、`body[]`（非空） |
| `thematic_break` | 无 |

`origin=template` 表示模板合成块（如 office_book 的前言/摘要），不与正文 NodeId 混淆；
`origin=render` 表示呈现规则生成的装饰块（id 约定 `<semantic-id>!<后缀>`）。

v1 追加数组（与 `content` 一一对应，见 §11–§12）：`computed[i].id === content[i].id`；
`presentation[i].semantic_id` 必须指向某个内容块，条目为 `{semantic_id, role, rule, guard, blocks[]}`；
`render_diags[]` 为呈现层诊断（如 `W_RENDER_RECURSION_GUARD`）。

## 5. 来源映射（source-map-v0）

`publication.map.json`：`{schema_version, source, template, typ_file, blocks:[{node_id, kind, origin,
typ_start, typ_end}]}`，行号 1 起，指向 `publication.typ` 中该块的注释行到块末行。只保证块级映射；
分页预览的块级页面坐标及双向定位见 §24，字符级坐标由后续计划承接。

## 6. 模板合同

模板是普通 Auto 函数 `build_<template>(doc Doc, opts Options) Publication`：

- `Doc`/`DocBlock` 是正文模型（doc-wire 解码结果），`Options` 是宿主参数（字体、栏数、纸张、页边距、页眉文字）。
- 模板决定页面配置、结构化样式（编号/缩进/章节分页/摘要形态）、目录深度与标题、以及合成块。
- 模板不得拼接 Typst 源码；Typst 序列化只发生在 `host/emit-typst.mjs`。
- 参数默认值与取值范围在 `templates/ir.at:default_options` 与 `parse_options`；非法值返回
  `E_OPTION_VALUE`，未知模板返回 `E_TEMPLATE_UNKNOWN`。
- 参数按模板适用，显式给出不可用组合要报错而不是静默忽略：academic 采纳 `--columns`（1..3）与
  `--header-text`；office_book 固定单栏（显式 `--columns ≠ 1` 返回 `E_OPTION_UNSUPPORTED`），
  `--margin` 未给出时保留 `3cm/2.6cm` 非对称默认、给出时四边统一；`--header-text` 两者均采纳且
  只出现在正文页；`--paper` 两者均采纳，取值限于 `a4/a5/iso-b5/us-letter`（Typst 实测集），
  其余值在校验期以 `E_IR_SCHEMA` 拒绝。

## 7. 后端与失败码

- Typst CLI 固定 0.15.1；宿主按 `$PLAN082_TYPST` → `tools/typst-0.15.1/` → `PATH` 查找，缺失返回
  `E_TYPST_NOT_FOUND`（只生成 `.typ` 不算 PDF 闭环）。
- Typst 编译失败返回 `E_TYPST_COMPILE`，透传 CLI stderr；`--inject-typst-error` 是明确的故障注入，
  仅用于验证该映射。
- 其它：`E_ENGINE_PARSER`（engine dist 未构建）、`E_FRONTMATTER`、`E_NODE_UNSUPPORTED`（带 NodeId）、
  `E_AUTO_RUN`（Auto 非零退出，透传诊断）、`E_IR_MISSING`/`E_IR_PARSE`/`E_IR_SCHEMA`、
  `E_OPTION_UNSUPPORTED`（参数对模板不适用，如 office_book 多栏）。

## 8. 正文边界（与 parser 的关系）

- 使用现有 parser（`@autodown/engine` 的 `parse_blocks`）解析正文，不新增第二套 Markdown 解析。
- 白名单：Heading、Paragraph、ListBlock/ListItem、Table、Callout、ThematicBreak；其余块类型显式报错，
  不静默丢弃。
- frontmatter 由宿主剥离为元数据，只认 `title/author(s)/abstract/lang/date`；未知键保留并诊断
  （`W_FRONTMATTER_UNKNOWN_KEY`）。frontmatter 不属于 parser 合同。
- 行内 mark 在 v0 压平为文本并给出 `W_INLINE_MARKS_FLATTENED`（含 NodeId 与数量）；这不是静默丢弃，
  行内层由 083/084 补。
- 现有 parser 的既有行为（如 ASCII 引号归一为弯引号、Markdown 反斜线转义）在 IR 中原样保留，
  原型不二次改写；序列化层的字面量保证由 `#("…")` + `set smartquote(enabled: false)` 承担。

## 9. 验证

`scripts/verify.mjs` 逐项产生证据：Auto 探针（fn/type/if/for）、两个模板（页数/栏位/页眉/NodeId 顺序）、
参数变体（Typst 配置查询 + 版面变化）、参数适用性（academic 页眉、office_book 页边距、office_book 多栏拒绝）、
纸型矩阵（四个允许值出对应页面尺寸，`b5`/`letter` 校验期拒绝）、特殊字符（parser→IR 零改动 + PDF 字面量 +
序列化层独立反例）、失败码（AC-05 四例 + `E_OPTION_UNSUPPORTED`）、限定 parser/serializer 测试、
README/字体/冷热计时。历史测试数字不外推。

## 10. 与目标设计的差额

| 设计能力 | 原型现状（086 交付后） |
| --- | --- |
| Content 一等值与行内组合 | 块级模型 + 行内语义段（ref/cite/footnote/math/图片）；普通 mark 压平 + 诊断 |
| 样式作用域/选择器/呈现规则 | 已交付（083 §11–§16）；显式属性按 occurrence 展开 |
| 五类输出形态 | 已交付五模板（§21）；“办公”不宣称 DOCX、“演示”不宣称 PPTX |
| 引用/脚注/文献/公式/图片 | 已交付标准节点（§18）；TeX dialect 具名拒绝 |
| 实时预览、revision、双向定位 | 会话版本隔离、同版本导出及块级双向定位（§22–§25） |
| 延迟布局与 Auto 回调 | 受检回调降为有限 `LayoutExpr`，由 Typst 原生上下文求值；不支持任意 Auto 回调或宿主回调桥接（§26–§28） |
| 可编辑 Office 格式 | 无（PDF 输出，边界显式声明） |

## 11. 样式系统（PLAN-083 / style-system-v1）

入口：`--doc-styles <json>`（宿主 `host/style-wire.mjs` 结构校验并编码为 `STYLEWIRE 1`
行协议；Auto 侧 `templates/style.at:parse_styles_wire` 解码并做值级校验，错误可定位到
规则/条目/属性）。

### 11.1 值类型与单位工厂

- `StyLength{milli int, unit str}`：整数千分定标（`pt(11,0)`=11pt、`cm(2,200)`=2.2cm、
  `em(0,640)`=0.64em）；单位白名单 pt/mm/cm/in/em/%；未设置 = `unit==""`。
  （不用 float：本机 VM float 跨模块序列化不稳定，见 §16c。）
- `Color{r,g,b}`（0..255，`rgb()`/hex 解析）；未设置 = r<0。
- `TextStyle`（size / weight 100..900 / color / italic / font）、`ParagraphStyle`
  （justify / first_line_indent / leading / spacing_above / spacing_below）、`DocStyle`
  （heading_numbering（空串=不编号，独立 set 标志区分未设置）/ chapter_pagebreak /
  title_size / abstract_style（boxed|plain）/ hanging_punctuation）。
- 未设置约定：int 标志 -1；font 空表。样式记录不使用 bool 字段。
- 普通函数按参数产生 Style（如 `emphasis(base, bump_milli)`）；非法值/单位/范围在
  `check_*` 拒绝并给出 `who / prop` 定位（`E_STYLE_VALUE`）。

### 11.2 属性注册表（15 项）

text.size/weight/color/italic/font；para.justify/first_line_indent/leading/spacing_above/
spacing_below；doc.heading_numbering/chapter_pagebreak/title_size/abstract_style；
doc.hanging_punctuation（**后端不支持示例**：Typst 发射器不实现 → `W_STYLE_UNSUPPORTED`
诊断并保留在 IR/inspect，不静默丢弃）。

v1 继承语义：块级扁平模型中 inherit=1 的文本属性经**作用域包含**获得基值（外层作用域规则
同样作用于内层块）；行内层（mark 继承）属 084，本表不含。

### 11.3 层级与逐属性合成

内置(0) < 主题(1) < 模板(2) < 文档规则(3) < 节点显式(4)。逐属性合成：规则未设置的属性
不覆盖（同一内容的模板默认在最终环境生效——先构造的内容不被提前固化，显式属性最高且
跨模板保留）。同层排序：作用域深度（更深的子树优先）→ 声明顺序（后声明优先）。
无 CSS specificity / important。

### 11.4 作用域

规则 `scope` 为 `""`（全文档）或标题 NodeId（锚点子树：含锚点，止于下一个同级别或更高级
别标题；`scope_depth` = 锚点 heading level，文档=0）。离开子树即恢复；锚点不存在 →
`E_STYLE_SCOPE`（Auto 侧 `validate_rules`）。

### 11.5 选择器

`type`（块类型）/ `attr`（key ∈ kind|level|callout_type，值相等）/ `id` / `role`
（heading→"heading"，callout→callout_type 如 theorem/tip，其余→kind）/ `and` / `or`
（子项限终端选择器，不嵌套复合）/ `all`。匹配日志 `styles.match_log[]`
（rule × node × matched，含未命中）可观察。未知属性 → `E_STYLE_PROP_UNKNOWN`。

### 11.6 计算结果与检查接口

`computed[]`：每 occurrence 的最终 text/para/doc + 每属性**采用链**
（`sources[]`：prop/layer/origin/rule/scope/order，升序，末位生效）。
宿主产出 `style-inspect.json`（`style-inspect-v1`）：occurrence 的 props
（值 + 链 + backend supported/unsupported）、能力表和呈现诊断，供 PLAN-085 的样式检查区读取。

## 12. 呈现规则（PLAN-083 / render-v1）

- 模板声明 `render_rules[]`（name/priority/selector）；渲染函数为普通 Auto fn，按名字
  if/else 派发（当前 VM 无函数值）。每个 occurrence 取**最高优先级的一条**（同优先级
  先声明优先），不做隐式多次包裹。
- 显式委托：`aside-note` 对长提示正文先出侧注标记行，再委托 `next`（低于自身的最高
  匹配规则，如 `callout-plain`）或 default。内置渲染：`theorem-box`（"定理 N（原文标题）"
  编号框）、`chapter-h1`（"第N章 原文"，office_book）、`aside-note`/`callout-plain`（提示）。
- 递归保护：活动 (rule, occurrence) 不再次匹配同一规则——渲染输出派生的新节点再命中
  同一规则时回落默认呈现并记 `W_RENDER_RECURSION_GUARD`（负例入口
  `templates/render-guard-demo.at`，输出有界）。
- 语义保持：`presentation[i]` 携带 `semantic_id`/`role`；装饰块不进入目录——`outline`
  永远由语义内容标题生成（装饰前缀如"第N章""定理 N"不污染 outline）；来源映射按
  presentation 条目定位。编号按**出版树（内容）顺序**，不按函数调用顺序（office_book
  前言合成为第一章）。

## 13. 模板迁移（office_book 可见变化）

office_book：一级标题经 `chapter-h1` 渲染"第N章"，h2/h3 不再使用 Typst 原生编号
（一个层级编号被呈现规则接管时后端嵌套计数与呈现编号冲突，实测 "0.1."；层次编号后续
再评估）；首行缩进/两端对齐/章节另起页/标题区 22pt/摘要 plain 迁移为模板规则属性。
academic：保持 Typst 原生 "1.1" 编号，输出与 082 一致。

## 14. 后端能力与诊断（Typst 发射器 v1）

- 逐块发射：`presentation × computed`——文本属性 `#text(...)`、段落属性 `#par(...)`、
  段距 `#v(...)` 局部包裹；文档级属性（编号/分页/标题区/摘要形态）取文档作用域计算值；
  章节分页仅在一级标题前。
- 能力表：注册属性除 `doc.hanging_punctuation` 外全部支持；不支持属性 → 每个设置了它的
  occurrence 一条 `W_STYLE_UNSUPPORTED`（run-report.diagnostics + inspect），值保留 IR。
- PDF 级样式证据：`host/pdf_probe.py` 输出每页字号分布（`font_sizes[]`）。

## 15. 入口协议变化（env / stdout）

`templates/main.at` 为薄入口：输入经环境变量 `PLAN083_WIRE` / `PLAN083_REQUEST` /
`PLAN083_STYLES`（宿主已读文件），IR 信封打印到 stdout 由宿主捕获——Auto 调用图不导入
`file` 模块（原因见 §16a）。`--auto-entry` 负例入口遵循同一协议。**边界**：env 通道有
实际容量上限（Windows 单变量约 32K 字符）；原型样例（research 级正文 ~6KB wire）无碍，
超大正文需要换通道（stdin/临时文件由宿主代读），属后续计划的协议调整。

## 16. 已知 VM 缺陷与规避（2026-11-17 实测，本机 auto 0.1.0+plan-890-…-t19-24；交 auto-lang owner）

(a) **入口 `use file` 时部分被调函数被错误编译**（确定性；最小复现 8 行：`use file: read_text`
+ `use style: pt, emphasis_check` 调用即返回错值；不导入 file 则正确）。受影响形态：
"字段比较/内部子函数调用"的函数（曾名 emphasis_check/chain_check；compose_styles 的
来源链经子函数记录时出现幻影条目）。规避：入口不导入 file（§15）；链记录判断内联在
compose_styles 体内；校验类函数删除，验证走 JSON 序列化路径（jcomputed_all 实测正确）。
(b) `Length` 为内置类型名（改名 StyLength）；`view`/`pub` 为保留字。
(c) float 跨模块序列化路径不稳定（乱值/空串）→ 全整数 milli。
(d) `bool.to(str)` 内存损坏 → int 标志。
(e) `str.sub` 按字节：中文必须列表索引。

## 17. 视图、occurrence 与引用作用域（PLAN-084）

### 17.1 视图（View）

`Options.view ∈ {article, book, newspaper, slides}`（默认随模板）。视图选择与组织材料，
不改写正文（Design 10 §8）：article/book/newspaper 保结构（identity）；slides 选取
作者标注的分镜材料——`$callout(type: "slide")` 开启一页，其后段落/列表/图表/公式附属
该页，footnote_def/bib_entry 恒保留；首个分镜之前的内容给 `W_SLIDES_UNPLACED`
（列出全部 id，可见丢弃）后不投影。模板决定页面与呈现（§21）。分镜分页语义只在
slides 视图生效（其他视图里 slide 提示块按普通提示框渲染）。

### 17.2 occurrence

模板/视图展开后的内容树逐块唯一：同一语义 id 第 1 次出现 `occ = id`，第 N 次
（N≥2）`occ = id#N`。`content[].occ` 唯一（校验期检查）；`computed/presentation/
references` 全部按 occ 对齐；样式节点身份 = occ，节点显式属性按 occ 展开（同一语义
块的每次出现都获得该属性）。模板复用源块标记 `origin = template-reuse`
（lecture 总结分镜复用正文首个图/式）。

### 17.3 文档索引与引用作用域

`index_of_content`：可引用语义 occurrence——heading/figure/equation 按 id、
footnote_def 按 label、bib_entry 按 key；同键多次出现合并进同一索引条目（occurrences
列表）。`validate_refs` 逐行内段解析（结果进 IR `references[]`，可观察）：

| 引用形态 | 正文写法 | 解析规则 | 失败码 |
| --- | --- | --- | --- |
| 节点引用 | `[显示](#id)` | 目标 = heading/figure/equation 的 id；单出现直解 | `E_REF_DANGLING` |
| 节点引用（消歧） | `[显示](#id#N)` | 显式第 N 次出现（#1 = 首次，occ 为裸 id） | `E_REF_DANGLING`（缺失出现） |
| 复用未限定 | `[显示](#id)`（id 复用≥2） | 拒绝随机选首——列出全部 occurrence | `E_REF_AMBIGUOUS` |
| 文献引用 | `[显示](@key)` | 目标 = bib_entry 键；重复键拒绝 | `E_CITE_UNKNOWN` / `E_CITE_AMBIGUOUS` |
| 脚注标记 | `[^label]` | 目标 = footnote_def 标签 | `E_FOOTNOTE_DANGLING` |
| 脚注重复定义 | 两个同 label 定义 | 按内容块扫描（索引已按键合并，不能用于判重） | `E_FOOTNOTE_DUPLICATE` |

消歧出现序由宿主在 wire 层结构化携带（§3）；错误消息带来源 occurrence 与段序
（`ref from <occ>#<seg>`）。

### 17.4 正文书写约定（适配层，不改 parser）

parser 冻结合同之上的宿主约定（`host/doc-parse.mjs`）：链接 span href `#…`=节点引用、
`@…`=文献引用；行内数学 span（`math_inline`，正文 `$..$` 定界符内侧**不得有空白**，
engine 规则）dialect 恒 typst；图片段→figure（一段一图，多图 `W_FIGURE_EXTRA_IMAGES`；
与结构化行内混排 `E_FIGURE_MIXED_INLINE`）；`[^label]: 文字`→脚注定义；
bibliography 提示块一行一 key→文献条目（`E_BIB_ENTRY`）；锚卡——独立 `^id` 段落
重命名紧邻前块（等式等无法承载段尾锚的节点）；容器（列表项/提示正文/表格单元）内
标记压平 + `W_INLINE_IN_CONTAINER_FLATTENED`；外部链接压平为“文字（URL）”+
`W_LINK_EXTERNAL_FLATTENED`。

## 18. 标准节点与编号（PLAN-084）

| 节点 | Typst 映射 | 编号 |
| --- | --- | --- |
| outline | `#outline(depth)` | 条目 = 语义标题（装饰不进入），页码延迟求值 |
| heading | `= …` + `<h-occ>` label | 模板声明 `heading_numbering`（如 "1.1"）；chapter-h1 呈现规则渲染“第N章”时局部关闭 |
| figure | `#figure(placement: auto, image(…, width: 100%), caption, numbering) <f-occ>`（浮动到栏/页顶——在流图表不可分割会把整节推到下页留半页空栏） | Typst 图计数器（supplement 图），按内容顺序 |
| table | `#table(columns: (1fr × cols))` 比例列宽撑满可用宽（数值列宽按内容收缩——报纸带内实测仅 ~53% 宽）；报纸视图表格跨栏带、学术视图表格留在栏内（流动栏在表格移入下一栏后回填） | — |
| equation | 界定符独占行的块数学 + `<eq-occ>`；`#set math.equation(numbering: "(1)")` + 行内式 show 关闭（Typst 行内/块以定界符内侧空白区分——内侧带空白的 `$ .. $` 是块数学）；报纸视图（h1_span_columns）不编号（报纸惯例；窄栏内编号与公式末端叠字），此时公式引用退化 `#link` | 式计数器，按内容顺序（报纸视图无编号） |
| footnote | 标记处 `#footnote[定义]` | Typst 内置脚注计数 |
| bibliography | 文末编号节（`<bib-键>` label），引用上标 `[n]` 链接 | 声明顺序 [1..n]；固定输入格式/风格，不宣称 CSL 兼容 |
| ref | `#ref(<label>)`（display 作 supplement） | 无编号模板（news 章节、lecture 分镜）退化为 `#link(<label>)[显示]`——语义 ID 与 label 保留 |

上述 PLAN-084 节点编号映射 Typst 内置机制并按**出版树（内容）顺序**推进（模板前言使正文编号后移，
AC-02/P-02 断言）。PLAN-086 的受限位置查询与标题顺序读取见 §27，不改变上述节点编号机制。

## 19. 资源清单与公式 dialect（PLAN-084）

`resource-manifest-v1`（每次运行落 `<out>/resource-manifest.json`）：工具链身份
（auto 版本 + 执行端、typst、node、平台）、请求（模板/视图/源文件 sha256/wire 版本）、
字体（请求清单 × typst fonts 可用性，缺失 `W_FONT_MISSING`——typst 自行回退渲染，
诊断可见）、图片（src/sha256/字节数/拷贝状态）。图片从正文目录拷入输出目录；
缺失 `W_RESOURCE_MISSING`（Typst 编译如实失败），越界路径 `W_RESOURCE_PATH_ILLEGAL`
（不拷贝）。预览/导出复用同一清单。

公式 dialect：IR 保留 `dialect` + 原始 source；唯一支持 dialect = `typst`（engine
`$…$`/`%{ %}` 槽）。非 typst（TeX/KaTeX）在序列化层 `E_EQUATION_DIALECT` 具名拒绝；
源含 `#`/`$`（逃出 Typst 数学模式）`E_EQUATION_SYNTAX`——未转换项必须报错，不粘贴混用。

## 20. 执行端矩阵（PLAN-084 T-00，2026-11-22 实测；AC-08）

出版接口 `--auto-engine legacy|ace`（默认 **legacy**）：当前 auto 构建（2026-11-19，
`0.1.0+plan-890-verified-r7-t19-116-gc879b3e`，含 ace-candidate）脚本面默认已是 ACE sys
车道，legacy = 显式回退钮 `AUTO_ACE_CANDIDATE=0`（082/083 已验执行形态）。

| 执行端 | 入口形态 | 判定（固定三用例） | 具名缺口（owner: auto-lang） |
| --- | --- | --- | --- |
| 旧版 VM（显式） | 多模块 `use mod: item` + env 通道 | **3/3 通过**（独立预期 3/3：块序/页面配置/前言编号/错误信封） | — |
| ACE AV console | 单文件、typed fn | 模板入口拒绝 | G-AV-1 无 use 导入/无 env；G-AV-2 无 record（`type`） |
| ACE AV sys | 单文件 app::main + stdin/argv | 模板入口拒绝 | G-AV-3 无 record；G-AV-4 无 `str.split`/`.to(str)` |
| 新版 A2R（scalar 前门） | 缝合单文件（`host/stitch-entry.mjs`，3,112 行）+ `use env: get` | transpile ✓（189 fragments）；**生成 Rust 编译 ✗** | G-A2R-1..6（str→int 裸 cast、参数/字段列表 for-in、引用后赋值、Eq derive、typed-main 返回型、E0106 lifetime） |

最小复现集与原始输出在 PLAN-084 §7 T-00 收据。复验条件：AV 脚本车道支持 record
（或 aggregates 线并入 record+str 方法）；a2x-rust 修复六类生成错误——届时
`--auto-engine` 切换默认并复跑 `node scripts/verify.mjs` 与 T-00 信封对照。

## 21. 五模板支持矩阵（PLAN-084）

| 模板 | 视图 | 纸型/栏 | 编号 | 特征 | 不宣称 |
| --- | --- | --- | --- | --- | --- |
| academic | article | a4 默认双栏（1..3） | Typst "1.1" | 标题区+boxed 摘要+目录；图/式/文献编号 | — |
| office_book | book | a4 单栏，3cm/2.6cm | chapter-h1“第N章”（含模板前言）；h2/h3 不编号 | 页眉默认书名（正文页）、章节另起页、2em 缩进 | DOCX 可编辑 |
| press_book | book | a4 单栏 2.4/2.6/2.2 | 同 office_book（前言=第一章） | 封面式标题区、前言、目录、章节另起页、页眉默认书名 | 装订边/奇偶页 |
| news | newspaper | a4 三栏 1.6cm | 标题不编号（ref 退化 link） | h1 跨栏（`h1_span_columns`，栏容器开合）、报头默认书名 | 串文/绕排/拼版 |
| lecture | slides | 16:9（297×167.0625mm）单栏 | 分镜标题不编号 | 一页一分镜（静态）；总结分镜 template-reuse 复用图/式 | PPTX 可编辑/分步动画/播放器 |

视图/模板不改正文（P-07 sha 断言）；slides 材料必须作者标注（slide 分镜卡），
自动摘要不是模板副作用。


## 22. 分页预览会话与版本（PLAN-085）

`host/preview.mjs` 启动仅监听回环地址的服务。每个已打开的视图拥有一个单独的
`PreviewSession`、排版进程和临时目录。输入包括正文草稿、所选模板及其源码草稿、
手工参数和已配置的资源路径。一次提交处理一个完整输入快照。相邻输入会短时合并，
Auto 工作收到取消信号。排版返回时仍检查版本，只有当前版本能提交成功产物或错误。

页面展示状态与当前请求分开保存。当前状态为 pending、running、success、warning
或 error 时，`display.revision` 标识最近一次成功或带警告的出版版本。发生错误时，
诊断随当前请求更新，页面及双向来源保持绑定最后成功的版本。导出仅接受当前成功
版本，旧版本或未完成版本会以 HTTP 409 拒绝。关闭、页面退出或闲置回收释放排版进程、
PDF 句柄、渲染缓存和该会话独有的临时目录。

## 23. 排版、资源及页面缓存（PLAN-085）

| 阶段 | 缓存依赖与失效条件 |
| --- | --- |
| 正文解析 | 当前正文文件名与原始文本哈希，结果包含已适配的块和原文范围 |
| Auto 模板 | doc-wire、request、styles-wire、模板目录源码快照及选定 Auto 版本与执行路径 |
| Typst 发射与布局 | IR 决定发射，生成的 Typst 源、字体依赖及图片内容决定布局复用 |
| 页面呈现 | PDFium 从该布局的 PDF 按页生成 PNG，浏览器按可见页请求并用 PNG ETag 复用未改变的图像 |

驻留的 Python Worker 持有 typst-py Compiler 及其 World。改变显式字体内容、
配置路径或系统字体文件清单会更新字体 World。每次排版读取已取快照的显式字体字节。资源清单记录图片和显式字体的 SHA-256、
常见系统字体目录的文件大小和修改时间、实际 PDF 字体、版式参数与真实工具版本。
图片从源目录取快照，禁止越出该目录。CSS 放大缩小沿用页面数据和坐标，
纸张、边距等流布局参数提交新版本。更新可能重新排版后续页面。

浏览器的页面尺寸和文本均直接从该版本的 PDF 读取。导出复用同一份字节，HTTP
响应登记 revision、PDF SHA-256 和资源清单 SHA-256。现有一次性出版 CLI 使用其
独立的 Typst CLI 入口。预览工具固定为 typst-py 0.15.2（Apache-2.0）、
pypdfium2 5.15.2（BSD-3-Clause、Apache-2.0 及 PDFium 随附许可）和
Pillow 12.3.0（MIT-CMU）。[typst-py](https://github.com/messense/typst-py)
[pypdfium2](https://github.com/pypdfium2-team/pypdfium2)。

## 24. 双向来源与文本（PLAN-085）

正文来源由现有强解析器的块扫描产生，映射保留 frontmatter 偏移、CRLF 和 Unicode。
源范围采用半开区间，同时提供原文 UTF-8 字节与 UTF-16 编辑器单位。IR 的 NodeId
用于语义身份，OccurrenceId 用于定位具体出现。预览请求的 IR 用 `source_index` 保存适配后输入块的零基位置，
投影和模板复用时随块保留，可在重复 ID 下区分真实来源。模板合成块和默认单次出版 IR 沿用原有块负载。
安置后的 Typst anchor 记录真实页号和
左上角起算的 pt 坐标，并附生成 Typst 的范围，便于将页面与源文件关联。
浮动图和公式按 Typst 最终标签位置定位。Typst 标签用 occurrence 编码，复用节点可独立查询。
跨页块返回其可定位起始位置，报纸拆栏等存在实际多个锚点的情况返回多处。

模板合成块返回作者模板模块。在模块中能唯一识别合成 ID 的声明时精确到源码行，
否则返回模块级位置。正文经过渲染规则时保留正文来源，并附规则模块位置。
视图会把点击位置交给该锚点所绑定的 revision。正文编辑器与该版本不一致时，
来源快照保持只读。辅助文本区提供可读取与可复制的 PDF 提取文本。
字符级页面命中、跨页光标、输入法合成和完整辅助阅读由后续编辑面承接。

## 25. 原生预览接入与后续交接（PLAN-085）

Windows ACE AV + AGE/Iced 的直接窗口正例可以构建模板控制树、接收命名点击并关闭重开。
图像表面的已公开双击事件传递零参数，拖动为位移和阶段，滚轮为增量。点击位置无法经
受检图像事件传给源码定位，现阶段采用浏览器壳承接页面显示、滚动、缩放及输入。
切回原生前，由 AutoUI 的 AGE 受检渲染面复验带图像局部坐标及帧版本的命中事件，
随后对同一会话协议执行打开、编辑、滚动、缩放定位和关闭重开的全链验证。
RQ 与 A2R GUI 属独立接入面。Auto 模板按 §20 使用已验旧版路径。PLAN-086 在此会话版本
协议上接入可选布局源；相关的失败、恢复及导出约束见 §28。

## 26. 排版前与延迟布局（PLAN-086）

| 阶段 | 输入与执行方 | 边界 |
| --- | --- | --- |
| 排版前 | `.ad` 与普通 Auto 模板；模板执行端仍按 §20 选择 | 文档解析、视图/编号投影、样式合并和资源准备。模板不能自己提交布局 IR。 |
| 布局编译 | 可选的普通 Auto `.at` 伴随文件；ACE 的受检语言前端 | 按已绑定的定义、实参与捕获身份分析布局子集，将可移植行为降为内部 `LayoutExpr` 数据。伴随模块不执行，不解释 Auto 源字符串。 |
| 分页布局 | Typst 的 `context`、`layout`、`measure`、`query`、`counter` | 在每次实际放置时求值，可因位置或大小产生不同内容；没有从 Typst 进入 Auto 或宿主的回调。 |

`publish.mjs` 与 `preview.mjs` 均接受 `--layout <file.at>`，省略时保持现有模板路径。
有布局源时，先在出版原型目录显式准备 debug/incremental 检查器：
`node scripts/prepare-layout-checker.mjs <auto-lang checkout> <dedicated output directory>`，
将输出的可执行路径设置为 `PLAN086_LAYOUT_CHECKER`。出版和预览不会触发构建。
这条 ACE 编译路径与 `--auto-engine` 选择的预排版执行端独立。

文件入口为无参 `fn layout_program() int`。入口可绑定只读常量或函数值，
用 `let` 或最终 `return` 登记 `layout_at(target Str, width int, f fn(LayoutContext) Content)`，
`layout_footer(f fn(LayoutContext) Content)` 最多一次；登记本身返回零，也可用 `return 0` 结束。
`target` 是正文的语义段落 ID，实际内容与呈现中须唯一；同一段落可登记多个放置。
所请求宽度为 1–1000 pt，在段落之后的独立块中以实际可用栏宽为上限。
支持普通文章与书籍视图；新闻跨栏及幻灯片不在此切片内。`Content { text: ... }` 只构造纯文本，
不能注入 Typst 代码、动态标题、目录项或其它可查询语义对象。

## 27. LayoutContext、可移植回调与编号（PLAN-086）

| 能力 | 本切片 |
| --- | --- |
| 值与控制 | `int`（i32）、布尔、字符串、纯文本 `Content`、不可变局部、分支、整型加减乘与比较、整型/布尔相等、布尔短路、整数显示与字符串拼接。整数溢出失败。 |
| 函数值与捕获 | 名称引用或普通 Auto 闭包。只允许检查后可证明为冻结、拥有的标量捕获；普通或间接函数调用、全局读取、借用/可变捕获、赋值、循环、IO 与网络不进入布局。 |
| 尺寸与样式 | `ctx.width` 读取实际块宽度。`measure_height(ctx, content)` 用实际块宽和继承文本样式测量纯 `Content` 的高度。点数向下取整。可以通过放置样式产生不同结果，无任意样式枚举 API。页脚不支持宽度、测量。 |
| 页码及总页数 | `ctx.page`、`ctx.total` 读 Typst 当前和最终的逻辑页计数；没有自定义页脚登记时保留原编号设置。 |
| 位置与编号 | `heading_page(ctx, target)` 查唯一呈现标题的真实 Typst 标签和该位置的逻辑页码，`heading_number(ctx, target)` 按最终出版树的逻辑标题顺序从 1 编号。目标须为静态 ID，不执行动态 Typst 查询表达式，不以回调次数计数。 |

`pub.layout.version = 1` 是内部的数据契约，含表达式、段落放置及可选页脚。
可复用表达式仍在每个放置环境独立求值。CLI 报告的 `layout_evidence` 与预览的
`display.layoutEvidence` 来自 Typst 的重新求值证据，而非预排版伪造。
段落行记录目标 ID、宿主 occurrence、零基登记序号 `placement`、实际宽度和输出文本；
页脚行记录页码、总页数和输出文本。证据不是新的反向来源锚点。

## 28. 有界失败与版本提交（PLAN-086）

ACE 语言拒绝为 `E_LAYOUT_CHECK`；能力拒绝为 `E_LAYOUT_CALLBACK_UNSUPPORTED`，
附文件及源 UTF-8 字节半开区间、原因和该阶段的支持范围。仅编译已绑定的可信布局 API。
源码最多 64 KiB；回调编译限制深度、表达节点与捕获，登记最多 24 个（含页脚）。
发射前重验 IR 形状、类型与预算；逐表达式的纯文本展开最多 4096 UTF-8 字节。
`PLAN086_TYPST_TIMEOUT_MS` 和 `PLAN086_PREVIEW_WORKER_TIMEOUT_MS` 默认 30000 ms。
`E_LAYOUT_TIMEOUT` 不再执行该请求；Typst 的不收敛警告作为 `E_LAYOUT_NONCONVERGENCE` 拒绝，
不在外层循环试到成功。CLI 的局部 PDF 仅在编译、收敛、证据成功后提交。

预览仅从初始已配置的文件接受伴随源码，提交可带该文件的 `layoutText` 草稿，
省略则重读磁盘。revision 冻结文件身份、源码散列与检查器可执行文件散列；每次成功分页后
才能推进接受版本。失败既不推进接受状态，也不能将旧 PDF 导出为失败版本。
若工作进程超时，终止并回收工作进程、清理失败产物、从磁盘重开最后成功的 PDF。
同一已接受 revision 的 PDF 直接用于导出；CLI 与预览比较延迟布局语义证据，
不同 Typst 分发包不承诺产出相同 PDF 字节。

本切片不是普通 Auto 或 Typst 的完整表达力对齐，也不包含任意 Typst 包、动态查询节点、
回调宿主桥接、原生预览 UI 接入或自研排版后端。依赖扩展须另立合同。

## 29. 正文行内配色（PLAN-089）

作者用 `==文字=={fg=red bg=yellow}` 同时设字色和底色，也可只写其中一项。顺序固定，属性间一个空格。省略属性即恢复默认。引擎只识别单行、内容非空、限定符完整且在词表内的写法。无属性的等号、未完成的颜色标记、代码中的字面量保留原义。选区编辑以重新解析后文字、属性和链接都能还原为条件。编辑器不向原稿写入语法着色、查找颜色或私人标记。

| 通道 | 词表 | 彩色输出 |
| --- | --- | --- |
| fg | red、green、blue | #B42335、#086B4C、#174CA2 |
| bg | yellow、pink、blue | #FFEE99、#FFD5E1、#CFE8FF |

- Rust 与 TypeScript 的 InlineSpan.attrs 共用 fg、bg 字符串。`withPalette` 操作单个 span，空字符串清除对应通道，非法值不改原 span。`paletteSpec` 返回规范属性文本。序列化可将链接内的颜色移到链接外层，读回时保留标签、目标与标记。
- DOCWIRE 2 的 inline text 原有字段后可选前景、背景两列。无颜色时沿用原行，只有底色时前景列为空。空格可能单独形成两个颜色区间之间的文本段。按块、段序传递，IR 的 text 段仅在设置时带 fg、bg，验证器拒绝未知令牌。Typst 仅使用固定色表并对正文做字符串编码。
- 彩色保留原通道。预览的 `params.colorMode` 取 `color`（默认）或 `mono`。后者将正文彩色字转换成下划线，色块转换成 #E5E5E5，并报告 I_INLINE_PALETTE_MONO。只映射正文调色板，不改变图片和其他主题色。模式参与输出缓存键，切换不改 .ad。导出仍复用被接受的预览 PDF。
- 当前覆盖普通段落。标题、列表、表格等容器及结构化引用不支持正文配色时给出 W_INLINE_PALETTE_UNSUPPORTED。外部链接沿用原有文字加网址的输出规则，标签可着色。普通行内强调沿用原有出版退化诊断。



## 30. 静态网页正文（AutoPub PLAN-010）

`autodown/prototypes/publishing/host/static-html.mjs` 的 `staticArticle(source, { image, technical })` 使用同一 AutoDown parser。输出已转义的文章片段、标题、作者、摘要、语言和带行号的标题清单。标题去重，链接核对文内目标，脚注为每个引用生成回链。标题、段落、列表、引文、提示、分割线、代码围栏、图片、公式和脚注可发表。公式由引擎依赖 KaTeX 预先渲染为 MathML。可用 AUTODOWN_KATEX 指向同版本的本机包。

图片由调用方按来源根目录核对并返回 `assets/` 下的安全文件名。作者配色保留 fg 与 bg 类。未知节点、私人知识引用、未解析的脚注、无效链接或数学转换失败会报告源行和块标识。嵌套项按外层块首行定位。导出器不读取用户笔记或私有侧车。模板、CSS、资源校验、预览窗口及交付归 AutoPub，参见其 `tests/web-export.test.mjs` 和 `tools/check-web-layout.mjs`。

## 长稿输入与 ACE 资源限制（PLAN-090）

在 Windows x64 上，`engine: 'ace'` 的出版模板求值使用受检标准输入通道传递正文，不再把 doc-wire 放入 `PLAN083_WIRE` 环境变量。旧入口与自定义入口保留无参数/环境变量合同：

- 入口选择：`publicationEntry(dir, engine)` 对 `ace` 返回 `ace_entry.at`，对 `legacy` 返回 `main.at`。`ace_entry.at` 声明 `pub fn main(wire str)`，经 `use publication: publish_wire` 进入与 `main.at` 相同的 `publish_wire` 解析、参数校验和渲染实现（`templates/publication.at`）。预览会话与 `publish.mjs` 只在 ACE 引擎且使用自带 `ace_entry.at` 时传入 `stdin: true`；自定义 `--auto-entry` 与 `legacy` 继续使用 `PLAN083_WIRE`。预览模板身份 `templateHash` 覆盖目录内全部 `.at` 模块，求值缓存键另含入口文件名，避免跨入口串用缓存。
- 标准输入合同：AutoMan 检测到入口恰有一个 `str` 参数时预读管道 stdin，经 `AceRequest.input` 交给项目脚本运行器的文本入口 ABI（`ac.runtime.text.v1`）。宿主 `evaluatePublication` 用 `child.stdin.end(wire, 'utf8')` 发送完整 UTF-8 正文并关闭写端，不受 Win32 环境变量 32,768 个 UTF-16 单位缓冲上限约束。
- 失败语义：通过环境变量传参时，`PLAN083_WIRE`、`PLAN083_REQUEST`、`PLAN083_STYLES` 中任一变量含 NUL 或长度达到 32,768 个 UTF-16 单位会在启动子进程前抛出 `E_AUTO_INPUT`；标准输入模式下空正文同样以 `E_AUTO_INPUT` 拒绝。子进程提前退出或非零退出返回 `E_AUTO_RUN`（保留退出码与 stderr 尾部）；写管道错误挂有监听，不会使宿主进程崩溃，也不掩盖子进程非零诊断，子进程退出但写管道失败时返回 `E_AUTO_INPUT`。取消（`AbortSignal`）在启动前拒绝或终止运行中的子进程并抛出 `AbortError`。以上失败路径均不提交成功 publication；模板返回 `ok: false` 信封时沿用其错误码。
- 执行预算：AutoLang `project_script` 默认步数下限保持 50,000,000，默认槽内存预算保持 `MAX_AV_SLOT_BYTES`（8 MiB），`ExecLimits::default()` 不变。宿主只对自带 `ace_entry.at` 的出版子进程环境设置 `AUTO_ACE_PROJECT_MAX_STEPS=800000000`、`AUTO_ACE_PROJECT_MAX_SLOT_BYTES=67108864`（64 MiB）与有限墙钟（`PUBLICATION_ACE_WALL_MS` 默认 240,000 ms，可由宿主环境 `AUTODOWN_ACE_WALL_MS` 调整）；不修改宿主进程自身 `process.env`，非标准输入子进程不会继承这些预算。AutoLang 仅接受纯十进制 ASCII 正整数：步数范围 `1..=1,000,000,000`、槽字节范围 `1..=268435456`（256 MiB）内覆盖本次局部 `ExecLimits`；未设置、空串、零、负数、非数字、溢出或超过硬上限的值一律回退默认下限（50,000,000 步 / 8 MiB 槽），绝不放宽或关闭限制。槽预算覆盖本身同样受 `SlotBytes` 上限检查约束（小预算触发 `SlotBytes` 拒绝）。稿件或模板参数不能设置预算。墙钟、取消、帧和控制台字节限制保持不变。

  选定依据（调试构建、90,091 UTF-16 / 154,783 UTF-8 长稿 25 份实测）：平衡拼接改写后全链路精确步数 558,924,526（取 800,000,000 留约 43% 余量且低于 10 亿硬上限）；最小通过槽预算在 36–40 MiB 之间（取 64 MiB 留余量）；原 50,000,000 步与 8 MiB 槽默认会分别在中稿（67,947,560 步）和长稿触发预算拒绝，而预算保护本身保持开启。
