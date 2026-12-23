import test from 'node:test'
import assert from 'node:assert/strict'

import {
  NUDGE_SOURCES,
  NUDGE_PROJECTION_KEY,
  NudgeService,
  createNudgeMessage,
  createNudgeService,
  detectExplicitSignal,
  detectSoftSignal,
  installNudge,
  nudgeProjectionDefinition,
  renderNudge,
  resolveNudgeConfig,
} from '../src/nudge.js'
import { resolveConfig } from '../src/config.js'

function userMessage(id, text) {
  return { id, role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

function questionReplyMessage(id, text) {
  return {
    id,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user-question-reply', callId: 'q1', outcome: 'answered' },
  }
}

/** Fresh harness around the real installation path with fake Cordis pieces. */
function harness({ nudgeConfig = {}, enabled = true, toolAvailable = true, withProjection = false } = {}) {
  const handlers = new Map()
  const effects = []
  const registrations = []
  let projectionState = { pendingPressureCheck: false }
  let disposed = false
  const projectionService = withProjection
    ? {
        register(definition) {
          registrations.push(definition)
          return Promise.resolve({
            stateOf: () => projectionState,
            dispose: async () => { disposed = true },
          })
        },
      }
    : undefined
  const ctx = {
    tools: {
      get(name, agent) {
        return toolAvailable && name === 'memory_write' && agent !== undefined ? { name } : undefined
      },
    },
    on(event, handler, options) {
      handlers.set(event, { handler, options })
      return () => {}
    },
    get(name) {
      return name === 'sessionProjections' ? projectionService : undefined
    },
    effect(fn) {
      const disposer = fn()
      effects.push(disposer)
      return () => {}
    },
  }
  const config = resolveConfig({ nudge: nudgeConfig })
  const nudge = createNudgeService({ config, language: 'zh' })
  const ready = installNudge(ctx, {
    nudge,
    enabledForAgent: () => enabled,
    config,
    language: 'zh',
    logger: { warn() {} },
  })
  const agent = {
    session: { id: `session-${Math.random()}` },
    steered: [],
    steer(message) { this.steered.push(message) },
  }
  return {
    ctx,
    handlers,
    effects,
    nudge,
    agent,
    ready,
    registrations,
    wasDisposed: () => disposed,
    setProjectionState(next) { projectionState = next },
    preStep: handlers.get('agent/pre-step')?.handler,
    turnStopping: handlers.get('agent/turn-stopping')?.handler,
  }
}

async function runPreStep(handler, { agent, messages = [], turn = 1, step = 1, next } = {}) {
  const decision = await handler(
    { agent, messages, turn, step, signal: { aborted: false } },
    next ?? (async () => ({ kind: 'enter', messages })),
  )
  return decision
}

test('signals: explicit and soft patterns in Chinese and English', () => {
  assert.equal(detectExplicitSignal('记住我不吃香菜'), true)
  assert.equal(detectExplicitSignal('以后都用 tabs 缩进'), true)
  assert.equal(detectExplicitSignal('remember this: I prefer tabs'), true)
  assert.equal(detectExplicitSignal('from now on answer in English'), true)
  assert.equal(detectExplicitSignal('今天天气不错'), false)
  assert.equal(detectExplicitSignal('帮我看看这个 bug'), false)
  assert.equal(detectExplicitSignal(''), false)

  assert.equal(detectSoftSignal('我更喜欢深色主题'), true)
  assert.equal(detectSoftSignal('以后用 pnpm 吧'), true)
  assert.equal(detectSoftSignal('please prefer tabs'), true)
  assert.equal(detectSoftSignal('改成 npm'), true)
  assert.equal(detectSoftSignal('这个报错怎么修'), false)
  assert.equal(detectSoftSignal(undefined), false)
})

test('renderNudge frames each kind and keeps the reminder short', () => {
  for (const language of ['zh', 'en']) {
    for (const kind of ['soft', 'explicit', 'pressure']) {
      const text = renderNudge({ kind, language })
      assert.match(text, /^<system-reminder>\n/)
      assert.match(text, /\n<\/system-reminder>$/)
      assert.ok(text.includes('memory_write'))
      assert.ok(text.length < 600, `${language}/${kind} should stay short: ${text.length}`)
    }
  }
  assert.match(renderNudge({ kind: 'explicit', language: 'zh' }), /立即写入/)
  assert.match(renderNudge({ kind: 'pressure', language: 'zh' }), /刚刚完成压缩/)
  assert.match(renderNudge({ kind: 'soft', language: 'en' }), /Memory checkpoint/)
  assert.match(renderNudge({ kind: 'explicit', language: 'en' }), /explicitly asked/)
  // Unknown kinds fall back to the soft tier rather than throwing.
  assert.equal(renderNudge({ kind: 'nope', language: 'zh' }), renderNudge({ kind: 'soft', language: 'zh' }))
})

test('resolveNudgeConfig accepts both the full config and the nudge slice', () => {
  const full = resolveNudgeConfig({ nudge: { enabled: false, cooldownSteps: 9, maxPerTurn: -3 } })
  assert.equal(full.enabled, false)
  assert.equal(full.cooldownSteps, 9)
  assert.equal(full.maxPerTurn, 0)
  const slice = resolveNudgeConfig({ soft: false, maxPerSession: 2 })
  assert.equal(slice.soft, false)
  assert.equal(slice.maxPerSession, 2)
  assert.equal(slice.steerOnExplicitMiss, true)
})

test('an explicit request nudges once and is steered at most once at turn-stopping', () => {
  const nudge = new NudgeService({ config: {}, language: 'zh' })
  const agent = {}
  const message = userMessage('m1', '记住我不吃香菜')
  nudge.observeUserMessages(agent, [message], { turn: 1, step: 1 })

  const state = nudge.peek(agent)
  assert.equal(state.pending.kind, 'explicit')
  assert.equal(state.pending.nudged, false)

  const claimed = nudge.claimPending(agent)
  assert.equal(claimed.kind, 'explicit')
  assert.equal(claimed.sourceKind, NUDGE_SOURCES.checkpoint)
  assert.equal(nudge.claimPending(agent), null, 'one signal is reminded only once')

  const steered = []
  assert.equal(nudge.onTurnStopping(agent, 1, { steer: m => steered.push(m) }), 'steered')
  assert.equal(steered.length, 1)
  assert.equal(steered[0].role, 'user')
  assert.equal(steered[0].source.kind, NUDGE_SOURCES.checkpoint)
  assert.match(steered[0].content[0].text, /立即写入/)

  assert.equal(nudge.onTurnStopping(agent, 1, { steer: m => steered.push(m) }), null)
  assert.equal(steered.length, 1, 'only one steer per explicit signal')
})

test('a soft pending never steers and is dropped at turn-stopping', () => {
  const nudge = new NudgeService({ config: { cooldownSteps: 0 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '我更喜欢深色主题')], { turn: 1, step: 1 })
  assert.equal(nudge.peek(agent).pending.kind, 'soft')
  assert.equal(nudge.claimPending(agent).kind, 'soft')

  const steered = []
  assert.equal(nudge.onTurnStopping(agent, 1, { steer: m => steered.push(m) }), 'cleared')
  assert.equal(steered.length, 0)
  assert.equal(nudge.peek(agent).pending, null)
})

test('steerOnExplicitMiss=false clears an explicit pending without steering', () => {
  const nudge = new NudgeService({ config: { steerOnExplicitMiss: false }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '记住我不吃香菜')], { turn: 1, step: 1 })
  nudge.claimPending(agent)
  const steered = []
  nudge.onTurnStopping(agent, 1, { steer: m => steered.push(m) })
  assert.equal(steered.length, 0)
  assert.equal(nudge.peek(agent).pending, null)
})

test('a question reply is treated as a weak signal even without a soft phrase', () => {
  const nudge = new NudgeService({ config: { cooldownSteps: 0 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [questionReplyMessage('q1', '选项 B')], { turn: 1, step: 1 })
  assert.equal(nudge.peek(agent).pending.kind, 'soft')
})

test('helper and system messages never trigger a signal', () => {
  const nudge = new NudgeService({ config: { cooldownSteps: 0 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [
    { id: 'a1', role: 'assistant', content: [{ type: 'text', text: '记住我不吃香菜' }], source: { kind: 'model' } },
    { id: 't1', role: 'user', content: [{ type: 'text', text: '记住我不吃香菜' }], source: { kind: 'long-term-memory-checkpoint' } },
    { id: 'u1', role: 'user', content: [{ type: 'text', text: '今天天气不错' }], source: { kind: 'user' } },
  ], { turn: 1, step: 1 })
  assert.equal(nudge.peek(agent).pending, null)
})

test('soft quota: one per turn, cooldown steps, and per-session cap', () => {
  const nudge = new NudgeService({ config: { soft: true, cooldownSteps: 4, maxPerTurn: 1, maxPerSession: 8 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '我更喜欢深色主题')], { turn: 1, step: 1 })
  assert.equal(nudge.claimPending(agent).kind, 'soft')
  const state = nudge.peek(agent)
  assert.equal(state.softNudgesThisTurn, 1)
  assert.equal(state.softNudgesThisSession, 1)

  // Same turn: a new soft message cannot produce a second reminder.
  nudge.observeUserMessages(agent, [userMessage('m2', '以后用 pnpm')], { turn: 1, step: 2 })
  assert.equal(nudge.peek(agent).pending?.nudged, true)
  assert.equal(nudge.claimPending(agent), null)

  // New turn resets the per-turn counter, but cooldown still blocks.
  const messages = [userMessage('m3', '以后用 pnpm')]
  nudge.observeUserMessages(agent, messages, { turn: 2, step: 1 })
  assert.equal(nudge.peek(agent).pending, null, 'cooldown must block the next soft nudge')
  for (const step of [2, 3, 4]) {
    nudge.observeUserMessages(agent, [], { turn: 2, step })
  }
  // Four pre-steps after the reminder have now run (stepCounter 5); the next
  // pre-step is allowed to signal again.
  nudge.observeUserMessages(agent, [userMessage('m4', 'prefer tabs')], { turn: 2, step: 5 })
  assert.equal(nudge.peek(agent).pending?.kind, 'soft')
  assert.equal(nudge.claimPending(agent).kind, 'soft')
})

test('soft per-session cap stops further soft reminders', () => {
  const nudge = new NudgeService({ config: { soft: true, cooldownSteps: 0, maxPerTurn: 1, maxPerSession: 2 }, language: 'zh' })
  const agent = {}
  for (const turn of [1, 2]) {
    nudge.observeUserMessages(agent, [userMessage(`m${turn}`, 'prefer tabs')], { turn, step: 1 })
    assert.equal(nudge.claimPending(agent).kind, 'soft')
  }
  nudge.observeUserMessages(agent, [userMessage('m3', 'prefer tabs')], { turn: 3, step: 1 })
  assert.equal(nudge.peek(agent).pending, null)
})

test('explicit signals bypass soft quotas and cooldown', () => {
  const nudge = new NudgeService({ config: { soft: false, cooldownSteps: 100, maxPerTurn: 0, maxPerSession: 0 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '记住我不吃香菜')], { turn: 1, step: 1 })
  assert.equal(nudge.peek(agent).pending.kind, 'explicit')
  assert.equal(nudge.claimPending(agent).kind, 'explicit')
})

test('a new turn drops a stale pending and ignores a repeated message id', () => {
  const nudge = new NudgeService({ config: { cooldownSteps: 0 }, language: 'zh' })
  const agent = {}
  const message = userMessage('m1', '记住我不吃香菜')
  nudge.observeUserMessages(agent, [message], { turn: 1, step: 1 })
  nudge.claimPending(agent)
  // Same message delivered again in the same turn is not a new signal.
  nudge.observeUserMessages(agent, [message], { turn: 1, step: 2 })
  assert.equal(nudge.peek(agent).pending.nudged, true)
  assert.equal(nudge.claimPending(agent), null)

  nudge.observeUserMessages(agent, [userMessage('m2', '你好')], { turn: 2, step: 1 })
  assert.equal(nudge.peek(agent).pending, null, 'a stale turn-1 pending must not leak into turn 2')
})

test('markResolved only clears an explicit pending for a matching current-turn write', () => {
  const nudge = new NudgeService({ config: {}, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '以后都用深色主题')], { turn: 1, step: 1 })
  nudge.claimPending(agent)

  // Stale receipt turn: rejected.
  assert.equal(nudge.markResolved(agent, { content: '深色主题', turn: 2 }), false)
  // Wrong message id: rejected.
  assert.equal(nudge.markResolved(agent, { content: '深色主题', messageId: 'other' }), false)
  // Same turn but unrelated content: rejected.
  assert.equal(nudge.markResolved(agent, { tool: 'memory_write', callId: 'c1', content: '发布流程使用 npm publish', path: 'memory/2026-12-21/release.md', action: 'created' }), false)
  assert.equal(nudge.peek(agent).pending.kind, 'explicit')

  // Matching same-turn content clears it.
  assert.equal(nudge.markResolved(agent, { tool: 'memory_write', callId: 'c2', content: '用户偏好深色主题', path: 'MEMORY.md', action: 'updated' }), true)
  assert.equal(nudge.peek(agent).pending, null)

  const steered = []
  nudge.onTurnStopping(agent, 1, { steer: m => steered.push(m) })
  assert.equal(steered.length, 0, 'no steer once the write receipt matched')
})

test('markResolved clears soft pending but does not reset the per-turn soft counter', () => {
  const nudge = new NudgeService({ config: { soft: true, cooldownSteps: 0, maxPerTurn: 1, maxPerSession: 8 }, language: 'zh' })
  const agent = {}
  nudge.observeUserMessages(agent, [userMessage('m1', '我更喜欢深色主题')], { turn: 1, step: 1 })
  nudge.claimPending(agent)
  assert.equal(nudge.markResolved(agent, { tool: 'memory_write', callId: 'c1', content: '深色主题' }), true)
  assert.equal(nudge.peek(agent).softNudgesThisTurn, 1)

  // A second soft signal in the same turn must still be blocked.
  nudge.observeUserMessages(agent, [userMessage('m2', 'prefer tabs')], { turn: 1, step: 2 })
  assert.equal(nudge.peek(agent).pending, null)
})

test('the projection marks compaction and clears only on our pressure reminder', () => {
  const definition = nudgeProjectionDefinition
  assert.equal(definition.key, NUDGE_PROJECTION_KEY)
  const initial = definition.init()
  assert.deepEqual(initial, { pendingPressureCheck: false })
  assert.equal(definition.apply(initial, { type: 'compaction/start' }).pendingPressureCheck, true)
  assert.equal(definition.apply(initial, { type: 'turn/start', data: { turn: 1 } }), initial)
  assert.equal(definition.apply(initial, {
    type: 'user/message',
    data: { source: { kind: NUDGE_SOURCES.pressure } },
  }), initial, 'nothing to clear before a compaction')
  const marked = { pendingPressureCheck: true }
  assert.equal(definition.apply(marked, {
    type: 'user/message',
    data: { source: { kind: NUDGE_SOURCES.checkpoint } },
  }), marked, 'checkpoint reminders do not clear the pressure marker')
  assert.equal(definition.apply(marked, {
    type: 'user/message',
    data: { source: { kind: NUDGE_SOURCES.pressure } },
  }).pendingPressureCheck, false)
  assert.deepEqual(definition.stateSchema.parse({ pendingPressureCheck: true }), { pendingPressureCheck: true })
  assert.throws(() => definition.stateSchema.parse({ pendingPressureCheck: 'yes' }))
  assert.throws(() => definition.stateSchema.parse(null))
})

test('createNudgeMessage builds an identified frozen user message without raw user text', () => {
  const message = createNudgeMessage('hello', NUDGE_SOURCES.checkpoint)
  assert.equal(message.role, 'user')
  assert.equal(typeof message.id, 'string')
  assert.ok(message.id.length > 10)
  assert.deepEqual(message.content, [{ type: 'text', text: 'hello' }])
  assert.deepEqual(message.source, {
    kind: NUDGE_SOURCES.checkpoint,
    form: 'snapshot',
    sections: [{ name: NUDGE_SOURCES.checkpoint, text: 'hello' }],
  })
  assert.ok(Object.isFrozen(message))
  assert.ok(Object.isFrozen(message.content))
  assert.ok(Object.isFrozen(message.source.sections))
  assert.notEqual(createNudgeMessage('hello', NUDGE_SOURCES.checkpoint).id, message.id)
})

test('installNudge registers both hooks with the pre-step listener prepended', async () => {
  const h = harness()
  assert.equal(h.handlers.get('agent/pre-step').options.prepend, true)
  assert.ok(h.turnStopping)
  assert.equal(typeof h.preStep, 'function')
})

test('installNudge injects an explicit reminder into the same step', async () => {
  const h = harness()
  const message = userMessage('m1', '记住我不吃香菜')
  const decision = { kind: 'enter', messages: [message] }
  let nextCalled = 0
  const out = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [message],
    turn: 1,
    step: 1,
    next: async () => { nextCalled += 1; return decision },
  })
  assert.equal(nextCalled, 1)
  assert.equal(decision.messages.length, 1, 'the downstream decision is not mutated')
  assert.equal(out.messages.length, 2)
  const reminder = out.messages[1]
  assert.equal(reminder.role, 'user')
  assert.equal(reminder.source.kind, NUDGE_SOURCES.checkpoint)
  assert.match(reminder.content[0].text, /用户明确要求记住/)
  assert.equal(h.nudge.peek(h.agent).pending.nudged, true)
})

test('installNudge does not inject on reject or abort', async () => {
  const h1 = harness()
  const message = userMessage('m1', '记住我不吃香菜')
  const rejected = await runPreStep(h1.preStep, {
    agent: h1.agent,
    messages: [message],
    next: async () => ({ kind: 'reject' }),
  })
  assert.deepEqual(rejected, { kind: 'reject' })

  const h2 = harness()
  const aborted = await h2.preStep(
    { agent: h2.agent, messages: [message], turn: 1, step: 1, signal: { aborted: true } },
    async () => ({ kind: 'enter', messages: [message] }),
  )
  assert.equal(aborted.messages.length, 1)
})

test('installNudge skips disabled agents, subagents, and agents without memory_write', async () => {
  const message = userMessage('m1', '记住我不吃香菜')
  for (const options of [{ enabled: false }, { toolAvailable: false }, { nudgeConfig: { enabled: false } }]) {
    const h = harness(options)
    if (h.preStep === undefined) {
      assert.equal(h.handlers.size, 0)
      continue
    }
    const out = await runPreStep(h.preStep, {
      agent: h.agent,
      messages: [message],
      next: async () => ({ kind: 'enter', messages: [message] }),
    })
    assert.equal(out.messages.length, 1, 'no reminder may be injected when gated off')
    assert.equal(h.nudge.peek(h.agent), undefined, 'no state is created when gated off')
  }
})

test('installNudge treats its own reminder as non-user input on later steps', async () => {
  const h = harness()
  const message = userMessage('m1', '记住我不吃香菜')
  const first = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [message],
    turn: 1,
    step: 1,
    next: async () => ({ kind: 'enter', messages: [message] }),
  })
  const reminder = first.messages[1]
  const second = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [reminder],
    turn: 1,
    step: 2,
    next: async () => ({ kind: 'enter', messages: [reminder] }),
  })
  assert.equal(second.messages.length, 1)
  assert.equal(second.messages[0].source.kind, NUDGE_SOURCES.checkpoint)
  assert.equal(h.nudge.peek(h.agent).pending.nudged, true)
})

