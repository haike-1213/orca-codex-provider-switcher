import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  files,
  Heading,
  host,
  IconButton,
  Input,
  Link,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import type { CodexState, ModelInfo, ProviderInfo, ProviderUsage } from './protocol'
import { formatMoney } from './format'
import { CONFIG_PRESETS, type ConfigPreset } from './presets'
import { supportedExecutorsHint } from './executor-support'

const state = atom<CodexState | null>(null)
const loading = atom(false)
const modelsLoading = atom(false)
const usageLoading = atom(false)
const countsLoading = atom(false)
const applying = atom(false)
const updatingPlugin = atom(false)
const updateCheck = atom<{
  available: boolean
  currentVersion: string
  latestVersion: string | null
  message: string
} | null>(null)
const updateCheckLoading = atom(false)
const cliProbe = atom<{
  available: boolean
  bin: string | null
  version: string | null
  message: string
  error?: string
  agents: Array<{ id: string; name: string; default: boolean }>
  agentsError?: string
  install: {
    pluginKey: string | null
    version: string | null
    sourceKind: string | null
    sourcePath: string | null
    sourceReference: string | null
    isLocalPath: boolean
    isDev: boolean
    error?: string
  }
} | null>(null)
const cliProbeLoading = atom(false)
const addingPreset = atom(false)
const configText = atom('')
const configSaving = atom(false)
const editingTokenProvider = atom<string | null>(null)
const tokenDraft = atom('')
const tokenVisible = atom(false)
const tokenSaving = atom(false)
const cloningProvider = atom<string | null>(null)
const cloneId = atom('')
const cloneName = atom('')
const cloneToken = atom('')
const cloneTokenVisible = atom(false)
const cloneSaving = atom(false)
const hiddenPresets = atom<string[]>('hidden-presets', [], { persist: 'plugin' })
const customPresets = atom<ConfigPreset[]>('custom-presets', [], { persist: 'plugin' })
const customFormOpen = atom(false)
const customId = atom('')
const customName = atom('')
const customWebsiteUrl = atom('')
const customBaseUrl = atom('')
const customModelCatalogUrl = atom('')
const customEnvKey = atom('')
const customWireApi = atom('responses')
const usageAttemptAt = atom<number | null>(null)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)

const selectedProvider = atom('')
const selectedModel = atom('')
const modelQuery = atom('')
const models = atom<ModelInfo[]>([])
const modelsNote = atom<string | null>(null)
const lastModels = atom<Record<string, string>>({})
const usages = atom<Record<string, ProviderUsage>>({})
const modelCounts = atom<Record<string, number | null>>({})
const syncReview = atom('sync-review', true, { persist: 'plugin' })
const visibleBalances = atom<string[]>('visible-balances', [], { persist: 'plugin' })
const columns = { models: 28, today: 52, balance: 110, action: 210 }
let configAutosaveTimer: ReturnType<typeof setTimeout> | null = null

function suggestGroupId(sourceId: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds)
  let n = 2
  while (taken.has(`${sourceId}-g${n}`)) n += 1
  return `${sourceId}-g${n}`
}

function toggleBalance(providerId: string): void {
  update(visibleBalances, (ids) =>
    ids.includes(providerId) ? ids.filter((id) => id !== providerId) : [...ids, providerId]
  )
}

function pickModelForProvider(
  providerId: string,
  catalog: ModelInfo[],
  preferred?: string | null
): string {
  const remembered = read(lastModels)[providerId]
  // Explicit preferred (usually current config model) beats stale per-provider memory.
  const candidates = [preferred, remembered, read(selectedModel), catalog[0]?.id]
    .map((id) => id?.trim())
    .filter(Boolean) as string[]
  for (const id of candidates) {
    if (!catalog.length || catalog.some((m) => m.id === id)) return id
  }
  return candidates[0] ?? ''
}

function usageMap(list: ProviderUsage[]): Record<string, ProviderUsage> {
  const out: Record<string, ProviderUsage> = {}
  for (const item of list) out[item.providerId] = item
  return out
}

async function refreshUsage(): Promise<void> {
  set(usageAttemptAt, Date.now())
  set(usageLoading, true)
  try {
    const result = await plugin.request('codex.getUsage', {})
    set(usages, usageMap(result.usages))
  } catch (err) {
    if (!read(error)) {
      set(notice, err instanceof Error ? `额度刷新失败：${err.message}` : '额度刷新失败')
    }
  } finally {
    set(usageLoading, false)
  }
}

function formatSyncRelative(timestamp: number | null): string {
  if (!timestamp) return '未同步'
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return '刚刚更新'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}分钟前更新`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前更新`
  return `${Math.floor(hours / 24)}天前更新`
}

async function refreshModelCounts(providers: ProviderInfo[]): Promise<void> {
  if (providers.length === 0) {
    set(modelCounts, {})
    return
  }
  set(countsLoading, true)
  try {
    const rows = await Promise.all(
      providers.map(async (provider) => {
        try {
          const result = await plugin.request('codex.listModels', { providerId: provider.id })
          if (result.source === 'error') return [provider.id, null] as const
          return [provider.id, result.models.length] as const
        } catch {
          return [provider.id, null] as const
        }
      })
    )
    const next: Record<string, number | null> = {}
    for (const [id, count] of rows) next[id] = count
    set(modelCounts, next)
  } finally {
    set(countsLoading, false)
  }
}

async function checkPluginUpdate(options: { quiet?: boolean } = {}): Promise<void> {
  set(updateCheckLoading, true)
  try {
    const result = await plugin.request('codex.checkUpdate')
    set(updateCheck, {
      available: result.available,
      currentVersion: result.currentVersion,
      latestVersion: result.latestVersion,
      message: result.message
    })
    if (!options.quiet && result.ok && !result.available) {
      set(notice, result.message)
    }
    if (!options.quiet && !result.ok && result.message) {
      set(error, result.message)
    }
  } catch (err) {
    if (!options.quiet) {
      set(error, err instanceof Error ? err.message : String(err))
    }
  } finally {
    set(updateCheckLoading, false)
  }
}

