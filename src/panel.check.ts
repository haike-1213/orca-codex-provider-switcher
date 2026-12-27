import { defineCheck, type MockRequests } from 'orca/testing'
import type { ProviderUsage } from './protocol'

const providers = ['云端', '很长的供应商名称 Example Cloud', '备用站'].map((name, index) => ({
  id: `demo-${index}`,
  name,
  baseUrl: null,
  modelCatalogUrl: null,
  host: 'example.com',
  websiteUrl: 'https://example.com/',
  hasToken: index !== 2
}))

const usages: ProviderUsage[] = providers.map((provider, index) => ({
  providerId: provider.id,
  ok: provider.hasToken,
  ...(provider.hasToken ? {} : { error: '无 token' }),
  balance: [4.44, 2285, null][index],
  remaining: null,
  unit: 'USD',
  planName: null,
  todayActualCost: [10.56, 0.0123, null][index],
  todayCost: null,
  todayRequests: null,
  fetchedAt: 0
}))

const requests: MockRequests = {
  'codex.getState': {
    configPath: 'demo',
    modelProvider: providers[0].id,
    model: 'demo-model',
    reviewModel: null,
    providers
  },
  'codex.getLastModels': { byProvider: {} },
  'codex.getUsage': { usages },
  'codex.listModels': { source: 'catalog', models: [{ id: 'demo-model' }, { id: 'demo-fast' }] }
}

export default defineCheck({
  fresh: { requests },
  revealed: { requests, persisted: { plugin: { 'visible-balances': ['demo-1'] } } }
})
