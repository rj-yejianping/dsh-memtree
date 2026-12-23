/**
 * Auto Dream core review: pick stale/duplicate/over-budget core entries,
 * ask the model once for KEEP / REFINE / DEMOTE / RETIRE decisions, validate
 * the reply deterministically, and hand the accepted decisions to
 * `CoreMemoryService.applyReviewDecisions`.
 *
 * The prompt only carries candidate metadata and text: no conversation
 * excerpts, no daily notes and no evidence fields. Everything that decides
 * whether a change is allowed lives in pure functions so it can be tested
 * without Cordis, a store or a network call.
 *
 * @module dsh-memtree/core-review
 */

import { clockMinutes, epochMs } from './time.js'
import {
  coreSimilarity,
  detectTransient,
  detectWorkspaceSpecific,
  measureCore,
  normalizeCoreText,
  scanUnsafe,
  snapshotHashFor,
} from './core-memory.js'

const DAY_MS = 24 * 60 * 60 * 1000
const ALLOWED_ACTIONS = new Set(['KEEP', 'REFINE', 'DEMOTE', 'RETIRE'])
const VALID_KINDS = new Set(['preference', 'red_line', 'convention', 'stable_fact'])
const INTEGRITY_SIMILARITY = 0.75
const IN_FLIGHT_ROOTS = new Set()

const DEFAULT_REVIEW = Object.freeze({
  enabled: true,
  reviewEveryDays: 7,
  minAgeDays: 90,
  revisitAfterDays: 90,
  integrityMinAgeDays: 14,
  maxCandidatesPerRun: 8,
  maxChangesPerRun: 3,
  pressureMaxChangesPerRun: 8,
  protectKinds: Object.freeze(['red_line']),
})

const DEFAULT_WRITE_CORE = Object.freeze({
  maxEntryBytes: 280,
  duplicateSimilarity: 0.85,
  conflictSimilarity: 0.60,
})

function finiteNumber(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function toDate(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : undefined
  const ms = epochMs(value)
  return ms > 0 ? new Date(ms) : undefined
}

function toMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : 0
  return epochMs(value)
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error ?? '')
}

function errorCode(error) {
  if (error && typeof error === 'object') {
    if (typeof error.reasonCode === 'string' && error.reasonCode.length > 0) return error.reasonCode
    if (typeof error.code === 'string' && error.code.length > 0) return error.code
    if (typeof error.name === 'string' && error.name === 'AbortError') return 'aborted'
  }
  return 'model_call_failed'
}

/** Resolve the `autoDream.coreReview` block from a full or nested config. */
function reviewSettings(config) {
  let raw = {}
  if (isPlainObject(config?.autoDream?.coreReview)) raw = config.autoDream.coreReview
  else if (isPlainObject(config?.coreReview)) raw = config.coreReview
  else if (isPlainObject(config) && ('maxCandidatesPerRun' in config || 'reviewEveryDays' in config || 'minAgeDays' in config)) raw = config

  const maxCandidatesPerRun = clampInt(raw.maxCandidatesPerRun, DEFAULT_REVIEW.maxCandidatesPerRun, 1, 16)
  const maxChangesPerRun = clampInt(raw.maxChangesPerRun, DEFAULT_REVIEW.maxChangesPerRun, 0, maxCandidatesPerRun)
  const pressureMaxChangesPerRun = clampInt(
    raw.pressureMaxChangesPerRun,
    DEFAULT_REVIEW.pressureMaxChangesPerRun,
    maxChangesPerRun,
    maxCandidatesPerRun,
  )
  let protectKinds
  if (Array.isArray(raw.protectKinds)) {
    protectKinds = [...new Set(raw.protectKinds.filter((kind) => VALID_KINDS.has(kind)))]
  } else {
    protectKinds = [...DEFAULT_REVIEW.protectKinds]
  }
  return {
    enabled: raw.enabled !== false,
    reviewEveryDays: Math.max(0, finiteNumber(raw.reviewEveryDays, DEFAULT_REVIEW.reviewEveryDays)),
    minAgeDays: Math.max(0, finiteNumber(raw.minAgeDays, DEFAULT_REVIEW.minAgeDays)),
    revisitAfterDays: Math.max(0, finiteNumber(raw.revisitAfterDays, DEFAULT_REVIEW.revisitAfterDays)),
    integrityMinAgeDays: Math.max(0, finiteNumber(raw.integrityMinAgeDays, DEFAULT_REVIEW.integrityMinAgeDays)),
    maxCandidatesPerRun,
    maxChangesPerRun,
    pressureMaxChangesPerRun,
    protectKinds,
    protectKindSet: new Set(protectKinds),
  }
}

/** Resolve the `write.core` block used for similarity thresholds and entry size. */
function coreWriteSettings(config) {
  let raw = {}
  if (isPlainObject(config?.write?.core)) raw = config.write.core
  else if (isPlainObject(config?.writeCore)) raw = config.writeCore
  else if (isPlainObject(config) && ('maxEntryBytes' in config || 'duplicateSimilarity' in config)) raw = config
  const maxEntryBytes = clampInt(raw.maxEntryBytes, DEFAULT_WRITE_CORE.maxEntryBytes, 64, 512)
  const duplicateSimilarity = finiteNumber(raw.duplicateSimilarity, DEFAULT_WRITE_CORE.duplicateSimilarity)
  const conflictSimilarity = finiteNumber(raw.conflictSimilarity, DEFAULT_WRITE_CORE.conflictSimilarity)
  return { maxEntryBytes, duplicateSimilarity, conflictSimilarity }
}

