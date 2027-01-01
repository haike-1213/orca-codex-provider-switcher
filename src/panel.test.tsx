import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { MODEL_SELECT_LIMIT, modelSelectOptions } from './panel'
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

test('balances stay private and follow provider IDs through refresh, reorder and remount', async () => {
  let current = structuredClone(sample)
  let remaining = 4.44
  const host = mockHost({
    storage: {},
    results: { 'shell.openExternal': { opened: true } },
    requests: {
      'codex.getState': () => structuredClone(current),
      'codex.getLastModels': () => ({ byProvider: { OpenAI: 'gpt-6.1-sol' } }),
      'codex.setLastModel': ({ providerId, model }) => ({
        byProvider: { OpenAI: 'gpt-6.1-sol', [providerId]: model }
      }),
      'codex.checkUpdate': () => ({
        ok: true,
        available: false,
        currentVersion: '0.6.9',
        latestVersion: '0.6.9',
        message: '已是最新 0.6.9',
        checkedAt: Date.now()
      }),
      'codex.probeCli': () => ({
        ok: true,
        available: true,
        bin: 'orca',
        version: '1.4.329',
        checkedAt: Date.now(),
        agents: [
          { id: 'claude', name: 'Claude', default: true },
          { id: 'codex', name: 'Codex', default: false },
          { id: 'opencode', name: 'OpenCode', default: false }
        ],
        install: {
          pluginKey: 'local.codex-provider-switcher',
          version: '0.6.9',
          sourceKind: 'github',
          sourcePath: null,
          sourceReference: 'haike-1213/fm-orca-codex-provider-switcher',
          isLocalPath: false,
          isDev: false
        },
        message: 'orca CLI 可用 · 1.4.329；安装源：github；Agent CLI 3 个'
      }),
      'codex.getUsage': () => ({
        usages: [
          {
            providerId: 'OpenAI',
            ok: true,
            balance: 4.44,
            remaining,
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

  let view = await mount(panel, { host })
  await view.settled()
  await view.press({ label: '检测 CLI' })
  await view.settled()
  assert.ok(view.find({ text: '已安装 3 个 Agent CLI' }))
  assert.ok(view.find({ text: 'Claude · 默认' }))
  assert.ok(view.find({ text: 'Codex' }))
  assert.ok(view.find({ text: 'OpenCode' }))
  assert.ok(view.find({ text: /CLI 1\.4\.329 · Agent 3/ }))
  assert.ok(view.find({ text: '玄书堂' }))
  assert.ok(view.find({ text: 'gpt-6.1-sol' }))
  assert.ok(view.find({ text: /全部供应商|已同步|当前生效/ }))
  assert.ok(view.find({ text: 'Sub2API' }))
  assert.ok(view.find({ text: '$10.56' }))
  assert.ok(view.find({ text: '$6.50' }))
  assert.equal(view.findAll({ type: 'Text', text: '2' }).length, 2)
  assert.equal(view.findAll({ role: 'button', text: '****' }).length, 2)
  const first = { testId: 'balance-OpenAI', role: 'button' }
  const second = { testId: 'balance-sub2api', role: 'button' }
  assert.equal(/4\.44|2285/.test(JSON.stringify(view.tree())), false)
  await view.press(first)
  assert.ok(view.find({ ...first, text: '$4.44' }))
  assert.equal(JSON.stringify(view.tree()).includes('2285'), false)
  remaining = 0.0123
  await view.press({ label: '刷新额度' })
  assert.ok(view.find({ ...first, text: '$0.0123' }))
  await view.press(second)
  assert.ok(view.find({ ...second, text: '$2285.00' }))
  await view.press(first)
  assert.equal(JSON.stringify(view.tree()).includes('0.0123'), false)
  current.providers.reverse()
  current.providers[0].name = '新名称'
  await view.press({ label: '刷新' })
  assert.ok(view.find({ ...first, text: '****' }))
  assert.ok(view.find({ ...second, text: '$2285.00' }))
  const persisted = view.persisted
  assert.deepEqual(persisted.plugin['visible-balances'], ['sub2api'])
  assert.deepEqual(view.errors, [])
  await view.unmount()
  view = await mount(panel, { host, persisted })
  await view.settled()
  assert.ok(view.find({ ...first, text: '****' }))
  assert.ok(view.find({ ...second, text: '$2285.00' }))
  await view.press(second)
  assert.deepEqual(view.persisted.plugin['visible-balances'], [])
  assert.equal(/0\.0123|2285/.test(JSON.stringify(view.tree())), false)
  await view.press({ type: 'Button', text: '新名称' })
  assert.equal(host.callsOf('shell.openExternal').length, 1)
  assert.deepEqual(host.callsOf('shell.openExternal')[0], {
    url: 'https://sub2api.jrtz.top/'
  })
  await view.press({ text: '查看' })
  assert.equal(current.modelProvider, 'OpenAI')

  const modelSelect = view.find({ label: '模型目录' })
  assert.ok(modelSelect)
  assert.equal(view.valueOf(modelSelect!), 'gpt-6.1-sol')
  await view.select(modelSelect!, 'gpt-6-sol')
  assert.equal(view.valueOf(modelSelect!), 'gpt-6-sol')

  const enable = view.find({ text: '启用' })
  assert.ok(enable)
  await view.press(enable!)
  assert.equal(current.modelProvider, 'sub2api')
  assert.equal(JSON.stringify(view.tree()).includes('2285'), false)
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(view.warnings, [])
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

test('model select options filter and cap long catalogs', () => {
  const catalog = Array.from({ length: MODEL_SELECT_LIMIT + 12 }, (_, index) => ({
    id: `model-${String(index).padStart(3, '0')}`,
    displayName: index === 7 ? 'Special Seven' : undefined
  }))
  const unfiltered = modelSelectOptions(catalog, 'model-007')
  assert.equal(unfiltered.matched, catalog.length)
  assert.equal(unfiltered.truncated, true)
  assert.equal(unfiltered.options.length, MODEL_SELECT_LIMIT)
  assert.equal(unfiltered.options[0]?.value, 'model-000')
  assert.ok(unfiltered.options[0]?.label.startsWith(' 1. '))
  assert.ok(unfiltered.options[9]?.label.startsWith('10. '))

  const filtered = modelSelectOptions(catalog, 'custom-id', 'seven')
  assert.equal(filtered.matched, 1)
  assert.equal(filtered.truncated, false)
  assert.equal(filtered.options[0]?.value, 'custom-id')
  assert.equal(filtered.options[1]?.value, 'model-007')
  assert.equal(filtered.options[0]?.label, '1. custom-id（自定义）')
  assert.ok(filtered.options[1]?.label.includes('Special Seven'))
  assert.ok(filtered.options[1]?.label.startsWith('2. '))
})
