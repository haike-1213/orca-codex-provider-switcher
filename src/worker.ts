import type { OrcaWorkerApi } from 'orca/worker'
import {
  applySelection,
  addProviderPreset,
  parseSnapshot,
  readConfigText,
  resolveConfigPath,
  writeConfigText,
  type CodexConfigSnapshot,
  type ProviderInfo
} from './config'
import { hostLabel, websiteUrl } from './hosts'
import type { CodexState, ModelInfo } from './protocol'
import { fetchProviderUsage } from './usage'

const LAST_MODELS = 'lastModelsByProvider'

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
      websiteUrl: websiteUrl(p.baseUrl || p.modelCatalogUrl),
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
      tooltip: `Codex 供应商: ${providerName}\n模型: ${model}\n${state.configPath}`,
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
    return { configPath, text: readConfigText(configPath) }
  })

  orca.panels.handle('codex.saveConfig', async ({ text }) => {
    const configPath = resolveConfigPath()
    writeConfigText(text, configPath)
    const state = toPublicState(parseSnapshot(text, configPath))
    orca.panels.post('codex.changed', state)
    await updateStatusBar(orca, state)
    return state
  })

  orca.panels.handle('codex.getState', async () => {
    const state = loadState()
    await updateStatusBar(orca, state)
    return state
  })

  orca.panels.handle('codex.listModels', async ({ providerId }) => {
    const configPath = resolveConfigPath()
    const snapshot = parseSnapshot(readConfigText(configPath), configPath)
    const provider = findProvider(snapshot.providers, providerId)
    return listModelsForProvider(provider)
  })

  orca.panels.handle('codex.getLastModels', async () => ({
    byProvider: await readLastModels(orca)
  }))

  orca.panels.handle('codex.setLastModel', async ({ providerId, model }) => ({
    byProvider: await writeLastModel(orca, providerId, model)
  }))

  orca.panels.handle('codex.getUsage', async (input = {}) => {
    const configPath = resolveConfigPath()
    const snapshot = parseSnapshot(readConfigText(configPath), configPath)
    const wanted = input.providerId
    const targets = wanted
      ? [findProvider(snapshot.providers, wanted)]
      : snapshot.providers
    const usages = await Promise.all(targets.map((provider) => fetchProviderUsage(provider)))

    return { usages }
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
    orca.panels.post('codex.changed', state)
    await updateStatusBar(orca, state)
    void notify(
      orca,
      'Codex 供应商已切换',
      `${providerDisplayName(state)} · ${state.model}\n请重启 Codex 会话后生效。`
    )
    return state
  })

  orca.panels.handle('codex.addPreset', async (input) => {
    const configPath = resolveConfigPath()
    const current = readConfigText(configPath)
    const nextText = addProviderPreset(current, input)
    if (nextText !== current) writeConfigText(nextText, configPath)
    const state = toPublicState(parseSnapshot(nextText, configPath))
    orca.panels.post('codex.changed', state)
    return state
  })

  try {
    void updateStatusBar(orca, loadState())
  } catch {
    // config may be missing
  }
}