function dailyClock(config) {
  const raw = config?.autoDream?.dailyAt ?? config?.dailyAt
  if (typeof raw !== 'string') return undefined
  const clock = clockMinutes(raw)
  return clock === undefined ? undefined : clock
}

function timeOfDayMs(date, clock) {
  const value = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    Math.floor(clock / 60),
    clock % 60,
    0,
    0,
  )
  return value.getTime()
}

/**
 * Most recent local `HH:MM` instant at or before `now`.
 *
 * @param {Date|number|string} now - current time.
 * @param {string} dailyAt - local `HH:MM` clock; empty or malformed disables it.
 * @returns {number|undefined} epoch ms of the window start, or undefined.
 */
export function pressureWindowStart(now, dailyAt) {
  const date = toDate(now)
  const clock = clockMinutes(dailyAt)
  if (date === undefined || clock === undefined) return undefined
  let start = timeOfDayMs(date, clock)
  if (start > date.getTime()) {
    const previous = new Date(start)
    previous.setDate(previous.getDate() - 1)
    start = previous.getTime()
  }
  return start
}

/**
 * First local `HH:MM` instant at or after `since`.
 *
 * A pressure marker written at 09:12 waits for the next 04:00; one written
 * before 04:00 (or exactly on it) is handled by that same night's window.
 *
 * @param {Date|number|string} since - when the pressure marker was recorded.
 * @param {string} dailyAt - local `HH:MM` clock.
 * @returns {number|undefined} epoch ms of the next window, or undefined.
 */
export function nextPressureWindow(since, dailyAt) {
  const sinceMs = toMs(since)
  const clock = clockMinutes(dailyAt)
  if (sinceMs <= 0 || clock === undefined) return undefined
  const base = new Date(sinceMs)
  let window = timeOfDayMs(base, clock)
  if (window < sinceMs) {
    const next = new Date(window)
    next.setDate(next.getDate() + 1)
    window = next.getTime()
  }
  return window
}

/**
 * Whether a pressure marker is due: its first nightly window has arrived.
 *
 * A marker without a usable timestamp is treated as due immediately rather
 * than dropped.
 *
 * @param {Date|number|string} now - current time.
 * @param {string} dailyAt - local `HH:MM` clock; empty disables background runs.
 * @param {Date|number|string} since - `pressure.since`.
 * @returns {boolean} true when the window has opened.
 */
export function pressureDue(now, dailyAt, since) {
  const date = toDate(now)
  if (date === undefined) return false
  if (clockMinutes(dailyAt) === undefined) return false
  if (toMs(since) <= 0) return true
  const window = nextPressureWindow(since, dailyAt)
  if (window === undefined) return false
  return date.getTime() >= window
}

/**
 * Full background-pressure decision for one tick.
 *
 * A run that already tried this marker in the current window (successfully,
 * blocked or failed) is not retried until the next nightly window, so a
 * persistent pressure marker cannot call the model every minute.
 *
 * @param {{now: Date|number|string, dailyAt: string, pressure?: object|null, state?: object}} input - scheduling inputs.
 * @returns {boolean} true when a background pressure review should run now.
 */
export function pressureReviewDue({ now, dailyAt, pressure, state } = {}) {
  const marker = pressure ?? state?.pressure
  if (!isPlainObject(marker)) return false
  if (!pressureDue(now, dailyAt, marker.since)) return false
  const windowStart = pressureWindowStart(now, dailyAt)
  if (windowStart === undefined) return false
  const lastAttempt = toMs(state?.lastAttemptAt)
  const lastPressureRun = toMs(state?.lastPressureRunAt)
  if (Math.max(lastAttempt, lastPressureRun) >= windowStart) return false
  return true
}

function measureEntries(entries, config) {
  try {
    const result = measureCore(entries, config)
    return isPlainObject(result) ? result : {}
  } catch {
    return {}
  }
}

function measureOver(measure) {
  if (!isPlainObject(measure)) return false
  if (measure.over === true || measure.overBudget === true) return true
  if (measure.reasonCode === 'total_budget_exceeded') return true
  const bytes = finiteNumber(measure.bytes ?? measure.totalBytes ?? measure.used, 0)
  const limit = finiteNumber(measure.limit ?? measure.totalLimit ?? measure.maxBytes, 0)
  return limit > 0 && bytes > limit
}

function entryText(entry) {
  return typeof entry?.text === 'string' ? entry.text : String(entry?.text ?? '')
}

function entryLastTouched(entry) {
  return Math.max(toMs(entry?.lastReviewedAt), toMs(entry?.updatedAt))
}

function isEligibleForReview(entry, settings) {
  if (!entry || typeof entry !== 'object') return false
  if (entry.status !== 'active') return false
  if (entry.protected === true || entry.legacy === true) return false
  if (settings.protectKindSet.has(entry.kind)) return false
  return true
}