test('pressure reminder is appended after next() sees compaction in the same step', async () => {
  const h = harness({ withProjection: true })
  await h.ready
  assert.equal(h.registrations.length, 1)
  assert.equal(h.registrations[0].key, NUDGE_PROJECTION_KEY)

  // Compaction runs inside a downstream pre-step listener during next(): the
  // projection flips only then, so a pre-next read would miss it.
  const out = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [],
    turn: 1,
    step: 2,
    next: async () => {
      h.setProjectionState(nudgeProjectionDefinition.apply(
        { pendingPressureCheck: false },
        { type: 'compaction/start' },
      ))
      return { kind: 'enter', messages: [] }
    },
  })
  assert.equal(out.messages.length, 1)
  assert.equal(out.messages[0].source.kind, NUDGE_SOURCES.pressure)
  assert.match(out.messages[0].content[0].text, /刚刚完成压缩/)
})

test('pressure reminder is skipped while a signal reminder occupies the step', async () => {
  const h = harness({ withProjection: true })
  await h.ready
  const message = userMessage('m1', '记住我不吃香菜')
  const out = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [message],
    next: async () => {
      h.setProjectionState({ pendingPressureCheck: true })
      return { kind: 'enter', messages: [message] }
    },
  })
  assert.equal(out.messages.length, 2)
  assert.equal(out.messages[1].source.kind, NUDGE_SOURCES.checkpoint)
  assert.ok(out.messages.every(m => m.source.kind !== NUDGE_SOURCES.pressure))

  // While the (already nudged) signal pending is unresolved, the marker waits.
  const blocked = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [],
    turn: 1,
    step: 2,
    next: async () => ({ kind: 'enter', messages: [] }),
  })
  assert.deepEqual(blocked.messages, [])

  // Once the write receipt clears the pending, a later step delivers the
  // still-pending compaction reminder.
  assert.equal(h.nudge.markResolved(h.agent, { content: '不吃香菜' }), true)
  const later = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [],
    turn: 1,
    step: 3,
    next: async () => ({ kind: 'enter', messages: [] }),
  })
  assert.equal(later.messages.length, 1)
  assert.equal(later.messages[0].source.kind, NUDGE_SOURCES.pressure)
})

