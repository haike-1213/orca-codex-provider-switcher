import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import type { CodexState } from './protocol'

const sample: CodexState = {
  configPath: 'C:/Users/demo/.codex/config.toml',
  modelProvider: 'OpenAI',
  model: 'gpt-6.1-sol',
  reviewModel: 'gpt-6.1-sol',
  providers: [
    {
      id: 'OpenAI',
      name: '玄书堂',
      baseUrl: 'https://xuanshutang.com/v1',
      modelCatalogUrl: 'https://xuanshutang.com/v1/models',
      host: 'xuanshutang.com',
      websiteUrl: 'https://xuanshutang.com/',
      hasToken: true
    },
    {
      id: 'sub2api',
      name: 'Sub2API',
      baseUrl: 'https://sub2api.jrtz.top/v1',
      modelCatalogUrl: 'https://sub2api.jrtz.top/v1/models',
      host: 'sub2api.jrtz.top',
      websiteUrl: 'https://sub2api.jrtz.top/',
      hasToken: true
    }
  ]
}

test('select-based model picker and one-tap provider switch', async () => {
  let current = structuredClone(sample)
  const host = mockHost({
    storage: {},
    requests: {
      'codex.getState': () => structuredClone(current),
      'codex.getLastModels': () => ({ byProvider: { OpenAI: 'gpt-6.1-sol' } }),
      'codex.setLastModel': ({ providerId, model }) => ({
        byProvider: { OpenAI: 'gpt-6.1-sol', [providerId]: model }
      }),
      'codex.getUsage': () => ({
        usages: [
          {
            providerId: 'OpenAI',
            ok: true,
            balance: 4.44,
            remaining: 4.44,
            unit: 'USD',
            planName: '钱包余额',
            todayCost: 192,
            todayActualCost: 10.56,
            todayRequests: 1600,
            fetchedAt: Date.now()
          },
          {
            providerId: 'sub2api',
            ok: true,
            balance: 2285,
            remaining: 2285,
            unit: 'USD',
            planName: '钱包余额',
            todayCost: 14,
            todayActualCost: 6.5,
            todayRequests: 335,
            fetchedAt: Date.now()
          }
        ]
      }),
      'codex.listModels': () => ({
        models: [
          { id: 'gpt-6.1-sol', displayName: 'GPT 6.1' },
          { id: 'gpt-6-sol' }
        ],
        source: 'catalog' as const
      }),
      'codex.apply': ({ providerId, model }) => {
        current = {
          ...current,
          modelProvider: providerId,
          model,
          reviewModel: model
        }
        return structuredClone(current)
      }
    }
  })

  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: '玄书堂' }))
  assert.ok(view.find({ text: 'gpt-6.1-sol' }))
  assert.ok(view.find({ text: /点选切换供应商|已同步|当前站/ }))
  assert.ok(view.find({ text: '$4.44' }) || view.find({ text: /\$4\.44/ }))

  const modelSelect = view.find({ label: '模型' })
  assert.ok(modelSelect)
  assert.equal(view.valueOf(modelSelect!), 'gpt-6.1-sol')
  await view.select(modelSelect!, 'gpt-6-sol')
  assert.equal(view.valueOf(modelSelect!), 'gpt-6-sol')

  const sub2 =
    view.find({ label: 'Sub2API' }) ||
    view.find({ testId: 'sub2api' }) ||
    view.find({ text: /余额 \$2285/ })
  assert.ok(sub2)
  await view.press(sub2!)
  assert.equal(current.modelProvider, 'sub2api')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})
