/** Display host for a provider base / catalog URL. */
export function hostLabel(url: string | null | undefined): string {
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return url.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  }
}

/**
 * Homepage to open in the browser. Uses the API origin; strips a leading `api.`
 * subdomain when the rest still looks like a public site (e.g. api.cdk.rest → cdk.rest).
 */
export function websiteUrl(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    let host = parsed.host
    if (host.startsWith('api.') && host.split('.').length >= 3) {
      host = host.slice(4)
    }
    return `${parsed.protocol}//${host}/`
  } catch {
    return null
  }
}
