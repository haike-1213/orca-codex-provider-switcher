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
  List,
  ListItem,
  plugin,
  read,
  Row,
  Select,
  set,
  shell,
  Spinner,
  Stack,
  Text,
  type PanelContext
} from 'orca'
import type { CodexState, ModelInfo, ProviderInfo, ProviderUsage } from './protocol'
import { formatMoney, formatUsageLine } from './format'

const state = atom<CodexState | null>(null)
const loading = atom(false)
const modelsLoading = atom(false)
const usageLoading = atom(false)
const applying = atom(false)
const error = atom<string | null>(null)
const notice = atom<string | null>(null)

const selectedProvider = atom('')
const selectedModel = atom('')
const modelQuery = atom('')
const models = atom<ModelInfo[]>([])
const modelsNote = atom<string | null>(null)
const lastModels = atom<Record<string, string>>({})
const usages = atom<Record<string, ProviderUsage>>({})
const syncReview = atom('sync-review', true, { persist: 'plugin' })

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

async function openWebsite(url: string, label?: string): Promise<void> {
  try {
    const result = await shell.openExternal(url)
    if (!result.opened) {
      set(
        notice,
        result.reason === 'cancelled'
          ? `已取消打开${label ? ` ${label}` : ''}官网`
          : '当前环境无法打开外部链接'
      )
    }
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  }
}

async function refreshUsage(): Promise<void> {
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
    const providerId = next.modelProvider ?? next.providers[0]?.id ?? ''
    set(selectedProvider, providerId)
    set(selectedModel, next.model ?? '')
    void refreshUsage()
    if (providerId) await loadModels(providerId, next.model)
  } catch (err) {
    set(error, err instanceof Error ? err.message : String(err))
  } finally {
    set(loading, false)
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
  if (!providerId || providerId === read(selectedProvider)) return
  set(selectedProvider, providerId)
  set(notice, null)
  set(error, null)
  set(modelQuery, '')
  await loadModels(providerId)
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

function providerRowDescription(
  provider: ProviderInfo,
  usage: ProviderUsage | undefined,
  remembered: string | undefined,
  active: boolean
): string {
  const parts = [formatUsageLine(usage)]
  if (provider.host) parts.push(provider.host)
  if (remembered) parts.push(`常用 ${remembered}`)
  if (active) parts.push('当前')
  if (!provider.hasToken) parts.push('无密钥')
  return parts.join(' · ')
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('codex.changed', (payload) => set(state, payload)))
  void refreshState()
}

