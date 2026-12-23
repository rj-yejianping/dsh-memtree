import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MemoryStore } from '../src/store.js'
import { CoreMemoryService, createProtectedConfirmation } from '../src/core-memory.js'
import { resolveConfig } from '../src/config.js'

const NOW = new Date('2026-12-22T00:00:00.000Z')

async function makeCore(configOverrides = {}) {
  const root = await mkdtemp(join(tmpdir(), 'memtree-core-restore-'))
  const config = resolveConfig(configOverrides)
  const store = new MemoryStore({ root })
  const core = new CoreMemoryService({ store, config, language: 'zh', now: () => NOW })
  await core.ensure()
  return { root, core }
}

test('host restore revives a retired entry, while the agent cannot restore it', async (t) => {
  const { root, core } = await makeCore()
  t.after(() => rm(root, { recursive: true, force: true }))
  await core.execute({ target: 'core', action: 'add', kind: 'preference', content: '回复保持简洁，先给结论。' }, { workspaceId: 'p1', actor: 'agent' })
  await core.execute({ target: 'core', action: 'retire', entryId: 'P-001', reason: '暂时不需要' }, { workspaceId: 'p1', actor: 'agent' })
  assert.equal((await core.readEntries()).entries.find((entry) => entry.id === 'P-001').status, 'retired')

  await assert.rejects(
    () => core.execute({ target: 'core', action: 'restore', entryId: 'P-001' }, { workspaceId: 'p1', actor: 'agent' }),
    (error) => error.reasonCode === 'invalid_request',
  )

  const restored = await core.execute({ target: 'core', action: 'restore', entryId: 'P-001' }, { workspaceId: 'p1', actor: 'system' })
  assert.equal(restored.changed, true)
  assert.equal(restored.entryId, 'P-001')
  const entry = (await core.readEntries()).entries.find((item) => item.id === 'P-001')
  assert.equal(entry.status, 'active')
  assert.match(restored.summary, /恢复/)
})

test('restoring a protected entry needs a trusted host confirmation token', async (t) => {
  const { root, core } = await makeCore()
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = { workspaceId: 'p1', actor: 'agent' }
  await core.execute({ target: 'core', action: 'add', kind: 'red_line', content: '禁止删除用户的重要文件与数据。' }, ctx)
  const confirmed = { ...ctx, actor: 'system', confirmProtected: createProtectedConfirmation({ entryIds: ['R-001'] }) }
  await core.execute({ target: 'core', action: 'retire', entryId: 'R-001', reason: '测试恢复' }, confirmed)

  await assert.rejects(
    () => core.execute({ target: 'core', action: 'restore', entryId: 'R-001' }, { workspaceId: 'p1', actor: 'system' }),
    (error) => error.reasonCode === 'protected_confirmation_required',
  )
  const restored = await core.execute(
    { target: 'core', action: 'restore', entryId: 'R-001' },
    { workspaceId: 'p1', actor: 'system', confirmProtected: createProtectedConfirmation({ entryIds: ['R-001'] }) },
  )
  assert.equal(restored.changed, true)
  const entry = (await core.readEntries()).entries.find((item) => item.id === 'R-001')
  assert.equal(entry.status, 'active')
  assert.equal(entry.protected, true)
})

test('restore checks the total budget and leaves the entry retired on failure', async (t) => {
  const { root, core } = await makeCore({ inject: { memoryMdMaxBytes: 1024 }, write: { core: { maxEntryBytes: 512 } } })
  t.after(() => rm(root, { recursive: true, force: true }))
  const ctx = { workspaceId: 'p1', actor: 'system' }
  const big = (prefix) => prefix + '内容'.repeat(45)
  await core.execute({ target: 'core', action: 'add', kind: 'preference', content: big('偏好规则') }, ctx)
  await core.execute({ target: 'core', action: 'retire', entryId: 'P-001', reason: '腾出空间' }, ctx)
  await core.execute({ target: 'core', action: 'add', kind: 'convention', content: big('约定规则') }, ctx)
  await core.execute({ target: 'core', action: 'add', kind: 'stable_fact', content: big('事实规则') }, ctx)

  await assert.rejects(
    () => core.execute({ target: 'core', action: 'restore', entryId: 'P-001' }, ctx),
    (error) => error.reasonCode === 'total_budget_exceeded',
  )
  assert.equal((await core.readEntries()).entries.find((entry) => entry.id === 'P-001').status, 'retired')
})
