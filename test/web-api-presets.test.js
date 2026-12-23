import test from 'node:test'
import assert from 'node:assert/strict'

import { resolveConfig } from '../src/config.js'
import { registerWebApi } from '../src/web-api.js'

function harness() {
  const handlers = new Map()
  const savedAliases = []
  const ctx = {
    inject(_deps, cb) {
      const connection = {
        fetch: {
          register: (route) => {
            handlers.set(route.path, route.fetch)
            return () => {}
          },
        },
      }
      cb({
        get: (key) => (key === 'connection' ? connection : undefined),
        effect: (factory) => {
          factory()
        },
      })
    },
  }
  registerWebApi({
    ctx,
    config: resolveConfig({ modeAliases: { 'claude-code': 'standard' } }),
    runtimeForCwd: () => ({}),
    listPresets: async () => [
      { id: 'standard', name: '标准模式' },
      { id: 'claude-code', name: 'Claude Code' },
    ],
    setPresetAlias: async (preset, target) => {
      savedAliases.push([preset, target])
      return { preset, target }
    },
  })
  return { handlers, savedAliases }
}

async function call(handlers, path, body = {}) {
  const handler = handlers.get(path)
  assert.equal(typeof handler, 'function', `route ${path} is registered`)
  const response = await handler({ json: async () => body })
  return { status: response.status, body: await response.json() }
}

test('presets route reports the shared tree for an aliased mode', async () => {
  const { handlers } = harness()
  const { status, body } = await call(handlers, '/api/long-term-memory/presets')
  assert.equal(status, 200)
  const rows = body.value.rows
  const standard = rows.find((row) => row.id === 'standard')
  const claude = rows.find((row) => row.id === 'claude-code')
  assert.equal(claude.alias, 'standard')
  assert.equal(claude.effectiveId, 'standard')
  assert.equal(claude.sharedWith, 'standard')
  assert.equal(claude.root, standard.root)
  assert.equal(standard.sharedWith, '')
  assert.deepEqual(body.value.aliases, { 'claude-code': 'standard' })
})

test('setPresetAlias route forwards the requested sharing change', async () => {
  const { handlers, savedAliases } = harness()
  const { status, body } = await call(handlers, '/api/long-term-memory/setPresetAlias', {
    preset: 'ptc',
    target: 'standard',
  })
  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.deepEqual(savedAliases, [['ptc', 'standard']])
})

test('setPresetAlias route rejects a missing preset and reports handler errors', async () => {
  const { handlers } = harness()
  const missing = await call(handlers, '/api/long-term-memory/setPresetAlias', { target: 'standard' })
  assert.equal(missing.status, 400)
  assert.equal(missing.body.ok, false)
})
