import { assert, test } from 'orca/testing'
import { formatMoney, formatUsageLine } from './format'
import type { ProviderUsage } from './protocol'

test('formats money and usage lines', () => {
  assert.equal(formatMoney(4.4374084), '$4.44')
  assert.equal(formatMoney(0.01234), '$0.0123')
  assert.equal(formatMoney(null), '—')

  const ok: ProviderUsage = {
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
  }
  assert.ok(formatUsageLine(ok).includes('余额 $4.44'))
  assert.ok(formatUsageLine(ok).includes('今日 $10.56'))

  const bad: ProviderUsage = {
    providerId: 'custom',
    ok: false,
    error: '不支持 /usage',
    balance: null,
    remaining: null,
    unit: 'USD',
    planName: null,
    todayCost: null,
    todayActualCost: null,
    todayRequests: null,
    fetchedAt: Date.now()
  }
  assert.equal(formatUsageLine(bad), '不支持 /usage')
})