async function probeCli(options: { quiet?: boolean } = {}): Promise<void> {
  set(cliProbeLoading, true)
  try {
    const result = await plugin.request('codex.probeCli')
    set(cliProbe, {
      available: result.available,
      bin: result.bin,
      version: result.version,
      message: result.message,
      agents: result.agents ?? [],
      ...(result.agentsError ? { agentsError: result.agentsError } : {}),
      ...(result.error ? { error: result.error } : {}),
      install: result.install
    })
    if (!options.quiet) {
      if (result.available) set(notice, result.message)
      else set(error, result.error || result.message)
    }
  } catch (err) {
    set(cliProbe, null)
    if (!options.quiet) {
      set(error, err instanceof Error ? err.message : String(err))
    }
  } finally {
    set(cliProbeLoading, false)
  }
}

async function updatePlugin(): Promise<void> {
  set(updatingPlugin, true)
  set(error, null)
  set(notice, null)
  try {
    const result = await plugin.request('codex.updatePlugin')
    if (result.ok) {
      set(notice, result.message)
      await checkPluginUpdate({ quiet: true })
    } else if (result.status === 'approval_required') {
      set(error, result.message)
    } else {
      set(error, result.message)
    }
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(updatingPlugin, false)
  }
}

async function refreshState(): Promise<void> {
  set(loading, true)
  set(error, null)
  set(notice, null)
  try {
    const [next, remembered] = await Promise.all([
      plugin.request('codex.getState'),
      plugin.request('codex.getLastModels')
    ])
    set(state, next)
    set(lastModels, remembered.byProvider)
    await refreshConfigText()
    const providerId = next.modelProvider ?? next.providers[0]?.id ?? ''
    set(selectedProvider, providerId)
    set(selectedModel, next.model ?? '')
    void refreshUsage()
    void refreshModelCounts(next.providers)
    void probeCli({ quiet: true })
    if (providerId) await loadModels(providerId, next.model)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(loading, false)
  }
}

async function saveConfig(mode: 'manual' | 'auto' = 'manual'): Promise<void> {
  const text = read(configText)
  if (!text.trim()) {
    set(error, '配置内容不能为空')
    return
  }
  set(configSaving, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.saveConfig', { text })
    set(state, next)
    await refreshConfigText()
    set(notice, mode === 'auto' ? '配置已自动保存。' : 'Codex 配置已保存；配置含密钥，请勿分享此内容。')
    void refreshUsage()
    void refreshModelCounts(next.providers)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(configSaving, false)
  }
}

function scheduleConfigAutosave(): void {
  if (configAutosaveTimer) clearTimeout(configAutosaveTimer)
  set(notice, '配置修改待保存…')
  configAutosaveTimer = setTimeout(() => {
    configAutosaveTimer = null
    void saveConfig('auto')
  }, 700)
}

function beginTokenEdit(providerId: string): void {
  set(editingTokenProvider, providerId)
  set(tokenDraft, '')
  set(tokenVisible, false)
  set(error, null)
  set(notice, null)
}

function cancelTokenEdit(): void {
  set(editingTokenProvider, null)
  set(tokenDraft, '')
  set(tokenVisible, false)
}

function beginClone(provider: ProviderInfo): void {
  cancelTokenEdit()
  const existing = (read(state)?.providers ?? []).map((item) => item.id)
  const nextId = suggestGroupId(provider.id, existing)
  const suffix = nextId.match(/-g(\d+)$/)?.[1] ?? '2'
  set(cloningProvider, provider.id)
  set(cloneId, nextId)
  set(cloneName, `${provider.name} · 分组${suffix}`)
  set(cloneToken, '')
  set(cloneTokenVisible, false)
  set(error, null)
  set(notice, null)
}

function cancelClone(): void {
  set(cloningProvider, null)
  set(cloneId, '')
  set(cloneName, '')
  set(cloneToken, '')
  set(cloneTokenVisible, false)
}

async function saveClone(): Promise<void> {
  const sourceProviderId = read(cloningProvider)
  if (!sourceProviderId) return
  const id = read(cloneId).trim()
  const name = read(cloneName).trim()
  const token = read(cloneToken)
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    set(error, '分组 ID 只能包含字母、数字、下划线和连字符')
    return
  }
  if (!name) {
    set(error, '请填写分组名称')
    return
  }
  set(cloneSaving, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.cloneProvider', {
      sourceProviderId,
      id,
      name,
      token
    })
    set(state, next)
    await refreshConfigText()
    cancelClone()
    set(selectedProvider, id)
    set(selectedModel, '')
    void refreshUsage()
    void refreshModelCounts(next.providers)
    if (token.trim()) {
      await loadModels(id)
      set(notice, `${name} 已创建；可直接启用该分组`)
    } else {
      set(notice, `${name} 已创建；请填写密钥后再启用`)
      beginTokenEdit(id)
    }
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(cloneSaving, false)
  }
}

async function saveProviderToken(providerId: string): Promise<void> {
  const token = read(tokenDraft)
  const configuredProvider = read(state)?.providers.find((item) => item.id === providerId)
  const presetEnvKey = CONFIG_PRESETS.find((preset) => preset.id === providerId)?.envKey
  set(tokenSaving, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.setProviderToken', {
      providerId,
      token,
      ...(configuredProvider?.envKey || presetEnvKey
        ? { envKey: configuredProvider?.envKey || presetEnvKey }
        : {})
    })
    set(state, next)
    await refreshConfigText()
    cancelTokenEdit()
    void refreshUsage()
    void refreshModelCounts(next.providers)
    const provider = next.providers.find((item) => item.id === providerId)
    set(notice, token
      ? `${provider?.name || providerId} 密钥已更新，可尝试刷新模型目录`
      : `${provider?.name || providerId} 密钥已清空${configuredProvider?.envKey || presetEnvKey ? `，请设置环境变量 ${configuredProvider?.envKey || presetEnvKey}` : ''}`)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(tokenSaving, false)
  }
}

async function loadModels(providerId: string, preferredModel?: string | null): Promise<void> {
  if (!providerId) {
    set(models, [])
    set(modelsNote, null)
    return
  }
  set(modelsLoading, true)
  set(modelsNote, null)
  try {
    const result = await plugin.request('codex.listModels', { providerId })
    set(models, result.models)
    set(modelCounts, { ...read(modelCounts), [providerId]: result.source === 'error' ? null : result.models.length })
    if (result.source === 'error') {
      set(modelsNote, result.error ?? '模型目录加载失败')
    } else if (result.models.length === 0) {
      set(modelsNote, result.error ?? '目录为空，可直接输入模型 ID')
    } else {
      set(modelsNote, `${result.models.length} 个模型`)
    }
    const picked = pickModelForProvider(providerId, result.models, preferredModel)
    if (picked) set(selectedModel, picked)
  } catch (err) {
    set(models, [])
    set(modelsNote, err instanceof Error ? err.message : String(err))
  } finally {
    set(modelsLoading, false)
  }
}