export default function Panel() {
  const current = read(state)
  const isLoading = read(loading)
  const isModelsLoading = read(modelsLoading)
  const isApplying = read(applying)
  const err = read(error)
  const msg = read(notice)
  const providerId = read(selectedProvider)
  const modelId = read(selectedModel)
  const query = read(modelQuery)
  const modelList = read(models)
  const modelHint = read(modelsNote)
  const keepReview = read(syncReview)

  const usageById = read(usages)
  const isUsageLoading = read(usageLoading)
  const activeProvider = current?.providers.find((p) => p.id === current.modelProvider)
  const selectedProviderInfo = current?.providers.find((p) => p.id === providerId)
  const activeUsage = current?.modelProvider ? usageById[current.modelProvider] : undefined
  const selectedUsage = providerId ? usageById[providerId] : undefined
  const dirty = isDirty(current, providerId, modelId)
  const busy = isLoading || isApplying || isModelsLoading
  const balTone = balanceTone(activeUsage)
  const selectedIsActive = Boolean(selectedProviderInfo && selectedProviderInfo.id === current?.modelProvider)
  const selectOptions = modelSelectOptions(modelList, modelId)

  return (
    <Stack gap="sm">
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
            tooltip="重读配置与模型目录"
            size="sm"
            disabled={busy}
            onPress={() => void refreshState()}
          />
        </Row>
      </Row>

      {isLoading && !current ? (
        <Spinner label="读取配置…" />
      ) : (
        <Box background="card" padding="sm" radius="md" border gap="xs">
          <Row justify="between" align="center">
            <Text weight="semibold">
              {activeProvider?.name || current?.modelProvider || '未配置'}
            </Text>
            <Row gap="xs">
              {dirty ? <Badge tone="warning">未保存</Badge> : <Badge tone="success">已同步</Badge>}
              {activeProvider?.websiteUrl ? (
                <IconButton
                  icon="open-external"
                  label="官网"
                  tooltip={`打开 ${activeProvider.name} 官网`}
                  size="sm"
                  disabled={busy}
                  onPress={() => void openWebsite(activeProvider.websiteUrl!, activeProvider.name)}
                />
              ) : null}
            </Row>
          </Row>
          <Text size="xs">{current?.model || '—'}</Text>
          <Row gap="xs" wrap>
            <Badge tone={balTone}>
              {activeUsage?.ok
                ? formatMoney(activeUsage.remaining ?? activeUsage.balance, activeUsage.unit)
                : isUsageLoading
                  ? '额度…'
                  : activeUsage?.error || '无额度'}
            </Badge>
            {activeUsage?.ok && (activeUsage.todayActualCost ?? activeUsage.todayCost) != null ? (
              <Badge>
                今日 {formatMoney(activeUsage.todayActualCost ?? activeUsage.todayCost, activeUsage.unit)}
              </Badge>
            ) : null}
          </Row>
        </Box>
      )}

      <List label="点选切换供应商">
        {(current?.providers ?? []).map((provider) => {
          const active = provider.id === current?.modelProvider
          const selected = provider.id === providerId
          const remembered = read(lastModels)[provider.id]
          const usage = usageById[provider.id]
          return (
            <ListItem
              key={provider.id}
              title={provider.name}
              description={providerRowDescription(provider, usage, remembered, active)}
              icon={active ? 'check' : selected ? 'search' : 'plug'}
              current={selected}
              disabled={busy}
              onPress={() => {
                if (active) void selectProvider(provider.id)
                else void quickEnable(provider)
              }}
            />
          )
        })}
      </List>

      <Box background="muted" padding="sm" radius="md" gap="sm">
        <Row justify="between" align="center">
          <Row gap="xs" align="center">
            <Text weight="semibold">{selectedProviderInfo?.name || '模型'}</Text>
            {selectedIsActive ? <Badge tone="success">当前站</Badge> : <Badge tone="accent">待启用</Badge>}
            {selectedUsage?.ok ? (
              <Badge tone={balanceTone(selectedUsage)}>
                {formatMoney(selectedUsage.remaining ?? selectedUsage.balance, selectedUsage.unit)}
              </Badge>
            ) : null}
          </Row>
          <Row gap="xs">
            {isModelsLoading ? <Spinner label="加载模型" labelHidden={true} /> : null}
            {selectedProviderInfo?.websiteUrl ? (
              <IconButton
                icon="open-external"
                label="官网"
                tooltip={`打开 ${selectedProviderInfo.name} 官网`}
                size="sm"
                disabled={busy}
                onPress={() =>
                  void openWebsite(selectedProviderInfo.websiteUrl!, selectedProviderInfo.name)
                }
              />
            ) : null}
          </Row>
        </Row>

        {selectOptions.length > 0 ? (
          <Select
            label="模型"
            value={modelId || undefined}
            placeholder={
              isModelsLoading ? '加载目录…' : `共 ${modelList.length} 个，点开选择`
            }
            options={selectOptions}
            disabled={busy || isModelsLoading}
            onChange={(value) => {
              set(selectedModel, value)
              set(modelQuery, '')
            }}
          />
        ) : (
          <Text muted size="xs">
            {modelHint || '该站暂无目录，请在下方输入模型 ID'}
          </Text>
        )}

        <Input
          label="自定义模型 ID"
          value={query}
          placeholder="目录没有的模型，输入后回车选用"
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
            ? `启用 ${selectedProviderInfo?.name || ''} · ${modelId.trim() || '模型'}`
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
