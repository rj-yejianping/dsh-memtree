import test from 'node:test'
import assert from 'node:assert/strict'

import { MemoryRuntime } from '../index.js'
import { resolveConfig } from '../src/config.js'

function writeRuntime() {
  const runtime = new MemoryRuntime('/virtual/memtree', {
    config: resolveConfig({}),
    language: 'zh',
  })
  runtime.ensure = async () => {}
  runtime.refreshAfterEdit = async () => {}
  runtime.ensureIndexInBackground = () => {}
  runtime.writeMemoryFile = async (relPath, content, options) => {
    runtime.lastFileWrite = { relPath, content, options }
    return {
      path: relPath,
      bytes: Buffer.byteLength(String(content ?? '')),
      action: options?.append ? 'appended' : 'created',
    }
  }
  runtime.core = {
    execute: async (request) => {
      runtime.lastCoreRequest = request
      return { path: 'MEMORY.md', target: 'core', action: 'added', bytes: 10, changed: true, summary: 'ok' }
    },
  }
  return runtime
}

test('note write ignores neutral empty structured defaults sent by the client', async () => {
  const runtime = writeRuntime()
  const outcome = await runtime.writeMemory({
    target: 'note',
    path: 'memory/2026-12-24/spec-srs-redesign.md',
    content: '检查重设计需求',
    action: 'add',
    entryId: '',
    kind: '',
    reason: '',
    operations: [],
    append: false,
    description: '记录检查重设计需求',
  })
  assert.equal(outcome.target, 'note')
  assert.equal(outcome.path, 'memory/2026-12-24/spec-srs-redesign.md')
  assert.equal(runtime.lastCoreRequest, undefined)
  assert.equal(runtime.lastFileWrite.options.append, undefined)
})

test('non-core write with real structured intent still requires target=core', async () => {
  const runtime = writeRuntime()
  await assert.rejects(
    runtime.writeMemory({
      target: 'note',
      path: 'memory/2026-12-24/spec-srs-redesign.md',
      content: 'x',
      kind: 'convention',
    }),
    /structured operations require target=core/,
  )
  await assert.rejects(
    runtime.writeMemory({
      target: 'note',
      path: 'memory/2026-12-24/spec-srs-redesign.md',
      content: 'x',
      action: 'retire',
      entryId: 'C-001',
    }),
    /structured operations require target=core/,
  )
})

test('core write accepts neutral empty defaults and still routes to core.execute', async () => {
  const runtime = writeRuntime()
  const outcome = await runtime.writeMemory({
    target: 'core',
    content: '一条长期规则',
    action: 'add',
    entryId: '',
    kind: '',
    reason: '',
    operations: [],
    append: false,
    description: '',
  })
  assert.equal(outcome.target, 'core')
  assert.equal(runtime.lastFileWrite, undefined)
  assert.equal(runtime.lastCoreRequest.content, '一条长期规则')
})

test('blank target falls back to the target inferred from the path', async () => {
  const runtime = writeRuntime()
  const outcome = await runtime.writeMemory({
    target: '',
    path: 'memory/2026-12-24/note.md',
    content: '内容',
  })
  assert.equal(outcome.target, 'note')
})