async function refreshConfigText(): Promise<void> {
  try {
    const config = await plugin.request('codex.getConfigText')
    set(configText, config.text)
  } catch {
    // Keep the state panel usable if an older worker lacks the editor request.
  }
}

async function selectProvider(providerId: string): Promise<void> {
  if (!providerId) return
  set(selectedProvider, providerId)
  const provider = read(state)?.providers.find((item) => item.id === providerId)
  set(notice, `${provider?.name || providerId} 正在切换…`)
  set(error, null)
  set(modelQuery, '')
  await loadModels(providerId, read(state)?.modelProvider === providerId ? read(state)?.model : undefined)
  void refreshUsage()
  set(notice, `${provider?.name || providerId} 已刷新模型与额度`)
}

async function refreshCurrentModels(): Promise<void> {
  const providerId = read(selectedProvider) || read(state)?.modelProvider || ''
  if (!providerId) {
    set(error, '没有当前供应商，无法刷新模型目录')
    return
  }
  const provider = read(state)?.providers.find((item) => item.id === providerId)
  if (!provider) {
    set(error, '当前供应商不存在，请先刷新配置')
    return
  }
  if (!provider.hasToken) {
    set(error, provider.envKey ? `未设置环境变量 ${provider.envKey}` : '该供应商没有密钥，无法刷新模型目录')
    return
  }
  set(error, null)
  set(notice, null)
  await loadModels(providerId, read(selectedModel))
  const note = read(modelsNote) || '模型目录为空'
  if (note.includes('失败') || note.includes('未设置') || note.includes('没有')) {
    set(error, `${provider.name}：${note}`)
  } else {
    set(notice, `${provider.name} 模型目录已刷新：${note}`)
  }
}

async function syncModelsToExecutors(): Promise<void> {
  const providerId = read(selectedProvider) || read(state)?.modelProvider || ''
  if (!providerId) {
    set(error, '没有当前供应商，无法同步执行器模型列表')
    return
  }
  set(error, null)
  set(notice, null)
  try {
    const result = await plugin.request('codex.syncModels', { providerId })
    set(models, result.models)
    set(modelCounts, { ...read(modelCounts), [providerId]: result.models.length })
    const lines = (result.executors ?? [])
      .map((item) => `${item.ok ? '✓' : '✗'} ${item.label}：${item.detail}`)
      .join('\n')
    set(
      notice,
      `已同步到执行器模型列表（${result.added} 个模型）。\n${lines || '无明细'}\n重启相关执行器会话后生效。`
    )
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  }
}

async function applySelection(providerId: string, model: string): Promise<void> {
  const trimmed = model.trim()
  if (!providerId) {
    set(error, '请先选择供应商')
    return
  }
  if (!trimmed) {
    set(error, '请选择或输入模型 ID')
    return
  }

  set(applying, true)
  set(error, null)
  const targetName = read(state)?.providers.find((p) => p.id === providerId)?.name || providerId
  set(notice, `正在切换到 ${targetName} · ${trimmed}…`)
  try {
    const reviewModel = read(syncReview) ? trimmed : undefined
    const next = await plugin.request('codex.apply', {
      providerId,
      model: trimmed,
      ...(reviewModel !== undefined ? { reviewModel } : {})
    })
    set(state, next)
    await refreshConfigText()
    set(selectedProvider, next.modelProvider ?? providerId)
    set(selectedModel, next.model ?? trimmed)
    const remembered = await plugin.request('codex.getLastModels')
    set(lastModels, remembered.byProvider)
    const name = next.providers.find((p) => p.id === next.modelProvider)?.name || next.modelProvider
    set(notice, `已切换到 ${name} · ${next.model}，正在同步执行器模型列表…`)
    let syncNote = ''
    try {
      const synced = await plugin.request('codex.syncModels', { providerId: next.modelProvider ?? providerId })
      const ok = (synced.executors ?? []).filter((item) => item.ok).map((item) => item.label)
      syncNote = ok.length
        ? `已同步到 ${ok.join('、')}（${synced.added} 个模型）。`
        : `执行器模型列表未同步成功。`
    } catch (syncError) {
      syncNote = `执行器模型列表未同步：${syncError instanceof Error ? syncError.message : String(syncError)}`
    }
    set(notice, `已设为 ${name} · ${next.model}。${syncNote}重启相关执行器会话后生效。`)
    void refreshUsage()
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(applying, false)
  }
}

async function addConfigPreset(preset: (typeof CONFIG_PRESETS)[number]): Promise<void> {
  set(addingPreset, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.addPreset', {
      id: preset.id,
      name: preset.name,
      websiteUrl: preset.websiteUrl,
      baseUrl: preset.baseUrl,
      modelCatalogUrl: preset.modelCatalogUrl,
      envKey: preset.envKey,
      wireApi: preset.wireApi
    })
    set(state, next)
    await refreshConfigText()
    set(selectedProvider, preset.id)
    set(selectedModel, '')
    await loadModels(preset.id)
    set(notice, `${preset.name} 已加入配置；请设置环境变量 ${preset.envKey} 后再加载模型。`)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(addingPreset, false)
  }
}

function hidePreset(providerId: string): void {
  set(hiddenPresets, [...new Set([...read(hiddenPresets), providerId])])
  set(notice, '预置项已隐藏；配置中的供应商未改动')
}

function restorePresets(): void {
  set(hiddenPresets, [])
  set(notice, '已恢复全部预置项')
}

async function removeConfigProvider(providerId: string): Promise<void> {
  if (read(state)?.modelProvider === providerId) {
    set(error, '请先切换到其他供应商，再移除当前供应商')
    return
  }
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.removeProvider', { providerId })
    set(state, next)
    await refreshConfigText()
    set(selectedProvider, next.modelProvider ?? next.providers[0]?.id ?? '')
    set(selectedModel, next.model ?? '')
    void refreshUsage()
    void refreshModelCounts(next.providers)
    set(notice, '供应商已移除')
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  }
}

