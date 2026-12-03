# AutoDown APE 宿主契约（PLAN-1198, SD-03）

`jade-garden/back/server`（`jade-garden-back`）作为 APE 第二真实宿主（`host_id = "autodown"`），复用 `auto-ape` 与 AutoEdit 相同的包格式、目录事务与校验合同，并与 `autoedit` 维持完全隔离的目录与授权生命周期。

## 存储与隔离策略

- 设置环境变量 `AUTO_APE_ROOT` 时启用 APE 宿主；未设置时保持既有服务行为（`/api/ape/status` 返回 `enabled: false`，`/api/ape/outline/*` 返回空列表）。
- 目录固定落在 `<AUTO_APE_ROOT>/hosts/autodown/catalog.json`（`PackageStore::for_host(root, "autodown")`），与 `<AUTO_APE_ROOT>/hosts/autoedit/` 完全隔离：在 `autoedit` 安装、更新、撤销或卸载均不影响 `autodown`，反之亦然。
- 扩展点登记表使用 `ExtensionRegistry::autodown_default()`（仅允许 `editor.outline/v1` + `Payload::Resource`）。发往错误宿主（如 `host: "autoedit"`）或未登记扩展点（如 `editor.syntax/v1`、未知主版本）的包在准入与执行期均被拒绝。

## HTTP 消费入口

- `GET /api/ape/status`：返回 `{ enabled, host: "autodown", revision, packages }`，反映当前已持久化目录修订号、已安装包元信息及 `authorized` 状态，重启后可从 `catalog.json` 原样恢复。
- `GET /api/ape/outline/{*path}`：读取当前工作区 `wiki/<path>` 的 Markdown 文档（按文件后缀路由，默认 `.md`），经 `OutlineProvider` + `validate_outline` 校验后返回 `{ host: "autodown", enabled, revision, generation, package, items }`（每项含 `title`、`level`、`start`、`end` 及 0 基行号 `line`）；若对应插件已被撤销（`revoke`）或未安装，返回 `items: []`。
