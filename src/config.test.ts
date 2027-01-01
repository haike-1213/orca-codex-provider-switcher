import { assert, test } from 'orca/testing'
import {
  addProviderPreset,
  applySelection,
  cloneProvider,
  parseProviders,
  parseSnapshot,
  removeProvider,
  setProviderToken,
  setTopLevelString,
  suggestCloneProviderId
} from './config'

const SAMPLE = `model_provider = "OpenAI"
model = "gpt-5.6-sol"
review_model = "gpt-5.6-sol"

[model_providers.OpenAI]
name = "OpenAI"
base_url = "https://xuanshutang.com/v1"
model_catalog_url = "https://xuanshutang.com/v1/models"
experimental_bearer_token = "sk-test"
http_headers = { "x-openai-actor-authorization" = "local-image-extension" }

[model_providers.sub2api]
name = "Sub2API"
base_url = "https://sub2api.jrtz.top/v1"
experimental_bearer_token = "sk-other"

[features]
goals = true
`

test('parses providers and top-level keys', () => {
  const snapshot = parseSnapshot(SAMPLE, 'C:/tmp/config.toml')
  assert.equal(snapshot.modelProvider, 'OpenAI')
  assert.equal(snapshot.model, 'gpt-5.6-sol')
  assert.equal(snapshot.providers.length, 2)
  assert.equal(snapshot.providers[0].id, 'OpenAI')
  assert.equal(snapshot.providers[0].headers['x-openai-actor-authorization'], 'local-image-extension')
  assert.equal(snapshot.providers[1].name, 'Sub2API')
})

test('switches provider and model without losing sections', () => {
  const next = applySelection(SAMPLE, {
    providerId: 'sub2api',
    model: 'gpt-6.1-sol',
    reviewModel: 'gpt-6.1-sol'
  })
  const snapshot = parseSnapshot(next, 'C:/tmp/config.toml')
  assert.equal(snapshot.modelProvider, 'sub2api')
  assert.equal(snapshot.model, 'gpt-6.1-sol')
  assert.equal(snapshot.reviewModel, 'gpt-6.1-sol')
  assert.equal(parseProviders(next).length, 2)
  assert.ok(next.includes('[features]'))
  assert.ok(next.includes('goals = true'))
})

test('inserts missing top-level keys', () => {
  const text = `[model_providers.OpenAI]\nname = "OpenAI"\n`
  const next = setTopLevelString(text, 'model_provider', 'OpenAI')
  assert.ok(next.startsWith('model_provider = "OpenAI"'))
  assert.ok(next.includes('[model_providers.OpenAI]'))
})

test('adds a provider preset without a token and is idempotent', () => {
  const input = {
    id: 'woofapi',
    name: 'WoofAPI',
    baseUrl: 'https://api.woofapi.com/v1',
    modelCatalogUrl: 'https://api.woofapi.com/v1/models',
    envKey: 'CODEX_WOOFAPI_API_KEY',
    wireApi: 'responses',
    websiteUrl: 'https://woofapi.com'
  }
  const added = addProviderPreset('[features]\ngoals = true\n', input)
  assert.equal(parseProviders(added)[0].modelCatalogUrl, input.modelCatalogUrl)
  assert.equal(parseProviders(added)[0].websiteUrl, input.websiteUrl)
  assert.ok(added.includes('website_url = "https://woofapi.com"'))
  assert.equal(addProviderPreset(added, input), added)
})

test('sets and clears a provider token without changing other sections', () => {
  const withToken = setProviderToken(SAMPLE, 'OpenAI', 'sk-new-value')
  assert.equal(parseProviders(withToken)[0].bearerToken, 'sk-new-value')
  const cleared = setProviderToken(withToken, 'OpenAI', '')
  assert.equal(parseProviders(cleared)[0].bearerToken, null)
  assert.ok(cleared.includes('[features]'))
})

test('direct token disables env_key and clearing can restore it', () => {
  const seeded = addProviderPreset('[features]\ngoals = true\n', {
    id: 'flyapi',
    name: '飞速API',
    baseUrl: 'https://flyapi.pro/v1',
    modelCatalogUrl: 'https://flyapi.pro/v1/models',
    envKey: 'CODEX_FLYAPI_API_KEY',
    wireApi: 'responses'
  })
  const direct = setProviderToken(seeded, 'flyapi', 'sk-direct', 'CODEX_FLYAPI_API_KEY')
  assert.equal(parseProviders(direct)[0].bearerToken, 'sk-direct')
  assert.equal(parseProviders(direct)[0].envKey, null)
  const cleared = setProviderToken(direct, 'flyapi', '', 'CODEX_FLYAPI_API_KEY')
  assert.equal(parseProviders(cleared)[0].bearerToken, null)
  assert.equal(parseProviders(cleared)[0].envKey, 'CODEX_FLYAPI_API_KEY')
})

test('removes an unused provider but blocks the active one', () => {
  const removed = removeProvider(SAMPLE, 'sub2api')
  assert.equal(parseProviders(removed).length, 1)
  assert.throws(() => removeProvider(SAMPLE, 'OpenAI'), /不能移除当前正在使用的供应商/)
})

test('suggests the next free clone id', () => {
  assert.equal(suggestCloneProviderId('flyapi', ['flyapi']), 'flyapi-g2')
  assert.equal(suggestCloneProviderId('flyapi', ['flyapi', 'flyapi-g2']), 'flyapi-g3')
})

test('clones a gateway with a new id, name and token but keeps endpoints/headers', () => {
  const cloned = cloneProvider(SAMPLE, {
    sourceProviderId: 'OpenAI',
    id: 'OpenAI-g2',
    name: '玄书堂 · 分组2',
    token: 'sk-group-2'
  })
  const providers = parseProviders(cloned)
  assert.equal(providers.length, 3)
  const group = providers.find((item) => item.id === 'OpenAI-g2')
  assert.ok(group)
  assert.equal(group?.name, '玄书堂 · 分组2')
  assert.equal(group?.baseUrl, 'https://xuanshutang.com/v1')
  assert.equal(group?.modelCatalogUrl, 'https://xuanshutang.com/v1/models')
  assert.equal(group?.bearerToken, 'sk-group-2')
  assert.equal(group?.headers['x-openai-actor-authorization'], 'local-image-extension')
  assert.equal(providers[0].bearerToken, 'sk-test')
  assert.throws(
    () => cloneProvider(cloned, { sourceProviderId: 'OpenAI', id: 'OpenAI-g2', name: 'dup' }),
    /已存在/
  )
})

