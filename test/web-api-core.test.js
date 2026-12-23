import test from 'node:test'
import assert from 'node:assert/strict'

import { registerWebApi } from '../src/web-api.js'

/** Register the panel routes against a fake Host connection and a fake runtime. */
function handlersFor(runtime) {
  const handlers = new Map()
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
    config: {},
    runtimeForCwd: () => runtime,
  })
  return handlers
}

async function call(handlers, path, body = {}) {
  const handler = handlers.get(path)
  assert.equal(typeof handler, 'function', `route ${path} is registered`)
  const response = await handler({ json: async () => body })
  return { status: response.status, body: await response.json() }
}

function fakeRuntime(overrides = {}) {
  const reviewCalls = []
  const runtime = {
    root: '/tmp/memory/standard',
    config: {
      dailyDir: 'memory',
      digestDir: 'digest',
      search: { embeddings: { enabled: false, model: 'text-embedding-v4', baseURL: '' } },
      inject: { memoryMdMaxBytes: 4096 },
    },
    async ensure() {},
    store: {
      async listMarkdown() {
        return []
      },
      async loadMeta() {
        return { lastRunAt: '2026-12-01T00:00:00.000Z' }
      },
      async readMemoryMd() {
        return '# 核心长期记忆\n'
      },
      async readNote() {
        return { data: {}, text: '' }
      },
    },
    indexer: { async ensure() { return { chunks: 3 } }, graph: { outlinksOf: () => [] } },
    search: { async embeddingsReady() { return false } },
    core: {
      async status() {
        return {
          ok: true,
          entries: 5,
          bytes: 1234,
          limit: 4096,
          sections: {
            preference: { entries: 2, bytes: 500 },
            red_line: { entries: 1, bytes: 100 },
            convention: { entries: 2, bytes: 634 },
            stable_fact: { entries: 0, bytes: 0 },
          },
          pressure: {
            since: '2026-12-20T00:00:00.000Z',
            scope: 'total',
            overByBytes: 12,
            limitBytes: 1536,
            usedBytes: 1548,
            thresholdBytes: 1400,
            remainingBytes: 148,
          },
          lastCoreReviewAt: '2026-12-10T00:00:00.000Z',
          lastPressureRunAt: '2026-12-18T00:00:00.000Z',
        }
      },
    },
    async reviewCore(options) {
      reviewCalls.push(options)
      return {
        summary: 'Core review (dry run): 1 candidate, 1 change.',
        applied: [{ id: 'P-001', action: 'REFINE', reason: 'shorter' }],
        skipped: [{ id: 'C-002', kind: 'invalid', detail: 'unknown id' }],
        candidates: [{ id: 'P-001', kind: 'preference' }],
        mode: 'periodic',
        due: true,
        dryRun: options?.dryRun === true,
      }
    },
    reviewCalls,
  }
  return { ...runtime, ...overrides }
}

test('overview exposes core capacity, ordered sections, pressure and last review timestamp', async () => {
  const runtime = fakeRuntime()
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/overview', { preset: 'standard' })

  assert.equal(status, 200)
  assert.equal(body.ok, true)
  const value = body.value
  assert.equal(value.coreEntries, 5)
  assert.equal(value.coreBytes, 1234)
  assert.equal(value.coreLimit, 4096)
  assert.deepEqual(value.coreSections.map((section) => section.kind), ['preference', 'red_line', 'convention'])
  assert.deepEqual(value.coreSections[0], {
    kind: 'preference',
    title: '偏好',
    entries: 2,
    bytes: 500,
  })
  assert.equal(value.pressure.scope, 'total')
  assert.equal(value.pressure.overByBytes, 12)
  assert.equal(value.pressure.remainingBytes, 148)
  assert.equal(value.lastCoreReviewAt, Date.parse('2026-12-18T00:00:00.000Z'))
})

test('overview falls back to the raw MEMORY.md byte count without a core service', async () => {
  const runtime = fakeRuntime({ core: undefined })
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/overview', {})

  assert.equal(status, 200)
  const value = body.value
  assert.equal(value.coreEntries, 0)
  assert.deepEqual(value.coreSections, [])
  assert.equal(value.coreBytes, Buffer.byteLength('# 核心长期记忆\n', 'utf8'))
  assert.equal(value.coreLimit, 4096)
  assert.equal(value.pressure, null)
  assert.equal(value.lastCoreReviewAt, null)
})

test('overview reports injection as off when the configured limit is zero', async () => {
  const runtime = fakeRuntime()
  runtime.config = { ...runtime.config, inject: { memoryMdMaxBytes: 0 } }
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/overview', {})

  assert.equal(status, 200)
  assert.equal(body.value.coreLimit, 0)
})

test('reviewCore runs a dry run by default and forces the review', async () => {
  const runtime = fakeRuntime()
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/reviewCore', {})

  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.deepEqual(runtime.reviewCalls, [{ dryRun: true, force: true }])
  assert.equal(body.value.dryRun, true)
  assert.equal(body.value.summary, 'Core review (dry run): 1 candidate, 1 change.')
  assert.deepEqual(body.value.applied, [{ id: 'P-001', action: 'REFINE', reason: 'shorter' }])
  assert.equal(body.value.candidates.length, 1)
  assert.equal(body.value.skipped.length, 1)
})

test('reviewCore passes an explicit live apply through', async () => {
  const runtime = fakeRuntime()
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/reviewCore', { dryRun: false, preset: 'standard' })

  assert.equal(status, 200)
  assert.equal(body.ok, true)
  assert.deepEqual(runtime.reviewCalls, [{ dryRun: false, force: true }])
  assert.equal(body.value.dryRun, false)
})

test('reviewCore reports a missing runtime hook instead of pretending it ran', async () => {
  const runtime = fakeRuntime({ reviewCore: undefined })
  const handlers = handlersFor(runtime)
  const { status, body } = await call(handlers, '/api/long-term-memory/reviewCore', {})

  assert.equal(status, 503)
  assert.equal(body.ok, false)
  assert.match(body.error.message, /core review unavailable/)
})

test('coreList and coreAction expose host core management routes', async () => {
  const calls = []
  const runtime = {
    async ensure() {},
    store: {
      metaDir: 'mem_metadata',
      async readRaw(path) {
        assert.equal(path, 'mem_metadata/core-audit.jsonl')
        return '{"at":"2026-12-22T00:00:00.000Z","action":"retire","entryId":"P-001"}\n'
      },
    },
    core: {
      async readEntries() {
        return { ok: true, entries: [{ id: 'P-001', kind: 'preference', status: 'retired', text: '回复先给结论。', protected: false, archivedPath: 'memory/archive/core/x.md' }] }
      },
      async execute(request, ctx) {
        calls.push({ request, ctx })
        return { changed: true, entryId: request.entryId, summary: 'restored' }
      },
    },
  }
  const handlers = handlersFor(runtime)
  const listed = await call(handlers, '/api/long-term-memory/coreList', { preset: 'standard' })
  assert.equal(listed.status, 200)
  assert.equal(listed.body.value.entries[0].id, 'P-001')
  assert.equal(listed.body.value.audit[0].action, 'retire')

  const restored = await call(handlers, '/api/long-term-memory/coreAction', { preset: 'standard', action: 'restore', entryId: 'P-001' })
  assert.equal(restored.status, 200)
  assert.equal(restored.body.value.changed, true)
  assert.deepEqual(calls[0].request, { target: 'core', action: 'restore', entryId: 'P-001', reason: 'restore via panel' })
  assert.equal(calls[0].ctx.actor, 'system')
  assert.ok(calls[0].ctx.confirmProtected)
})
