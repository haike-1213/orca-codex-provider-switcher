import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

/** Manifest `id`; publisher prefix varies (`local.`, `haike-1213.`, …). */
export const PLUGIN_ID = 'codex-provider-switcher'

export function resolveOrcaBin(): string | null {
  const candidates = [
    process.env.ORCA_CLI_COMMAND,
    process.env.ORCA_BIN,
    path.join('D:', 'app', 'Orca', 'resources', 'bin', 'orca.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Orca', 'resources', 'bin', 'orca.exe'),
    'orca'
  ].filter((value): value is string => Boolean(value && value.trim()))

  for (const candidate of candidates) {
    if (candidate === 'orca' || candidate.endsWith(`${path.sep}orca`) || candidate === 'orca.exe') {
      return candidate
    }
    if (fs.existsSync(candidate)) return candidate
  }
  return null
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
