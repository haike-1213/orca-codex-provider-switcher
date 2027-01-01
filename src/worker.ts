import fs from 'node:fs'
import path from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  applySelection,
  addProviderPreset,
  cloneProvider,
  setProviderToken,
  removeProvider,
  parseSnapshot,
  readConfigText,
  resolveConfigPath,
  setTopLevelString,
  writeConfigText,
  type CodexConfigSnapshot,
  type ProviderInfo
} from './config'
import { getTopLevelString } from './config'
import { hostLabel, websiteUrl } from './hosts'
import { CONFIG_PRESETS } from './presets'
import type { CodexState, ExecutorSyncResult, ModelInfo } from './protocol'
import { fetchProviderUsage } from './usage'
import { refreshOrcaClaudeModels, syncClaudeModelPicker } from './executors'
import { listInstalledAgents, probeOrcaCli } from './orca-cli'
import { checkSelfUpdate, probeSelfInstall, updateSelfPlugin } from './self-update'

function resolveWebsiteUrl(provider: ProviderInfo): string | null {
  const fromPreset = CONFIG_PRESETS.find(
    (preset) =>
      preset.id === provider.id ||
      preset.baseUrl === provider.baseUrl ||
      preset.modelCatalogUrl === provider.modelCatalogUrl
  )
  return websiteUrl(provider.baseUrl || provider.modelCatalogUrl, provider.websiteUrl || fromPreset?.websiteUrl)
}

const UPDATE_NOTIFIED_KEY = 'updateNotifiedVersion'

const LAST_MODELS = 'lastModelsByProvider'

/** Orca validates panel RPC answers with z.json(); `undefined` fields are rejected. */
function asPluginJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function executorResult(
  id: ExecutorSyncResult['id'],
  label: string,
  ok: boolean,
  detail: string,
  path?: string
): ExecutorSyncResult {
  return path ? { id, label, ok, detail, path } : { id, label, ok, detail }
}

function toPublicState(snapshot: CodexConfigSnapshot): CodexState {
  return {
    configPath: snapshot.configPath,
    modelProvider: snapshot.modelProvider,
    model: snapshot.model,
    reviewModel: snapshot.reviewModel,
    providers: snapshot.providers.map((p) => ({
      id: p.id,
      name: p.name,
      baseUrl: p.baseUrl,
      modelCatalogUrl: p.modelCatalogUrl,
      host: hostLabel(p.baseUrl || p.modelCatalogUrl),
      envKey: p.envKey,
      websiteUrl: resolveWebsiteUrl(p),
      hasToken: Boolean(p.bearerToken)
    }))
  }
}

function loadState(): CodexState {
  const configPath = resolveConfigPath()
  const text = readConfigText(configPath)
  return toPublicState(parseSnapshot(text, configPath))
}

function findProvider(providers: ProviderInfo[], id: string): ProviderInfo {
  const provider = providers.find((p) => p.id === id)
  if (!provider) {
    throw Object.assign(new Error(`未知供应商: ${id}`), { code: 'unknown_provider' })
  }
  return provider
}

