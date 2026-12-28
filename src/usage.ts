import type { ProviderInfo } from './config'
import type { ProviderUsage } from './protocol'

export { formatMoney, formatUsageLine } from './format'

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export async function fetchProviderUsage(provider: ProviderInfo): Promise<ProviderUsage> {
  const fetchedAt = Date.now()
  const base = provider.baseUrl?.replace(/\/$/, '')
  if (!base) {
    return {
      providerId: provider.id,
      ok: false,
      error: '无 base_url',
      balance: null,
      remaining: null,
      unit: 'USD',
      planName: null,
      todayCost: null,
      todayActualCost: null,
      todayRequests: null,
      fetchedAt
    }
  }
  if (!provider.bearerToken) {
    return {
      providerId: provider.id,
      ok: false,
      error: provider.envKey ? `未设置环境变量 ${provider.envKey}` : '无 token',
      balance: null,
      remaining: null,
      unit: 'USD',
      planName: null,
      todayCost: null,
      todayActualCost: null,
      todayRequests: null,
      fetchedAt
    }
  }

  const url = `${base}/usage`
  try {
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${provider.bearerToken}`,
        Accept: 'application/json',
        ...provider.headers
      },
      signal: AbortSignal.timeout(12_000)
    })
    if (!response.ok) {
      return {
        providerId: provider.id,
        ok: false,
        error: response.status === 404 ? '不支持 /usage' : `HTTP ${response.status}`,
        balance: null,
        remaining: null,
        unit: 'USD',
        planName: null,
        todayCost: null,
        todayActualCost: null,
        todayRequests: null,
        fetchedAt
      }
    }

    const json = (await response.json()) as Record<string, unknown>
    const usageObj =
      json.usage && typeof json.usage === 'object' && !Array.isArray(json.usage)
        ? (json.usage as Record<string, unknown>)
        : null
    const today =
      usageObj?.today && typeof usageObj.today === 'object' && !Array.isArray(usageObj.today)
        ? (usageObj.today as Record<string, unknown>)
        : null

    return {
      providerId: provider.id,
      ok: true,
      balance: asNumber(json.balance),
      remaining: asNumber(json.remaining) ?? asNumber(json.balance),
      unit: asString(json.unit) || 'USD',
      planName: asString(json.planName) || asString(json.plan_name),
      todayCost: asNumber(today?.cost),
      todayActualCost: asNumber(today?.actual_cost),
      todayRequests: asNumber(today?.requests),
      fetchedAt
    }
  } catch (error) {
    return {
      providerId: provider.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      balance: null,
      remaining: null,
      unit: 'USD',
      planName: null,
      todayCost: null,
      todayActualCost: null,
      todayRequests: null,
      fetchedAt
    }
  }
}
