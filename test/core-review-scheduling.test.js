import test from 'node:test'
import assert from 'node:assert/strict'

import {
  CoreReviewService,
  nextPressureWindow,
  pressureDue,
  pressureReviewDue,
  pressureWindowStart,
} from '../src/core-review.js'

const DAY = 24 * 60 * 60 * 1000
const DAILY = '04:00'

function local(day, hour, minute = 0) {
  return new Date(2026, 11, day, hour, minute, 0, 0)
}

function config(overrides = {}) {
  return {
    autoDream: {
      dailyAt: DAILY,
      coreReview: {
        enabled: true,
        reviewEveryDays: 7,
        minAgeDays: 90,
        revisitAfterDays: 90,
        integrityMinAgeDays: 14,
        maxCandidatesPerRun: 8,
        maxChangesPerRun: 3,
        pressureMaxChangesPerRun: 8,
        protectKinds: ['red_line'],
        ...overrides.review,
      },
    },
    write: { core: { maxEntryBytes: 280, duplicateSimilarity: 0.85, conflictSimilarity: 0.60 } },
    inject: { memoryMdMaxBytes: 4096 },
  }
}

function entry(over = {}) {
  const created = over.createdAt ?? new Date(local(21, 22).getTime() - 100 * DAY).toISOString()
  return {
    id: 'P-001',
    kind: 'preference',
    text: '回复保持简洁，先给结论。',
    status: 'active',
    protected: false,
    legacy: false,
    createdAt: created,
    updatedAt: created,
    lastReviewedAt: null,
    ...over,
  }
}

function emptyState(over = {}) {
  return {
    version: 1,
    lastRunAt: null,
    lastPressureRunAt: null,
    lastAttemptAt: null,
    lastRunId: null,
    pressure: null,
    lastSummary: null,
    ...over,
  }
}

test('pressureDue waits for the first local dailyAt after the marker was written', () => {
  const since = local(21, 9, 12)
  assert.equal(pressureDue(local(21, 23, 59), DAILY, since), false, 'same day before the next 04:00')
  assert.equal(pressureDue(local(22, 3, 59), DAILY, since), false, 'just before 04:00')
  assert.equal(pressureDue(local(22, 4, 0), DAILY, since), true, 'exactly at 04:00')
  assert.equal(pressureDue(local(22, 5, 0), DAILY, since), true, 'after 04:00, catch-up allowed')
  assert.equal(pressureDue(local(24, 4, 0), DAILY, since), true, 'a later day is still due')
})

test('pressureDue handles a marker written before or exactly on the nightly window', () => {
  assert.equal(pressureDue(local(21, 4, 0), DAILY, local(21, 3, 0)), true, 'written at 03:00, window at 04:00')
  assert.equal(pressureDue(local(21, 4, 1), DAILY, local(21, 4, 0)), true, 'written exactly at 04:00')
  assert.equal(pressureDue(local(21, 3, 59), DAILY, local(21, 4, 0)), false, 'the window instant is not before now')
})

test('pressureDue treats an empty or malformed clock as no background window', () => {
  const since = local(20, 9, 0)
  assert.equal(pressureDue(local(25, 12, 0), '', since), false)
  assert.equal(pressureDue(local(25, 12, 0), '4点', since), false)
  assert.equal(pressureDue(local(25, 12, 0), '25:00', since), false)
  assert.equal(pressureDue(local(25, 12, 0), DAILY, undefined), true, 'a marker without a timestamp is due immediately')
})

test('pressureWindowStart returns the most recent nightly boundary', () => {
  assert.equal(pressureWindowStart(local(22, 5, 0), DAILY), local(22, 4, 0).getTime())
  assert.equal(pressureWindowStart(local(22, 4, 0), DAILY), local(22, 4, 0).getTime())
  assert.equal(pressureWindowStart(local(22, 3, 0), DAILY), local(21, 4, 0).getTime())
  assert.equal(pressureWindowStart(local(22, 5, 0), ''), undefined)
})

