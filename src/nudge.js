/**
 * Same-session memory nudges for DeepSeek Harness.
 *
 * Pure state machine plus the Cordis wiring (`installNudge`). The service is
 * intentionally independent of the memory runtime: tools report successful
 * writes through `markResolved`, and the hooks only read the session projection
 * that records whether a compaction has happened since the last pressure
 * reminder.
 *
 * Timing note: automatic compaction runs inside its own serial `agent/pre-step`
 * listener. Because our waterfall listener is prepended, that compaction happens
 * during `next()`, before the step's model request. The pressure projection is
 * therefore read *after* `next()` returns, so the reminder lands in the same
 * step as the freshly compacted conversation.
 *
 * @module dsh-memtree/nudge
 */

import { createHash, randomUUID } from 'node:crypto'

/** User-message source kinds that represent a real human turn. */
const USER_SOURCE_KINDS = new Set(['user', 'user-question-reply'])

/** Source kinds of the synthetic reminders this module injects. */
export const NUDGE_SOURCES = Object.freeze({
  checkpoint: 'long-term-memory-checkpoint',
  pressure: 'long-term-memory-pressure',
})

/** Projection key holding the per-session compaction marker. */
export const NUDGE_PROJECTION_KEY = 'longTermMemoryNudge'

const DEFAULT_NUDGE_CONFIG = Object.freeze({
  enabled: true,
  soft: true,
  cooldownSteps: 4,
  maxPerTurn: 1,
  maxPerSession: 8,
  steerOnExplicitMiss: true,
  contextPressureRatio: 0,
})

const EXPLICIT_PATTERN_ZH = /(记住|记一下|记下来|别忘了|以后都|以后不要|以后别|从现在开始|以后统一)/
const EXPLICIT_PATTERN_EN = /\b(remember (this|that)|from now on|never do .* again|keep in mind|make sure to)\b/i
const SOFT_PATTERN_ZH = /(我更喜欢|不要用|别用|改成|改为|不是.+而是|就按|确定|决定|以后用|统一用)/
const SOFT_PATTERN_EN = /\b(prefer|always|never|actually|instead)\b/i

/**
 * Whether a user message explicitly asks the agent to remember something.
 * @param {string} text - the message text.
 * @returns {boolean} true when the strong signal matches.
 */
export function detectExplicitSignal(text) {
  if (typeof text !== 'string' || text.length === 0) return false
  return EXPLICIT_PATTERN_ZH.test(text) || EXPLICIT_PATTERN_EN.test(text)
}

/**
 * Whether a user message carries a weak preference/decision/correction signal.
 * Callers must check {@link detectExplicitSignal} first; the soft tier is only
 * for signals that are not already explicit.
 * @param {string} text - the message text.
 * @returns {boolean} true when the soft signal matches.
 */
export function detectSoftSignal(text) {
  if (typeof text !== 'string' || text.length === 0) return false
  return SOFT_PATTERN_ZH.test(text) || SOFT_PATTERN_EN.test(text)
}

const NUDGE_TEXT = Object.freeze({
  zh: Object.freeze({
    soft: [
      '<system-reminder>',
      '记忆检查点：上一条用户消息出现了可能的长期偏好/决定。',
      '若半年后仍成立：先写日常笔记 memory/<日期>/<主题>.md；',
      '只有跨工作区适用且值得长期保留时，才用 memory_write(target:"core", kind, content)。',
      '没有可保留内容就忽略。不要向用户复述本提醒。',
      '</system-reminder>',
    ].join('\n'),
    explicit: [
      '<system-reminder>',
      '用户明确要求记住。请立即写入：跨工作区的长期规则用 memory_write(target:"core", ...)；',
      '过程/项目内容写 memory/<日期>/<主题>.md。不要只回复“好的”。',
      '</system-reminder>',
    ].join('\n'),
    pressure: [
      '<system-reminder>',
      '上下文刚刚完成压缩：若有半年后仍成立且尚未记录的内容，先写 memory_write；没有就忽略。不要向用户复述本提醒。',
      '</system-reminder>',
    ].join('\n'),
  }),
  en: Object.freeze({
    soft: [
      '<system-reminder>',
      'Memory checkpoint: the last user message may contain a lasting preference or decision.',
      'If it will still hold in six months: first write a daily note memory/<date>/<topic>.md;',
      'only when it applies across workspaces and is worth keeping long-term, use memory_write(target:"core", kind, content).',
      'Ignore if nothing is worth keeping. Do not repeat this reminder to the user.',
      '</system-reminder>',
    ].join('\n'),
    explicit: [
      '<system-reminder>',
      'The user explicitly asked you to remember something. Write it now: cross-workspace long-term rules with',
      'memory_write(target:"core", ...); process/project details in memory/<date>/<topic>.md. Do not just reply "ok".',
      '</system-reminder>',
    ].join('\n'),
    pressure: [
      '<system-reminder>',
      'The context has just been compacted: if something that will still hold in six months is not yet recorded, write it with memory_write now; otherwise ignore. Do not repeat this reminder to the user.',
      '</system-reminder>',
    ].join('\n'),
  }),
})

