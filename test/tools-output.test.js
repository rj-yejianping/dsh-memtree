import test from 'node:test'
import assert from 'node:assert/strict'

import { createMemoryTools } from '../src/tools.js'

function makeTools(runtime) {
  return createMemoryTools({
    runtimeFor: async () => runtime,
    workspaceFor: () => ({ cwd: '/tmp/project', workspaceId: 'project-1' }),
    nudge: { markResolved() {} },
    config: { search: { maxResults: 8 } },
    language: 'zh',
    editEnabled: true,
  })
}

test('memory_write exposes the core budget and sections returned by the runtime', async () => {
  const calls = []
  const runtime = {
    async writeMemory(args, ctx) {
      calls.push({ args, ctx })
      return {
        path: 'MEMORY.md',
        target: 'core',
        action: 'add',
        entryId: 'P-001',
        bytes: 120,
        limit: 4096,
        changed: true,
        core: { bytes: 120, limit: 4096, sections: { preference: { bytes: 120, entries: 1 } } },
        summary: '已写入 P-001',
      }
    },
  }
  const tools = makeTools(runtime)
  const write = tools.find((tool) => tool.name === 'memory_write')
  assert.ok(write.output.schema.properties.core, 'the output schema advertises core usage')

  const value = await write.execute(
    { target: 'core', action: 'add', kind: 'preference', content: '回复先给结论。' },
    { agent: {}, callId: 'call-1' },
  )
  assert.deepEqual(value.core, { bytes: 120, limit: 4096, sections: { preference: { bytes: 120, entries: 1 } } })
  assert.equal(value.entryId, 'P-001')
  assert.equal(value.summary, '已写入 P-001')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].ctx, { cwd: '/tmp/project', workspaceId: 'project-1' })
})

test('memory_write keeps note writes free of a synthetic core payload', async () => {
  const runtime = {
    async writeMemory() {
      return { path: 'memory/2026-12-21.md', target: 'note', action: 'append', bytes: 40, summary: '已追加' }
    },
  }
  const write = makeTools(runtime).find((tool) => tool.name === 'memory_write')
  const value = await write.execute({ target: 'note', path: 'memory/2026-12-21.md', content: '记录' }, { agent: {} })
  assert.equal(value.target, 'note')
  assert.equal('core' in value, false)
})

test('memory_dream exposes coreReview without breaking callers that omit it', async () => {
  const calls = []
  const runtime = {
    async dream(options) {
      calls.push(options)
      return {
        processed: [],
        skipped: [],
        skips: [],
        actions: [],
        summary: 'done',
        coreReview: { due: true, mode: 'periodic', candidates: [], applied: [], skipped: [], summary: 'review' },
      }
    },
  }
  const dream = makeTools(runtime).find((tool) => tool.name === 'memory_dream')
  assert.ok(dream.output.schema.properties.coreReview, 'the output schema advertises the core review result')

  const value = await dream.execute({ dryRun: true, maxNotes: 3 }, { agent: {} })
  assert.deepEqual(value.coreReview, { due: true, mode: 'periodic', candidates: [], applied: [], skipped: [], summary: 'review' })
  assert.deepEqual(calls[0], { dryRun: true, force: false, maxNotes: 3, signal: undefined })

  runtime.dream = async () => ({ processed: [], skipped: [], skips: [], actions: [], summary: 'legacy' })
  const legacy = await dream.execute({}, { agent: {} })
  assert.equal('coreReview' in legacy, false)
})