test('nextPressureWindow picks the first 04:00 at or after since', () => {
  assert.equal(nextPressureWindow(local(21, 9, 12), DAILY), local(22, 4, 0).getTime())
  assert.equal(nextPressureWindow(local(21, 3, 0), DAILY), local(21, 4, 0).getTime())
  assert.equal(nextPressureWindow(local(21, 4, 0), DAILY), local(21, 4, 0).getTime())
  assert.equal(nextPressureWindow(undefined, DAILY), undefined)
  assert.equal(nextPressureWindow(local(21, 3, 0), ''), undefined)
})

test('pressureReviewDue retries after 04:00 while idle and does not repeat within the same window', () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  const base = emptyState({ pressure })

  // 04:00 arrives with no idle Agent: no attempt is recorded, so later ticks
  // in the same window still see it as due once an Agent frees up.
  assert.equal(pressureReviewDue({ now: local(22, 4, 0), dailyAt: DAILY, state: base }), true)
  assert.equal(pressureReviewDue({ now: local(22, 4, 30), dailyAt: DAILY, state: base }), true)
  assert.equal(pressureReviewDue({ now: local(22, 6, 0), dailyAt: DAILY, state: base }), true)

  const attempted = { ...base, lastAttemptAt: local(22, 4, 30).toISOString() }
  assert.equal(pressureReviewDue({ now: local(22, 4, 31), dailyAt: DAILY, state: attempted }), false)
  assert.equal(pressureReviewDue({ now: local(22, 23, 59), dailyAt: DAILY, state: attempted }), false)

  // The next night's window allows one more attempt.
  assert.equal(pressureReviewDue({ now: local(23, 4, 0), dailyAt: DAILY, state: attempted }), true)
})

test('pressureReviewDue honours lastPressureRunAt and ignores attempts from before the window', () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  const base = emptyState({ pressure })
  assert.equal(
    pressureReviewDue({ now: local(22, 5, 0), dailyAt: DAILY, state: { ...base, lastAttemptAt: local(21, 23, 0).toISOString() } }),
    true,
    'an attempt before the window does not block it',
  )
  assert.equal(
    pressureReviewDue({ now: local(22, 5, 0), dailyAt: DAILY, state: { ...base, lastPressureRunAt: local(22, 4, 1).toISOString() } }),
    false,
    'a successful pressure run in this window blocks a second one',
  )
  assert.equal(pressureReviewDue({ now: local(22, 5, 0), dailyAt: DAILY, state: emptyState() }), false, 'no pressure marker')
  const futurePressure = { since: local(22, 5, 0).toISOString(), scope: 'total' }
  assert.equal(
    pressureReviewDue({ now: local(22, 5, 1), dailyAt: DAILY, state: emptyState({ pressure: futurePressure }) }),
    false,
    'a marker written after 04:00 waits for the next 04:00',
  )
  assert.equal(
    pressureReviewDue({ now: local(23, 4, 0), dailyAt: DAILY, state: emptyState({ pressure: futurePressure }) }),
    true,
  )
})

function makeCore({ entries = [entry()], state = emptyState() } = {}) {
  let currentState = structuredClone(state)
  const calls = { apply: [], updates: 0 }
  return {
    calls,
    get state() {
      return currentState
    },
    async snapshotForReview() {
      return { ok: true, entries: structuredClone(entries), state: structuredClone(currentState) }
    },
    async applyReviewDecisions(decisions, ctx) {
      calls.apply.push({ decisions: structuredClone(decisions), ctx })
      if (ctx.dryRun === true) {
        return { ok: true, applied: decisions.map((item) => ({ id: item.id, action: item.action, reason: item.reason })), skipped: [], dryRun: true }
      }
      const nowIso = ctx.now instanceof Date ? ctx.now.toISOString() : new Date(ctx.now).toISOString()
      currentState.lastAttemptAt = nowIso
      currentState.lastRunId = ctx.runId
      if (ctx.mode !== 'pressure') currentState.lastRunAt = nowIso
      else {
        currentState.lastPressureRunAt = nowIso
        if (ctx.periodicDue === true) currentState.lastRunAt = nowIso
      }
      const applied = decisions.map((item) => ({ id: item.id, action: item.action, reason: item.reason }))
      const changed = applied.filter((item) => item.action !== 'KEEP').length
      currentState.lastSummary = { candidates: decisions.length, changed, kept: applied.length - changed, skipped: 0, blocked: '' }
      return { ok: true, applied, skipped: [], changed: changed > 0, pressureCleared: false, pressure: currentState.pressure, state: structuredClone(currentState) }
    },
    async updateReviewState(mutator) {
      calls.updates += 1
      const next = await mutator(currentState)
      if (next !== undefined) currentState = next
      return currentState
    },
  }
}