function resetCustomForm(): void {
  set(customId, '')
  set(customName, '')
  set(customWebsiteUrl, '')
  set(customBaseUrl, '')
  set(customModelCatalogUrl, '')
  set(customEnvKey, '')
  set(customWireApi, 'responses')
}

function validHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim())
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function saveCustomPreset(): void {
  const id = read(customId).trim()
  const name = read(customName).trim()
  const websiteUrl = read(customWebsiteUrl).trim()
  const baseUrl = read(customBaseUrl).trim().replace(/\/$/, '')
  const modelCatalogUrl = read(customModelCatalogUrl).trim()
  const envKey = read(customEnvKey).trim()
  const wireApi = read(customWireApi).trim() || 'responses'
  const all = [...CONFIG_PRESETS, ...read(customPresets)]
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return set(error, 'ID 只能包含字母、数字、下划线和连字符')
  if (all.some((preset) => preset.id === id)) return set(error, '该 ID 已存在')
  if (!name) return set(error, '请填写名称')
  if (![websiteUrl, baseUrl, modelCatalogUrl].every(validHttpUrl)) return set(error, '主页、base_url、model_catalog_url 必须是 http(s) URL')
  if (envKey && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(envKey)) return set(error, 'env_key 格式无效')
  set(customPresets, [...read(customPresets), {
    id,
    name,
    websiteUrl,
    baseUrl,
    modelCatalogUrl,
    envKey,
    wireApi,
    sourceUrl: websiteUrl
  }])
  set(customFormOpen, false)
  resetCustomForm()
  set(error, null)
  set(notice, `${name} 已加入预置列表`)
}

async function exportCustomPresets(): Promise<void> {
  const presets = read(customPresets)
  if (presets.length === 0) {
    set(error, null)
    set(notice, '暂无自定义预置可导出')
    return
  }
  const entries = presets.map((preset) => `  {
    id: ${JSON.stringify(preset.id)},
    name: ${JSON.stringify(preset.name)},
    websiteUrl: ${JSON.stringify(preset.websiteUrl)},
    baseUrl: ${JSON.stringify(preset.baseUrl)},
    modelCatalogUrl: ${JSON.stringify(preset.modelCatalogUrl)},
    envKey: ${JSON.stringify(preset.envKey)},
    wireApi: ${JSON.stringify(preset.wireApi)},
    sourceUrl: ${JSON.stringify(preset.sourceUrl)}
  }`).join(',\n')
  const data = `import type { ConfigPreset } from './presets'\n\n// Generated by 执行器供应商. No tokens are included.\nexport const LOCAL_PRESETS: readonly ConfigPreset[] = [\n${entries}\n]\n`
  try {
    const result = await files.saveAs({
      suggestedName: 'presets.local.ts',
      mimeType: 'text/typescript',
      data
    })
    set(error, null)
    set(notice, result.status === 'saved'
      ? '已导出 presets.local.ts；请将条目合并到 src/presets.ts 后提交'
      : '已取消导出')
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  }
}

/** Tap unused provider: enable with remembered/current/first model. */
async function quickEnable(provider: ProviderInfo): Promise<void> {
  set(selectedProvider, provider.id)
  set(error, null)
  set(notice, null)
  set(modelQuery, '')
  if (!provider.hasToken) {
    set(error, provider.envKey ? `请先设置环境变量 ${provider.envKey}，或点击“密钥”直接保存` : '请先点击“密钥”保存访问密钥')
    return
  }
  set(modelsLoading, true)
  try {
    const result = await plugin.request('codex.listModels', { providerId: provider.id })
    set(models, result.models)
    set(modelCounts, {
      ...read(modelCounts),
      [provider.id]: result.source === 'error' ? null : result.models.length
    })
    if (result.source === 'error') set(modelsNote, result.error ?? '模型目录加载失败')
    else if (result.models.length === 0) set(modelsNote, result.error ?? '目录为空，可直接输入模型 ID')
    else set(modelsNote, `${result.models.length} 个模型`)

    const model = pickModelForProvider(provider.id, result.models)
    set(selectedModel, model)
    if (!model) {
      set(error, `${provider.name} 没有可用模型，请先输入模型 ID`)
      return
    }
    await applySelection(provider.id, model)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(modelsLoading, false)
  }
}

function isDirty(current: CodexState | null, providerId: string, model: string): boolean {
  if (!current) return Boolean(providerId && model)
  return current.modelProvider !== providerId || current.model !== model.trim()
}

/** Orca Select is not virtualized; long catalogs make wheel scrolling stutter. */
export const MODEL_SELECT_LIMIT = 40

function modelOptionLabel(model: ModelInfo): string {
  return model.displayName && model.displayName !== model.id
    ? `${model.id}（${model.displayName}）`
    : model.id
}

export function modelSelectOptions(
  catalog: ModelInfo[],
  selectedId: string,
  query = '',
  limit = MODEL_SELECT_LIMIT
): { options: { value: string; label: string }[]; matched: number; truncated: boolean } {
  const needle = query.trim().toLowerCase()
  const matches = needle
    ? catalog.filter((model) => {
        const hay = `${model.id} ${model.displayName || ''}`.toLowerCase()
        return hay.includes(needle)
      })
    : catalog

  const capped = matches.slice(0, Math.max(1, limit))
  const options = capped.map((model) => ({
    value: model.id,
    label: modelOptionLabel(model)
  }))

  if (selectedId && !options.some((option) => option.value === selectedId)) {
    const selected = catalog.find((model) => model.id === selectedId)
    options.unshift({
      value: selectedId,
      label: selected ? modelOptionLabel(selected) : `${selectedId}（自定义）`
    })
  }

  const width = String(options.length).length
  return {
    options: options.map((option, index) => ({
      value: option.value,
      label: `${String(index + 1).padStart(width, ' ')}. ${option.label}`
    })),
    matched: matches.length,
    truncated: matches.length > capped.length
  }
}

function balanceTone(usage: ProviderUsage | undefined): 'success' | 'warning' | 'danger' | 'neutral' {
  if (!usage) return 'neutral'
  if (!usage.ok) return 'warning'
  const bal = usage.remaining ?? usage.balance
  if (bal == null) return 'neutral'
  if (bal <= 0) return 'danger'
  if (bal < 5) return 'warning'
  return 'success'
}

