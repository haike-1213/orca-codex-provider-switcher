import { assert, test } from 'orca/testing'
import { PLUGIN_ID, parseOrcaJson } from './orca-cli'

test('parseOrcaJson reads nested CLI envelopes', () => {
  const raw = 'noise\n{"ok":true,"result":{"status":"up-to-date","pluginKey":"local.codex-provider-switcher","version":"0.6.1"}}\n'
  const parsed = parseOrcaJson<{ ok: boolean; result: { status: string; pluginKey: string } }>(raw)
  assert.equal(parsed?.ok, true)
  assert.equal(parsed?.result.status, 'up-to-date')
  assert.equal(parsed?.result.pluginKey.endsWith(`.${PLUGIN_ID}`), true)
})

test('parseOrcaJson returns null for garbage', () => {
  assert.equal(parseOrcaJson('not-json'), null)
})
