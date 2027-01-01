import {
  GITHUB_REPO,
  PACKAGE_VERSION,
  PLUGIN_ID,
  REMOTE_MANIFEST_URL,
  compareSemver,
  parseOrcaJson,
  runOrca
} from './orca-cli'

export type PluginUpdateResult = {
  ok: boolean
  status: 'updated' | 'up-to-date' | 'approval_required' | 'error'
  pluginKey?: string
  version?: string
  previousVersion?: string
  message: string
  approveCommand?: string
}

export type PluginUpdateCheck = {
  ok: boolean
  available: boolean
  currentVersion: string
  latestVersion: string | null
  pluginKey?: string
  message: string
  checkedAt: number
}

type ListedPlugin = {
  pluginKey: string
  version?: string
  isDev?: boolean
  panels?: Array<{ id?: string }>
  source?: { kind?: string; path?: string; reference?: string }
}

type ListResponse = {
  ok?: boolean
  result?: { plugins?: ListedPlugin[] }
  error?: { code?: string; message?: string }
}

type UpdateResponse = {
  ok?: boolean
  result?: {
    status?: string
    reason?: string
    pluginKey?: string
    version?: string
    previousVersion?: string
    approval?: string
  }
  error?: {
    code?: string
    message?: string
    data?: {
      fingerprint?: string
      approveCommand?: string
      failed?: Array<{ pluginKey?: string; message?: string; code?: string }>
    }
  }
}

function isSelfPlugin(plugin: ListedPlugin): boolean {
  if (plugin.pluginKey === PLUGIN_ID || plugin.pluginKey.endsWith(`.${PLUGIN_ID}`)) return true
  return Boolean(plugin.panels?.some((panel) => panel.id === PLUGIN_ID))
}

async function listSelfPlugins(): Promise<{ plugins: ListedPlugin[]; error?: string }> {
  const cli = await runOrca(['plugin', 'list', '--json'], { timeoutMs: 30_000 })
  if (cli.error && !cli.stdout.trim()) {
    return { plugins: [], error: cli.error }
  }
  const parsed = parseOrcaJson<ListResponse>(cli.stdout)
  if (!parsed?.result?.plugins) {
    return {
      plugins: [],
      error: cli.error || parsed?.error?.message || '无法解析 orca plugin list 输出'
    }
  }
  return { plugins: parsed.result.plugins.filter(isSelfPlugin) }
}

