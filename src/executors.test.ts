import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  filterClaudeChatModels,
  isClaudeChatModel,
  pickClaudeDefaultModel,
  syncClaudeModelPicker
} from './executors'

test('isClaudeChatModel filters image and embedding ids', () => {
  assert.equal(isClaudeChatModel('deepseek-v4.1-flash'), true)
  assert.equal(isClaudeChatModel('gpt-6.3-astra'), true)
  assert.equal(isClaudeChatModel('gpt-image-2'), false)
  assert.equal(isClaudeChatModel('gpt-image-2.6-flare'), false)
  assert.equal(isClaudeChatModel('text-embedding-3-large'), false)
})

test('pickClaudeDefaultModel prefers Codex selection when chat-capable', () => {
  const models = [
    { id: 'gpt-image-2', displayName: null, ownedBy: null },
    { id: 'gpt-6.3-astra', displayName: null, ownedBy: null },
    { id: 'deepseek-v4.1-flash', displayName: null, ownedBy: null }
  ]
  assert.equal(pickClaudeDefaultModel(models, 'gpt-6.3-astra'), 'gpt-6.3-astra')
  assert.equal(pickClaudeDefaultModel(models, 'gpt-image-2'), 'gpt-6.3-astra')
  assert.deepEqual(
    filterClaudeChatModels(models).map((item) => item.id),
    ['gpt-6.3-astra', 'deepseek-v4.1-flash']
  )
})

test('syncClaudeModelPicker writes bearer auth and skips image models', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'orca-claude-sync-'))
  const previousHome = process.env.HOME
  const previousProfile = process.env.USERPROFILE
  process.env.HOME = home
  process.env.USERPROFILE = home
  try {
    const settingsDir = path.join(home, '.claude')
    fs.mkdirSync(settingsDir, { recursive: true })
    fs.writeFileSync(
      path.join(settingsDir, 'settings.json'),
      JSON.stringify(
        {
          apiKeyHelper: 'D:\\broken\\helper.cmd',
          env: {
            CLAUDE_GATEWAY_CONFIG: 'D:\\broken\\config.json',
            ANTHROPIC_BASE_URL: 'https://old.example'
          },
          model: 'old-model'
        },
        null,
        2
      ),
      'utf8'
    )

    const result = syncClaudeModelPicker(
      {
        id: 'sub2api',
        name: 'Sub2API',
        baseUrl: 'https://sub2api.jrtz.top/v1',
        modelCatalogUrl: 'https://sub2api.jrtz.top/v1/models',
        websiteUrl: null,
        envKey: null,
        wireApi: 'responses',
        bearerToken: 'sk-test-token',
        headers: {}
      },
      [
        { id: 'gpt-image-2', displayName: null, ownedBy: null },
        { id: 'gpt-6.3-astra', displayName: null, ownedBy: null },
        { id: 'deepseek-v4.1-flash', displayName: null, ownedBy: null }
      ],
      'gpt-6.3-astra'
    )

    assert.equal(result.ok, true)
    assert.match(result.detail, /默认 gpt-6\.3-astra/)
    assert.match(result.detail, /跳过 1 个非对话模型/)

    const settings = JSON.parse(
      fs.readFileSync(path.join(settingsDir, 'settings.json'), 'utf8')
    ) as {
      apiKeyHelper?: string
      model: string
      env: Record<string, string>
      modelPicker: { options: Array<{ model: string }> }
    }
    assert.equal(settings.model, 'gpt-6.3-astra')
    assert.equal(settings.env.ANTHROPIC_BASE_URL, 'https://sub2api.jrtz.top')
    assert.equal(settings.env.ANTHROPIC_AUTH_TOKEN, 'sk-test-token')
    assert.equal(settings.env.ANTHROPIC_API_KEY, 'sk-test-token')
    assert.equal(settings.env.API_TIMEOUT_MS, '1200000')
    assert.equal(settings.env.CLAUDE_GATEWAY_CONFIG, undefined)
    assert.equal(settings.apiKeyHelper, undefined)
    assert.deepEqual(
      settings.modelPicker.options.map((item) => item.model),
      ['gpt-6.3-astra', 'deepseek-v4.1-flash']
    )
  } finally {
    if (previousHome === undefined) delete process.env.HOME
    else process.env.HOME = previousHome
    if (previousProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = previousProfile
    fs.rmSync(home, { recursive: true, force: true })
  }
})