/**
 * Select the entries Auto Dream should look at this run, as a pure function.
 *
 * Only active, unprotected entries are considered. Pressure candidates ignore
 * age limits; integrity candidates need to be `integrityMinAgeDays` old; age
 * candidates need both `minAgeDays` and `revisitAfterDays` since the last
 * review/update. Age only decides whether an entry is worth a look — the model
 * decides whether it is still true.
 *
 * @param {Array<object>} entries - all core entries.
 * @param {object} state - persisted review state (uses `pressure`).
 * @param {object} config - full or review-only config.
 * @param {Date|number|string} now - current time.
 * @returns {Array<{id: string, kind: string, text: string, createdAt: string|null, updatedAt: string|null, lastReviewedAt: string|null, reasons: string[]}>} ordered candidates.
 */
export function selectCoreReviewCandidates(entries = [], state = {}, config = {}, now = new Date(), citations = {}) {
  const settings = reviewSettings(config)
  const nowTime = toMs(now) || Date.now()
  const list = Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry === 'object') : []
  const active = list.filter((entry) => entry.status === 'active')
  const eligible = active.filter((entry) => isEligibleForReview(entry, settings))
  const pressure = isPlainObject(state?.pressure) && state.pressure.scope === 'total' ? state.pressure : null

  const byId = new Map()
  const addReason = (entry, priority, reason) => {
    let candidate = byId.get(entry.id)
    if (!candidate) {
      candidate = {
        id: entry.id,
        kind: entry.kind,
        text: entryText(entry),
        createdAt: entry.createdAt ?? null,
        updatedAt: entry.updatedAt ?? null,
        lastReviewedAt: entry.lastReviewedAt ?? null,
        reasons: [],
        _priority: 0,
        _lastTouched: entryLastTouched(entry),
        _citations: finiteNumber(citations?.[entry.id], 0),
        _snapshotHash: typeof entry.snapshotHash === 'string' && entry.snapshotHash.length > 0 ? entry.snapshotHash : undefined,
      }
      byId.set(entry.id, candidate)
    }
    if (!candidate.reasons.includes(reason)) candidate.reasons.push(reason)
    candidate._priority = Math.max(candidate._priority, priority)
  }

  if (pressure) {
    for (const entry of eligible) addReason(entry, 3, 'pressure:total')
  }

  const { maxEntryBytes } = coreWriteSettings(config)
  for (const entry of eligible) {
    const created = toMs(entry.createdAt)
    if (created > 0 && nowTime - created < settings.integrityMinAgeDays * DAY_MS) continue
    const reasons = []
    let bestDuplicate = null
    for (const other of active) {
      if (other.id === entry.id || other.kind !== entry.kind) continue
      const similarity = finiteNumber(coreSimilarity(entryText(entry), entryText(other)), 0)
      if (similarity < INTEGRITY_SIMILARITY) continue
      if (bestDuplicate === null || similarity > bestDuplicate.similarity || (similarity === bestDuplicate.similarity && String(other.id) < String(bestDuplicate.id))) {
        bestDuplicate = { id: other.id, similarity }
      }
    }
    if (bestDuplicate !== null) reasons.push(`duplicate:${bestDuplicate.id}`)
    if (Buffer.byteLength(entryText(entry), 'utf8') > maxEntryBytes) reasons.push('over-length')
    for (const reason of reasons) addReason(entry, 2, reason)
  }

  for (const entry of eligible) {
    const created = toMs(entry.createdAt)
    const ageOk = created <= 0 || nowTime - created >= settings.minAgeDays * DAY_MS
    if (!ageOk) continue
    const touched = entryLastTouched(entry)
    const revisitOk = touched <= 0 || nowTime - touched >= settings.revisitAfterDays * DAY_MS
    if (revisitOk) addReason(entry, 1, 'age')
  }

  return [...byId.values()]
    .sort((a, b) => {
      if (b._priority !== a._priority) return b._priority - a._priority
      if (a._lastTouched !== b._lastTouched) return a._lastTouched - b._lastTouched
      if (a._citations !== b._citations) return a._citations - b._citations
      return String(a.id).localeCompare(String(b.id))
    })
    .slice(0, settings.maxCandidatesPerRun)
    .map(({ _priority, _lastTouched, _citations, _snapshotHash, ...candidate }) => {
      if (typeof _snapshotHash === 'string') {
        Object.defineProperty(candidate, 'snapshotHash', { value: _snapshotHash, enumerable: false })
      }
      return candidate
    })
}

function publicCandidate(candidate) {
  return {
    id: candidate.id,
    kind: candidate.kind,
    text: candidate.text,
    createdAt: candidate.createdAt ?? null,
    updatedAt: candidate.updatedAt ?? null,
    lastReviewedAt: candidate.lastReviewedAt ?? null,
    reasons: Array.isArray(candidate.reasons) ? [...candidate.reasons] : [],
  }
}

/**
 * Build the single batched model request for all candidates.
 *
 * @param {{candidates?: Array<object>, language?: string}} input - candidates and prompt language.
 * @returns {{system: string, prompt: string}} request parts for `llm.json({system, prompt, signal})`.
 */
