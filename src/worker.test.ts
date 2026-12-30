import { assert, mockHost, mountWorker, test } from 'orca/testing'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as main from './worker'

function assertJsonSafe(value: unknown, label: string): void {
  const encoded = JSON.stringify(value)
  assert.ok(encoded, `${label} must serialize`)
  assert.equal(encoded.includes('undefined'), false, `${label} must not contain undefined`)
  assert.deepEqual(JSON.parse(encoded), value)
}

function writeTempConfig(options?: { modelCatalogJson?: string }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-codex-switcher-'))
  const configPath = path.join(dir, 'config.toml')
  const catalogLine = options?.modelCatalogJson
    ? `model_catalog_json = ${JSON.stringify(options.modelCatalogJson)}\n`
    : ''
  fs.writeFileSync(
    configPath,
    `${catalogLine}model_provider = "OpenAI"
model = "gpt-5.6-sol"

[model_providers.OpenAI]
name = "玄书堂"
base_url = "https://xuanshutang.com/v1"
experimental_bearer_token = "sk-test"

[model_providers.sub2api]
name = "Sub2API"
base_url = "https://sub2api.jrtz.top/v1"
experimental_bearer_token = "sk-other"

[model_providers.custom]
name = "CDK"
base_url = "https://api.cdk.rest/v1"
experimental_bearer_token = "sk-cdk"

[model_providers.a6api]
name = "A6API"
base_url = "https://api-a6api.asia/v1"
experimental_bearer_token = "sk-a6"
`,
    'utf8'
  )
  return dir
}

test('reads provider display names and applies selection', async () => {
  const dir = writeTempConfig()
  const previous = process.env.CODEX_HOME
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ remaining: 123.45 })
  process.env.CODEX_HOME = dir
  try {
    const host = mockHost({ storage: {} })
    const worker = await mountWorker(main, { host })
    const state = await worker.request('codex.getState')
    assert.equal(state.modelProvider, 'OpenAI')
    assert.equal(state.providers[0].name, '玄书堂')
    assert.equal(state.providers[0].host, 'xuanshutang.com')
    assert.equal(state.providers[0].websiteUrl, 'https://xuanshutang.com/')
    assert.equal(state.providers[1].websiteUrl, 'https://sub2api.jrtz.top/')
    assert.equal(state.providers[2].websiteUrl, 'https://www.cdkapi.com/')
    assert.equal(state.providers[3].websiteUrl, 'https://a6api.ai/')

    const next = await worker.request('codex.apply', {
      providerId: 'sub2api',
      model: 'gpt-6.1-sol'
    })
    assert.equal(next.modelProvider, 'sub2api')
    assert.equal(next.model, 'gpt-6.1-sol')
    assert.deepEqual(await worker.request('codex.getLastModels'), {
      byProvider: { sub2api: 'gpt-6.1-sol' }
    })

    const usage = await worker.request('codex.getUsage', { providerId: 'sub2api' })
    assert.equal(usage.usages.length, 1)
    assert.equal(usage.usages[0].providerId, 'sub2api')
    assert.equal(usage.usages[0].remaining, 123.45)
    const status = host.callsOf('statusBar.update')
    assert.ok(status.length > 0)
    assert.equal(JSON.stringify(status).includes('123.45'), false)
    await worker.deactivate()
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('syncModels returns JSON-safe executor results and defaults model_catalog_json', async () => {
  const dir = writeTempConfig()
  const configPath = path.join(dir, 'config.toml')
  fs.writeFileSync(
    configPath,
    fs
      .readFileSync(configPath, 'utf8')
      .replace('model_provider = "OpenAI"', 'model_provider = "sub2api"')
      .replace('model = "gpt-5.6-sol"', 'model = "gpt-6.3-astra"'),
    'utf8'
  )
  const previous = process.env.CODEX_HOME
  const previousHome = process.env.HOME
  const previousUserProfile = process.env.USERPROFILE
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-codex-home-'))
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () =>
    Response.json({
      data: [
        { id: 'gpt-6.3-astra', display_name: 'GPT 6.3 Astra' },
        { id: 'gpt-6.1-sol' },
        { id: 'deepseek-v4.1-flash' },
        { id: 'gpt-image-2' }
      ]
    })
  process.env.CODEX_HOME = dir
  process.env.HOME = fakeHome
  process.env.USERPROFILE = fakeHome
  try {
    const host = mockHost({ storage: {} })
    const worker = await mountWorker(main, { host })
    const synced = await worker.request('codex.syncModels', { providerId: 'sub2api' })
    assertJsonSafe(synced, 'codex.syncModels')
    assert.equal(synced.models.length, 4)
    const codex = synced.executors.find((item) => item.id === 'codex')
    assert.ok(codex?.ok)
    assert.ok(typeof codex?.path === 'string' && codex.path.endsWith('models.json'))
    assert.ok(fs.existsSync(codex!.path!))
    const claude = synced.executors.find((item) => item.id === 'claude')
    assert.ok(claude?.ok)
    assert.match(String(claude?.detail || ''), /默认 gpt-6\.3-astra/)
    const claudeSettings = JSON.parse(
      fs.readFileSync(path.join(fakeHome, '.claude', 'settings.json'), 'utf8')
    ) as {
      model: string
      env: Record<string, string>
      modelPicker: { options: Array<{ model: string }> }
      apiKeyHelper?: string
    }
    assert.equal(claudeSettings.model, 'gpt-6.3-astra')
    assert.equal(claudeSettings.env.ANTHROPIC_AUTH_TOKEN, 'sk-other')
    assert.equal(claudeSettings.apiKeyHelper, undefined)
    assert.equal(
      claudeSettings.modelPicker.options.some((item) => item.model === 'gpt-image-2'),
      false
    )
    const configText = fs.readFileSync(configPath, 'utf8')
    assert.ok(configText.includes('model_catalog_json'))
    assert.ok(synced.executors.every((item) => item.path === undefined || typeof item.path === 'string'))
    await worker.deactivate()
  } finally {
    globalThis.fetch = originalFetch
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousUserProfile
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(fakeHome, { recursive: true, force: true })
  }
})