/**
 * Render the reminder text for one nudge kind.
 * @param {{kind: 'soft'|'explicit'|'pressure', language?: 'zh'|'en'}} options - kind and language.
 * @returns {string} the complete reminder text, including its `<system-reminder>` frame.
 */
export function renderNudge({ kind, language } = {}) {
  const lang = language === 'zh' ? 'zh' : 'en'
  const table = NUDGE_TEXT[lang]
  return table[kind] ?? table.soft
}

/**
 * Normalize the nudge slice of a resolved plugin config.
 * Accepts either the full config (`{ nudge: ... }`) or the nudge object itself.
 * @param {Record<string, any> | undefined} source - config to normalize.
 * @returns {typeof DEFAULT_NUDGE_CONFIG} the normalized nudge policy.
 */
export function resolveNudgeConfig(source) {
  const raw = source?.nudge ?? source ?? {}
  const int = (value, fallback, min) => {
    const number = Number(value)
    if (!Number.isFinite(number)) return fallback
    return Math.max(min, Math.trunc(number))
  }
  const ratio = Number(raw.contextPressureRatio)
  return {
    enabled: raw.enabled !== false,
    soft: raw.soft !== false,
    cooldownSteps: int(raw.cooldownSteps, DEFAULT_NUDGE_CONFIG.cooldownSteps, 0),
    maxPerTurn: int(raw.maxPerTurn, DEFAULT_NUDGE_CONFIG.maxPerTurn, 0),
    maxPerSession: int(raw.maxPerSession, DEFAULT_NUDGE_CONFIG.maxPerSession, 0),
    steerOnExplicitMiss: raw.steerOnExplicitMiss !== false,
    contextPressureRatio: Number.isFinite(ratio) ? Math.min(0.99, Math.max(0, ratio)) : 0,
  }
}

/**
 * Derive the latest context usage from a live session's event log.
 * @param {object|undefined} agent - live Agent.
 * @returns {{contextWindow: number, usedTokens: number, ratio: number}} usage summary.
 */
export function contextUsageOf(agent) {
  let contextWindow = 0
  let usedTokens = 0
  let events = []
  try {
    events = agent?.session?.snapshotEvents?.(0) ?? []
  } catch {
    events = []
  }
  for (const event of events) {
    if (event?.type === 'request/context') {
      const window = Number(event.data?.contextWindow ?? event.contextWindow)
      if (Number.isFinite(window) && window > 0) contextWindow = window
    }
    if (event?.type === 'assistant/message') {
      const usage = event.data?.usage ?? event.usage
      if (usage && typeof usage === 'object') {
        const total = Number(usage.totalTokens)
        const input = Number(usage.inputTokens)
        const output = Number(usage.outputTokens)
        if (Number.isFinite(total) && total > 0) usedTokens = total
        else usedTokens = (Number.isFinite(input) ? input : 0) + (Number.isFinite(output) ? output : 0)
      }
    }
  }
  const ratio = contextWindow > 0 ? Math.min(1, usedTokens / contextWindow) : 0
  return { contextWindow, usedTokens, ratio }
}

