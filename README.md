# Codex 供应商切换

Orca 侧栏插件：一键切换 Codex 的 `model_provider` / `model`，并查看各站余额与官网。

读写 `~/.codex/config.toml`（或 `$CODEX_HOME/config.toml`）。**只影响新开的 Codex 会话**，已有会话需重启。

## Features

- 列出全部 `[model_providers.*]`，显示供应商名与余额
- 点一下未启用的供应商即可切换（沿用常用/当前模型）
- 模型用下拉框选择（无需滚动长列表）；也可输入自定义模型 ID
- 拉取 `/v1/usage` 显示余额 / 今日用量
- 一键打开各站官网
- 状态栏显示当前供应商 · 余额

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
