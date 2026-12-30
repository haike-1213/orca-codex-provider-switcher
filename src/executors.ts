import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { ProviderInfo } from './config'
import { resolveOrcaBin } from './orca-cli'
import type { ExecutorSyncResult, ModelInfo } from './protocol'

export type { ExecutorSyncResult }

/** Prefer these for Claude agent sessions when the supplier catalog has them. */
export const CLAUDE_STABLE_DEFAULTS = [
  'gpt-6.3-astra',
  'deepseek-v4.1-flash',
  'deepseek-v4-flash',
  'MiniMax-M4',
  'qwen3.8-flash'
] as const

function claudeSettingsPath(): string {
  return path.join(os.homedir(), '.claude', 'settings.json')
}

function stripV1(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '')
}

/** Image / embedding / audio IDs are not usable as Claude agent chat models. */
export function isClaudeChatModel(modelId: string): boolean {
  const id = modelId.trim().toLowerCase()
  if (!id) return false
  if (/gpt-image/i.test(id)) return false
  if (/(^|[-_/])(image|dall-?e|tts|whisper|embedding|embed|moderation|asr)([-_/]|$)/i.test(id)) {
    return false
  }
  return true
}

export function filterClaudeChatModels(models: ModelInfo[]): ModelInfo[] {
  return models.filter((model) => isClaudeChatModel(model.id))
}

/**
 * Pick a Claude default that stays usable for long agent turns.
 * Prefer the current Codex selection when it is chat-capable; otherwise use
 * known defaults on the same supplier (skipping image / embedding ids).
 */
export function pickClaudeDefaultModel(models: ModelInfo[], preferred?: string | null): string | null {
  const chat = filterClaudeChatModels(models)
  if (chat.length === 0) return null
  const ids = new Set(chat.map((model) => model.id))
  const preferredId = preferred?.trim()
  if (preferredId && ids.has(preferredId)) return preferredId
  for (const id of CLAUDE_STABLE_DEFAULTS) {
    if (ids.has(id)) return id
  }
  return chat[0]?.id ?? null
}

export function syncClaudeModelPicker(
  provider: ProviderInfo,
  models: ModelInfo[],
  defaultModel?: string | null
): ExecutorSyncResult {
  const settingsPath = claudeSettingsPath()
  const dir = path.dirname(settingsPath)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })

  let settings: Record<string, unknown> = {}
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
    } catch {
      return {
        id: 'claude',
        label: 'Claude',
        ok: false,
        detail: 'settings.json 不是有效 JSON，未写入',
        path: settingsPath
      }
    }
  }

  if (!provider.baseUrl) {
    return {
      id: 'claude',
      label: 'Claude',
      ok: false,
      detail: '供应商没有 base_url，无法设置 ANTHROPIC_BASE_URL',
      path: settingsPath
    }
  }

  const chatModels = filterClaudeChatModels(models)
  const defaultId = pickClaudeDefaultModel(chatModels, defaultModel)
  if (!defaultId) {
    return {
      id: 'claude',
      label: 'Claude',
      ok: false,
      detail: '没有可写入的 Claude 对话模型（已排除 image / embedding 等）',
      path: settingsPath
    }
  }

  const prevEnv =
    settings.env && typeof settings.env === 'object' ? (settings.env as Record<string, string>) : {}
  const env: Record<string, string> = {
    ...prevEnv,
    ANTHROPIC_BASE_URL: stripV1(provider.baseUrl),
    ANTHROPIC_DEFAULT_OPUS_MODEL: defaultId,
    ANTHROPIC_DEFAULT_SONNET_MODEL: defaultId,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: defaultId,
    // First-byte timeout for slow gateways; does not cap stream duration.
    API_TIMEOUT_MS: prevEnv.API_TIMEOUT_MS || '1200000'
  }

  // Direct bearer auth is more stable than apiKeyHelper for fixed supplier tokens.
  if (provider.bearerToken) {
    env.ANTHROPIC_AUTH_TOKEN = provider.bearerToken
    // Some Anthropic-compatible gateways still require x-api-key.
    env.ANTHROPIC_API_KEY = provider.bearerToken
    delete env.CLAUDE_GATEWAY_CONFIG
    delete settings.apiKeyHelper
  } else {
    delete env.ANTHROPIC_API_KEY
    delete env.ANTHROPIC_AUTH_TOKEN
  }

  settings.env = env
  settings.model = defaultId
  settings.modelPicker = {
    replaceBuiltInOptions: true,
    options: chatModels.map((model) => ({
      model: model.id,
      label: `${provider.name} · ${model.displayName || model.id}`,
      description: `供应商同步 · ${provider.name} · ${model.id}`,
      behavesAs: 'claude-opus-5-6'
    }))
  }

  const tmp = `${settingsPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, settingsPath)

  const skipped = models.length - chatModels.length
  const skipNote = skipped > 0 ? `，跳过 ${skipped} 个非对话模型` : ''
  return {
    id: 'claude',
    label: 'Claude',
    ok: true,
    detail: `已写入 modelPicker（${chatModels.length} 个）${skipNote}，默认 ${defaultId}`,
    path: settingsPath
  }
}

/** Best-effort: ask Orca to re-probe Claude so the Chat model picker refreshes. */
export function refreshOrcaClaudeModels(): Promise<ExecutorSyncResult> {
  const bin = resolveOrcaBin()
  if (!bin) {
    return Promise.resolve({
      id: 'claude',
      label: 'Claude / Orca',
      ok: false,
      detail: '未找到 orca，跳过 Chat 模型探测刷新'
    })
  }
  return new Promise((resolve) => {
    const child = spawn(bin, ['agent', 'models', '--agent', 'claude', '--json'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({
        id: 'claude',
        label: 'Claude / Orca',
        ok: false,
        detail: 'orca agent models 超时'
      })
    }, 15_000)
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({
        id: 'claude',
        label: 'Claude / Orca',
        ok: false,
        detail: `启动 orca 失败：${err.message}`
      })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        resolve({
          id: 'claude',
          label: 'Claude / Orca',
          ok: false,
          detail: `orca 退出 ${code}${stderr ? `：${stderr.slice(0, 120)}` : ''}`
        })
        return
      }
      try {
        const json = JSON.parse(stdout) as { ok?: boolean; result?: { models?: unknown[] } }
        const n = json.result?.models?.length ?? 0
        resolve({
          id: 'claude',
          label: 'Claude / Orca',
          ok: Boolean(json.ok),
          detail: `Orca 已探测 Claude 模型 ${n} 个`
        })
      } catch {
        resolve({
          id: 'claude',
          label: 'Claude / Orca',
          ok: true,
          detail: '已触发 Orca Claude 模型探测'
        })
      }
    })
  })
}