test('installNudge degrades gracefully without the projection service', async () => {
  const h = harness({ withProjection: false })
  assert.equal(await h.ready, null)
  const out = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [],
    next: async () => ({ kind: 'enter', messages: [] }),
  })
  assert.deepEqual(out.messages, [])
})

test('turn-stopping steers once end-to-end, and a matched write suppresses it', async () => {
  const h = harness()
  const message = userMessage('m1', '以后都用深色主题')
  await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [message],
    turn: 1,
    step: 1,
    next: async () => ({ kind: 'enter', messages: [message] }),
  })
  assert.equal(await h.turnStopping({ agent: h.agent, turn: 1, signal: { aborted: false } }), undefined)
  assert.equal(h.agent.steered.length, 1)
  assert.match(h.agent.steered[0].content[0].text, /用户明确要求记住/)
  await h.turnStopping({ agent: h.agent, turn: 1, signal: { aborted: false } })
  assert.equal(h.agent.steered.length, 1, 'turn-stopping never steers twice')

  const h2 = harness()
  const message2 = userMessage('m2', '以后都用深色主题')
  await runPreStep(h2.preStep, {
    agent: h2.agent,
    messages: [message2],
    turn: 1,
    step: 1,
    next: async () => ({ kind: 'enter', messages: [message2] }),
  })
  assert.equal(h2.nudge.markResolved(h2.agent, {
    tool: 'memory_write',
    callId: 'c1',
    content: '用户偏好深色主题',
    path: 'MEMORY.md',
    action: 'updated',
  }), true)
  await h2.turnStopping({ agent: h2.agent, turn: 1, signal: { aborted: false } })
  assert.equal(h2.agent.steered.length, 0)
})

