import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Checkbox,
  Heading,
  IconButton,
  Input,
  Link,
  plugin,
  read,
  Row,
  Select,
  set,
  Spinner,
  Stack,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import type { CodexState, ModelInfo, ProviderInfo, ProviderUsage } from './protocol'
import { formatMoney } from './format'
import { CONFIG_PRESETS } from './presets'

const state = atom<CodexState | null>(null)
const loading = atom(false)
const modelsLoading = atom(false)
const usageLoading = atom(false)
const countsLoading = atom(false)
const applying = atom(false)
const addingPreset = atom(false)
const configText = atom('')
const configSaving = atom(false)
const usageAttemptAt = atom<number | null>(null)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)

const selectedProvider = atom('')
const selectedModel = atom('')
const modelQuery = atom('')
const models = atom<ModelInfo[]>([])
const modelsNote = atom<string | null>(null)
const lastModels = atom<Record<string, string>>({})
const usages = atom<Record<string, ProviderUsage>>({})
const modelCounts = atom<Record<string, number | null>>({})
const syncReview = atom('sync-review', true, { persist: 'plugin' })
const visibleBalances = atom<string[]>('visible-balances', [], { persist: 'plugin' })
const columns = { models: 28, today: 52, balance: 110, action: 38 }

function toggleBalance(providerId: string): void {
  update(visibleBalances, (ids) =>
    ids.includes(providerId) ? ids.filter((id) => id !== providerId) : [...ids, providerId]
  )
}

function pickModelForProvider(
  providerId: string,
  catalog: ModelInfo[],
  preferred?: string | null
): string {
  const remembered = read(lastModels)[providerId]
  const current = preferred ?? read(selectedModel)
  const candidates = [remembered, current, catalog[0]?.id].filter(Boolean) as string[]
  for (const id of candidates) {
    if (!catalog.length || catalog.some((m) => m.id === id)) return id
  }
  return candidates[0] ?? ''
}

function usageMap(list: ProviderUsage[]): Record<string, ProviderUsage> {
  const out: Record<string, ProviderUsage> = {}
  for (const item of list) out[item.providerId] = item
  return out
}

async function refreshUsage(): Promise<void> {
  set(usageAttemptAt, Date.now())
  set(usageLoading, true)
  try {
    const result = await plugin.request('codex.getUsage', {})
    set(usages, usageMap(result.usages))
  } catch (err) {
    if (!read(error)) {
      set(notice, err instanceof Error ? `额度刷新失败：${err.message}` : '额度刷新失败')
    }
  } finally {
    set(usageLoading, false)
  }
}

function formatSyncRelative(timestamp: number | null): string {
  if (!timestamp) return '未同步'
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000))
  if (seconds < 60) return '刚刚更新'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}分钟前更新`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前更新`
  return `${Math.floor(hours / 24)}天前更新`
}

async function refreshModelCounts(providers: ProviderInfo[]): Promise<void> {
  if (providers.length === 0) {
    set(modelCounts, {})
    return
  }
  set(countsLoading, true)
  try {
    const rows = await Promise.all(
      providers.map(async (provider) => {
        try {
          const result = await plugin.request('codex.listModels', { providerId: provider.id })
          if (result.source === 'error') return [provider.id, null] as const
          return [provider.id, result.models.length] as const
        } catch {
          return [provider.id, null] as const
        }
      })
    )
    const next: Record<string, number | null> = {}
    for (const [id, count] of rows) next[id] = count
    set(modelCounts, next)
  } finally {
    set(countsLoading, false)
  }
}

async function refreshState(): Promise<void> {
  set(loading, true)
  set(error, null)
  set(notice, null)
  try {
    const [next, remembered] = await Promise.all([
      plugin.request('codex.getState'),
      plugin.request('codex.getLastModels')
    ])
    set(state, next)
    set(lastModels, remembered.byProvider)
    try {
      const config = await plugin.request('codex.getConfigText')
      set(configText, config.text)
    } catch {
      // Older workers may not expose the editor request; the state panel still works.
    }
    const providerId = next.modelProvider ?? next.providers[0]?.id ?? ''
    set(selectedProvider, providerId)
    set(selectedModel, next.model ?? '')
    void refreshUsage()
    void refreshModelCounts(next.providers)
    if (providerId) await loadModels(providerId, next.model)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(loading, false)
  }
}

async function saveConfig(): Promise<void> {
  const text = read(configText)
  if (!text.trim()) {
    set(error, '配置内容不能为空')
    return
  }
  set(configSaving, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.saveConfig', { text })
    set(state, next)
    set(notice, 'Codex 配置已保存；配置含密钥，请勿分享此内容。')
    void refreshUsage()
    void refreshModelCounts(next.providers)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(configSaving, false)
  }
}