export function buildCoreReviewPrompt({ candidates = [], language = 'zh' } = {}) {
  const zh = String(language ?? 'zh').toLowerCase().startsWith('zh')
  const list = (Array.isArray(candidates) ? candidates : []).map(publicCandidate)
  const system = zh
    ? [
      '你是长期记忆 core 的复审器，不是记忆写入器。',
      '你只能对给出的候选条目逐条选择一个动作：KEEP、REFINE、DEMOTE 或 RETIRE，不得新增条目、不得把每日笔记或对话中的内容提升为 core。',
      '目标是让 core 保持跨工作区、长期有效、不重复、不超预算。',
      '不确定时选择 KEEP。',
      'REFINE 只能压缩或改写已有内容，不能改变含义，不能新增数字、日期、URL、反引号代码标识或事实；只能使用候选原文中出现过的信息。',
      'DEMOTE 用于内容仍可能有参考价值但不再适合 core 的条目；RETIRE 用于重复、错误、无意义或已被替代的条目。',
      '只输出一个严格 JSON 对象，格式为 {"decisions":[{"id":"P-001","action":"KEEP","reason":"..."}]}；不要输出解释、代码块或多余字段。',
      '每个候选 id 最多出现一次；REFINE 额外带 "text" 字段。',
    ].join('\n')
    : [
      'You are a reviewer of the long-term core memory, not a memory writer.',
      'For each candidate entry choose exactly one action: KEEP, REFINE, DEMOTE or RETIRE. Never add entries and never promote daily notes or conversation content into core.',
      'Keep core cross-workspace, long-lived, non-duplicated and within budget.',
      'When unsure, choose KEEP.',
      'REFINE may only compress or rephrase existing content: it must not change meaning or introduce numbers, dates, URLs, backtick identifiers or facts that are not in the original text.',
      'DEMOTE is for entries with some remaining reference value that no longer belong in core; RETIRE is for duplicates, wrong, meaningless or superseded entries.',
      'Reply with one strict JSON object only: {"decisions":[{"id":"P-001","action":"KEEP","reason":"..."}]}. No prose, no code fence, no extra fields.',
      'Each candidate id appears at most once; REFINE adds a "text" field.',
    ].join('\n')
  const payload = { candidates: list }
  const prompt = zh
    ? `请逐条复审以下 core 候选条目，并为每条给出动作。\n候选（JSON）：\n${JSON.stringify(payload, null, 2)}\n\n只输出 JSON：{"decisions":[{"id":"<候选 id>","action":"KEEP|REFINE|DEMOTE|RETIRE","text":"<仅 REFINE>","reason":"<简短理由>"}]}`
    : `Review each core candidate below and decide one action per entry.\nCandidates (JSON):\n${JSON.stringify(payload, null, 2)}\n\nReply with JSON only: {"decisions":[{"id":"<candidate id>","action":"KEEP|REFINE|DEMOTE|RETIRE","text":"<REFINE only>","reason":"<short reason>"}]}`
  return { system, prompt }
}

function normalizeText(result, raw) {
  if (typeof result === 'string') return result
  if (isPlainObject(result) && typeof result.text === 'string') return result.text
  return String(raw ?? '').trim().replace(/\s+/g, ' ')
}

function isUnsafe(result) {
  if (Array.isArray(result)) return result.length > 0
  if (isPlainObject(result)) {
    if (typeof result.unsafe === 'boolean') return result.unsafe
    if (Array.isArray(result.reasons)) return result.reasons.length > 0
    if (typeof result.safe === 'boolean') return !result.safe
  }
  return Boolean(result)
}

function atomicIssue(text) {
  if (typeof text !== 'string' || text.length === 0) return 'empty'
  if (/[\r\n\t]/.test(text)) return 'not_atomic'
  if (/^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\|)/.test(text)) return 'not_atomic'
  if (text.includes('```') || text.includes('<!--') || text.includes('-->')) return 'not_atomic'
  return ''
}

