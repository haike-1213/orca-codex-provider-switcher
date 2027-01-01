import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export type ProviderInfo = {
  id: string
  name: string
  baseUrl: string | null
  modelCatalogUrl: string | null
  /** Optional public homepage; ignored by Codex, used by this plugin. */
  websiteUrl: string | null
  envKey: string | null
  wireApi: string | null
  bearerToken: string | null
  headers: Record<string, string>
}

export type CodexConfigSnapshot = {
  configPath: string
  modelProvider: string | null
  model: string | null
  reviewModel: string | null
  providers: ProviderInfo[]
}

const TOP_KEYS = ['model_provider', 'model', 'review_model'] as const

export function resolveConfigPath(): string {
  const home = process.env.CODEX_HOME?.trim()
  if (home) return path.join(home, 'config.toml')
  return path.join(os.homedir(), '.codex', 'config.toml')
}

export function readConfigText(configPath = resolveConfigPath()): string {
  return fs.readFileSync(configPath, 'utf8')
}

export function writeConfigText(text: string, configPath = resolveConfigPath()): void {
  const dir = path.dirname(configPath)
  const tmp = path.join(dir, `.config.toml.${process.pid}.${Date.now()}.tmp`)
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, configPath)
}

export function parseSnapshot(text: string, configPath = resolveConfigPath()): CodexConfigSnapshot {
  return {
    configPath,
    modelProvider: getTopLevelString(text, 'model_provider'),
    model: getTopLevelString(text, 'model'),
    reviewModel: getTopLevelString(text, 'review_model'),
    providers: parseProviders(text)
  }
}

export function applySelection(
  text: string,
  input: { providerId: string; model?: string | null; reviewModel?: string | null }
): string {
  const providers = parseProviders(text)
  if (!providers.some((p) => p.id === input.providerId)) {
    throw Object.assign(new Error(`Unknown provider: ${input.providerId}`), { code: 'unknown_provider' })
  }

  let next = setTopLevelString(text, 'model_provider', input.providerId)
  if (input.model != null && input.model.trim() !== '') {
    next = setTopLevelString(next, 'model', input.model.trim())
  }
  if (input.reviewModel !== undefined) {
    const review = input.reviewModel?.trim() ?? ''
    if (review === '') {
      next = removeTopLevelKey(next, 'review_model')
    } else {
      next = setTopLevelString(next, 'review_model', review)
    }
  }
  return next
}

export function addProviderPreset(
  text: string,
  input: {
    id: string
    name: string
    baseUrl: string
    modelCatalogUrl: string
    envKey: string
    wireApi: string
    websiteUrl?: string | null
  }
): string {
  if (!/^[A-Za-z0-9_-]+$/.test(input.id)) throw Object.assign(new Error(`Invalid provider id: ${input.id}`), { code: 'invalid_provider_id' })
  if (parseProviders(text).some((provider) => provider.id === input.id)) return text
  const website = input.websiteUrl?.trim()
  const section = [
    `[model_providers.${input.id}]`,
    `name = ${JSON.stringify(input.name)}`,
    `base_url = ${JSON.stringify(input.baseUrl)}`,
    `model_catalog_url = ${JSON.stringify(input.modelCatalogUrl)}`,
    ...(website ? [`website_url = ${JSON.stringify(website)}`] : []),
    `env_key = ${JSON.stringify(input.envKey)}`,
    `wire_api = ${JSON.stringify(input.wireApi)}`,
    ''
  ].join('\n')
  return `${text.replace(/\s*$/, '')}\n\n${section}`
}

/** Suggest a free id for a cloned group, e.g. flyapi-g2, flyapi-g3. */
export function suggestCloneProviderId(sourceId: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds)
  let n = 2
  while (taken.has(`${sourceId}-g${n}`)) n += 1
  return `${sourceId}-g${n}`
}

/**
 * Clone an existing gateway section with a new id/name (and optional token).
 * Same base_url / catalog / headers / wire_api — different key = different API group.
 */