async function loadModels(providerId: string, preferredModel?: string | null): Promise<void> {
  if (!providerId) {
    set(models, [])
    set(modelsNote, null)
    return
  }
  set(modelsLoading, true)
  set(modelsNote, null)
  try {
    const result = await plugin.request('codex.listModels', { providerId })
    set(models, result.models)
    set(modelCounts, { ...read(modelCounts), [providerId]: result.source === 'error' ? null : result.models.length })
    if (result.source === 'error') {
      set(modelsNote, result.error ?? '模型目录加载失败')
    } else if (result.models.length === 0) {
      set(modelsNote, result.error ?? '目录为空，可直接输入模型 ID')
    } else {
      set(modelsNote, `${result.models.length} 个模型`)
    }
    const picked = pickModelForProvider(providerId, result.models, preferredModel)
    if (picked) set(selectedModel, picked)
  } catch (err) {
    set(models, [])
    set(modelsNote, err instanceof Error ? err.message : String(err))
  } finally {
    set(modelsLoading, false)
  }
}

async function selectProvider(providerId: string): Promise<void> {
  if (!providerId) return
  set(selectedProvider, providerId)
  set(notice, null)
  set(error, null)
  set(modelQuery, '')
  await loadModels(providerId, read(state)?.modelProvider === providerId ? read(state)?.model : undefined)
  void refreshUsage()
  const provider = read(state)?.providers.find((item) => item.id === providerId)
  set(notice, `${provider?.name || providerId} 已刷新模型与额度`)
}

async function applySelection(providerId: string, model: string): Promise<void> {
  const trimmed = model.trim()
  if (!providerId) {
    set(error, '请先选择供应商')
    return
  }
  if (!trimmed) {
    set(error, '请选择或输入模型 ID')
    return
  }

  set(applying, true)
  set(error, null)
  set(notice, null)
  try {
    const reviewModel = read(syncReview) ? trimmed : undefined
    const next = await plugin.request('codex.apply', {
      providerId,
      model: trimmed,
      ...(reviewModel !== undefined ? { reviewModel } : {})
    })
    set(state, next)
    set(selectedProvider, next.modelProvider ?? providerId)
    set(selectedModel, next.model ?? trimmed)
    const remembered = await plugin.request('codex.getLastModels')
    set(lastModels, remembered.byProvider)
    const name = next.providers.find((p) => p.id === next.modelProvider)?.name || next.modelProvider
    set(notice, `已设为 ${name} · ${next.model}。重启 Codex 会话后生效。`)
    void refreshUsage()
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(applying, false)
  }
}

async function addConfigPreset(preset: (typeof CONFIG_PRESETS)[number]): Promise<void> {
  set(addingPreset, true)
  set(error, null)
  set(notice, null)
  try {
    const next = await plugin.request('codex.addPreset', {
      id: preset.id,
      name: preset.name,
      websiteUrl: preset.websiteUrl,
      baseUrl: preset.baseUrl,
      modelCatalogUrl: preset.modelCatalogUrl,
      envKey: preset.envKey,
      wireApi: preset.wireApi
    })
    set(state, next)
    set(selectedProvider, preset.id)
    set(selectedModel, '')
    await loadModels(preset.id)
    set(notice, `${preset.name} 已加入配置；请设置环境变量 ${preset.envKey} 后再加载模型。`)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(addingPreset, false)
  }
}

/** Tap unused provider: enable with remembered/current/first model. */
async function quickEnable(provider: ProviderInfo): Promise<void> {
  set(selectedProvider, provider.id)
  set(error, null)
  set(notice, null)
  set(modelQuery, '')
  set(modelsLoading, true)
  try {
    const result = await plugin.request('codex.listModels', { providerId: provider.id })
    set(models, result.models)
    set(modelCounts, {
      ...read(modelCounts),
      [provider.id]: result.source === 'error' ? null : result.models.length
    })
    if (result.source === 'error') set(modelsNote, result.error ?? '模型目录加载失败')
    else if (result.models.length === 0) set(modelsNote, result.error ?? '目录为空，可直接输入模型 ID')
    else set(modelsNote, `${result.models.length} 个模型`)

    const model = pickModelForProvider(provider.id, result.models, read(state)?.model)
    set(selectedModel, model)
    if (!model) {
      set(error, `${provider.name} 没有可用模型，请先输入模型 ID`)
      return
    }
    await applySelection(provider.id, model)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(modelsLoading, false)
  }
}

