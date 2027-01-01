# 执行器供应商

Orca 侧栏插件：一键切换执行器供应商（读写 Codex `model_provider` / `model`），并把当前供应商的模型目录同步到支持的执行器，同时查看各站余额与官网。

读写 `~/.codex/config.toml`（或 `$CODEX_HOME/config.toml`）。**只影响新开的会话**，已有会话需重启。

「同步到执行器模型列表」当前支持：**Codex**（`model_catalog_json` / `models.json`）、**Claude**（`~/.claude/settings.json` 的 `modelPicker`）。暂不写入 OpenCode / Kimi / Agent。

## Features

- 每个供应商一行：名称、模型数、今日用量、余额、启用或查看
- 在最右侧点「启用」切换供应商（沿用常用/当前模型）
- 模型用下拉框选择（无需滚动长列表）；也可输入自定义模型 ID
- 拉取 `/v1/usage` 显示余额 / 今日用量
- 余额默认隐藏，点击 `****` 或将焦点移到余额按钮后按 Enter / 空格显示，再按一次隐藏。仅保存已显示的供应商 ID，刷新和重新打开后仍生效
- 点击有链接的供应商名称打开官网
- 状态栏显示当前执行器供应商，提示中包含模型，不显示余额
- 「同步到执行器模型列表」写入 Codex `models.json` 与 Claude `modelPicker`（直写 `ANTHROPIC_AUTH_TOKEN`、跳过 image/embedding、沿用当前对话模型并优先 `gpt-6.3-astra` 等默认、拉长首包超时），并尽量触发 Orca 对 Claude 的模型探测
- 面板标题旁「更新插件」：执行 `orca plugin update`（本地/dev 重拷文件夹，Git 安装拉最新分支或版本标签）；若本机没有安装副本则尝试 `orca plugin install haike-1213/fm-orca-codex-provider-switcher`
- 打开面板与启动 worker 时对照 GitHub `main` 的版本；有新版本会在面板提示，并桌面通知一次

## Install

```sh
orca plugin install haike-1213/fm-orca-codex-provider-switcher
# or a local folder
orca plugin install .
orca plugin open haike-1213.codex-provider-switcher --panel codex-provider-switcher
```

安装时会请求 `trusted-worker` 授权：插件在本机 Node 进程中运行，以便读取供应商配置（含各站 token）并写入执行器模型目录。请只从你信任的来源安装。

## Develop

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin install . --approve <fingerprint>
orca plugin open local.codex-provider-switcher --panel codex-provider-switcher
orca plugin dev watch . --check
```

## License

MIT

## 预置 API 供应商

面板提供 ModelGateway、飞速 API、Pixel API 三个预置项，点击“加入配置”会写入公开的 `base_url`、`model_catalog_url`、`env_key` 和 `wire_api`，不会写入密钥。价格与接口可用性以供应商页面为准。

## Orca 模型列表限制

Orca 当前公开插件 API / host.call 没有统一的「注册任意执行器模型」接口。本插件对 **Codex** 写 `model_catalog_json`，对 **Claude** 写 `settings.json` 的 `modelPicker` 并尽量调用 `orca agent models --agent claude` 刷新；OpenCode / Kimi / Agent 暂不写入。配置变更后需重启相关执行器会话。
