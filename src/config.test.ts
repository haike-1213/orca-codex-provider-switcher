import { assert, test } from 'orca/testing'
import { addProviderPreset, applySelection, parseProviders, parseSnapshot, setTopLevelString } from './config'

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
  const input = { id: 'woofapi', name: 'WoofAPI', baseUrl: 'https://api.woofapi.com/v1', modelCatalogUrl: 'https://api.woofapi.com/v1/models', envKey: 'CODEX_WOOFAPI_API_KEY', wireApi: 'responses' }
  const added = addProviderPreset('[features]\ngoals = true\n', input)
  assert.equal(parseProviders(added)[0].modelCatalogUrl, input.modelCatalogUrl)
  assert.equal(addProviderPreset(added, input), added)
})