function makeLlm() {
  const calls = []
  return {
    calls,
    async json(input) {
      calls.push(input)
      return { decisions: input.prompt.includes('P-001') ? [{ id: 'P-001', action: 'KEEP', reason: 'ok' }] : [] }
    },
  }
}

test('an automatic call before the 04:00 window leaves pressure alone; a manual dream handles it immediately', async () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  const state = emptyState({ lastRunAt: local(21, 20, 0).toISOString(), pressure })
  const entries = [entry({ createdAt: local(20, 12).toISOString(), updatedAt: local(20, 12).toISOString() })]

  const automaticCore = makeCore({ entries, state })
  const automaticLlm = makeLlm()
  const automaticService = new CoreReviewService({
    core: automaticCore,
    llm: automaticLlm,
    config: config(),
    language: 'zh',
    now: () => local(21, 23, 0),
  })
  const skipped = await automaticService.run({ automatic: true })
  assert.equal(skipped.due, false)
  assert.equal(automaticLlm.calls.length, 0)
  assert.equal(automaticCore.calls.apply.length, 0)

  const manualCore = makeCore({ entries, state })
  const manualLlm = makeLlm()
  const manualService = new CoreReviewService({
    core: manualCore,
    llm: manualLlm,
    config: config(),
    language: 'zh',
    now: () => local(21, 23, 0),
  })
  const manual = await manualService.run({})
  assert.equal(manual.due, true)
  assert.equal(manual.mode, 'pressure')
  assert.equal(manualLlm.calls.length, 1)
  assert.equal(manualCore.state.lastPressureRunAt, local(21, 23, 0).toISOString())
})

test('an automatic dream with pressure before the window still runs a due periodic review without pressure candidates', async () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  const state = emptyState({ lastRunAt: local(10, 5, 0).toISOString(), pressure })
  const entries = [
    entry({ id: 'P-001', createdAt: local(19, 12).toISOString(), updatedAt: local(19, 12).toISOString(), text: '回复保持简洁。' }),
    entry({ id: 'F-001', kind: 'stable_fact', createdAt: new Date(local(21, 22).getTime() - 120 * DAY).toISOString(), text: '用户常住上海。' }),
  ]
  const core = makeCore({ entries, state })
  const llm = {
    calls: [],
    async json(input) {
      this.calls.push(input)
      return { decisions: [{ id: 'F-001', action: 'KEEP', reason: 'ok' }] }
    },
  }
  const service = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(21, 23, 0) })
  const result = await service.run({ automatic: true })
  assert.equal(result.due, true)
  assert.equal(result.mode, 'periodic')
  assert.deepEqual(result.candidates.map((item) => item.id), ['F-001'])
  assert.equal(core.calls.apply[0].ctx.mode, 'periodic')
  assert.equal(core.state.lastRunAt, local(21, 23, 0).toISOString())
  assert.equal(core.state.lastPressureRunAt, null)
  assert.deepEqual(core.state.pressure, pressure)
})