export function cloneProvider(
  text: string,
  input: {
    sourceProviderId: string
    id: string
    name: string
    token?: string | null
  }
): string {
  const id = input.id.trim()
  const name = input.name.trim()
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    throw Object.assign(new Error(`Invalid provider id: ${id}`), { code: 'invalid_provider_id' })
  }
  if (!name) {
    throw Object.assign(new Error('分组名称不能为空'), { code: 'invalid_provider_name' })
  }
  const providers = parseProviders(text)
  if (providers.some((provider) => provider.id === id)) {
    throw Object.assign(new Error(`供应商 ID 已存在: ${id}`), { code: 'duplicate_provider_id' })
  }
  const source = providers.find((provider) => provider.id === input.sourceProviderId)
  if (!source) {
    throw Object.assign(new Error(`Unknown provider: ${input.sourceProviderId}`), { code: 'unknown_provider' })
  }
  if (!source.baseUrl) {
    throw Object.assign(new Error('源供应商缺少 base_url，无法克隆'), { code: 'missing_base_url' })
  }

  const token = input.token?.trim() || ''
  const sectionLines = [
    `[model_providers.${id}]`,
    `name = ${JSON.stringify(name)}`,
    `base_url = ${JSON.stringify(source.baseUrl)}`,
    ...(source.modelCatalogUrl ? [`model_catalog_url = ${JSON.stringify(source.modelCatalogUrl)}`] : []),
    ...(source.websiteUrl ? [`website_url = ${JSON.stringify(source.websiteUrl)}`] : []),
    ...(source.wireApi ? [`wire_api = ${JSON.stringify(source.wireApi)}`] : []),
    ...(token ? [`experimental_bearer_token = ${JSON.stringify(token)}`] : []),
    ...(Object.keys(source.headers).length
      ? [
          `http_headers = { ${Object.entries(source.headers)
            .map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`)
            .join(', ')} }`
        ]
      : []),
    ''
  ]
  return `${text.replace(/\s*$/, '')}\n\n${sectionLines.join('\n')}`
}

export function setProviderToken(text: string, providerId: string, token: string, envKey?: string): string {
  const sectionRe = /^\[model_providers\.([^\]]+)\]\s*$/gm
  const matches = [...text.matchAll(sectionRe)]
  const match = matches.find((item) => item[1].trim() === providerId)
  if (!match) throw Object.assign(new Error(`Unknown provider: ${providerId}`), { code: 'unknown_provider' })
  const start = match.index! + match[0].length
  const end = matches[matches.indexOf(match) + 1]?.index ?? text.length
  const body = text.slice(start, end)
  const tokenRe = /^experimental_bearer_token\s*=\s*.*(?:\r?\n)?/m
  const trimmed = token.trim()
  let nextBody: string
  const envRe = /^env_key\s*=\s*.*(?:\r?\n)?/m
  if (!trimmed) {
    nextBody = body.replace(tokenRe, '')
    if (envKey && !envRe.test(nextBody)) nextBody = `\nenv_key = ${JSON.stringify(envKey)}${nextBody.startsWith('\n') ? '' : '\n'}${nextBody}`
  } else {
    const line = `experimental_bearer_token = ${JSON.stringify(trimmed)}`
    const withoutEnv = body.replace(envRe, '')
    if (tokenRe.test(withoutEnv)) nextBody = withoutEnv.replace(tokenRe, `${line}\n`)
    else nextBody = `\n${line}${withoutEnv.startsWith('\n') ? '' : '\n'}${withoutEnv}`
  }
  return text.slice(0, start) + nextBody + text.slice(end)
}

export function removeProvider(text: string, providerId: string): string {
  if (getTopLevelString(text, 'model_provider') === providerId) {
    throw Object.assign(new Error('不能移除当前正在使用的供应商，请先切换'), { code: 'active_provider' })
  }
  const sectionRe = /^\[model_providers\.([^\]]+)\]\s*$/gm
  const matches = [...text.matchAll(sectionRe)]
  const index = matches.findIndex((item) => item[1].trim() === providerId)
  if (index < 0) throw Object.assign(new Error(`Unknown provider: ${providerId}`), { code: 'unknown_provider' })
  const start = matches[index].index!
  const end = matches[index + 1]?.index ?? text.length
  return `${text.slice(0, start)}${text.slice(end)}`.replace(/\n{3,}/g, '\n\n')
}


export function getTopLevelString(text: string, key: string): string | null {
  const re = new RegExp(`^${escapeRegExp(key)}\\s*=\\s*("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')\\s*$`, 'm')
  const match = text.match(re)
  if (!match) return null
  return unquote(match[1])
}