async function listModelsForProvider(provider: ProviderInfo): Promise<{
  models: ModelInfo[]
  source: 'catalog' | 'empty' | 'error'
  error?: string
}> {
  const url = provider.modelCatalogUrl || (provider.baseUrl ? `${provider.baseUrl.replace(/\/$/, '')}/models` : null)
  if (!url) return { models: [], source: 'empty', error: '没有 model_catalog_url / base_url' }
  if (!provider.bearerToken) {
    return {
      models: [],
      source: 'empty',
      error: provider.envKey ? `未设置环境变量 ${provider.envKey}` : '该供应商没有 bearer token'
    }
  }

  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${provider.bearerToken}`,
        Accept: 'application/json',
        ...provider.headers
      },
      signal: AbortSignal.timeout(20_000)
    })
    if (!response.ok) {
      return { models: [], source: 'error', error: `目录请求失败 HTTP ${response.status}` }
    }
    const json = (await response.json()) as {
      data?: Array<{ id?: string; display_name?: string; owned_by?: string }>
    }
    const models = (json.data ?? [])
      .map((item) => {
        const id = typeof item.id === 'string' ? item.id : ''
        const displayName = typeof item.display_name === 'string' ? item.display_name : null
        return {
          id,
          displayName: displayName && displayName !== id ? displayName : null,
          ownedBy: typeof item.owned_by === 'string' ? item.owned_by : null
        }
      })
      .filter((item) => item.id)
      .sort((a, b) => a.id.localeCompare(b.id))
    return { models, source: models.length ? 'catalog' : 'empty' }
  } catch (error) {
    return {
      models: [],
      source: 'error',
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function modelSlug(modelId: string): string {
  // Codex sends `slug` as the API model ID; preserve it exactly.
  return modelId
}

function defaultCodexModelsPath(configPath: string): string {
  return path.join(path.dirname(configPath), 'models.json')
}

function syncCodexModelsJson(
  configPath: string,
  provider: ProviderInfo,
  models: ModelInfo[]
): ExecutorSyncResult & { added: number; replaced: number; total: number; models: ModelInfo[] } {
  const text = readConfigText(configPath)
  const configuredPath = getTopLevelString(text, 'model_catalog_json')
  const catalogPath = configuredPath || defaultCodexModelsPath(configPath)
  const ensuredCatalogKey = !configuredPath
  let catalog: { models?: unknown[] } = {}
  if (fs.existsSync(catalogPath)) {
    try {
      catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8')) as { models?: unknown[] }
    } catch {
      return {
        id: 'codex',
        label: 'Codex',
        ok: false,
        detail: 'models.json 不是有效 JSON，未写入',
        path: catalogPath,
        added: 0,
        replaced: 0,
        total: 0,
        models
      }
    }
  }
  const existing = Array.isArray(catalog.models) ? catalog.models : []
  const template = existing.find((item) => item && typeof item === 'object') as Record<string, unknown> | undefined
  const sourceDescription = (modelId: string) => `供应商同步 · ${provider.name} · ${modelId}`
  const sourceDisplayName = (model: ModelInfo) => `${provider.name} · ${model.displayName || model.id}`
  const addedModels = models.map((model, index) => ({
    ...(template ? { ...template } : {}),
    slug: modelSlug(model.id),
    display_name: sourceDisplayName(model),
    description: sourceDescription(model.id),
    priority: index,
    visibility: 'list',
    supported_in_api: true
  }))
  const supplier = addedModels as Record<string, unknown>[]
  supplier.sort((a, b) => {
    const da = String(a.description || '').split(' · ')
    const db = String(b.description || '').split(' · ')
    return (da[1] || '').localeCompare(db[1] || '') || String(a.slug || '').localeCompare(String(b.slug || ''))
  })
  const orderedSupplier = supplier.map((item, index) => ({ ...item, priority: index }))
  const next = { ...catalog, models: orderedSupplier }
  fs.mkdirSync(path.dirname(catalogPath), { recursive: true })
  const backup = `${catalogPath}.${new Date().toISOString().replace(/[:.]/g, '-')}.bak`
  if (fs.existsSync(catalogPath)) fs.copyFileSync(catalogPath, backup)
  const tmp = `${catalogPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, catalogPath)
  if (ensuredCatalogKey) {
    writeConfigText(setTopLevelString(text, 'model_catalog_json', catalogPath), configPath)
  }
  return {
    id: 'codex',
    label: 'Codex',
    ok: true,
    detail: ensuredCatalogKey
      ? `已写入 ${catalogPath}，并补上 model_catalog_json（${addedModels.length} 个）`
      : `已替换 models.json（保留 ${addedModels.length}，移除 ${existing.length}）`,
    path: catalogPath,
    added: addedModels.length,
    replaced: existing.length,
    total: next.models.length,
    models
  }
}

