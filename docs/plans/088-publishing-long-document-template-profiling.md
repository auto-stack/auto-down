---
plan_id: PLAN-088
status: drafting
feature_name: publishing-long-document-template-profiling
author: [codex]
created_at: 2026-12-10
updated_at: 2026-12-10
plan_revision: 1
current_step: 0
total_steps: 2
depends_on: []
affects: [auto-down, auto-pub]
supersedes_spec_components: []
new_spec_components: []
touched_goals: []
---

# PLAN-088 · 归因长文档出版模板求值延迟

## 0. 变更摘要

承接 AutoPub G-03。[AutoPub 上游复现记录](../../../auto-pub/docs/plans/evidence/upstream-gaps.md)

## 1. 目标

可重放测量给出样稿、运行时/模板版本、重复次数、分段结果和一份带证据的主因结论。若热点位于 AutoMan 运行时，写明最小输入、实际入口和影响，向 AutoMan 关联修复号；若位于模板，记录 AutoDown 下一步和可验证的预期。

## 2. 架构方案

保留 4 页和 34 页出版样稿及相同模板参数，记录冷启动、缓存命中和一次实质正文编辑。把进程启动、编译/加载、模板计算和 Typst 耗时分开。在支持的引擎上记录真实路径；比较优化前先核对 IR、诊断和页面语义。

## 3. 技术栈

AutoDown 出版会话、Node.js、Auto 模板执行端及 Typst。

## 4. 需求分析与背景调查

取号时基线为 auto-down `8742af2`。涉及 `autodown/prototypes/publishing/host/preview-session.mjs` 的 `timings.auto`，`host/evaluate-publication.mjs` 和实际样稿使用的 `templates/main.at`。 AutoPub 的 `tests/perf.mjs` 已得到 4 页求值约 2.0 s、34 页约 64.5 s，长稿 Typst 布局约 0.7 s。原证据仅定位到求值阶段。

用户于 2026-12-10 授权 AutoPub 005 复审交付，并为已确认的上游缺口取号。本计划记录上游的执行和验收入口，状态为草案。

## 5. 详细设计

保留 4 页和 34 页出版样稿及相同模板参数，记录冷启动、缓存命中和一次实质正文编辑。把进程启动、编译/加载、模板计算和 Typst 耗时分开。在支持的引擎上记录真实路径；比较优化前先核对 IR、诊断和页面语义。

### 规范增量

诊断结果进入计划回执。若调查确认出版性能合同需改变，再按结果制订规范增量；本计划先保留 [出版规范](../specs/publishing.md) 的现行合同。

## 6. 测试设计

可重放测量给出样稿、运行时/模板版本、重复次数、分段结果和一份带证据的主因结论。若热点位于 AutoMan 运行时，写明最小输入、实际入口和影响，向 AutoMan 关联修复号；若位于模板，记录 AutoDown 下一步和可验证的预期。 待执行。记录准确依赖与输入身份、前后各自结果、失败对照以及实际执行时长。

## 7. 验收标准

| ID | 可观察的通过条件 | owner_stage |
| --- | --- | --- |
| AC-01 | 可重放测量给出样稿、运行时/模板版本、重复次数、分段结果和一份带证据的主因结论。若热点位于 AutoMan 运行时，写明最小输入、实际入口和影响，向 AutoMan 关联修复号；若位于模板，记录 AutoDown 下一步和可验证的预期。 | work |

## 8. 执行步骤

有原生 TODO 工具时登记 T-01、T-02。后续使用本仓对应的独立计划工作树。

- [ ] T-01 重放上游入口并冻结最小复现
  - owner_stage 为 work。用上述 AutoPub 既有用例和当前上游版本对照，记录已纠正或仍在的结果及精确代码位置。关联 AC-01。
- [ ] T-02 复现并按阶段归因
  - owner_stage 为 work，依赖 T-01。按 §6 验收，在本计划留可重放回执并给 AutoPub 消费侧验证入口。关联 AC-01。

## 9. 复审记录

2026-12-10 取号。stage 为 new，PLAN-088 r1，outcome 为 pass（草案就绪），next 为 T-01。当前没有产品实现或验证结果。

## 10. 待澄清事项

T-01 核实当前主检出与历史复现之间的差异。AutoMan 归属由分段基准确定。
