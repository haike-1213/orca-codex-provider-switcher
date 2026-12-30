import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import type { ProviderInfo } from './config'
import type { ExecutorSyncResult, ModelInfo } from './protocol'

export type { ExecutorSyncResult }

function claudeSettingsPath(): string {
  return path.join(os.homedir(), '.claude', 'settings.json')
}

function stripV1(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '').replace(/\/v1$/i, '')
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

  const defaultId = defaultModel?.trim() || models[0]?.id
  if (!defaultId) {
    return {
      id: 'claude',
      label: 'Claude',
      ok: false,
      detail: '没有可写入的模型',
      path: settingsPath
    }
  }

  const env = {
    ...((settings.env && typeof settings.env === 'object' ? settings.env : {}) as Record<string, string>),
    ANTHROPIC_BASE_URL: stripV1(provider.baseUrl),
    ANTHROPIC_DEFAULT_OPUS_MODEL: defaultId,
    ANTHROPIC_DEFAULT_SONNET_MODEL: defaultId,
    ANTHROPIC_DEFAULT_HAIKU_MODEL: defaultId
  }
  delete env.ANTHROPIC_API_KEY
  delete env.ANTHROPIC_AUTH_TOKEN

  settings.env = env
  settings.model = defaultId
  settings.modelPicker = {
    replaceBuiltInOptions: true,
    options: models.map((model) => ({
      model: model.id,
      label: `${provider.name} · ${model.displayName || model.id}`,
      description: `供应商同步 · ${provider.name} · ${model.id}`,
      behavesAs: 'claude-opus-5-6'
    }))
  }

  const tmp = `${settingsPath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, settingsPath)

  return {
    id: 'claude',
    label: 'Claude',
    ok: true,
    detail: `已写入 modelPicker（${models.length} 个），默认 ${defaultId}`,
    path: settingsPath
  }
}

function resolveOrcaBin(): string | null {
  const candidates = [
    process.env.ORCA_BIN,
    path.join('D:', 'app', 'Orca', 'resources', 'bin', 'orca.exe'),
    'orca'
  ].filter(Boolean) as string[]
  for (const candidate of candidates) {
    if (candidate === 'orca') return candidate
    if (fs.existsSync(candidate)) return candidate
  }
  return null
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
