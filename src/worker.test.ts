import { assert, mockHost, mountWorker, test } from 'orca/testing'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as main from './worker'

function writeTempConfig(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-codex-switcher-'))
  const configPath = path.join(dir, 'config.toml')
  fs.writeFileSync(
    configPath,
    `model_provider = "OpenAI"
model = "gpt-5.6-sol"

[model_providers.OpenAI]
name = "玄书堂"
base_url = "https://xuanshutang.com/v1"
experimental_bearer_token = "sk-test"

[model_providers.sub2api]
name = "Sub2API"
base_url = "https://sub2api.jrtz.top/v1"
experimental_bearer_token = "sk-other"
`,
    'utf8'
  )
  return dir
}

test('reads provider display names and applies selection', async () => {
  const dir = writeTempConfig()
  const previous = process.env.CODEX_HOME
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

    const next = await worker.request('codex.apply', {
      providerId: 'sub2api',
      model: 'gpt-6.1-sol'
    })
    assert.equal(next.modelProvider, 'sub2api')
    assert.equal(next.model, 'gpt-6.1-sol')
    assert.deepEqual(await worker.request('codex.getLastModels'), {
      byProvider: { sub2api: 'gpt-6.1-sol' }
    })

    const usage = await worker.request('codex.getUsage', { providerId: 'OpenAI' })
    assert.equal(usage.usages.length, 1)
    assert.equal(usage.usages[0].providerId, 'OpenAI')
    // Live network may succeed or fail in CI; just ensure the shape is returned.
    assert.ok(typeof usage.usages[0].ok === 'boolean')
    await worker.deactivate()
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME
    else process.env.CODEX_HOME = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
