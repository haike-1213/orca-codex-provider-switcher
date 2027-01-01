import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** Manifest `id`; publisher prefix varies (`local.`, `haike-1213.`, …). */
export const PLUGIN_ID = 'codex-provider-switcher'

/** Keep in sync with `orca-plugin.json` `version`. */
export const PACKAGE_VERSION = '0.6.11'

export const GITHUB_REPO = 'haike-1213/fm-orca-codex-provider-switcher'
export const REMOTE_MANIFEST_URL =
  `https://raw.githubusercontent.com/${GITHUB_REPO}/main/orca-plugin.json`

/** Compare dotted versions (`1.2.3` / `v1.2.3`); prerelease suffixes ignored for ordering. */
export function compareSemver(a: string, b: string): number {
  const parts = (value: string) =>
    value
      .trim()
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .map((part) => {
        const n = Number.parseInt(part, 10)
        return Number.isFinite(n) ? n : 0
      })
  const left = parts(a)
  const right = parts(b)
  const len = Math.max(left.length, right.length)
  for (let i = 0; i < len; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff > 0) return 1
    if (diff < 0) return -1
  }
  return 0
}

export function resolveOrcaBin(): string | null {
  const candidates = [
    process.env.ORCA_CLI_COMMAND,
    process.env.ORCA_BIN,
    path.join('D:', 'app', 'Orca', 'resources', 'bin', 'orca.exe'),
    path.join('D:', 'App', 'Orca', 'resources', 'bin', 'orca.exe'),
    path.join('D:', 'App', 'Orca', 'resources', 'bin', 'orca.cmd'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Orca', 'resources', 'bin', 'orca.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Orca', 'resources', 'bin', 'orca.cmd'),
    'orca'
  ].filter((value): value is string => Boolean(value && value.trim()))

  for (const candidate of candidates) {
    if (candidate === 'orca' || candidate === 'orca.exe') return candidate
    if (fs.existsSync(candidate)) return candidate
  }
  return null
}

export type OrcaCliProbe = {
  ok: boolean
  available: boolean
  bin: string | null
  version: string | null
  error?: string
  checkedAt: number
}

function extractVersion(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  const json = parseOrcaJson<{ result?: { version?: string }; version?: string }>(trimmed)
  const fromJson = json?.result?.version || json?.version
  if (typeof fromJson === 'string' && fromJson.trim()) return fromJson.trim()
  const match = trimmed.match(/\b(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.]+)?)\b/)
  return match?.[1] ?? (trimmed.split(/\r?\n/)[0]?.trim() || null)
}

/** Resolve orca binary and confirm it runs (`--version` / `version --json`). */
export async function probeOrcaCli(): Promise<OrcaCliProbe> {
  const checkedAt = Date.now()
  const bin = resolveOrcaBin()
  if (!bin) {
    return {
      ok: false,
      available: false,
      bin: null,
      version: null,
      error: '未找到 orca CLI（可设置 ORCA_BIN / ORCA_CLI_COMMAND）',
      checkedAt
    }
  }

  const attempts = [
    ['version', '--json'],
    ['--version']
  ] as const

  let lastError = ''
  for (const args of attempts) {
    const result = await runOrca([...args], { timeoutMs: 15_000 })
    if (result.ok) {
      return {
        ok: true,
        available: true,
        bin,
        version: extractVersion(result.stdout) || extractVersion(result.stderr),
        checkedAt
      }
    }
    lastError = result.error || result.stderr.trim() || result.stdout.trim() || `orca ${args.join(' ')} 失败`
  }

  return {
    ok: false,
    available: false,
    bin,
    version: null,
    error: lastError || 'orca CLI 不可用',
    checkedAt
  }
}

export type OrcaCliResult = {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  error?: string
}

export function runOrca(
  args: string[],
  options: { timeoutMs?: number } = {}
): Promise<OrcaCliResult> {
  const bin = resolveOrcaBin()
  if (!bin) {
    return Promise.resolve({
      ok: false,
      code: null,
      stdout: '',
      stderr: '',
      error: '未找到 orca 可执行文件（可设置 ORCA_BIN / ORCA_CLI_COMMAND）'
    })
  }

  const timeoutMs = options.timeoutMs ?? 120_000
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr,
        error: `orca ${args.join(' ')} 超时（${Math.round(timeoutMs / 1000)}s）`
      })
    }, timeoutMs)

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve({
        ok: false,
        code: null,
        stdout,
        stderr,
        error: `启动 orca 失败：${err.message}`
      })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({
        ok: code === 0,
        code,
        stdout,
        stderr,
        ...(code === 0 ? {} : { error: stderr.trim() || stdout.trim() || `orca 退出 ${code}` })
      })
    })
  })
}

export function parseOrcaJson<T>(stdout: string): T | null {
  const text = stdout.trim()
  if (!text) return null
  try {
    return JSON.parse(text) as T
  } catch {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try {
      return JSON.parse(text.slice(start, end + 1)) as T
    } catch {
      return null
    }
  }
}

export type InstalledAgent = {
  id: string
  name: string
  default: boolean
}

export type InstalledAgentsProbe = {
  ok: boolean
  agents: InstalledAgent[]
  error?: string
  checkedAt: number
}

type AgentInstalledEnvelope = {
  ok?: boolean
  result?: { agents?: Array<{ id?: unknown; name?: unknown; default?: unknown }> }
  agents?: Array<{ id?: unknown; name?: unknown; default?: unknown }>
}

function normalizeInstalledAgents(
  rows: Array<{ id?: unknown; name?: unknown; default?: unknown }> | undefined
): InstalledAgent[] {
  if (!rows?.length) return []
  const out: InstalledAgent[] = []
  for (const row of rows) {
    const id = typeof row.id === 'string' ? row.id.trim() : ''
    if (!id) continue
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : id
    out.push({ id, name, default: Boolean(row.default) })
  }
  return out
}

/** Parse `orca agent installed --json` stdout into a stable agent list. */
export function parseInstalledAgentsJson(stdout: string): InstalledAgent[] {
  const parsed = parseOrcaJson<AgentInstalledEnvelope>(stdout)
  return normalizeInstalledAgents(parsed?.result?.agents ?? parsed?.agents)
}

/** List agent CLIs Orca can launch (`orca agent installed --json`). */
export async function listInstalledAgents(): Promise<InstalledAgentsProbe> {
  const checkedAt = Date.now()
  const result = await runOrca(['agent', 'installed', '--json'], { timeoutMs: 20_000 })
  if (!result.ok) {
    return {
      ok: false,
      agents: [],
      error: result.error || result.stderr.trim() || result.stdout.trim() || 'orca agent installed 失败',
      checkedAt
    }
  }

  const agents = parseInstalledAgentsJson(result.stdout)
  if (!agents.length) {
    const parsed = parseOrcaJson<AgentInstalledEnvelope>(result.stdout)
    if (parsed?.ok === false) {
      return {
        ok: false,
        agents: [],
        error: 'orca agent installed 返回空列表',
        checkedAt
      }
    }
  }

  return { ok: true, agents, checkedAt }
}