export function setTopLevelString(text: string, key: string, value: string): string {
  const quoted = JSON.stringify(value)
  const line = `${key} = ${quoted}`
  const re = new RegExp(`^${escapeRegExp(key)}\\s*=\\s*.*$`, 'm')
  if (re.test(text)) return text.replace(re, line)

  // Insert near other top-level model keys, before the first [section].
  const section = text.search(/^\[/m)
  const head = section === -1 ? text : text.slice(0, section)
  const tail = section === -1 ? '' : text.slice(section)

  const insertAfter = [...TOP_KEYS].reverse().find((k) => new RegExp(`^${escapeRegExp(k)}\\s*=`, 'm').test(head))
  if (insertAfter) {
    const afterRe = new RegExp(`(^${escapeRegExp(insertAfter)}\\s*=.*$)`, 'm')
    return head.replace(afterRe, `$1\n${line}`) + tail
  }

  const trimmedHead = head.replace(/\s*$/, '')
  const joiner = trimmedHead.length === 0 ? '' : '\n'
  return `${trimmedHead}${joiner}${line}\n\n${tail.replace(/^\n+/, '')}`
}

export function removeTopLevelKey(text: string, key: string): string {
  const re = new RegExp(`^${escapeRegExp(key)}\\s*=\\s*.*(?:\r?\n)?`, 'm')
  return text.replace(re, '')
}

export function parseProviders(text: string): ProviderInfo[] {
  const providers: ProviderInfo[] = []
  const re = /^\[model_providers\.([^\]]+)\]\s*$/gm
  const matches = [...text.matchAll(re)]
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]
    const id = match[1].trim()
    const start = match.index! + match[0].length
    const end = i + 1 < matches.length ? matches[i + 1].index! : text.length
    const body = text.slice(start, end)
    const envKey = getSectionString(body, 'env_key')
    const configuredToken = getSectionString(body, 'experimental_bearer_token')
    providers.push({
      id,
      name: getSectionString(body, 'name') ?? id,
      baseUrl: getSectionString(body, 'base_url'),
      modelCatalogUrl: getSectionString(body, 'model_catalog_url'),
      websiteUrl: getSectionString(body, 'website_url'),
      envKey,
      wireApi: getSectionString(body, 'wire_api'),
      bearerToken: configuredToken || (envKey ? process.env[envKey]?.trim() || null : null),
      headers: parseInlineHeaders(body)
    })
  }
  return providers
}

function getSectionString(body: string, key: string): string | null {
  const re = new RegExp(`^${escapeRegExp(key)}\\s*=\\s*("(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')\\s*$`, 'm')
  const match = body.match(re)
  if (!match) return null
  return unquote(match[1])
}

function parseInlineHeaders(body: string): Record<string, string> {
  const match = body.match(/^http_headers\s*=\s*\{([^}]*)\}\s*$/m)
  if (!match) return {}
  const headers: Record<string, string> = {}
  const pairRe = /"((?:\\.|[^"\\])*)"\s*=\s*"((?:\\.|[^"\\])*)"/g
  for (const pair of match[1].matchAll(pairRe)) {
    headers[unquote(`"${pair[1]}"`)] = unquote(`"${pair[2]}"`)
  }
  return headers
}

function unquote(raw: string): string {
  try {
    if (raw.startsWith('"')) return JSON.parse(raw) as string
  } catch {
    // fall through
  }
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    return raw.slice(1, -1).replace(/\\(["'\\])/g, '$1')
  }
  return raw
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
