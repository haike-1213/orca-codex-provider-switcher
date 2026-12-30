# Orca 自定义模型/供应商注册 API：Feature Request 草案

## 背景与用例

插件可以读取 Codex `config.toml`，并从供应商 `model_catalog_url` 获取模型；但无法把这些 provider/model 注入 Orca 的全局 Agent 模型列表。用户需要在 Orca 的 Codex 启动器中直接选择已配置供应商和模型，避免重复维护。

## 建议 API

- `models.list({ agent, workspaceId? })`：返回当前有效模型及来源。
- `models.registerProvider({ agent, scope: "workspace"|"global", id, name, baseUrl, modelCatalogUrl, wireApi, authRef })`：注册或幂等更新 provider；`authRef` 只允许环境变量名或 Orca Secrets 引用，不接受明文 token。
- `models.refresh({ agent, providerId? })`：重新探测目录并返回结果、错误和时间戳。
- 事件 `models.changed`：provider/model 列表变化时通知插件和 UI。
- 可选 `models.unregisterProvider`：仅移除插件自己注册的条目。

## 权限与兼容性

新增能力 `models:read`、`models:write`、`secrets:use`；明确 workspace/global 作用域、冲突优先级和来源标记。旧版通过 `ui.has()` 或 API 版本探测；不支持时插件回退到现有 Codex 配置流程。

## 证据

当前公开 typings（`\.orca\types\orca-host\index.d.ts`、`\.orca\types\orca\index.d.ts`）没有 provider/model 注册或刷新 host API；`orca agent models --help` 只有只读查询，`--model` 仅用于启动 Agent。实测 `orca agent models --agent codex --json` 返回 `origin: probe`，模型由 Orca/Codex 自身探测。

## 当前替代方案

本插件继续写入 `~/.codex/config.toml`，在自身面板实时读取 `model_catalog_url`；配置变化后重启 Codex 会话，由 Orca 自身重新探测模型列表。