async function syncModelsToExecutors(
  configPath: string,
  providerId: string
): Promise<{
  models: ModelInfo[]
  added: number
  replaced: number
  total: number
  path: string
  executors: ExecutorSyncResult[]
}> {
  const text = readConfigText(configPath)
  const snapshot = parseSnapshot(text, configPath)
  const provider = findProvider(snapshot.providers, providerId)
  const result = await listModelsForProvider(provider)
  if (result.source !== 'catalog' || result.models.length === 0) {
    throw Object.assign(new Error(result.error || '模型目录为空，未写入执行器模型列表'), {
      code: 'model_catalog_empty'
    })
  }

  const defaultModel = snapshot.modelProvider === providerId ? snapshot.model : result.models[0]?.id
  const executors: ExecutorSyncResult[] = []

  const codex = syncCodexModelsJson(configPath, provider, result.models)
  executors.push(
    executorResult(codex.id, codex.label, codex.ok, codex.detail, codex.path)
  )

  const claude = syncClaudeModelPicker(provider, result.models, defaultModel)
  executors.push(
    executorResult(claude.id, claude.label, claude.ok, claude.detail, claude.path)
  )
  // Do not await Orca probe here — it can take tens of seconds and freezes the
  // panel request (Orca then suspends the panel as unresponsive).
  if (claude.ok) {
    void refreshOrcaClaudeModels().then((probe) => {
      if (!probe.ok) {
        console.warn(`[执行器供应商] Claude/Orca 探测：${probe.detail}`)
      }
    })
    executors.push(
      executorResult('claude', 'Claude / Orca', true, '已后台触发 Orca Claude 模型探测（不阻塞面板）')
    )
  }

  if (!executors.some((item) => item.ok)) {
    throw Object.assign(new Error(executors.map((item) => `${item.label}: ${item.detail}`).join('；')), {
      code: 'executor_sync_failed'
    })
  }

  return {
    models: result.models,
    added: codex.added || result.models.length,
    replaced: codex.replaced,
    total: codex.total || result.models.length,
    path: codex.path || claude.path || '',
    executors
  }
}

function providerDisplayName(state: CodexState): string {
  const match = state.providers.find((p) => p.id === state.modelProvider)
  return match?.name || state.modelProvider || '?'
}

async function updateStatusBar(orca: OrcaWorkerApi, state: CodexState): Promise<void> {
  const providerName = providerDisplayName(state)
  const model = state.model ?? '?'
  try {
    await orca.host.call('statusBar.update', {
      id: 'codex-provider',
      text: providerName.slice(0, 64),
      tooltip: `执行器供应商: ${providerName}\n模型: ${model}\n${state.configPath}`,
      visible: true
    })
  } catch {
    // optional
  }
}

async function notify(orca: OrcaWorkerApi, title: string, body: string): Promise<void> {
  try {
    await orca.host.call('notifications.show', { title, body })
  } catch {
    // optional
  }
}

async function readLastModels(orca: OrcaWorkerApi): Promise<Record<string, string>> {
  const value = await orca.storage.get(LAST_MODELS)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && item.trim()) out[key] = item.trim()
  }
  return out
}