function extractFactTokens(text) {
  const tokens = []
  const add = (value) => {
    const token = String(value).trim()
    if (token.length > 0) tokens.push(token)
  }
  const source = String(text ?? '')
  for (const match of source.matchAll(/https?:\/\/[^\s`]+/gi)) add(match[0])
  for (const match of source.matchAll(/`([^`]+)`/g)) add(match[1])
  for (const match of source.matchAll(/\b\d{4}[-/年]\d{1,2}[-/月]\d{1,2}日?/g)) add(match[0])
  for (const match of source.matchAll(/\b\d{1,2}:\d{2}\b/g)) add(match[0])
  for (const match of source.matchAll(/\d+(?:\.\d+)?/g)) add(match[0])
  return tokens
}

function addsFacts(newText, oldText) {
  const old = String(oldText ?? '')
  for (const token of extractFactTokens(newText)) {
    if (!old.includes(token)) return token
  }
  return ''
}

function candidateHash(candidate) {
  if (typeof candidate?.snapshotHash === 'string' && candidate.snapshotHash.length > 0) return candidate.snapshotHash
  try {
    return snapshotHashFor({
      id: candidate.id,
      kind: candidate.kind,
      text: candidate.text,
      updatedAt: candidate.updatedAt ?? null,
    })
  } catch {
    return undefined
  }
}

function decisionFor(candidate, action, extra = {}) {
  const decision = {
    id: candidate.id,
    action,
    reason: typeof extra.reason === 'string' ? extra.reason.trim() : '',
    expectedText: candidate.text,
    snapshotHash: candidateHash(candidate),
  }
  if (typeof extra.text === 'string') decision.text = extra.text
  return decision
}

/**
 * Validate a model reply against the candidate list.
 *
 * Unknown ids are ignored; missing/invalid decisions default to KEEP; a
 * REFINE must survive atomicity, length, safety, workspace/transient gates,
 * same-kind similarity and the final budget. The core service re-checks the
 * same gates under its lock when applying.
 *
 * @param {unknown} reply - parsed model reply.
 * @param {Array<object>} candidates - candidates from `selectCoreReviewCandidates`.
 * @param {Array<object>} coreEntries - entries at snapshot time.
 * @param {{config?: object, mode?: string}|object} options - config and mode ('periodic'|'pressure'); a bare config is accepted too.
 * @returns {{decisions: Array<object>, skipped: Array<{id: string, kind: string, detail: string}>}} accepted decisions and skip notes.
 */
export function validateReviewReply(reply, candidates = [], coreEntries = [], options = {}) {
  const candidateList = (Array.isArray(candidates) ? candidates : []).filter((item) => item && typeof item === 'object')
  const hasOptionsShape = isPlainObject(options) && ('config' in options || 'mode' in options)
  const config = hasOptionsShape ? options.config ?? {} : options ?? {}
  const mode = hasOptionsShape && options.mode === 'pressure' ? 'pressure' : 'periodic'
  const settings = reviewSettings(config)
  const write = coreWriteSettings(config)
  const skipped = []

  let parsed = reply
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      parsed = undefined
    }
  }
  let rawDecisions = []
  if (!isPlainObject(parsed) || !Array.isArray(parsed.decisions)) {
    skipped.push({ id: '', kind: 'invalid_reply', detail: 'reply is not an object with a decisions array' })
  } else {
    rawDecisions = parsed.decisions
  }

  const candidateIds = new Set(candidateList.map((candidate) => String(candidate.id)))
  const byId = new Map()
  for (const raw of rawDecisions) {
    if (!isPlainObject(raw)) {
      skipped.push({ id: '', kind: 'invalid_decision', detail: 'decision is not an object' })
      continue
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const action = typeof raw.action === 'string' ? raw.action.trim().toUpperCase() : ''
    if (id.length === 0 || !candidateIds.has(id)) {
      skipped.push({ id, kind: 'unknown_id', detail: `ignored id=${truncateForDetail(raw.id)}` })
      continue
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      skipped.push({ id, kind: 'invalid_action', detail: `ignored action=${truncateForDetail(raw.action)}` })
      continue
    }
    if (byId.has(id)) {
      skipped.push({ id, kind: 'duplicate_decision', detail: 'only the first valid decision is used' })
      continue
    }
    byId.set(id, { ...raw, id, action })
  }

  const draft = (Array.isArray(coreEntries) && coreEntries.length > 0
    ? coreEntries
    : candidateList.map((candidate) => ({ ...candidate, status: 'active', protected: false }))
  ).filter((entry) => entry && typeof entry === 'object').map((entry) => ({ ...entry }))

  const draftById = new Map(draft.map((entry) => [entry.id, entry]))
  const maxChanges = mode === 'pressure' ? settings.pressureMaxChangesPerRun : settings.maxChangesPerRun
  let changes = 0
  const decisions = []

  for (const candidate of candidateList) {
    const raw = byId.get(candidate.id)
    if (!raw) {
      decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
      continue
    }
    const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
    if (raw.action === 'KEEP') {
      decisions.push(decisionFor(candidate, 'KEEP', { reason }))
      continue
    }
    if (changes >= maxChanges) {
      skipped.push({ id: candidate.id, kind: 'max_changes', detail: `change limit ${maxChanges} reached` })
      decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
      continue
    }

    if (raw.action === 'REFINE') {
      const rawText = typeof raw.text === 'string' ? raw.text : ''
      if (rawText.includes('\n') || rawText.includes('\r')) {
        skipped.push({ id: candidate.id, kind: 'not_atomic', detail: 'REFINE text must be a single line' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      const text = normalizeText(normalizeCoreText(rawText), rawText).trim()
      if (text.length === 0) {
        skipped.push({ id: candidate.id, kind: 'empty_text', detail: 'REFINE text is empty' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (text === candidate.text) {
        decisions.push(decisionFor(candidate, 'KEEP', { reason }))
        continue
      }
      const issue = atomicIssue(text)
      if (issue.length > 0) {
        skipped.push({ id: candidate.id, kind: 'not_atomic', detail: issue })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      const oldBytes = Buffer.byteLength(candidate.text ?? '', 'utf8')
      const newBytes = Buffer.byteLength(text, 'utf8')
      if (newBytes > write.maxEntryBytes) {
        skipped.push({ id: candidate.id, kind: 'entry_too_long', detail: `${newBytes} > ${write.maxEntryBytes} bytes` })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (newBytes > oldBytes * 1.1) {
        skipped.push({ id: candidate.id, kind: 'refine_too_long', detail: `${newBytes} > 1.1 * ${oldBytes} bytes` })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (detectWorkspaceSpecific(text, { cwd: '', workspaceId: '', workspaceName: '' })) {
        skipped.push({ id: candidate.id, kind: 'workspace_specific', detail: 'REFINE text is workspace specific' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (detectTransient(text)) {
        skipped.push({ id: candidate.id, kind: 'transient_content', detail: 'REFINE text is transient' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (isUnsafe(scanUnsafe(text))) {
        skipped.push({ id: candidate.id, kind: 'unsafe_content', detail: 'REFINE text failed the safety scan' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      const added = addsFacts(text, candidate.text)
      if (added.length > 0) {
        skipped.push({ id: candidate.id, kind: 'added_fact', detail: `new token not in original text: ${added}` })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      let duplicate = null
      for (const other of draft) {
        if (!other || other.id === candidate.id || other.status !== 'active' || other.kind !== candidate.kind) continue
        const similarity = finiteNumber(coreSimilarity(text, entryText(other)), 0)
        if (duplicate === null || similarity > duplicate.similarity) duplicate = { id: other.id, similarity }
      }
      if (duplicate !== null && duplicate.similarity >= write.duplicateSimilarity) {
        skipped.push({ id: candidate.id, kind: 'duplicate_entry', detail: `duplicates ${duplicate.id} (${duplicate.similarity.toFixed(2)})` })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      if (duplicate !== null && duplicate.similarity >= write.conflictSimilarity) {
        skipped.push({ id: candidate.id, kind: 'possible_conflict', detail: `similar to ${duplicate.id} (${duplicate.similarity.toFixed(2)})` })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      const target = draftById.get(candidate.id)
      const previous = target?.text
      if (target) target.text = text
      if (measureOver(measureEntries(draft, config))) {
        if (target) target.text = previous
        skipped.push({ id: candidate.id, kind: 'over_budget', detail: 'REFINE would exceed the core budget' })
        decisions.push(decisionFor(candidate, 'KEEP', { reason: '' }))
        continue
      }
      changes += 1
      decisions.push(decisionFor(candidate, 'REFINE', { reason, text }))
      continue
    }

    const target = draftById.get(candidate.id)
    if (target) target.status = raw.action === 'DEMOTE' ? 'archived' : 'retired'
    changes += 1
    decisions.push(decisionFor(candidate, raw.action, { reason }))
  }

  return { decisions, skipped }
}

function truncateForDetail(value) {
  const text = typeof value === 'string' ? value : String(value ?? '')
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

function runIdFor(now) {
  return `cr-${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
}

function activeProtectedOnly(entries, settings) {
  const active = entries.filter((entry) => entry && entry.status === 'active')
  if (active.length === 0) return false
  return active.every((entry) => entry.protected === true || settings.protectKindSet.has(entry.kind))
}

function formatSummary({
  language,
  mode,
  dryRun,
  candidates,
  changed,
  kept,
  skipped,
  blocked,
  error,
}) {
  const zh = String(language ?? 'zh').toLowerCase().startsWith('zh')
  const parts = []
  if (zh) {
    const label = mode === 'pressure' ? '核心复审（压力模式）' : '核心复审'
    parts.push(`${label}${dryRun ? '（预演，未写入）' : ''}：候选 ${candidates} 条，变更 ${changed} 条，保留 ${kept} 条，跳过 ${skipped} 条。`)
    if (blocked === 'protected_only') parts.push('候选全部受保护或受保护类型，未调用模型；压力标记保留。')
    else if (blocked === 'no_candidates') parts.push('没有可复审候选，未调用模型；压力标记保留。')
    if (error) parts.push(`模型调用/应用失败：${error}`)
  } else {
    const label = mode === 'pressure' ? 'Core review (pressure)' : 'Core review'
    parts.push(`${label}${dryRun ? ' (dry run)' : ''}: ${candidates} candidate(s), ${changed} changed, ${kept} kept, ${skipped} skipped.`)
    if (blocked === 'protected_only') parts.push('All candidates are protected; the model was not called and the pressure marker is kept.')
    else if (blocked === 'no_candidates') parts.push('No reviewable candidates; the model was not called and the pressure marker is kept.')
    if (error) parts.push(`model call/apply failed: ${error}`)
  }
  return parts.join(' ')
}

function notDueResult(language, extra = {}) {
  const zh = String(language ?? 'zh').toLowerCase().startsWith('zh')
  return {
    due: false,
    mode: 'none',
    candidates: [],
    applied: [],
    skipped: [],
    summary: zh ? '核心复审未到期。' : 'Core review is not due.',
    ...extra,
  }
}

/**
 * Orchestrates the Auto Dream core review step.
 *
 * `run()` never throws: failures are turned into a result with `error` and a
 * summary so the digest stage can still run. It never writes files directly;
 * `CoreMemoryService` owns the lock, the snapshot and the apply.
 */
export class CoreReviewService {
  /**
   * @param {{core: object, store?: object, llm: {json: Function}, config?: object, language?: string, logger?: object, now?: () => Date}} deps - injected dependencies.
   */
  constructor({ core, store, llm, config, language, logger, now = () => new Date() } = {}) {
    this.core = core
    this.store = store
    this.llm = llm
    this.config = config ?? {}
    this.language = language ?? 'zh'
    this.logger = logger
    this.now = typeof now === 'function' ? now : () => new Date(now)
    this._running = false
  }

  currentTime() {
    const value = this.now()
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime()) ? date : new Date()
  }

  dailyAt() {
    return this.config?.autoDream?.dailyAt ?? '04:00'
  }

  async recordFailure(now, runId, summaryPatch) {
    try {
      await this.core.updateReviewState(async (current) => {
        const state = isPlainObject(current) ? current : {}
        state.lastAttemptAt = now.toISOString()
        state.lastRunId = runId
        state.lastSummary = {
          candidates: 0,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          ...summaryPatch,
        }
        return state
      })
    } catch (error) {
      this.logger?.warn?.(`[long-term-memory] failed to record core review attempt: ${errorText(error)}`)
    }
  }

  /**
   * Run one review pass.
   *
   * @param {{dryRun?: boolean, force?: boolean, signal?: AbortSignal, pressureOnly?: boolean, automatic?: boolean}} options - run switches.
   * @returns {Promise<{due: boolean, mode: 'periodic'|'pressure'|'none', candidates: Array<object>, applied: Array<object>, skipped: Array<object>, summary: string, blocked?: string, error?: string, dryRun?: boolean}>} review outcome.
   */
  async run({ dryRun = false, force = false, signal, pressureOnly = false, automatic = false } = {}) {
    const rootKey = typeof this.store?.root === 'string' && this.store.root.length > 0
      ? this.store.root
      : (typeof this.core?.store?.root === 'string' && this.core.store.root.length > 0 ? this.core.store.root : '')
    if (this._running || (rootKey.length > 0 && IN_FLIGHT_ROOTS.has(rootKey))) {
      const zh = String(this.language ?? 'zh').toLowerCase().startsWith('zh')
      return notDueResult(this.language, { running: true, summary: zh ? '核心复审已在运行，跳过本次触发。' : 'Core review is already running; skipped this trigger.' })
    }
    this._running = true
    if (rootKey.length > 0) IN_FLIGHT_ROOTS.add(rootKey)
    try {
      return await this.runOnce({ dryRun, force, signal, pressureOnly, automatic })
    } catch (error) {
      const code = errorCode(error)
      this.logger?.warn?.(`[long-term-memory] core review failed: ${errorText(error)}`)
      return {
        due: true,
        mode: 'none',
        candidates: [],
        applied: [],
        skipped: [],
        error: code,
        summary: formatSummary({
          language: this.language,
          mode: 'none',
          dryRun,
          candidates: 0,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          error: code,
        }),
      }
    } finally {
      this._running = false
      if (rootKey.length > 0) IN_FLIGHT_ROOTS.delete(rootKey)
    }
  }

  async runOnce({ dryRun, force, signal, pressureOnly, automatic }) {
    const settings = reviewSettings(this.config)
    if (settings.enabled === false) {
      return notDueResult(this.language, { disabled: true })
    }
    const now = this.currentTime()
    const nowIso = now.toISOString()
    const runId = runIdFor(now)

    // Background triggers run every minute: one cheap state read is enough to
    // reject ticks where neither the pressure window nor the weekly cycle is
    // due, without loading MEMORY.md and the core index. The snapshot below
    // re-checks the authoritative state under the core lock.
    if ((pressureOnly || automatic) && typeof this.core?.readReviewState === 'function') {
      let preview
      try {
        preview = await this.core.readReviewState()
      } catch {
        preview = undefined
      }
      if (isPlainObject(preview)) {
        const pressure = isPlainObject(preview.pressure) ? preview.pressure : null
        const lastRunAt = toMs(preview.lastRunAt)
        const periodicPreview = lastRunAt <= 0 || now.getTime() - lastRunAt >= settings.reviewEveryDays * DAY_MS
        const pressureOk = pressure !== null && pressureReviewDue({ now, dailyAt: this.dailyAt(), pressure, state: preview })
        if (pressureOnly && !pressureOk) return notDueResult(this.language, { pressurePending: pressure !== null })
        if (!pressureOnly && !pressureOk && !(force || periodicPreview)) {
          return notDueResult(this.language, { pressurePending: pressure !== null })
        }
      }
    }

    let snapshot
    try {
      snapshot = await this.core.snapshotForReview()
    } catch (error) {
      const code = errorCode(error)
      this.logger?.warn?.(`[long-term-memory] core review snapshot failed: ${errorText(error)}`)
      return {
        due: false,
        mode: 'none',
        candidates: [],
        applied: [],
        skipped: [],
        error: code,
        summary: formatSummary({
          language: this.language,
          mode: 'none',
          dryRun,
          candidates: 0,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          error: code,
        }),
      }
    }
    if (!snapshot || snapshot.ok === false) {
      const reason = typeof snapshot?.reasonCode === 'string'
        ? snapshot.reasonCode
        : typeof snapshot?.reason === 'string' ? snapshot.reason : 'core_unavailable'
      return {
        due: false,
        mode: 'none',
        candidates: [],
        applied: [],
        skipped: [],
        error: reason,
        summary: formatSummary({
          language: this.language,
          mode: 'none',
          dryRun,
          candidates: 0,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          error: reason,
        }),
      }
    }

    const entries = Array.isArray(snapshot.entries) ? snapshot.entries : []
    const state = isPlainObject(snapshot.state) ? snapshot.state : {}
    const pressure = isPlainObject(state.pressure) ? state.pressure : null
    const hasPressure = pressure !== null
    const lastRunAt = toMs(state.lastRunAt)
    const periodicDue = lastRunAt <= 0 || now.getTime() - lastRunAt >= settings.reviewEveryDays * DAY_MS
    const background = pressureOnly || automatic

    let mode = 'none'
    let usePressure = false
    if (hasPressure && background) {
      usePressure = pressureReviewDue({ now, dailyAt: this.dailyAt(), pressure, state })
    } else if (hasPressure) {
      usePressure = true
    }
    if (usePressure) mode = 'pressure'
    else if (!pressureOnly && (force || periodicDue)) mode = 'periodic'
    else {
      return notDueResult(this.language, { pressurePending: hasPressure && !usePressure })
    }

    const selectionState = mode === 'pressure' ? state : { ...state, pressure: null }
    let citations = {}
    try {
      const stats = typeof this.store?.loadMeta === 'function' ? await this.store.loadMeta('citation-stats') : undefined
      if (stats && typeof stats.byRef === 'object' && stats.byRef !== null) citations = stats.byRef
    } catch {
      citations = {}
    }
    const candidates = selectCoreReviewCandidates(entries, selectionState, this.config, now, citations)

    if (candidates.length === 0) {
      if (mode === 'pressure') {
        const blocked = activeProtectedOnly(entries, settings) ? 'protected_only' : 'no_candidates'
        if (!dryRun) {
          try {
            await this.core.updateReviewState(async (current) => {
              const next = isPlainObject(current) ? current : {}
              next.lastAttemptAt = nowIso
              next.lastSummary = { candidates: 0, changed: 0, kept: 0, skipped: 0, blocked }
              return next
            })
          } catch (error) {
            this.logger?.warn?.(`[long-term-memory] failed to record blocked core review: ${errorText(error)}`)
          }
        }
        return {
          due: true,
          mode,
          candidates: [],
          applied: [],
          skipped: [],
          blocked,
          summary: formatSummary({
            language: this.language,
            mode,
            dryRun,
            candidates: 0,
            changed: 0,
            kept: 0,
            skipped: 0,
            blocked,
            error: '',
          }),
        }
      }
      return {
        due: true,
        mode,
        candidates: [],
        applied: [],
        skipped: [],
        summary: formatSummary({
          language: this.language,
          mode,
          dryRun,
          candidates: 0,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          error: '',
        }),
      }
    }

    const publicCandidates = candidates.map(publicCandidate)

    if (signal?.aborted) {
      const zh = String(this.language ?? 'zh').toLowerCase().startsWith('zh')
      return {
        due: true,
        mode,
        candidates: publicCandidates,
        applied: [],
        skipped: [],
        error: 'aborted',
        summary: zh ? '核心复审已取消。' : 'Core review was aborted.',
      }
    }

    const prompt = buildCoreReviewPrompt({ candidates, language: this.language })
    let reply
    try {
      if (!this.llm || typeof this.llm.json !== 'function') throw new Error('llm.json is unavailable')
      reply = await this.llm.json({ system: prompt.system, prompt: prompt.prompt, signal })
    } catch (error) {
      if (signal?.aborted) {
        const zh = String(this.language ?? 'zh').toLowerCase().startsWith('zh')
        return {
          due: true,
          mode,
          candidates: publicCandidates,
          applied: [],
          skipped: [],
          error: 'aborted',
          summary: zh ? '核心复审已取消。' : 'Core review was aborted.',
        }
      }
      const code = errorCode(error)
      this.logger?.warn?.(`[long-term-memory] core review model call failed: ${errorText(error)}`)
      if (!dryRun) {
        await this.recordFailure(now, runId, { candidates: candidates.length, error: code })
      }
      return {
        due: true,
        mode,
        candidates: publicCandidates,
        applied: [],
        skipped: [],
        error: code,
        summary: formatSummary({
          language: this.language,
          mode,
          dryRun,
          candidates: candidates.length,
          changed: 0,
          kept: 0,
          skipped: 0,
          blocked: '',
          error: code,
        }),
      }
    }

    const validated = validateReviewReply(reply, candidates, entries, { config: this.config, mode })
    const skipped = [...validated.skipped]

    let appliedResult
    try {
      appliedResult = await this.core.applyReviewDecisions(validated.decisions, {
        runId,
        mode,
        dryRun,
        now,
        actor: 'autoDream',
        periodicDue,
      })
    } catch (error) {
      const code = errorCode(error)
      this.logger?.warn?.(`[long-term-memory] core review apply failed: ${errorText(error)}`)
      if (!dryRun) {
        await this.recordFailure(now, runId, { candidates: candidates.length, error: code })
      }
      return {
        due: true,
        mode,
        candidates: publicCandidates,
        applied: [],
        skipped,
        error: code,
        summary: formatSummary({
          language: this.language,
          mode,
          dryRun,
          candidates: candidates.length,
          changed: 0,
          kept: 0,
          skipped: skipped.length,
          blocked: '',
          error: code,
        }),
      }
    }

    const applied = (Array.isArray(appliedResult?.applied) ? appliedResult.applied : [])
      .map((item) => ({
        id: item.id,
        action: typeof item.action === 'string' ? item.action.toUpperCase() : String(item.action ?? ''),
        reason: typeof item.reason === 'string' ? item.reason : '',
      }))
    if (Array.isArray(appliedResult?.skipped)) {
      for (const skip of appliedResult.skipped) {
        if (!skip || typeof skip !== 'object') continue
        skipped.push({
          id: typeof skip.id === 'string' ? skip.id : '',
          kind: typeof skip.kind === 'string' ? skip.kind : 'skipped',
          detail: typeof skip.detail === 'string' ? skip.detail : '',
        })
      }
    }
    const kept = applied.filter((item) => item.action === 'KEEP').length
    const changed = applied.filter((item) => item.action !== 'KEEP').length

    return {
      due: true,
      mode,
      candidates: publicCandidates,
      applied,
      skipped,
      ...(dryRun ? { dryRun: true } : {}),
      ...(isPlainObject(appliedResult?.pressure) ? { pressure: appliedResult.pressure } : {}),
      summary: formatSummary({
        language: this.language,
        mode,
        dryRun,
        candidates: candidates.length,
        changed,
        kept,
        skipped: skipped.length,
        blocked: '',
        error: '',
      }),
    }
  }
}

export { reviewSettings, coreWriteSettings }