test('after 04:00 an automatic call catches up when an Agent becomes idle, then acts once per window', async () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  let state = emptyState({ lastRunAt: local(20, 4, 0).toISOString(), pressure })
  const entries = [entry({ createdAt: local(20, 12).toISOString(), updatedAt: local(20, 12).toISOString() })]
  let current = state
  const core = {
    calls: { apply: 0 },
    get state() {
      return current
    },
    async snapshotForReview() {
      return { ok: true, entries: structuredClone(entries), state: structuredClone(current) }
    },
    async applyReviewDecisions(decisions, ctx) {
      this.calls.apply += 1
      const nowIso = ctx.now.toISOString()
      current = { ...current, lastAttemptAt: nowIso, lastPressureRunAt: nowIso, lastSummary: { candidates: decisions.length, changed: 0, kept: decisions.length, skipped: 0, blocked: '' } }
      return { ok: true, applied: decisions.map((item) => ({ id: item.id, action: item.action, reason: item.reason })), skipped: [], pressureCleared: false, pressure: current.pressure, state: structuredClone(current) }
    },
    async updateReviewState(mutator) {
      const next = await mutator(current)
      if (next !== undefined) current = next
      return current
    },
  }
  let calls = 0
  const llm = {
    async json() {
      calls += 1
      return { decisions: [{ id: 'P-001', action: 'KEEP', reason: 'ok' }] }
    },
  }

  // 04:00 tick finds no idle Agent: nothing runs, no attempt recorded.
  assert.equal(pressureReviewDue({ now: local(22, 4, 0), dailyAt: DAILY, state: current }), true)

  // 05:00 the Agent is idle: the catch-up review runs.
  const first = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(22, 5, 0) })
  const firstResult = await first.run({ automatic: true })
  assert.equal(firstResult.mode, 'pressure')
  assert.equal(calls, 1)
  assert.equal(core.calls.apply, 1)

  // 05:01 tick: already attempted this window, no second model call.
  const second = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(22, 5, 1) })
  const secondResult = await second.run({ automatic: true })
  assert.equal(secondResult.due, false)
  assert.equal(calls, 1)

  // Next night's 04:00 window allows one more attempt.
  const third = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(23, 4, 0) })
  const thirdResult = await third.run({ automatic: true })
  assert.equal(thirdResult.mode, 'pressure')
  assert.equal(calls, 2)
})

test('a blocked pressure run records the attempt so the tick does not rescan every minute', async () => {
  const pressure = { since: local(21, 9, 12).toISOString(), scope: 'total' }
  const entries = [entry({ id: 'R-001', kind: 'red_line', protected: true, text: '绝不泄露密钥。' })]
  let current = emptyState({ lastRunAt: local(20, 4, 0).toISOString(), pressure })
  const core = {
    async snapshotForReview() {
      return { ok: true, entries: structuredClone(entries), state: structuredClone(current) }
    },
    async applyReviewDecisions() {
      assert.fail('apply must not be called when there are no candidates')
    },
    async updateReviewState(mutator) {
      const next = await mutator(current)
      if (next !== undefined) current = next
      return current
    },
  }
  const llm = { calls: 0, async json() { this.calls += 1 } }
  const service = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(22, 4, 5) })
  const result = await service.run({ automatic: true })
  assert.equal(result.blocked, 'protected_only')
  assert.equal(llm.calls, 0)
  assert.equal(current.lastAttemptAt, local(22, 4, 5).toISOString())
  assert.equal(pressureReviewDue({ now: local(22, 4, 6), dailyAt: DAILY, state: current }), false)
  assert.equal(pressureReviewDue({ now: local(23, 4, 0), dailyAt: DAILY, state: current }), true)
})

test('dryRun and force do not touch the scheduling watermark', async () => {
  const state = emptyState({ lastRunAt: local(21, 20, 0).toISOString() })
  const core = makeCore({ entries: [entry()], state })
  const llm = makeLlm()
  const dry = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(22, 12, 0) })
  const dryResult = await dry.run({ dryRun: true, force: true })
  assert.equal(dryResult.due, true)
  assert.equal(dryResult.mode, 'periodic')
  assert.equal(llm.calls.length, 1)
  assert.equal(core.state.lastRunAt, local(21, 20, 0).toISOString())
  assert.equal(core.state.lastAttemptAt, null)

  const forced = new CoreReviewService({ core, llm, config: config(), language: 'zh', now: () => local(22, 12, 5) })
  const forcedResult = await forced.run({ force: true })
  assert.equal(forcedResult.mode, 'periodic')
  assert.equal(llm.calls.length, 2)
  assert.equal(core.state.lastRunAt, local(22, 12, 5).toISOString())
})
