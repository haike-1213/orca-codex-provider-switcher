/**
 * API host → public homepage. Many relays use a CDN / API subdomain that is
 * not the console users expect when they click the provider name.
 */
const WEBSITE_BY_API_HOST: Readonly<Record<string, string>> = {
  'api.cdk.rest': 'https://www.cdkapi.com/',
  'www.cdkapi.com': 'https://www.cdkapi.com/',
  'cdkapi.com': 'https://www.cdkapi.com/',
  'api-a6api.asia': 'https://a6api.ai/',
  'cf.a6api.net': 'https://a6api.ai/',
  'api.a6api.vip': 'https://a6api.ai/',
  'a6api.com': 'https://a6api.ai/',
  'www.a6api.ai': 'https://a6api.ai/',
  'a6api.ai': 'https://a6api.ai/',
  'a6api.vip': 'https://a6api.ai/',
  'www.a6api.vip': 'https://a6api.ai/',
  'a6api.shop': 'https://a6api.ai/',
  'www.a6api.shop': 'https://a6api.ai/',
  'a6api.cc': 'https://a6api.ai/',
  'www.a6api.cc': 'https://a6api.ai/'
}

/** Display host for a provider base / catalog URL. */
export function hostLabel(url: string | null | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  }
}

function normalizeWebsite(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}/`
  } catch {
    return url.endsWith('/') ? url : `${url}/`
  }
}

/**
 * Homepage to open in the browser.
 * Prefer an explicit override, then a known API-host map, then the API origin
 * (without guessing that stripping `api.` yields a public site).
 */
export function websiteUrl(
  url: string | null | undefined,
  explicit?: string | null
): string | null {
  if (explicit?.trim()) return normalizeWebsite(explicit.trim())
  if (!url) return null
  try {
    const parsed = new URL(url)
    const mapped = WEBSITE_BY_API_HOST[parsed.host.toLowerCase()]
    if (mapped) return mapped
    return `${parsed.protocol}//${parsed.host}/`
  } catch {
    return null
  }
}
