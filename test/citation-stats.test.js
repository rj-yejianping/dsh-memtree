import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MemoryStore } from '../src/store.js'
import { CitationStatsStore, latestAssistantText, scanCitations } from '../src/citation-stats.js'

test('scanCitations extracts core ids and memory paths', () => {
  const refs = scanCitations('依据 P-001 和 memory/2026-12-21/topic.md，另见 MEMORY.md；P-001 只算一次。')
  assert.deepEqual(refs, ['MEMORY.md', 'P-001', 'memory/2026-12-21/topic.md'])
  assert.deepEqual(scanCitations('普通回复，没有引用。'), [])
})

test('latestAssistantText reads the last text block for a turn', () => {
  const events = [
    { type: 'assistant/message', data: { turn: 1, message: { content: [{ type: 'text', text: 'old' }] } } },
    { type: 'assistant/message', data: { turn: 2, message: { content: [{ type: 'reasoning', text: 'think' }, { type: 'text', text: '新回复' }] } } },
  ]
  assert.equal(latestAssistantText({ session: { snapshotEvents: () => events } }, 2), '新回复')
})

test('citation stats stores counts without storing the reply text', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'memtree-citations-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new MemoryStore({ root })
  const stats = new CitationStatsStore({ store, now: () => new Date('2026-12-22T00:00:00.000Z') })
  await stats.record({ sessionId: 's1', turn: 1, replyText: '见 P-001 与 memory/2026-12-21/topic.md' })
  await stats.record({ sessionId: 's1', turn: 2, replyText: '没有引用' })
  const value = await stats.read()
  assert.equal(value.totalTurns, 2)
  assert.equal(value.repliesWithCitations, 1)
  assert.equal(value.totalCitations, 2)
  assert.equal(value.byRef['P-001'], 1)
  assert.equal(value.byRef['memory/2026-12-21/topic.md'], 1)
  const raw = await store.readRaw(`${store.metaDir}/citation-stats.json`)
  assert.doesNotMatch(raw, /见 P-001 与/)
})

test('concurrent citation records are serialized without losing turns', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'memtree-citations-concurrent-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = new MemoryStore({ root })
  const stats = new CitationStatsStore({ store })
  await Promise.all([
    stats.record({ sessionId: 'a', turn: 1, replyText: 'P-001' }),
    stats.record({ sessionId: 'b', turn: 1, replyText: 'P-002' }),
    stats.record({ sessionId: 'c', turn: 1, replyText: '无引用' }),
  ])
  const value = await stats.read()
  assert.equal(value.totalTurns, 3)
  assert.equal(value.repliesWithCitations, 2)
  assert.equal(value.byRef['P-001'], 1)
  assert.equal(value.byRef['P-002'], 1)
})
