import test from 'node:test'
import assert from 'node:assert/strict'

import { AutoDream } from '../src/auto-dream.js'

/** Minimal store stub: one topic note plus whatever digest targets the test declares. */
function makeStore({ notes = {}, mtimes = {}, state = null } = {}) {
  const written = []
  const meta = []
  return {
    written,
    meta,
    async ensureLayout() {},
    async loadMeta(kind) {
      return kind === 'dream-state' ? state : null
    },
    async saveMeta(kind, value) {
      meta.push({ kind, value })
    },
    async listMarkdown() {
      return Object.keys(notes).map((relPath) => ({ relPath, mtimeMs: mtimes[relPath] ?? 1 }))
    },
    async readNote(relPath) {
      if (!(relPath in notes)) return undefined
      return notes[relPath]
    },
    async writeDigest(category, slug) {
      written.push(`${category}/${slug}`)
      return `digest/${category}/${slug}.md`
    },
    async writeNote(relPath) {
      written.push(relPath)
    },
  }
}

const CONFIG = {
  language: 'en',
  dailyDir: 'memory',
  digestDir: 'digest',
  metaDir: 'mem_metadata',
  autoDream: { minChangedNotes: 1, maxNotesPerRun: 10 },
}

const NOTE = 'memory/2026-11-27/sample.md'

test('a model SKIP is reported with the model reason, not just as "skipped"', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: 'Ran the release twice; nothing reusable.' } } })
  const dream = new AutoDream({ store, config: CONFIG, llm: { json: async () => ({ action: 'SKIP', reason: 'one-off event only' }) } })
  const outcome = await dream.run({})
  assert.deepEqual(outcome.skipped, [NOTE])
  assert.equal(outcome.skips.length, 1)
  assert.equal(outcome.skips[0].kind, 'model-skip')
  assert.match(outcome.skips[0].detail, /one-off event only/)
})

test('an illegal reply is reported as invalid-decision and keeps a snippet', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: 'A note with content.' } } })
  const dream = new AutoDream({ store, config: CONFIG, llm: { json: async () => ({ action: 'MAYBE', reason: 'no idea' }) } })
  const outcome = await dream.run({})
  assert.equal(outcome.skips[0].kind, 'invalid-decision')
  assert.match(outcome.skips[0].detail, /MAYBE/)
})

test('an empty note says so instead of reading as a model decision', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: '   ' } } })
  const dream = new AutoDream({
    store,
    config: CONFIG,
    llm: { json: async () => assert.fail('the model must not be called for an empty note') },
  })
  const outcome = await dream.run({})
  assert.equal(outcome.skips[0].kind, 'empty-note')
})

test('an update whose target vanished is reported as target-missing', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: 'Refines a node that was renamed.' } } })
  const dream = new AutoDream({
    store,
    config: CONFIG,
    llm: {
      json: async () => ({
        action: 'REFINE',
        category: 'procedure',
        target: 'digest/procedure/gone.md',
        body: '## Update\n\nmore',
        sources: [],
        reason: 'extends the runbook',
      }),
    },
  })
  const outcome = await dream.run({})
  assert.equal(outcome.skips[0].kind, 'target-missing')
  assert.equal(outcome.skips[0].detail, 'digest/procedure/gone.md')
})

test('a failed model call is reported as error, with the message', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: 'Anything.' } } })
  const dream = new AutoDream({
    store,
    config: CONFIG,
    llm: {
      json: async () => {
        throw new Error('HTTP 401: invalid api key')
      },
    },
  })
  const outcome = await dream.run({})
  assert.equal(outcome.skips[0].kind, 'error')
  assert.match(outcome.skips[0].detail, /401/)
})

test('a successful create reports no skips', async () => {
  const store = makeStore({ notes: { [NOTE]: { data: {}, body: 'A reusable runbook step.' } } })
  const dream = new AutoDream({
    store,
    config: CONFIG,
    llm: {
      json: async () => ({
        action: 'CREATE',
        category: 'procedure',
        name: 'Release check',
        description: 'How to verify a release',
        body: '## Steps\n\n1. verify',
        sources: [],
        reason: 'reusable',
      }),
    },
  })
  const outcome = await dream.run({})
  assert.deepEqual(outcome.skips, [])
  assert.equal(outcome.actions[0].action, 'create')
})
