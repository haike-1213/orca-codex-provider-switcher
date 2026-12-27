import type { ProviderUsage } from './protocol'

export function formatMoney(amount: number | null, unit = 'USD'): string {
  if (amount == null) return '—'
  const prefix = unit.toUpperCase() === 'USD' ? '$' : `${unit} `
  const abs = Math.abs(amount)
  const digits = abs >= 100 ? 2 : abs >= 1 ? 2 : 4
  return `${prefix}${amount.toFixed(digits)}`
}

export function formatUsageLine(usage: ProviderUsage | undefined): string {
  if (!usage) return '额度加载中…'
  if (!usage.ok) return usage.error || '额度不可用'
  const bal = formatMoney(usage.remaining ?? usage.balance, usage.unit)
  const today = usage.todayActualCost ?? usage.todayCost
  const todayText = today == null ? '' : ` · 今日 ${formatMoney(today, usage.unit)}`
  const plan = usage.planName ? ` · ${usage.planName}` : ''
  return `余额 ${bal}${todayText}${plan}`
}
