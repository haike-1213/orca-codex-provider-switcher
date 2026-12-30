/** Public API presets verified from OpenPrice pages on 2026-12-28. */
export type ConfigPreset = {
  id: string
  name: string
  websiteUrl: string
  baseUrl: string
  modelCatalogUrl: string
  envKey: string
  wireApi: string
  sourceUrl: string
  ratio?: number
  observedAt?: string
}

export const CONFIG_PRESETS: readonly ConfigPreset[] = [
  {
    id: 'modelgateway',
    name: 'ModelGateway',
    websiteUrl: 'https://www.modelgateway.co',
    baseUrl: 'https://www.modelgateway.co/v1',
    modelCatalogUrl: 'https://www.modelgateway.co/v1/models',
    envKey: 'CODEX_MODELGATEWAY_API_KEY',
    wireApi: 'responses',
    sourceUrl: 'https://openprice.club/relay/site/modelgateway-co',
    ratio: 0.1,
    observedAt: '2026-12-28'
  },
  {
    id: 'flyapi',
    name: '飞速API',
    websiteUrl: 'https://flyapi.pro',
    baseUrl: 'https://flyapi.pro/v1',
    modelCatalogUrl: 'https://flyapi.pro/v1/models',
    envKey: 'CODEX_FLYAPI_API_KEY',
    wireApi: 'responses',
    sourceUrl: 'https://openprice.club/relay/site/flyapi-pro',
    ratio: 0.1,
    observedAt: '2026-12-28'
  },
  {
    id: 'pixel-api',
    name: 'Pixel API',
    websiteUrl: 'https://api.ai-pixel.online',
    baseUrl: 'https://api.ai-pixel.online/v1',
    modelCatalogUrl: 'https://api.ai-pixel.online/v1/models',
    envKey: 'CODEX_PIXEL_API_KEY',
    wireApi: 'responses',
    sourceUrl: 'https://openprice.club/relay/site/ai-pixel-online',
    ratio: 0.1,
    observedAt: '2026-12-28'
  }
]
