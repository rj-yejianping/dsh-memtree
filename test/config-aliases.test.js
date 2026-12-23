import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { applyOverrides, effectivePresetId, normalizeModeAliases, resolveConfig, resolvePresetRoot } from '../src/config.js'
import { readOverridesSync, writeOverrides } from '../src/settings.js'

test('modes keep separate roots by default', () => {
  const config = resolveConfig({})
  const standard = resolvePresetRoot(config, 'standard')
  const claudeCode = resolvePresetRoot(config, 'claude-code')
  assert.notEqual(standard, claudeCode)
  assert.match(standard, /long-term-memory\/standard$/)
  assert.match(claudeCode, /long-term-memory\/claude-code$/)
})

test('modeAliases points one mode at another mode tree', () => {
  const config = resolveConfig({ modeAliases: { 'claude-code': 'standard' } })
  assert.equal(resolvePresetRoot(config, 'claude-code'), resolvePresetRoot(config, 'standard'))
  assert.equal(effectivePresetId(config, 'claude-code'), 'standard')
  assert.equal(effectivePresetId(config, 'standard'), 'standard')
})

test('alias chains resolve to the final target', () => {
  const config = resolveConfig({ modeAliases: { a: 'b', b: 'c' } })
  assert.equal(effectivePresetId(config, 'a'), 'c')
  assert.equal(resolvePresetRoot(config, 'a'), resolvePresetRoot(config, 'c'))
})

test('alias cycles collapse onto one canonical mode so all still share one tree', () => {
  const config = resolveConfig({ modeAliases: { a: 'b', b: 'a' } })
  assert.equal(effectivePresetId(config, 'a'), 'a')
  assert.equal(effectivePresetId(config, 'b'), 'a')
  assert.equal(resolvePresetRoot(config, 'a'), resolvePresetRoot(config, 'b'))
})

test('normalizeModeAliases drops empty entries and self-aliases and sanitizes ids', () => {
  assert.deepEqual(
    normalizeModeAliases({
      ' claude-code ': ' standard ',
      empty: '   ',
      self: 'self',
      'a b': 'c/d',
    }),
    { 'claude-code': 'standard', 'a-b': 'c-d' },
  )
  assert.deepEqual(normalizeModeAliases(null), {})
  assert.equal(effectivePresetId(resolveConfig({ modeAliases: { self: 'self' } }), 'self'), 'self')
})

test('perPreset false shares the base root regardless of aliases', () => {
  const config = resolveConfig({ perPreset: false, modeAliases: { 'claude-code': 'standard' } })
  assert.equal(resolvePresetRoot(config, 'claude-code'), resolvePresetRoot(config, 'standard'))
  assert.equal(resolvePresetRoot(config, 'standard'), resolvePresetRoot(config, 'other'))
})

test('applyOverrides replaces the alias map from the overrides document', () => {
  const config = resolveConfig({ modeAliases: { a: 'b' } })
  applyOverrides(config, { modeAliases: { 'claude-code': 'standard' } })
  assert.deepEqual(config.modeAliases, { 'claude-code': 'standard' })
  applyOverrides(config, { modeAliases: {} })
  assert.deepEqual(config.modeAliases, {})
})

test('modeAliases round-trip through overrides.json', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-memtree-aliases-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await writeOverrides({ modeAliases: { 'claude-code': 'standard' } })
    const stored = JSON.parse(await readFile(join(home, 'long-term-memory/overrides.json'), 'utf8'))
    assert.deepEqual(stored.modeAliases, { 'claude-code': 'standard' })
    assert.deepEqual(readOverridesSync().modeAliases, { 'claude-code': 'standard' })
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
})
