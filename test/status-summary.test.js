import test from 'node:test'
import assert from 'node:assert/strict'

import { MemoryRuntime } from '../index.js'
import { resolveConfig } from '../src/config.js'

function statusRuntime(state) {
  const runtime = new MemoryRuntime('/virtual/memtree', {
    config: resolveConfig({ inject: { memoryMdMaxBytes: 4096 } }),
    language: 'zh',
  })
  runtime.ensure = async () => {}
  runtime.store = { listMarkdown: async () => [], loadMeta: async () => null }
  runtime.indexer = { ensure: async () => ({ chunks: 3 }) }
  runtime.search = { embeddingsReady: async () => false }
  runtime.coreMemoryText = () => 'core body'
  runtime.core = { status: async () => state }
  return runtime
}

test('memory_status summary includes core total, section usage and pressure', async () => {
  const runtime = statusRuntime({
    bytes: 1024,
    limit: 4096,
    sections: {
      preference: { bytes: 1024, entries: 2 },
      red_line: { bytes: 0, entries: 0 },
      convention: { bytes: 0, entries: 0 },
      stable_fact: { bytes: 0, entries: 0 },
    },
    pressure: { scope: 'total', overByBytes: 80, thresholdBytes: 900, usedBytes: 1100, limitBytes: 1024 },
  })
  const status = await runtime.status()
  assert.match(status.summary, /核心记忆：2 条，1024\/4096 B；分节：偏好 1024 B\/2 条/)
  assert.match(status.summary, /压力状态：待处理（超出 80 B，清理阈值 900 B）/)
  assert.equal(status.pressure.scope, 'total')
})

test('memory_status summary reports no pressure when core is healthy', async () => {
  const runtime = statusRuntime({
    bytes: 0,
    limit: 4096,
    sections: {
      preference: { bytes: 0, entries: 0 },
      red_line: { bytes: 0, entries: 0 },
      convention: { bytes: 0, entries: 0 },
      stable_fact: { bytes: 0, entries: 0 },
    },
    pressure: null,
  })
  const status = await runtime.status()
  assert.match(status.summary, /核心记忆：0 条，0\/4096 B/)
  assert.match(status.summary, /压力状态：无/)
  assert.equal(status.pressure, null)
})
