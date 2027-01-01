import { assert, test } from 'orca/testing'
import {
  PLUGIN_ID,
  compareSemver,
  parseInstalledAgentsJson,
  parseOrcaJson,
  resolveOrcaBin
} from './orca-cli'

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

test('compareSemver orders dotted versions', () => {
  assert.equal(compareSemver('0.6.2', '0.6.1'), 1)
  assert.equal(compareSemver('0.6.1', '0.6.2'), -1)
  assert.equal(compareSemver('v0.6.2', '0.6.2'), 0)
  assert.equal(compareSemver('1.0.0', '0.9.9'), 1)
})

test('resolveOrcaBin finds a candidate in this environment', () => {
  const bin = resolveOrcaBin()
  assert.ok(bin === 'orca' || (typeof bin === 'string' && bin.length > 0))
})

test('parseInstalledAgentsJson reads agent installed envelope', () => {
  const agents = parseInstalledAgentsJson(
    JSON.stringify({
      ok: true,
      result: {
        agents: [
          { id: 'claude', name: 'Claude', default: true },
          { id: 'codex', name: 'Codex', default: false },
          { id: ' ', name: 'skip' },
          { id: 'gemini' }
        ]
      }
    })
  )
  assert.equal(agents.length, 3)
  assert.deepEqual(agents[0], { id: 'claude', name: 'Claude', default: true })
  assert.deepEqual(agents[1], { id: 'codex', name: 'Codex', default: false })
  assert.deepEqual(agents[2], { id: 'gemini', name: 'gemini', default: false })
})