function tileBalance(usage: ProviderUsage | undefined, loading: boolean, visible: boolean): string {
  if (loading && !usage) return '…'
  if (!usage) return '—'
  if (!usage.ok) {
    const err = (usage.error || '').toLowerCase()
    if (err.includes('403') || err.includes('free_token') || err.includes('insufficient')) return '不可用'
    if (err.includes('404') || err.includes('不支持')) return '无接口'
    if (err.includes('无 token') || err.includes('无 base')) return '未配置'
    return '失败'
  }
  const amount = usage.remaining ?? usage.balance
  return amount != null && !visible ? '****' : formatMoney(amount, usage.unit)
}

function tileToday(usage: ProviderUsage | undefined): string {
  if (!usage?.ok) return '—'
  const v = usage.todayActualCost ?? usage.todayCost
  if (v == null) return '—'
  return formatMoney(v, usage.unit)
}

function tileModelCount(count: number | null | undefined, loading: boolean): string {
  if (count == null) return loading ? '…' : '—'
  return String(count)
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('codex.changed', (payload) => {
      set(state, payload)
      void refreshConfigText()
    })
  )
  const usageTimer = setInterval(() => {
    void refreshUsage()
  }, 60_000)
  const updateTimer = setInterval(() => {
    void checkPluginUpdate({ quiet: true })
  }, 6 * 60 * 60_000)
  ctx.subscriptions.push({
    dispose: () => {
      clearInterval(usageTimer)
      clearInterval(updateTimer)
      if (configAutosaveTimer) {
        clearTimeout(configAutosaveTimer)
        configAutosaveTimer = null
      }
    }
  })
  void refreshState()
  void checkPluginUpdate({ quiet: true })
  void probeCli({ quiet: true })
}