function isDirty(current: CodexState | null, providerId: string, model: string): boolean {
  if (!current) return Boolean(providerId && model)
  return current.modelProvider !== providerId || current.model !== model.trim()
}

function modelSelectOptions(
  catalog: ModelInfo[],
  selectedId: string
): { value: string; label: string }[] {
  const options = catalog.map((m) => ({
    value: m.id,
    label: m.displayName && m.displayName !== m.id ? `${m.id}（${m.displayName}）` : m.id
  }))
  if (selectedId && !catalog.some((m) => m.id === selectedId)) {
    options.unshift({ value: selectedId, label: `${selectedId}（自定义）` })
  }
  return options
}

function balanceTone(usage: ProviderUsage | undefined): 'success' | 'warning' | 'danger' | 'neutral' {
  if (!usage) return 'neutral'
  if (!usage.ok) return 'warning'
  const bal = usage.remaining ?? usage.balance
  if (bal == null) return 'neutral'
  if (bal <= 0) return 'danger'
  if (bal < 5) return 'warning'
  return 'success'
}

function tileBalance(usage: ProviderUsage | undefined, loading: boolean, visible: boolean): string {
  if (loading && !usage) return '…'
  if (!usage) return '—'
  if (!usage.ok) {
    const err = (usage.error || '').toLowerCase()
    if (err.includes('403') || err.includes('free_token') || err.includes('insufficient')) return '不可用'
    if (err.includes('404') || err.includes('不支持')) return '无接口'
    if (err.includes('无 token') || err.includes('无 base')) return '未配置'
    return '失败'
  }
  const amount = usage.remaining ?? usage.balance
  return amount != null && !visible ? '****' : formatMoney(amount, usage.unit)
}

function tileToday(usage: ProviderUsage | undefined): string {
  if (!usage?.ok) return '—'
  const v = usage.todayActualCost ?? usage.todayCost
  if (v == null) return '—'
  return formatMoney(v, usage.unit)
}

function tileModelCount(count: number | null | undefined, loading: boolean): string {
  if (count == null) return loading ? '…' : '—'
  return String(count)
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('codex.changed', (payload) => set(state, payload)))
  const usageTimer = setInterval(() => {
    void refreshUsage()
  }, 60_000)
  ctx.subscriptions.push({ dispose: () => clearInterval(usageTimer) })
  void refreshState()
}

