/** Executors this plugin can write model lists into. */
export const SUPPORTED_EXECUTORS = [
  { id: 'codex' as const, label: 'Codex', note: '写入 model_catalog_json（通常为 ~/.codex/models.json）' },
  { id: 'claude' as const, label: 'Claude', note: '写入 ~/.claude/settings.json 的 modelPicker / ANTHROPIC_*' }
]

export const UNSUPPORTED_EXECUTOR_NOTE =
  '暂不写入：OpenCode、Kimi、Agent（无统一模型目录接口）。'

export function supportedExecutorsHint(): string {
  const supported = SUPPORTED_EXECUTORS.map((e) => e.label).join('、')
  return `支持同步到：${supported}。${UNSUPPORTED_EXECUTOR_NOTE}`
}
