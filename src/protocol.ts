export {}

export type ProviderInfo = {
  id: string
  name: string
  baseUrl: string | null
  modelCatalogUrl: string | null
  host: string
  envKey?: string | null
  /** Public site root for “官网” links, e.g. https://xuanshutang.com/ */
  websiteUrl: string | null
  hasToken: boolean
}

export type CodexState = {
  configPath: string
  modelProvider: string | null
  model: string | null
  reviewModel: string | null
  providers: ProviderInfo[]
}

export type ModelInfo = {
  id: string
  displayName?: string | null
  ownedBy?: string | null
}

export type ExecutorSyncResult = {
  id: 'codex' | 'claude'
  label: string
  ok: boolean
  detail: string
  path?: string
}

export type ProviderUsage = {
  providerId: string
  ok: boolean
  error?: string
  balance: number | null
  remaining: number | null
  unit: string
  planName: string | null
  todayCost: number | null
  todayActualCost: number | null
  todayRequests: number | null
  fetchedAt: number
}

declare module 'orca' {
  interface PluginRequests {
    'codex.getConfigText': { output: { configPath: string; text: string } }
    'codex.saveConfig': { input: { text: string }; output: CodexState }
    'codex.setProviderToken': { input: { providerId: string; token: string; envKey?: string }; output: CodexState }
    'codex.removeProvider': { input: { providerId: string }; output: CodexState }
    /** Clone an existing gateway with a new id/name/token (same endpoints = different API group). */
    'codex.cloneProvider': {
      input: {
        sourceProviderId: string
        id: string
        name: string
        token?: string | null
      }
      output: CodexState
    }
    'codex.getState': { output: CodexState }
    'codex.listModels': {
      input: { providerId: string }
      output: { models: ModelInfo[]; source: 'catalog' | 'empty' | 'error'; error?: string }
    }
    'codex.syncModels': {
      input: { providerId: string }
      output: {
        models: ModelInfo[]
        added: number
        replaced: number
        total: number
        path: string
        executors: ExecutorSyncResult[]
      }
    }
    'codex.apply': {
      input: { providerId: string; model: string; reviewModel?: string | null }
      output: CodexState
    }
    'codex.addPreset': {
      input: {
        id: string
        name: string
        baseUrl: string
        modelCatalogUrl: string
        envKey: string
        wireApi: string
        websiteUrl?: string | null
      }
      output: CodexState
    }
    /** Remembers the last model used with a provider for one-tap switches. */
    'codex.getLastModels': { output: { byProvider: Record<string, string> } }
    'codex.setLastModel': {
      input: { providerId: string; model: string }
      output: { byProvider: Record<string, string> }
    }
    /** Reads /v1/usage (or similar) for one provider, or all when providerId is omitted. */
    'codex.getUsage': {
      input: { providerId?: string } | undefined
      output: { usages: ProviderUsage[] }
    }
    /** Runs `orca plugin update` for this plugin (or installs from GitHub if missing). */
    'codex.updatePlugin': {
      output: {
        ok: boolean
        status: 'updated' | 'up-to-date' | 'approval_required' | 'error'
        pluginKey?: string
        version?: string
        previousVersion?: string
        message: string
        approveCommand?: string
      }
    }
    /** Compares installed version with GitHub main `orca-plugin.json`. */
    'codex.checkUpdate': {
      output: {
        ok: boolean
        available: boolean
        currentVersion: string
        latestVersion: string | null
        pluginKey?: string
        message: string
        checkedAt: number
      }
    }
    /** Probes whether `orca` CLI is runnable, installed agent CLIs, and plugin install source. */
    'codex.probeCli': {
      output: {
        ok: boolean
        available: boolean
        bin: string | null
        version: string | null
        error?: string
        checkedAt: number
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
        message: string
      }
    }
  }
  interface PluginPanelEvents {
    'codex.changed': CodexState
  }
}