export default function Panel() {
  const current = read(state)
  const isLoading = read(loading)
  const isModelsLoading = read(modelsLoading)
  const isApplying = read(applying)
  const isAddingPreset = read(addingPreset)
  const isConfigSaving = read(configSaving)
  const err = read(error)
  const msg = read(notice)
  const providerId = read(selectedProvider)
  const modelId = read(selectedModel)
  const query = read(modelQuery)
  const modelList = read(models)
  const modelHint = read(modelsNote)
  const keepReview = read(syncReview)

  const usageById = read(usages)
  const countsById = read(modelCounts)
  const isUsageLoading = read(usageLoading)
  const isCountsLoading = read(countsLoading)
  const activeProvider = current?.providers.find((p) => p.id === current.modelProvider)
  const selectedProviderInfo = current?.providers.find((p) => p.id === providerId)
  const revealed = read(visibleBalances)
  const dirty = isDirty(current, providerId, modelId)
  const busy = isLoading || isApplying || isModelsLoading || isAddingPreset || isConfigSaving
  const selectedIsActive = Boolean(selectedProviderInfo && selectedProviderInfo.id === current?.modelProvider)
  const selectOptions = modelSelectOptions(modelList, modelId)
  const lastUsageAttempt = read(usageAttemptAt)
  const presetRows = [
    ...CONFIG_PRESETS.map((preset) => ({
      preset,
      id: preset.id,
      name: preset.name,
      websiteUrl: preset.websiteUrl,
      baseUrl: preset.baseUrl,
      ratio: preset.ratio,
      configured: Boolean(current?.providers.some((provider) => provider.id === preset.id))
    })),
    ...(current?.providers ?? [])
      .filter((provider) => !CONFIG_PRESETS.some((preset) => preset.id === provider.id))
      .map((provider) => ({
        preset: null,
        id: provider.id,
        name: provider.name,
        websiteUrl: provider.websiteUrl,
        baseUrl: provider.baseUrl || '未设置 base_url',
        ratio: undefined,
        configured: true
      }))
  ]

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading level={3}>Codex 供应商</Heading>
        <Row gap="xs">
          <IconButton
            icon="gauge"
            label="刷新额度"
            tooltip="刷新各站余额"
            size="sm"
            disabled={busy || isUsageLoading}
            onPress={() => void refreshUsage()}
          />
          <IconButton
            icon="refresh"
            label="刷新"
            tooltip="重读配置、额度与模型数"
            size="sm"
            disabled={busy}
            onPress={() => void refreshState()}
          />
        </Row>
      </Row>
      {isLoading && !current ? (
        <Spinner label="读取配置…" />
      ) : (
        <Box background="card" padding="md" radius="md" border gap="sm">
          <Row justify="between" align="center">
            <Text size="xs" muted>
              当前生效
            </Text>
            {dirty ? <Badge tone="warning">未保存</Badge> : <Badge tone="success">已同步</Badge>}
          </Row>
          <Row justify="between" align="center">
            <Stack gap="xs">
              <Text weight="semibold">{activeProvider?.name || current?.modelProvider || '未配置'}</Text>
              <Text size="xs" muted>
                {current?.model || '—'}
              </Text>
            </Stack>
            {activeProvider?.websiteUrl ? (
              <Link href={activeProvider.websiteUrl}>官网</Link>
            ) : null}
          </Row>
        </Box>
      )}

      <Stack gap="xs">
        <Row justify="between" align="center">
          <Text weight="semibold">全部供应商</Text>
          <Row gap="xs" align="center">
            <Badge tone="accent">{formatSyncRelative(lastUsageAttempt)}</Badge>
            <Text muted size="xs">
              {isCountsLoading || isUsageLoading ? '同步中…' : `${current?.providers.length ?? 0} 个`}
            </Text>
          </Row>
        </Row>

        <Box direction="row" align="center" gap="none" paddingX="xs" wrap={false}>
          <Box grow shrink minWidth={0}>
            <Text size="xs" muted truncate>名称</Text>
          </Box>
          <Box width={columns.models} shrink={false} align="center">
            <Text size="xs" muted>模型</Text>
          </Box>
          <Box width={columns.today} shrink={false} align="center">
            <Text size="xs" muted>今日</Text>
          </Box>
          <Box width={columns.balance} shrink={false} align="center">
            <Text size="xs" muted>余额</Text>
          </Box>
          <Box width={columns.action} shrink={false} align="center">
            <Text size="xs" muted>操作</Text>
          </Box>
        </Box>

        {(current?.providers ?? []).map((provider) => {
          const active = provider.id === current?.modelProvider
          const selected = provider.id === providerId
          const usage = usageById[provider.id]
          const count = countsById[provider.id]
          const visible = revealed.includes(provider.id)
          const available = usage?.ok && (usage.remaining ?? usage.balance) != null
          return (
            <Box
              key={provider.id}
              direction="row"
              align="center"
              wrap={false}
              padding="xs"
              radius="sm"
              border={active ? 'success' : selected ? 'accent' : true}
              background={active || selected ? 'card' : 'muted'}
              gap="none"
            >
              <Box grow shrink minWidth={0} direction="row" align="center" gap="xs">
                {provider.websiteUrl ? (
                  <Link href={provider.websiteUrl}>
                    {provider.name}
                  </Link>
                ) : (
                  <Text size="sm" weight="semibold" truncate>
                    {provider.name}
                  </Text>
                )}
                {active ? <Badge tone="success">当前</Badge> : null}
                {selected && !active ? <Badge tone="accent">浏览</Badge> : null}
                {!provider.hasToken ? <Badge tone="warning">无密钥</Badge> : null}
              </Box>
              <Box width={columns.models} shrink={false} align="center">
                <Text size="xs" tone={count == null ? 'warning' : undefined} truncate>
                  {tileModelCount(count, isCountsLoading)}
                </Text>
              </Box>
              <Box width={columns.today} shrink={false} align="center">
                <Text size="xs" truncate>
                  {tileToday(usage)}
                </Text>
              </Box>
              <Box width={columns.balance} shrink={false} align="center">
                <Button
                  key={`balance-${provider.id}`}
                  size="xs"
                  variant="ghost"
                  tone={visible ? balanceTone(usage) : 'neutral'}
                  disabled={!available}
                  tooltip={
                    available
                      ? `${visible ? '隐藏' : '显示'} ${provider.name} 的余额`
                      : '暂无余额'
                  }
                  onPress={() => toggleBalance(provider.id)}
                >
                  {tileBalance(usage, isUsageLoading, visible)}
                </Button>
              </Box>
              <Box width={columns.action} shrink={false} align="center">
                <Button
                  size="xs"
                  variant={active ? 'ghost' : 'solid'}
                  tone={active ? 'success' : 'accent'}
                  tooltip={`${active ? '查看模型' : '启用'} · ${provider.name}`}
                  disabled={busy}
                  onPress={() => {
                    if (active) void selectProvider(provider.id)
                    else void quickEnable(provider)
                  }}
                >
                  {active ? '查看' : '启用'}
                </Button>
              </Box>
            </Box>
          )
        })}
      </Stack>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Stack gap="xs">
          <Text weight="semibold">可直接预置的 API 供应商</Text>
        </Stack>
        <Stack gap="xs">
          {presetRows.map((row) => {
            return (
              <Row key={row.id} justify="between" align="center" gap="md">
                <Box grow shrink minWidth={0}>
                  <Stack gap="none" align="start">
                    {row.websiteUrl ? (
                      <Link href={row.websiteUrl}>
                        {row.name}{row.ratio != null ? ` · ${row.ratio}x` : ''}
                      </Link>
                    ) : (
                      <Text weight="semibold">{row.name}{row.ratio != null ? ` · ${row.ratio}x` : ''}</Text>
                    )}
                    <Text size="xs" muted truncate>{row.baseUrl}</Text>
                  </Stack>
                </Box>
                <Row gap="xs" align="center" wrap={false}>
                  <Box width={34} align="center">
                    {row.websiteUrl ? <Link href={row.websiteUrl}>主页</Link> : null}
                  </Box>
                  <Box width={64} align="center">
                    {row.configured ? (
                      <Badge tone="success">已配置</Badge>
                    ) : (
                      <Button
                        size="xs"
                        variant="solid"
                        tone="accent"
                        disabled={busy || !row.preset}
                        onPress={() => {
                          if (row.preset) void addConfigPreset(row.preset)
                        }}
                      >
                        加入配置
                      </Button>
                    )}
                  </Box>
                </Row>
              </Row>
            )
          })}
        </Stack>
      </Box>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Stack gap="xs">
          <Text weight="semibold">Codex 配置文件</Text>
          <Text size="xs" muted>
            可直接编辑当前 config.toml；内容可能包含密钥，请勿分享。
          </Text>
        </Stack>
        <Textarea
          label="config.toml"
          labelHidden={true}
          value={read(configText)}
          rows={12}
          disabled={busy}
          placeholder="正在读取配置…"
          onChange={(value) => set(configText, value)}
        />
        <Button disabled={busy || !read(configText).trim()} onPress={() => void saveConfig()}>
          {isConfigSaving ? '保存中…' : '保存配置'}
        </Button>
      </Box>

      <Box background="card" padding="md" radius="md" border gap="sm">
        <Row justify="between" align="center">
          <Stack gap="xs">
            <Text weight="semibold">选择模型</Text>
            <Text size="xs" muted>
              {selectedProviderInfo?.name || '未选供应商'}
              {selectedIsActive ? ' · 当前站' : ' · 待启用'}
              {modelList.length > 0 ? ` · ${modelList.length} 个可选` : ''}
            </Text>
          </Stack>
          {isModelsLoading ? <Spinner label="加载模型" labelHidden={true} /> : null}
        </Row>

        {selectOptions.length > 0 ? (
          <Select
            label="模型目录"
            value={modelId || undefined}
            placeholder={isModelsLoading ? '加载中…' : '从目录选择'}
            options={selectOptions}
            disabled={busy || isModelsLoading}
            onChange={(value) => {
              set(selectedModel, value)
              set(modelQuery, '')
            }}
          />
        ) : (
          <Text muted size="xs">
            {modelHint || '该站暂无目录，请输入自定义模型 ID'}
          </Text>
        )}

        <Input
          label="自定义模型 ID"
          value={query}
          placeholder="目录没有时在此输入，回车选用"
          disabled={busy}
          onChange={(value) => set(modelQuery, value)}
          onSubmit={(value) => {
            const typed = value.trim()
            if (!typed) return
            set(selectedModel, typed)
            set(modelQuery, '')
          }}
        />

        <Checkbox
          label="同步 review_model"
          checked={keepReview}
          disabled={busy}
          onChange={(checked) => set(syncReview, checked)}
        />
      </Box>

      <Button
        icon="check"
        disabled={busy || !providerId || !modelId.trim() || !dirty}
        onPress={() => void applySelection(providerId, modelId)}
      >
        {isApplying
          ? '保存中…'
          : dirty
            ? `保存 ${selectedProviderInfo?.name || ''} · ${modelId.trim() || '模型'}`
            : '已是当前配置'}
      </Button>

      {err ? (
        <Callout tone="danger" title="出错了" icon="error">
          {err}
        </Callout>
      ) : null}
      {msg ? (
        <Callout tone="success" title="完成" icon="check">
          {msg}
        </Callout>
      ) : null}
    </Stack>
  )
}