/** Concatenate the text blocks of one user message. */
function textOf(message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

/**
 * Build the synthetic user message a hook returns or steers into the session.
 *
 * `@deepseek-ai/dsh-llm` is not a dependency of this package, so the message is
 * constructed to the same immutable shape instead of importing its factory.
 * @param {string} text - complete reminder text (already framed).
 * @param {string} sourceKind - source kind recorded on the message.
 * @returns {object} a frozen user message with a fresh identity.
 */
export function createNudgeMessage(text, sourceKind) {
  const section = Object.freeze({ name: sourceKind, text })
  const content = Object.freeze([Object.freeze({ type: 'text', text })])
  const source = Object.freeze({ kind: sourceKind, form: 'snapshot', sections: Object.freeze([section]) })
  return Object.freeze({ id: randomUUID(), role: 'user', content, source })
}

/**
 * Tokenize one text into hashed salient keywords. The pending state keeps only
 * these hashes (never the user text), enough to tell whether a later write's
 * content still concerns the same request.
 */
const KEYWORD_STOPWORDS = new Set([
  'remember', 'keep', 'mind', 'sure', 'from', 'now', 'on', 'never', 'again', 'please', 'this', 'that',
  'always', 'actually', 'instead', 'prefer', 'the', 'and', 'for', 'you', 'with', 'into', 'make', 'should',
  '记住', '记一下', '记下来', '别忘了', '以后', '现在', '开始', '不要', '别用', '改成', '改为', '不是', '而是',
  '就按', '确定', '决定', '统一', '一下', '这个', '那个', '我的', '我们', '你的', '请', '要', '了',
])

function hashKeyword(keyword) {
  return createHash('sha256').update(keyword).digest('hex').slice(0, 16)
}

function keywordHashesOf(text) {
  const hashes = new Set()
  if (typeof text !== 'string' || text.length === 0) return hashes
  const lower = text.toLowerCase()
  for (const match of lower.matchAll(/[a-z][a-z0-9_-]+/g)) {
    const word = match[0]
    if (word.length >= 2 && !KEYWORD_STOPWORDS.has(word)) hashes.add(hashKeyword(word))
  }
  for (const match of text.matchAll(/[\u4e00-\u9fff]+/g)) {
    const chars = [...match[0]]
    if (chars.length === 1) {
      if (!KEYWORD_STOPWORDS.has(chars[0])) hashes.add(hashKeyword(chars[0]))
      continue
    }
    for (let index = 0; index < chars.length - 1; index += 1) {
      const bigram = chars[index] + chars[index + 1]
      if (!KEYWORD_STOPWORDS.has(bigram)) hashes.add(hashKeyword(bigram))
    }
  }
  if (hashes.size > 64) {
    const trimmed = new Set()
    for (const hash of hashes) {
      if (trimmed.size >= 64) break
      trimmed.add(hash)
    }
    return trimmed
  }
  return hashes
}

/** Whether a write receipt still concerns one pending signal (by hashed keywords). */
function receiptMatchesPending(pending, receipt) {
  if (pending.kind !== 'explicit') return true
  const keywords = pending.keywordHashes
  if (keywords === undefined || keywords.size === 0) return true
  const content = typeof receipt?.content === 'string' ? receipt.content.trim() : ''
  // A deletion (empty replacement) carries no wording to compare, so accept it.
  if (content.length === 0) return true
  const receiptKeywords = keywordHashesOf(content)
  if (receiptKeywords.size === 0) return true
  for (const keyword of receiptKeywords) {
    if (keywords.has(keyword)) return true
  }
  return false
}

/** One fresh per-Agent nudge state. */
function freshState() {
  return {
    pending: null,
    stepCounter: 0,
    lastSoftNudgeStep: -Infinity,
    softNudgesThisSession: 0,
    softNudgesThisTurn: 0,
    lastTurn: -1,
    handledMessageIds: new Set(),
  }
}

/**
 * Per-Agent nudge state machine.
 *
 * Not persisted: plugin reload or process restart starts clean. Pending state
 * stores only the signal kind, coordinates, and the message id (for matching a
 * write receipt), never the user message text.
 */
export class NudgeService {
  /**
   * @param {object} [options] - service options.
   * @param {Record<string, any>} [options.config] - full resolved config or nudge slice.
   * @param {'zh'|'en'} [options.language] - reminder language.
   * @param {object} [options.logger] - optional logger with `warn`.
   */
  constructor({ config, language = 'zh', logger } = {}) {
    this.config = resolveNudgeConfig(config)
    this.language = language === 'zh' ? 'zh' : 'en'
    this.logger = logger
    /** @type {WeakMap<object, ReturnType<typeof freshState>>} */
    this.states = new WeakMap()
  }

  /**
   * State for one live Agent, creating it on first use.
   * @param {object} agent - live Agent.
   * @returns {object} that Agent's nudge state.
   */
  stateFor(agent) {
    let state = this.states.get(agent)
    if (state === undefined) {
      state = freshState()
      this.states.set(agent, state)
    }
    return state
  }

  /**
   * Read the existing state without creating it.
   * @param {object} agent - live Agent.
   * @returns {object|undefined} the state, if any.
   */
  peek(agent) {
    return this.states.get(agent)
  }

  /**
   * Fold the claimed user messages of one pre-step into the state, before the
   * step decision is known. Does not inject anything.
   * @param {object} agent - live Agent.
   * @param {readonly object[]} messages - the claimed batch.
   * @param {{turn: number, step: number}} coordinates - the proposed step.
   * @returns {object} the updated state.
   */
  observeUserMessages(agent, messages, { turn, step } = {}) {
    const state = this.stateFor(agent)
    if (state.lastTurn !== turn) {
      state.lastTurn = turn
      state.softNudgesThisTurn = 0
      state.handledMessageIds = new Set()
      if (state.pending !== null && state.pending.turn !== turn) state.pending = null
    }
    state.stepCounter += 1
    if (!Array.isArray(messages)) return state

    for (const message of messages) {
      const sourceKind = message?.source?.kind
      if (!USER_SOURCE_KINDS.has(sourceKind)) continue
      const text = textOf(message)
      if (text.length === 0) continue
      const messageId = typeof message.id === 'string' ? message.id : undefined
      if (messageId !== undefined && state.handledMessageIds.has(messageId)) continue

      const explicit = sourceKind === 'user' && detectExplicitSignal(text)
      if (explicit) {
        if (messageId !== undefined) state.handledMessageIds.add(messageId)
        state.pending = {
          kind: 'explicit',
          turn,
          step,
          messageId,
          keywordHashes: keywordHashesOf(text),
          nudged: false,
          steered: false,
        }
        continue
      }

      const softCandidate = sourceKind === 'user-question-reply' || detectSoftSignal(text)
      if (!softCandidate) continue
      if (!this.config.soft) continue
      if (state.pending !== null && state.pending.kind === 'explicit') continue
      if (state.pending !== null && !state.pending.nudged) continue
      if (!this.canEmitSoft(state)) continue
      if (messageId !== undefined) state.handledMessageIds.add(messageId)
      state.pending = {
        kind: 'soft',
        turn,
        step,
        messageId,
        nudged: false,
        steered: false,
      }
    }
    return state
  }

  /**
   * Whether another soft reminder may be emitted under the current quotas.
   * @param {object} state - one Agent's state.
   * @returns {boolean} true when the soft tier allows a new reminder.
   */
  canEmitSoft(state) {
    if (!this.config.soft) return false
    if (state.softNudgesThisTurn >= this.config.maxPerTurn) return false
    if (state.softNudgesThisSession >= this.config.maxPerSession) return false
    // Reminder at pre-step S, then `cooldownSteps` further pre-steps must pass.
    if (state.stepCounter - state.lastSoftNudgeStep <= this.config.cooldownSteps) return false
    return true
  }

  /**
   * Consume the pending reminder for one step, marking it nudged and charging
   * the soft quota. Returns null when there is nothing to inject.
   * @param {object} agent - live Agent.
   * @returns {{kind: 'soft'|'explicit', text: string, sourceKind: string}|null} reminder to inject.
   */
  claimPending(agent) {
    const state = this.states.get(agent)
    const pending = state?.pending
    if (state === undefined || pending === null || pending === undefined || pending.nudged) return null
    pending.nudged = true
    if (pending.kind === 'soft') {
      state.lastSoftNudgeStep = state.stepCounter
      state.softNudgesThisTurn += 1
      state.softNudgesThisSession += 1
    }
    return {
      kind: pending.kind,
      text: renderNudge({ kind: pending.kind, language: this.language }),
      sourceKind: NUDGE_SOURCES.checkpoint,
    }
  }

  /**
   * Turn-stopping fallback. A still-unresolved explicit request is steered
   * into the session at most once; a soft pending is simply dropped.
   * @param {object} agent - live Agent.
   * @param {number} turn - the turn about to close.
   * @param {{steer?: (message: object) => void}} [options] - steering sink.
   * @returns {'steered'|'cleared'|null} what happened to the pending state.
   */
  onTurnStopping(agent, turn, { steer } = {}) {
    const state = this.states.get(agent)
    if (state === undefined) return null
    const pending = state.pending
    if (pending === null || pending === undefined) return null
    if (pending.turn !== turn) {
      state.pending = null
      return 'cleared'
    }
    if (
      pending.kind === 'explicit'
      && pending.nudged
      && !pending.steered
      && this.config.steerOnExplicitMiss
    ) {
      const message = createNudgeMessage(
        renderNudge({ kind: 'explicit', language: this.language }),
        NUDGE_SOURCES.checkpoint,
      )
      pending.steered = true
      state.pending = null
      try {
        if (typeof steer === 'function') steer(message)
      } catch (error) {
        this.logger?.warn?.(`[long-term-memory] nudge steer failed: ${error instanceof Error ? error.message : String(error)}`)
      }
      return 'steered'
    }
    state.pending = null
    return 'cleared'
  }

  /**
   * Report a successful memory write/edit. Only a receipt matching the pending
   * request's turn (and message id / content keywords, when provided and
   * comparable) clears the pending, so a stale or unrelated write cannot
   * silence an explicit request.
   * @param {object} agent - live Agent that executed the write.
   * @param {{tool?: string, callId?: string, turn?: number, messageId?: string, content?: string, path?: string, action?: string}} [receipt] - write receipt.
   * @returns {boolean} true when a pending reminder was cleared.
   */
  markResolved(agent, receipt = {}) {
    const state = this.states.get(agent)
    if (state === undefined) return false
    const pending = state.pending
    if (pending === null || pending === undefined) return false
    const turn = receipt?.turn ?? state.lastTurn
    if (pending.turn !== state.lastTurn) return false
    if (Number.isFinite(turn) && pending.turn !== turn) return false
    if (
      typeof receipt?.messageId === 'string'
      && typeof pending.messageId === 'string'
      && receipt.messageId !== pending.messageId
    ) return false
    if (!receiptMatchesPending(pending, receipt)) return false
    state.pending = null
    return true
  }
}

/**
 * Create the per-plugin nudge service.
 * @param {{config?: Record<string, any>, language?: 'zh'|'en', logger?: object}} [options] - service options.
 * @returns {NudgeService} the service.
 */
export function createNudgeService(options = {}) {
  return new NudgeService(options)
}

/** Minimal persisted-state validator accepted by the projection registry. */
const nudgeProjectionStateSchema = {
  parse(value) {
    if (value === null || typeof value !== 'object' || typeof value.pendingPressureCheck !== 'boolean') {
      throw new TypeError('longTermMemoryNudge projection state requires a boolean pendingPressureCheck')
    }
    return { pendingPressureCheck: value.pendingPressureCheck }
  },
}

/** Host-only projection definition: compaction marker, cleared by our reminder. */
export const nudgeProjectionDefinition = Object.freeze({
  key: NUDGE_PROJECTION_KEY,
  stateVersion: 1,
  stateSchema: nudgeProjectionStateSchema,
  init: () => ({ pendingPressureCheck: false }),
  apply: (state, event) => {
    if (event?.type === 'compaction/start') {
      return state.pendingPressureCheck ? state : { pendingPressureCheck: true }
    }
    if (
      event?.type === 'user/message'
      && event?.data?.source?.kind === NUDGE_SOURCES.pressure
      && state.pendingPressureCheck
    ) {
      return { pendingPressureCheck: false }
    }
    return state
  },
})

/**
 * Wire the nudge service into one Cordis plugin context.
 *
 * Registers a prepended `agent/pre-step` waterfall listener, a serial
 * `agent/turn-stopping` listener, and (when available) the `longTermMemoryNudge`
 * session projection. Missing projection support degrades to no post-compaction
 * reminder without affecting explicit or soft nudges.
 * @param {object} ctx - plugin context carrying `tools` and optional `sessionProjections`.
 * @param {object} options - wiring options.
 * @param {NudgeService} options.nudge - the shared service instance.
 * @param {(agent: object) => boolean|Promise<boolean>} [options.enabledForAgent] - per-Agent feature gate.
 * @param {Record<string, any>} [options.config] - full resolved config or nudge slice.
 * @param {'zh'|'en'} [options.language] - reminder language.
 * @param {object} [options.logger] - optional logger.
 * @returns {Promise<object|null>} resolves to the projection handle, or null when unavailable.
 */
export function installNudge(ctx, {
  nudge,
  enabledForAgent = () => true,
  config,
  language,
  logger,
} = {}) {
  if (!(nudge instanceof NudgeService)) {
    throw new TypeError('installNudge requires a NudgeService instance')
  }
  const policy = resolveNudgeConfig(config ?? nudge.config)
  // Keep the service policy in sync with the config passed to the wiring.
  nudge.config = policy
  if (language === 'zh' || language === 'en') nudge.language = language
  if (!policy.enabled) return Promise.resolve(null)

  const projectionReady = (async () => {
    let registry
    try {
      registry = typeof ctx.get === 'function' ? ctx.get('sessionProjections') : ctx.sessionProjections
    } catch {
      registry = undefined
    }
    if (registry === undefined || registry === null || typeof registry.register !== 'function') return null
    try {
      return await registry.register(nudgeProjectionDefinition)
    } catch (error) {
      logger?.warn?.(`[long-term-memory] nudge projection unavailable: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  })()

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => {
      void Promise.resolve(projectionReady)
        .then(handle => handle?.dispose?.())
        .catch(() => {})
    }, 'long-term-memory.nudge-projection')
  }

  const contextPressureTurns = new WeakMap()
  const contextPressureFor = (agent, turn) => {
    if (!(policy.contextPressureRatio > 0)) return false
    const usage = contextUsageOf(agent)
    if (usage.ratio < policy.contextPressureRatio) {
      contextPressureTurns.delete(agent)
      return false
    }
    const key = Number.isFinite(turn) ? turn : 0
    if (contextPressureTurns.get(agent) === key) return false
    contextPressureTurns.set(agent, key)
    return true
  }

  const activeFor = async (agent) => {
    if (!policy.enabled || agent === undefined || agent === null) return false
    let enabled = false
    try {
      enabled = (await enabledForAgent(agent)) === true
    } catch {
      enabled = false
    }
    if (!enabled) return false
    try {
      return ctx.tools?.get?.('memory_write', agent) !== undefined
    } catch {
      return false
    }
  }

  const preStep = async (payload, next) => {
    if (!policy.enabled) return next()
    const { agent, messages, turn, step, signal } = payload ?? {}
    if (!(await activeFor(agent))) return next()

    nudge.observeUserMessages(agent, messages, { turn, step })
    const handle = await projectionReady
    const decision = await next()
    if (decision === null || decision === undefined || decision.kind !== 'enter') return decision
    if (signal?.aborted === true) return decision

    const state = nudge.peek(agent)
    if (state === undefined) return decision

    const additions = []
    if (state.pending !== null && state.pending !== undefined) {
      if (!state.pending.nudged) {
        const claimed = nudge.claimPending(agent)
        if (claimed !== null) {
          additions.push(createNudgeMessage(claimed.text, claimed.sourceKind))
        }
      }
    } else if (handle !== null) {
      let pressure = false
      try {
        pressure = handle.stateOf(agent.session)?.pendingPressureCheck === true
      } catch {
        pressure = false
      }
      if (pressure) {
        additions.push(createNudgeMessage(
          renderNudge({ kind: 'pressure', language: nudge.language }),
          NUDGE_SOURCES.pressure,
        ))
      }
    }

    if (additions.length === 0 && contextPressureFor(agent, turn)) {
      additions.push(createNudgeMessage(renderNudge({ kind: 'pressure', language: nudge.language }), NUDGE_SOURCES.pressure))
    }
    if (additions.length === 0) return decision
    const existing = Array.isArray(decision.messages) ? decision.messages : []
    return { ...decision, messages: [...existing, ...additions] }
  }

  ctx.on('agent/pre-step', preStep, { prepend: true })

  ctx.on('agent/turn-stopping', async ({ agent, turn } = {}) => {
    if (!policy.enabled) return
    if (!(await activeFor(agent))) return
    nudge.onTurnStopping(agent, turn, {
      steer: message => {
        agent.steer(message)
      },
    })
  })

  return projectionReady
}