export default function Panel() {
  const current = read(state)
  const isLoading = read(loading)
  const isModelsLoading = read(modelsLoading)
  const isApplying = read(applying)
  const isUpdatingPlugin = read(updatingPlugin)
  const pluginUpdate = read(updateCheck)
  const isUpdateCheckLoading = read(updateCheckLoading)
  const cli = read(cliProbe)
  const isCliProbeLoading = read(cliProbeLoading)
  const isAddingPreset = read(addingPreset)
  const isConfigSaving = read(configSaving)
  const isTokenSaving = read(tokenSaving)
  const isCloneSaving = read(cloneSaving)
  const err = read(error)
  const msg = read(notice)
  const providerId = read(selectedProvider)
  const modelId = read(selectedModel)
  const query = read(modelQuery)
  const modelList = read(models)
  const modelHint = read(modelsNote)
  const keepReview = read(syncReview)

  const usageById = read(usages)
  const countsById = read(modelCounts)
  const isUsageLoading = read(usageLoading)
  const isCountsLoading = read(countsLoading)
  const activeProvider = current?.providers.find((p) => p.id === current.modelProvider)
  const selectedProviderInfo = current?.providers.find((p) => p.id === providerId)
  const revealed = read(visibleBalances)
  const dirty = isDirty(current, providerId, modelId)
  const busy =
    isLoading ||
    isApplying ||
    isUpdatingPlugin ||
    isModelsLoading ||
    isAddingPreset ||
    isConfigSaving ||
    isTokenSaving ||
    isCloneSaving ||
    isCliProbeLoading
  const selectedIsActive = Boolean(selectedProviderInfo && selectedProviderInfo.id === current?.modelProvider)
  const selectResult = modelSelectOptions(modelList, modelId, query)
  const selectOptions = selectResult.options
  const lastUsageAttempt = read(usageAttemptAt)
  const hiddenPresetIds = read(hiddenPresets)
  const allPresets = [...CONFIG_PRESETS, ...read(customPresets)]
  const presetRows = [
    ...allPresets.filter((preset) => !hiddenPresetIds.includes(preset.id)).map((preset) => ({
      preset,
      id: preset.id,
      name: preset.name,
      websiteUrl: preset.websiteUrl,
      baseUrl: preset.baseUrl,
      ratio: preset.ratio,
      configured: Boolean(current?.providers.some((provider) => provider.id === preset.id))
    })),
    ...(current?.providers ?? [])
      .filter((provider) => !allPresets.some((preset) => preset.id === provider.id))
      .map((provider) => ({
        preset: null,
        id: provider.id,
        name: provider.name,
        websiteUrl: provider.websiteUrl,
        baseUrl: provider.baseUrl || '未设置 base_url',
        ratio: undefined,
        configured: true
      }))
  ]

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Heading level={3}>执行器供应商</Heading>
          {pluginUpdate?.available ? (
            <Badge tone="warning">新版本 {pluginUpdate.latestVersion}</Badge>
          ) : pluginUpdate?.currentVersion ? (
            <Badge tone="neutral">v{pluginUpdate.currentVersion}</Badge>
          ) : null}
          {cli ? (
            <Badge tone={cli.available ? 'success' : 'danger'}>
              {cli.available
                ? `CLI ${cli.version || '可用'}${cli.agents.length ? ` · Agent ${cli.agents.length}` : ''}`
                : 'CLI 不可用'}
            </Badge>
          ) : isCliProbeLoading ? (
            <Badge tone="neutral">检测 CLI…</Badge>
          ) : null}
        </Row>
        <Row gap="xs">
          <IconButton
            icon="terminal"
            label="检测 CLI"
            tooltip={
              isCliProbeLoading
                ? '正在检测 orca CLI 与已安装 Agent…'
                : cli?.message || '检测 orca CLI、列出可用 Agent CLI，并显示插件安装源'
            }
            size="sm"
            disabled={busy}
            onPress={() => void probeCli()}
          />
          <IconButton
            icon="download"
            label="更新插件"
            tooltip={
              pluginUpdate?.available
                ? `${pluginUpdate.message}；点击立即更新`
                : isUpdateCheckLoading
                  ? '正在检查更新…'
                  : pluginUpdate?.message || '运行 orca plugin update，从原安装源拉取最新版'
            }
            size="sm"
            disabled={busy || (cli ? !cli.available : false)}
            onPress={() => void updatePlugin()}
          />
          <IconButton
            icon="gauge"
            label="刷新额度"
            tooltip="刷新各站余额"
            size="sm"
            disabled={busy || isUsageLoading}
            onPress={() => void refreshUsage()}
          />
          <IconButton
            icon="refresh"
            label="刷新"
            tooltip="重读配置、额度、模型数与 CLI"
            size="sm"
            disabled={busy}
            onPress={() => void refreshState()}
          />
        </Row>
      </Row>
      {cli ? (
        <Callout
          tone={cli.available ? (cli.install.isLocalPath ? 'warning' : 'neutral') : 'danger'}
          title={
            !cli.available
              ? 'orca CLI 不可用'
              : cli.install.isLocalPath
                ? '可用 Agent CLI · 本地路径安装'
                : '可用 Agent CLI'
          }
          icon="terminal"
        >
          <Stack gap="xs">
            {cli.available ? (
              <Text size="sm" weight="semibold">
                {cli.agents.length
                  ? `已安装 ${cli.agents.length} 个 Agent CLI`
                  : '未检测到可用 Agent CLI'}
              </Text>
            ) : null}
            {cli.available && cli.agents.length ? (
              <Row gap="xs" wrap={true}>
                {cli.agents.map((agent) => (
                  <Badge key={agent.id} tone={agent.default ? 'success' : 'neutral'}>
                    {agent.name}
                    {agent.default ? ' · 默认' : ''}
                  </Badge>
                ))}
              </Row>
            ) : (
              <Text size="sm">
                {cli.agentsError ||
                  (cli.available ? 'Settings → Agents 可能已全部关闭，或本机尚未安装对应 CLI。' : cli.message)}
              </Text>
            )}
            <Text size="xs" muted>
              {cli.message}
            </Text>
            {cli.bin ? (
              <Text size="xs" muted>
                路径：{cli.bin}
                {cli.version ? ` · ${cli.version}` : ''}
              </Text>
            ) : null}
            {cli.install.isLocalPath ? (
              <Text size="xs" muted>
                「立即更新」只会刷新本目录；要升到 GitHub 新版本请先 git pull，再点更新或「检测
                CLI」。
              </Text>
            ) : !cli.available ? (
              <Text size="xs" muted>
                请确认 Orca 已安装，或设置环境变量 ORCA_BIN / ORCA_CLI_COMMAND。
              </Text>
            ) : null}
          </Stack>
        </Callout>
      ) : isCliProbeLoading ? (
        <Callout tone="neutral" title="正在检测可用 Agent CLI…" icon="terminal">
          <Spinner label="检测 CLI…" />
        </Callout>
      ) : null}
      {pluginUpdate?.available ? (
        <Callout tone="warning" title={`有新版本 ${pluginUpdate.latestVersion}`} icon="download">
          <Stack gap="xs">
            <Text size="sm">
              当前 {pluginUpdate.currentVersion}，可一键更新到 {pluginUpdate.latestVersion}
              {cli?.install.isLocalPath ? '（需先 git pull 本地仓库）' : ''}。
            </Text>
            <Button
              size="sm"
              icon="download"
              disabled={busy}
              onPress={() => void updatePlugin()}
            >
              {isUpdatingPlugin ? '更新中…' : '立即更新'}
            </Button>
          </Stack>
        </Callout>
      ) : null}
      {isLoading && !current ? (
        <Spinner label="读取配置…" />
      ) : (
        <Box background="card" padding="md" radius="md" border gap="sm">
          <Row justify="between" align="center">
            <Text size="xs" muted>
              当前生效
            </Text>
            {dirty ? <Badge tone="warning">未保存</Badge> : <Badge tone="success">已同步</Badge>}
          </Row>
          <Row justify="between" align="center">
            <Stack gap="xs">
              <Text weight="semibold">{activeProvider?.name || current?.modelProvider || '未配置'}</Text>
              <Text size="xs" muted>
                {current?.model || '—'}
              </Text>
            </Stack>
            {activeProvider?.websiteUrl ? (
              <Link href={activeProvider.websiteUrl}>官网</Link>
            ) : null}
          </Row>
        </Box>
      )}

      <Stack gap="xs">
        <Row justify="between" align="center">
          <Text weight="semibold">全部供应商</Text>
          <Row gap="xs" align="center">
            <Badge tone="accent">{formatSyncRelative(lastUsageAttempt)}</Badge>
            <Text muted size="xs">
              {isCountsLoading || isUsageLoading ? '同步中…' : `${current?.providers.length ?? 0} 个`}
            </Text>
          </Row>
        </Row>

        <Box direction="row" align="center" gap="none" paddingX="xs" wrap={false}>
          <Box width={138} shrink={false}>
            <Text size="xs" muted truncate>名称</Text>
          </Box>
          <Box width={columns.models} shrink={false} align="center">
            <Text size="xs" muted>模型</Text>
          </Box>
          <Box width={columns.today} shrink={false} align="center">
            <Text size="xs" muted>今日</Text>
          </Box>
          <Box width={columns.balance} shrink={false} align="center">
            <Text size="xs" muted>余额</Text>
          </Box>
          <Box width={columns.action} shrink={false} align="center">
            <Text size="xs" muted>操作</Text>
          </Box>
        </Box>

        {(current?.providers ?? []).map((provider) => {
          const active = provider.id === current?.modelProvider
          const selected = provider.id === providerId
          const usage = usageById[provider.id]
          const count = countsById[provider.id]
          const visible = revealed.includes(provider.id)
          const available = usage?.ok && (usage.remaining ?? usage.balance) != null
          const displayName = provider.name.length > 8 ? `${provider.name.slice(0, 7)}…` : provider.name
          return (
            <Box
              key={provider.id}
              direction="row"
              align="center"
              wrap={false}
              padding="xs"
              radius="sm"
              border={active ? 'success' : selected ? 'accent' : true}
              background={active || selected ? 'card' : 'muted'}
              gap="none"
            >
              <Box width={138} shrink={false} direction="row" align="center" gap="xs" wrap={false}>
                <Box width={86} shrink={false}>
                  {provider.websiteUrl ? (
                    <Button
                      size="xs"
                      variant="ghost"
                      tooltip={`打开 ${provider.name} 主页`}
                      onPress={() => {
                        void host.call('shell.openExternal', { url: provider.websiteUrl! })
                      }}
                    >
                      {displayName}
                    </Button>
                  ) : (
                    <Text size="sm" weight="semibold" truncate>{displayName}</Text>
                  )}
                </Box>
              </Box>
              <Box width={columns.models} shrink={false} align="center">
                <Text size="xs" tone={count == null ? 'warning' : undefined} truncate>
                  {tileModelCount(count, isCountsLoading)}
                </Text>
              </Box>
              <Box width={columns.today} shrink={false} align="center">
                <Text size="xs" truncate>
                  {tileToday(usage)}
                </Text>
              </Box>
              <Box width={columns.balance} shrink={false} align="center">
                <Button
                  key={`balance-${provider.id}`}
                  size="xs"
                  variant="ghost"
                  tone={visible ? balanceTone(usage) : 'neutral'}
                  disabled={!available}
                  tooltip={
                    available
                      ? `${visible ? '隐藏' : '显示'} ${provider.name} 的余额`
                      : '暂无余额'
                  }
                  onPress={() => toggleBalance(provider.id)}
                >
                  {tileBalance(usage, isUsageLoading, visible)}
                </Button>
              </Box>
              <Box width={columns.action} shrink={false} align="center">
                <Row gap="xs" align="center" wrap={false}>
                  <Button
                    size="xs"
                    variant="ghost"
                    tone={provider.hasToken ? 'success' : 'warning'}
                    disabled={busy}
                    onPress={() => beginTokenEdit(provider.id)}
                  >
                    {provider.hasToken ? '已配置' : '设置密钥'}
                  </Button>
                  <Button size="xs" variant="ghost" tone="danger" disabled={busy} onPress={() => void removeConfigProvider(provider.id)}>
                    移除
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    tooltip={`复制 ${provider.name} 网关，填另一把密钥即可用作新分组`}
                    onPress={() => beginClone(provider)}
                  >
                    新建分组
                  </Button>
                  <Button
                    size="xs"
                    variant={active ? 'ghost' : 'solid'}
                    tone={active ? 'success' : 'accent'}
                    tooltip={`${active ? '查看模型' : '启用'} · ${provider.name}`}
                    disabled={busy}
                    onPress={() => {
                      if (active) void selectProvider(provider.id)
                      else void quickEnable(provider)
                    }}
                  >
                    {active ? '查看' : '启用'}
                  </Button>
                </Row>
              </Box>
            </Box>
          )
        })}
        {read(editingTokenProvider) ? (() => {
          const provider = current?.providers.find((item) => item.id === read(editingTokenProvider))
          if (!provider) return null
          return (
            <Box background="card" padding="sm" radius="sm" border gap="xs">
              <Text size="xs" muted>
                修改 {provider.name} 密钥（留空并保存可清空；不会写入日志或通知）
              </Text>
              <Input
                label="Bearer token"
                labelHidden={true}
                type={read(tokenVisible) ? 'text' : 'password'}
                value={read(tokenDraft)}
                placeholder={provider.envKey ? `环境变量 ${provider.envKey}（可直接覆盖）` : '输入新的密钥'}
                disabled={isTokenSaving}
                onChange={(value) => set(tokenDraft, value)}
              />
              <Row gap="xs" align="center">
                <Button size="xs" variant="ghost" disabled={isTokenSaving} onPress={() => set(tokenVisible, !read(tokenVisible))}>
                  {read(tokenVisible) ? '隐藏' : '显示'}
                </Button>
                <Button size="xs" disabled={isTokenSaving} onPress={() => void saveProviderToken(provider.id)}>
                  {isTokenSaving ? '保存中…' : '保存密钥'}
                </Button>
                <Button size="xs" variant="ghost" disabled={isTokenSaving} onPress={cancelTokenEdit}>
                  取消
                </Button>
              </Row>
            </Box>
          )
        })() : null}
        {read(cloningProvider) ? (() => {
          const provider = current?.providers.find((item) => item.id === read(cloningProvider))
          if (!provider) return null
          return (
            <Box background="card" padding="sm" radius="sm" border gap="xs">
              <Text size="xs" muted>
                基于 {provider.name} 新建分组：复用同一网关地址，填写另一把密钥即可切换分组额度
              </Text>
              <Input
                label="分组名称"
                value={read(cloneName)}
                placeholder={`${provider.name} · 分组2`}
                disabled={isCloneSaving}
                onChange={(value) => set(cloneName, value)}
              />
              <Input
                label="分组 ID"
                value={read(cloneId)}
                placeholder={`${provider.id}-g2`}
                disabled={isCloneSaving}
                onChange={(value) => set(cloneId, value)}
              />
              <Input
                label="分组密钥"
                labelHidden={true}
                type={read(cloneTokenVisible) ? 'text' : 'password'}
                value={read(cloneToken)}
                placeholder="填入该分组的 Bearer token（可稍后设置）"
                disabled={isCloneSaving}
                onChange={(value) => set(cloneToken, value)}
              />
              <Row gap="xs" align="center">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={isCloneSaving}
                  onPress={() => set(cloneTokenVisible, !read(cloneTokenVisible))}
                >
                  {read(cloneTokenVisible) ? '隐藏' : '显示'}
                </Button>
                <Button size="xs" disabled={isCloneSaving} onPress={() => void saveClone()}>
                  {isCloneSaving ? '创建中…' : '创建分组'}
                </Button>
                <Button size="xs" variant="ghost" disabled={isCloneSaving} onPress={cancelClone}>
                  取消
                </Button>
              </Row>
            </Box>
          )
        })() : null}
      </Stack>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Row justify="between" align="center" gap="sm">
          <Text weight="semibold">可直接预置的 API 供应商</Text>
          <Row gap="xs" align="center" wrap={false}>
            <Button size="xs" variant="ghost" onPress={() => { set(customFormOpen, !read(customFormOpen)); set(error, null) }}>
              {read(customFormOpen) ? '取消' : '添加预置'}
            </Button>
            <Button size="xs" variant="ghost" onPress={exportCustomPresets}>
              导出预置
            </Button>
          </Row>
        </Row>
        {read(customFormOpen) ? (
          <Box background="muted" padding="sm" radius="sm" gap="xs">
            <Input label="ID" value={read(customId)} placeholder="例如 my-relay" onChange={(value) => set(customId, value)} />
            <Input label="名称" value={read(customName)} placeholder="供应商名称" onChange={(value) => set(customName, value)} />
            <Input label="主页 URL" value={read(customWebsiteUrl)} placeholder="https://example.com" onChange={(value) => set(customWebsiteUrl, value)} />
            <Input label="base_url" value={read(customBaseUrl)} placeholder="https://api.example.com/v1" onChange={(value) => set(customBaseUrl, value)} />
            <Input label="model_catalog_url" value={read(customModelCatalogUrl)} placeholder="https://api.example.com/v1/models" onChange={(value) => set(customModelCatalogUrl, value)} />
            <Input label="env_key（可选）" value={read(customEnvKey)} placeholder="CODEX_MY_RELAY_API_KEY" onChange={(value) => set(customEnvKey, value)} />
            <Input label="wire_api" value={read(customWireApi)} onChange={(value) => set(customWireApi, value)} />
            <Button size="xs" disabled={busy} onPress={saveCustomPreset}>保存自定义预置</Button>
          </Box>
        ) : null}
        <Stack gap="xs">
          {presetRows.map((row) => {
            return (
              <Row key={row.id} justify="between" align="center" gap="md">
                <Box grow shrink minWidth={0}>
                  <Stack gap="none" align="start">
                    {row.websiteUrl ? (
                      <Link href={row.websiteUrl}>
                        {row.name}{row.ratio != null ? ` · ${row.ratio}x` : ''}
                      </Link>
                    ) : (
                      <Text weight="semibold">{row.name}{row.ratio != null ? ` · ${row.ratio}x` : ''}</Text>
                    )}
                    <Text size="xs" muted truncate>{row.baseUrl}</Text>
                  </Stack>
                </Box>
                <Row gap="xs" align="center" wrap={false}>
                  <Box width={34} align="center">
                    {row.websiteUrl ? <Link href={row.websiteUrl}>主页</Link> : null}
                  </Box>
                  <Box width={64} align="center">
                  {row.configured ? (
                    <Badge tone="success">已配置</Badge>
                  ) : (
                      <Button
                        size="xs"
                        variant="solid"
                        tone="accent"
                        disabled={busy || !row.preset}
                        onPress={() => {
                          if (row.preset) void addConfigPreset(row.preset)
                        }}
                    >
                      加入配置
                      </Button>
                    )}
                  </Box>
                </Row>
              </Row>
            )
          })}
        </Stack>
        {hiddenPresetIds.length > 0 ? (
          <Button size="xs" variant="ghost" onPress={restorePresets}>
            恢复隐藏的预置项
          </Button>
        ) : null}
      </Box>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Stack gap="xs">
          <Text weight="semibold">Codex 配置文件</Text>
          <Text size="xs" muted>
            可直接编辑当前 config.toml；内容可能包含密钥，请勿分享。
          </Text>
        </Stack>
        <Textarea
          label="config.toml"
          labelHidden={true}
          value={read(configText)}
          rows={12}
          disabled={busy}
          placeholder="正在读取配置…"
          onChange={(value) => {
            set(configText, value)
            scheduleConfigAutosave()
          }}
        />
        <Button disabled={busy || !read(configText).trim()} onPress={() => void saveConfig()}>
          {isConfigSaving ? '保存中…' : '保存配置'}
        </Button>
      </Box>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Row justify="between" align="center">
          <Stack gap="xs">
            <Text weight="semibold">选择模型</Text>
            <Text size="xs" muted>
              {selectedProviderInfo?.name || '未选供应商'}
              {selectedIsActive ? ' · 当前站' : ' · 待启用'}
              {modelList.length > 0 ? ` · ${modelList.length} 个可选` : ''}
            </Text>
          </Stack>
          <Row gap="xs" align="center">
            <Button size="xs" variant="ghost" disabled={busy} onPress={() => void refreshCurrentModels()}>
              刷新模型目录
            </Button>
            <Button size="xs" variant="ghost" disabled={busy} onPress={() => void syncModelsToExecutors()}>
              同步到执行器模型列表
            </Button>
            {isModelsLoading ? <Spinner label="加载模型" labelHidden={true} /> : null}
          </Row>
        </Row>
        <Text size="xs" muted>
          {supportedExecutorsHint()}
        </Text>

        <Input
          label="筛选 / 自定义模型 ID"
          value={query}
          placeholder="输入关键字缩小目录，或回车选用自定义 ID"
          disabled={busy}
          onChange={(value) => set(modelQuery, value)}
          onSubmit={(value) => {
            const typed = value.trim()
            if (!typed) return
            set(selectedModel, typed)
            set(modelQuery, '')
          }}
        />

        {selectOptions.length > 0 ? (
          <Stack gap="xs">
            <Select
              label="模型目录"
              value={modelId || undefined}
              placeholder={isModelsLoading ? '加载中…' : query.trim() ? '从筛选结果选择' : '从目录选择'}
              options={selectOptions}
              disabled={busy || isModelsLoading}
              onChange={(value) => {
                set(selectedModel, value)
                set(modelQuery, '')
              }}
            />
            <Text size="xs" muted>
              {query.trim()
                ? selectResult.truncated
                  ? `筛选到 ${selectResult.matched} 个，下拉只显示前 ${MODEL_SELECT_LIMIT} 个`
                  : `筛选到 ${selectResult.matched} 个`
                : selectResult.truncated
                  ? `目录共 ${modelList.length} 个，下拉只显示前 ${MODEL_SELECT_LIMIT} 个（输入关键字可继续缩小）`
                  : modelHint || `${modelList.length} 个模型`}
            </Text>
          </Stack>
        ) : (
          <Text muted size="xs">
            {modelList.length > 0 && query.trim()
              ? '没有匹配的模型，改关键字或回车把当前输入当作自定义 ID'
              : modelHint || '该站暂无目录，请输入自定义模型 ID'}
          </Text>
        )}

        <Checkbox
          label="同步 review_model"
          checked={keepReview}
          disabled={busy}
          onChange={(checked) => set(syncReview, checked)}
        />
      </Box>

      <Button
        icon="check"
        disabled={busy || !providerId || !modelId.trim() || !dirty}
        onPress={() => void applySelection(providerId, modelId)}
      >
        {isApplying
          ? '保存中…'
          : dirty
            ? `保存 ${selectedProviderInfo?.name || ''} · ${modelId.trim() || '模型'}`
            : '已是当前配置'}
      </Button>

      {err ? (
        <Callout tone="danger" title="出错了" icon="error">
          {err}
        </Callout>
      ) : null}
      {msg ? (
        <Callout tone="success" title="完成" icon="check">
          {msg}
        </Callout>
      ) : null}
    </Stack>
  )
}
