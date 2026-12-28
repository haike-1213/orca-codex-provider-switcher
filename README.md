# Codex 供应商切换

Orca 侧栏插件：一键切换 Codex 的 `model_provider` / `model`，并查看各站余额与官网。

读写 `~/.codex/config.toml`（或 `$CODEX_HOME/config.toml`）。**只影响新开的 Codex 会话**，已有会话需重启。

## Features

- 每个供应商一行：名称、模型数、今日用量、余额、启用或查看
- 在最右侧点「启用」切换供应商（沿用常用/当前模型）
- 模型用下拉框选择（无需滚动长列表）；也可输入自定义模型 ID
- 拉取 `/v1/usage` 显示余额 / 今日用量
- 余额默认隐藏，点击 `****` 或将焦点移到余额按钮后按 Enter / 空格显示，再按一次隐藏。仅保存已显示的供应商 ID，刷新和重新打开后仍生效
- 点击有链接的供应商名称打开官网
- 状态栏显示当前供应商，提示中包含模型，不显示余额

## Install

```sh
orca plugin install haike-1213/orca-codex-provider-switcher
# or a local folder
orca plugin install .
orca plugin open haike-1213.codex-provider-switcher --panel codex-provider-switcher
```

安装时会请求 `trusted-worker` 授权：插件在本机 Node 进程中运行，以便读取你的 Codex 配置（含各站 token）。请只从你信任的来源安装。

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