test('a soft nudge end-to-end never steers', async () => {
  const h = harness({ nudgeConfig: { cooldownSteps: 0 } })
  const message = userMessage('m1', '我更喜欢深色主题')
  const out = await runPreStep(h.preStep, {
    agent: h.agent,
    messages: [message],
    turn: 1,
    step: 1,
    next: async () => ({ kind: 'enter', messages: [message] }),
  })
  assert.equal(out.messages[1].source.kind, NUDGE_SOURCES.checkpoint)
  assert.match(out.messages[1].content[0].text, /记忆检查点/)
  await h.turnStopping({ agent: h.agent, turn: 1, signal: { aborted: false } })
  assert.equal(h.agent.steered.length, 0)
})

test('contextPressureRatio injects a bounded reminder once per turn near the window limit', async () => {
  const h = harness({ nudgeConfig: { contextPressureRatio: 0.8 } })
  const events = [
    { type: 'request/context', data: { contextWindow: 1000 } },
    { type: 'assistant/message', data: { turn: 1, usage: { totalTokens: 850 } } },
  ]
  h.agent.session.snapshotEvents = () => events
  const first = await runPreStep(h.preStep, { agent: h.agent, turn: 1, step: 1 })
  assert.equal(first.messages.length, 1)
  assert.equal(first.messages[0].source.kind, NUDGE_SOURCES.pressure)
  const repeated = await runPreStep(h.preStep, { agent: h.agent, turn: 1, step: 2 })
  assert.equal(repeated.messages?.length ?? 0, 0)
  const nextTurn = await runPreStep(h.preStep, { agent: h.agent, turn: 2, step: 1 })
  assert.equal(nextTurn.messages.length, 1)

  events[1].data.usage.totalTokens = 200
  const low = await runPreStep(h.preStep, { agent: h.agent, turn: 3, step: 1 })
  assert.equal(low.messages?.length ?? 0, 0)
})