async function writeLastModel(
  orca: OrcaWorkerApi,
  providerId: string,
  model: string
): Promise<Record<string, string>> {
  const next = { ...(await readLastModels(orca)), [providerId]: model }
  await orca.storage.set(LAST_MODELS, next)
  return next
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('codex.getConfigText', async () => {
    const configPath = resolveConfigPath()
    return asPluginJson({ configPath, text: readConfigText(configPath) })
  })

  orca.panels.handle('codex.saveConfig', async ({ text }) => {
    const configPath = resolveConfigPath()
    writeConfigText(text, configPath)
    const state = toPublicState(parseSnapshot(text, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    await updateStatusBar(orca, state)
    return asPluginJson(state)
  })

  orca.panels.handle('codex.setProviderToken', async ({ providerId, token, envKey }) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = setProviderToken(current, providerId, token, envKey)
    writeConfigText(nextText, configPath)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    await updateStatusBar(orca, state)
    return asPluginJson(state)
  })

  orca.panels.handle('codex.removeProvider', async ({ providerId }) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = removeProvider(current, providerId)
    writeConfigText(nextText, configPath)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    await updateStatusBar(orca, state)
    return asPluginJson(state)
  })

  orca.panels.handle('codex.cloneProvider', async ({ sourceProviderId, id, name, token }) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = cloneProvider(current, { sourceProviderId, id, name, token })
    writeConfigText(nextText, configPath)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    await updateStatusBar(orca, state)
    return asPluginJson(state)
  })

  orca.panels.handle('codex.getState', async () => {
    const state = loadState()
    await updateStatusBar(orca, state)
    return asPluginJson(state)
  })

  orca.panels.handle('codex.listModels', async ({ providerId }) => {
    const configPath = resolveConfigPath()
    const snapshot = parseSnapshot(readConfigText(configPath), configPath)
    const provider = findProvider(snapshot.providers, providerId)
    return asPluginJson(await listModelsForProvider(provider))
  })

  orca.panels.handle('codex.syncModels', async ({ providerId }) => {
    return asPluginJson(await syncModelsToExecutors(resolveConfigPath(), providerId))
  })

  orca.panels.handle('codex.getLastModels', async () =>
    asPluginJson({
      byProvider: await readLastModels(orca)
    })
  )

  orca.panels.handle('codex.setLastModel', async ({ providerId, model }) =>
    asPluginJson({
      byProvider: await writeLastModel(orca, providerId, model)
    })
  )

  orca.panels.handle('codex.getUsage', async (input = {}) => {
    const configPath = resolveConfigPath()
    const snapshot = parseSnapshot(readConfigText(configPath), configPath)
    const wanted = input.providerId
    const targets = wanted
      ? [findProvider(snapshot.providers, wanted)]
      : snapshot.providers
    const usages = await Promise.all(targets.map((provider) => fetchProviderUsage(provider)))

    return asPluginJson({ usages })
  })

  orca.panels.handle('codex.apply', async ({ providerId, model, reviewModel }) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = applySelection(current, {
      providerId,
      model,
      reviewModel: reviewModel === undefined ? model : reviewModel
    })
    writeConfigText(nextText, configPath)
    await writeLastModel(orca, providerId, model)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    await updateStatusBar(orca, state)
    void notify(
      orca,
      '执行器供应商已切换',
      `${providerDisplayName(state)} · ${state.model}\n请重启相关执行器会话后生效。`
    )
    return asPluginJson(state)
  })

  orca.panels.handle('codex.addPreset', async (input) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = addProviderPreset(current, input)
    if (nextText !== current) writeConfigText(nextText, configPath)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', asPluginJson(state))
    return asPluginJson(state)
  })

  orca.panels.handle('codex.updatePlugin', async () => {
    const result = await updateSelfPlugin()
    if (result.ok) {
      void notify(orca, '执行器供应商已更新', result.message)
      if (result.status === 'updated' && result.version) {
        await orca.storage.set(UPDATE_NOTIFIED_KEY, result.version)
      }
    }
    return asPluginJson(result)
  })

  orca.panels.handle('codex.checkUpdate', async () => asPluginJson(await checkSelfUpdate()))

  orca.panels.handle('codex.probeCli', async () => {
    const [cli, install] = await Promise.all([probeOrcaCli(), probeSelfInstall()])
    const agentsProbe = cli.available
      ? await listInstalledAgents()
      : {
          ok: false as const,
          agents: [] as Array<{ id: string; name: string; default: boolean }>,
          error: cli.error || 'orca CLI 不可用，无法列出 Agent CLI',
          checkedAt: Date.now()
        }
    const parts: string[] = []
    if (cli.available) {
      parts.push(cli.version ? `orca CLI 可用 · ${cli.version}` : 'orca CLI 可用')
    } else {
      parts.push(cli.error || 'orca CLI 不可用')
    }
    if (install.isLocalPath) {
      parts.push(`安装源：本地路径${install.sourcePath ? `（${install.sourcePath}）` : ''}`)
    } else if (install.sourceKind) {
      parts.push(`安装源：${install.sourceKind}`)
    }
    if (agentsProbe.ok) {
      parts.push(
        agentsProbe.agents.length
          ? `Agent CLI ${agentsProbe.agents.length} 个`
          : '未检测到可用 Agent CLI'
      )
    } else if (agentsProbe.error) {
      parts.push(`Agent CLI：${agentsProbe.error}`)
    }
    return asPluginJson({
      ok: cli.ok,
      available: cli.available,
      bin: cli.bin,
      version: cli.version,
      ...(cli.error ? { error: cli.error } : {}),
      checkedAt: cli.checkedAt,
      agents: agentsProbe.agents,
      ...(agentsProbe.error ? { agentsError: agentsProbe.error } : {}),
      install,
      message: parts.join('；')
    })
  })

  async function maybeNotifyUpdateAvailable(): Promise<void> {
    try {
      const check = await checkSelfUpdate()
      if (!check.ok || !check.available || !check.latestVersion) return
      const already = await orca.storage.get(UPDATE_NOTIFIED_KEY)
      if (already === check.latestVersion) return
      await orca.storage.set(UPDATE_NOTIFIED_KEY, check.latestVersion)
      void notify(
        orca,
        '执行器供应商有新版本',
        `${check.message}\n打开面板点「更新插件」即可升级。`
      )
    } catch {
      // optional
    }
  }

  try {
    void updateStatusBar(orca, loadState())
  } catch {
    // config may be missing
  }
  void maybeNotifyUpdateAvailable()
}
