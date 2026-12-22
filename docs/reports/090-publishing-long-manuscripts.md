# PLAN-090 交付报告 · 长稿传输与 ACE 出版脚本执行预算

2026-12-23 · 状态：已交付（delivered）。Plan r2（归档：`../plans/archived/090-publishing-long-manuscripts.md`），正式复审：[../reviews/090-publishing-long-manuscripts.md](../reviews/090-publishing-long-manuscripts.md)，规范：[../specs/publishing.md](../specs/publishing.md)。

## 交付范围与提交

- AutoDown `master` 交付提交（`--ff-only` 落地，基于 `48cd962`，不夹带并行 089/pub-010 祖先提交）：代码/测试/模板 `cf76cb7`（对应评审代码 `27f4352`，仅 `ir.at` 按 master 底函数级移植）、规范/设计/路线 `e5ce0ba`（对应 `35ef4c2`）、正式 Review `5217a42`（对应 `3dd56b5`），落地核对提交 `5217a42f7515ac8374030d831acdd8411c7c15ea`。
- AutoLang `master` 交付提交：`e8fbe95a9e78b7f9b661f975b921f305cfa050dc`（由评审提交 `1108ec7755` rebase 到 `796cca39`，`range-diff` `=` 等价后 `--ff-only` 合入；按用户裁定不在 AutoLang 建计划或改计划计数器）。提交只改 `project_script.rs` 与其测试 `p006_c1_c2_link_and_runtime.rs`。
- 行为摘要：ACE 默认出版使用 `templates/ace_entry.at` 的单 `str` 参数经标准输入接收完整 UTF-8 正文，与无参数 `main.at` 共用 `publication.at` 的解析/校验/渲染；预览与正式 CLI 默认 ACE 走新入口，自定义 `--auto-entry` 与 `legacy` 保持环境变量合同。JSON 与 wire 反转义序列化改为平衡合并，保持逐字节等价输出且消除 O(N²) 字符串拼接步数。AutoLang 项目脚本接受宿主每次调用局部有限步数（`1..=1,000,000,000`）与槽字节（`1..=268,435,456`）预算，非法/未设置回退原默认（50M 步 / 8 MiB 槽），`SlotBytes`、墙钟、取消、控制台限制保持开启。宿主出版预算固定为 800M 步 / 64 MiB 槽 / 240s 墙钟且只注入自带 ACE 管道入口子进程。

## 验证结果与耗时

| 范围 | 结果 | 关键耗时 | 身份 |
| --- | --- | --- | --- |
| AutoLang 合并门 `cargo t ace-facade` 两阶段（rebase 后冻结提交） | `gate_passed=true`，`outcome=PASS`，253 ok，0 fail，`not_run=0`，5 个原 `ignored` 排除 | prep 72.368s；run 65.394s（内层 63.125s）；外部占用门等待 40.9s / 40.4s | 运行提交 `e8fbe95a9`，即当前 AutoLang `master` HEAD |
| 合并门中 5 个新用例 `exec_time` | 5/5 ok，全部 <10s | 0.160s、0.282s、1.050s、1.146s、1.664s | 20 并发 nextest 回放 |
| AutoDown 主检出默认分支 V-01 `node --test scripts/long-manuscripts.test.mjs` | 9/9 pass，最大单例 7565.453ms <10s | 31.034s | `master` `5217a42` 主检出字面路径，二进制 `87c1b5f5...` |
| AutoDown 主检出默认分支 V-03 `node tests/perf.mjs` | 三档全 success（4/5/34 页），`engine=ace`，`released=true`，`auto_sha_match=true` | 456.557s（长档 open 117.1s、热改约 117s） | 同上；work 注入单档亦验证（`long` 注入失败、`paper`/`middle` 独立通过） |
| AutoDown 主检出短稿回归 `session.test.mjs` / 正式 CLI `publish.mjs --auto-engine ace` | 8/8 pass；CLI PDF 导出 `ok=true` | 212.562s / 11.170s | 同上；parser 显式 esbuild 准备 0.099s |

## 剩余限制与消费端交接

- AutoPub 011 仍 `drafting`，原生 `wanted_pages`/视口邻页加载、原生首帧/跳页/迟到响应/缓存/峰值内存/三轮中位数及 release `auto-pub.exe` 原生验收仍归 011；输入、版本、模板与二进制散列及复现环境已写入本计划 §9 交接段（原交接文件路径 `D:/autostack/plan-artifacts/plan-090/handoff-to-autopub-011.json` 的关键内容已折叠进 §9）。
- 旧执行端 `legacy` 在 Windows 当前 AutoMan 因 PLAN-1274/1317 退役旧 VM 而具名失败（既有预期）；dev/debug 模板求值耗时画像归 088；Typst PDF 跨进程元数据非字节稳定，PDF 身份按会话/修订绑定。