async function fetchRemoteVersion(): Promise<{ version: string | null; error?: string }> {
  try {
    const response = await fetch(REMOTE_MANIFEST_URL, {
      headers: { Accept: 'application/json', 'User-Agent': 'fm-orca-codex-provider-switcher' },
      signal: AbortSignal.timeout(15_000)
    })
    if (!response.ok) {
      return { version: null, error: `读取 GitHub 清单失败 HTTP ${response.status}` }
    }
    const json = (await response.json()) as { version?: unknown }
    const version = typeof json.version === 'string' ? json.version.trim() : ''
    if (!version) return { version: null, error: 'GitHub 清单没有 version' }
    return { version }
  } catch (error) {
    return {
      version: null,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function pickInstalled(plugins: ListedPlugin[]): ListedPlugin | null {
  if (plugins.length === 0) return null
  return [...plugins].sort((a, b) => Number(b.isDev) - Number(a.isDev))[0] ?? null
}

export type PluginInstallProbe = {
  pluginKey: string | null
  version: string | null
  sourceKind: string | null
  sourcePath: string | null
  sourceReference: string | null
  isLocalPath: boolean
  isDev: boolean
  error?: string
}

/** Describe how this plugin is installed (local-path vs GitHub, etc.). */
export async function probeSelfInstall(): Promise<PluginInstallProbe> {
  const listed = await listSelfPlugins()
  const installed = pickInstalled(listed.plugins)
  if (!installed) {
    return {
      pluginKey: null,
      version: null,
      sourceKind: null,
      sourcePath: null,
      sourceReference: null,
      isLocalPath: false,
      isDev: false,
      error: listed.error || '未找到本插件安装'
    }
  }
  const kind = installed.source?.kind?.trim() || null
  const reference = installed.source?.path || installed.source?.reference || null
  const isLocalPath = kind === 'local-path' || Boolean(installed.isDev)
  return {
    pluginKey: installed.pluginKey,
    version: installed.version?.trim() || null,
    sourceKind: kind,
    sourcePath: isLocalPath ? reference : null,
    sourceReference: reference,
    isLocalPath,
    isDev: Boolean(installed.isDev),
    ...(listed.error ? { error: listed.error } : {})
  }
}

/** Compare installed version with GitHub `main` manifest. */
export async function checkSelfUpdate(): Promise<PluginUpdateCheck> {
  const checkedAt = Date.now()
  const listed = await listSelfPlugins()
  const installed = pickInstalled(listed.plugins)
  const currentVersion = installed?.version?.trim() || PACKAGE_VERSION
  const remote = await fetchRemoteVersion()
  if (!remote.version) {
    return {
      ok: false,
      available: false,
      currentVersion,
      latestVersion: null,
      pluginKey: installed?.pluginKey,
      message: remote.error || listed.error || '无法检查更新',
      checkedAt
    }
  }
  const available = compareSemver(remote.version, currentVersion) > 0
  return {
    ok: true,
    available,
    currentVersion,
    latestVersion: remote.version,
    pluginKey: installed?.pluginKey,
    message: available
      ? `发现新版本 ${remote.version}（当前 ${currentVersion}）`
      : `已是最新 ${currentVersion}`,
    checkedAt
  }
}

function formatUpdateMessage(result: NonNullable<UpdateResponse['result']>): string {
  const key = result.pluginKey || PLUGIN_ID
  const version = result.version ? ` ${result.version}` : ''
  if (result.status === 'updated') {
    const from =
      result.previousVersion && result.previousVersion !== result.version
        ? `（原 ${result.previousVersion}）`
        : ''
    return `已更新 ${key}${version}${from}。请重新打开面板或重启插件后生效。`
  }
  if (result.status === 'up-to-date') {
    return `${key}${version} 已是最新${result.reason ? `：${result.reason}` : ''}`
  }
  return `${key}${version}：${result.reason || result.status || '完成'}`
}

function approvalMessage(parsed: UpdateResponse, fallback: string): PluginUpdateResult {
  const failed = parsed.error?.data?.failed?.[0]
  const message =
    failed?.message ||
    parsed.error?.message ||
    fallback ||
    '更新需要重新授权'
  const fingerprint = parsed.error?.data?.fingerprint
  const approveCommand =
    parsed.error?.data?.approveCommand ||
    (fingerprint
      ? `orca plugin update ${failed?.pluginKey || PLUGIN_ID} --approve ${fingerprint}`
      : undefined)
  return {
    ok: false,
    status: 'approval_required',
    pluginKey: failed?.pluginKey,
    message: approveCommand ? `${message}\n请在终端执行：\n${approveCommand}` : message,
    approveCommand
  }
}

async function updateOne(pluginKey: string): Promise<PluginUpdateResult> {
  const cli = await runOrca(['plugin', 'update', pluginKey, '--json'], { timeoutMs: 180_000 })
  const parsed = parseOrcaJson<UpdateResponse>(cli.stdout) || parseOrcaJson<UpdateResponse>(cli.stderr)

  if (parsed?.error?.code === 'approval_required' || cli.code === 3) {
    return approvalMessage(parsed || {}, cli.error || '更新需要重新授权')
  }

  if (parsed?.ok && parsed.result) {
    const status =
      parsed.result.status === 'updated'
        ? 'updated'
        : parsed.result.status === 'up-to-date'
          ? 'up-to-date'
          : 'updated'
    return {
      ok: true,
      status,
      pluginKey: parsed.result.pluginKey || pluginKey,
      version: parsed.result.version,
      previousVersion: parsed.result.previousVersion,
      message: formatUpdateMessage(parsed.result)
    }
  }

  if (cli.ok && parsed?.result) {
    return {
      ok: true,
      status: parsed.result.status === 'up-to-date' ? 'up-to-date' : 'updated',
      pluginKey: parsed.result.pluginKey || pluginKey,
      version: parsed.result.version,
      previousVersion: parsed.result.previousVersion,
      message: formatUpdateMessage(parsed.result)
    }
  }

  return {
    ok: false,
    status: 'error',
    pluginKey,
    message:
      parsed?.error?.message ||
      cli.error ||
      `更新 ${pluginKey} 失败`
  }
}

/** Prefer the running install of this plugin; fall back to GitHub source install. */
export async function updateSelfPlugin(): Promise<PluginUpdateResult> {
  const listed = await listSelfPlugins()
  if (listed.error && listed.plugins.length === 0) {
    return { ok: false, status: 'error', message: listed.error }
  }

  if (listed.plugins.length === 0) {
    const install = await runOrca(
      ['plugin', 'install', GITHUB_REPO, '--json'],
      { timeoutMs: 180_000 }
    )
    const parsed =
      parseOrcaJson<UpdateResponse>(install.stdout) || parseOrcaJson<UpdateResponse>(install.stderr)
    if (parsed?.error?.code === 'approval_required' || install.code === 3) {
      return approvalMessage(parsed || {}, install.error || '安装需要授权')
    }
    if (install.ok || parsed?.ok) {
      const version = parsed?.result?.version
      return {
        ok: true,
        status: 'updated',
        pluginKey: parsed?.result?.pluginKey,
        version,
        message: `未找到已安装副本，已从 GitHub 安装${version ? ` ${version}` : ''}。`
      }
    }
    return {
      ok: false,
      status: 'error',
      message: parsed?.error?.message || install.error || '未找到本插件安装，且无法从 GitHub 安装'
    }
  }

  // Dev/local first, then any other publisher copy.
  const ordered = [...listed.plugins].sort((a, b) => Number(b.isDev) - Number(a.isDev))
  const results: PluginUpdateResult[] = []
  for (const plugin of ordered) {
    results.push(await updateOne(plugin.pluginKey))
  }

  const updated = results.find((item) => item.status === 'updated')
  if (updated) return updated
  const approval = results.find((item) => item.status === 'approval_required')
  if (approval) return approval
  const ok = results.find((item) => item.ok)
  if (ok) return ok
  return results[0] ?? { ok: false, status: 'error', message: '更新失败' }
}
