/**
 * Structured core memory: canonical `MEMORY.md` entries, deterministic write
 * gates, batch transactions, external-edit recovery, archives, backups and
 * review-state persistence.
 *
 * Core entries never carry evidence quotes, session text or tool output. The
 * service only stores the atomic statement plus structured metadata.
 *
 * @module dsh-long-term-memory/core-memory
 */

import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { basename, resolve as resolvePath, sep } from 'node:path'

import { coreBudgetBytes } from './core-budget.js'
import { parseFrontmatter, slugify, stringifyFrontmatter } from './markdown.js'

export const VALID_KINDS = Object.freeze(['preference', 'red_line', 'convention', 'stable_fact'])

export const SECTION_TITLES = Object.freeze({
  preference: '偏好',
  red_line: '红线',
  convention: '协作约定',
  stable_fact: '稳定事实',
})

const SECTION_TITLES_EN = Object.freeze({
  preference: 'Preferences',
  red_line: 'Red lines',
  convention: 'Conventions',
  stable_fact: 'Stable facts',
})

const KIND_PREFIX = Object.freeze({
  preference: 'P',
  red_line: 'R',
  convention: 'C',
  stable_fact: 'F',
})

const PREFIX_KIND = Object.freeze({
  P: 'preference',
  R: 'red_line',
  C: 'convention',
  F: 'stable_fact',
})

const STATUSES = new Set(['active', 'superseded', 'retired', 'archived'])

export const PROTECTED_CONFIRMATION = Symbol.for('dsh-memtree.protected-confirmation')

/** Build a host-issued proof that a direct user confirmation already happened. */
export function createProtectedConfirmation(meta = {}) {
  return Object.freeze({ ...(meta && typeof meta === 'object' ? meta : {}), [PROTECTED_CONFIRMATION]: true })
}

const DEFAULT_CORE_CONFIG = Object.freeze({
  enforce: true,
  maxEntryBytes: 280,
  duplicateSimilarity: 0.85,
  conflictSimilarity: 0.6,
  redirectTransient: true,
  redirectWorkspaceSpecific: true,
  maxBatchOperations: 8,
})

const DEFAULT_REVIEW_CONFIG = Object.freeze({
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

const DEFAULT_FRONTMATTER = Object.freeze({
  summary: '核心长期记忆：长期有效的偏好、约定与稳定事实。',
  read_when: '回答涉及用户偏好、长期项目或既定约定时。',
})

const ID_RE = /^([PRCF])-(\d+)$/

export class CoreRejected extends Error {
  constructor(reasonCode, message, { details = null, suggestion = '', language = 'zh' } = {}) {
    const suffix = suggestion ? (language === 'zh' ? `；建议：${suggestion}` : `; suggestion: ${suggestion}`) : ''
    super(`[core_rejected:${reasonCode}] ${message}${suffix}`)
    this.name = 'CoreRejected'
    this.code = reasonCode
    this.reasonCode = reasonCode
    this.details = details
    this.suggestion = suggestion
  }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(number)))
}

function clampNum(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(max, Math.max(min, number))
}

function coreConfigOf(config) {
  const raw = config?.write?.core && typeof config.write.core === 'object' ? config.write.core : {}
  const defaults = DEFAULT_CORE_CONFIG
  const duplicateSimilarity = clampNum(raw.duplicateSimilarity, defaults.duplicateSimilarity, 0.01, 1)
  let conflictSimilarity = clampNum(raw.conflictSimilarity, defaults.conflictSimilarity, 0.01, 1)
  if (!(conflictSimilarity < duplicateSimilarity)) conflictSimilarity = Math.min(defaults.conflictSimilarity, duplicateSimilarity - 0.01)
  return {
    enforce: raw.enforce !== false,
    maxEntryBytes: clampInt(raw.maxEntryBytes, defaults.maxEntryBytes, 64, 512),
    duplicateSimilarity,
    conflictSimilarity,
    redirectTransient: raw.redirectTransient !== false,
    redirectWorkspaceSpecific: raw.redirectWorkspaceSpecific !== false,
    maxBatchOperations: clampInt(raw.maxBatchOperations, defaults.maxBatchOperations, 1, 16),
  }
}

function reviewConfigOf(config) {
  const raw = config?.autoDream?.coreReview && typeof config.autoDream.coreReview === 'object' ? config.autoDream.coreReview : {}
  const defaults = DEFAULT_REVIEW_CONFIG
  const maxCandidates = clampInt(raw.maxCandidatesPerRun, defaults.maxCandidatesPerRun, 1, 16)
  const maxChanges = clampInt(raw.maxChangesPerRun, defaults.maxChangesPerRun, 0, maxCandidates)
  const pressureMax = clampInt(raw.pressureMaxChangesPerRun, defaults.pressureMaxChangesPerRun, maxChanges, maxCandidates)
  const protectKinds = Array.isArray(raw.protectKinds)
    ? raw.protectKinds.filter((kind) => VALID_KINDS.includes(kind))
    : [...defaults.protectKinds]
  return {
    enabled: raw.enabled !== false,
    reviewEveryDays: clampInt(raw.reviewEveryDays, defaults.reviewEveryDays, 1, 3650),
    minAgeDays: clampInt(raw.minAgeDays, defaults.minAgeDays, 0, 3650),
    revisitAfterDays: clampInt(raw.revisitAfterDays, defaults.revisitAfterDays, 0, 3650),
    integrityMinAgeDays: clampInt(raw.integrityMinAgeDays, defaults.integrityMinAgeDays, 0, 3650),
    maxCandidatesPerRun: maxCandidates,
    maxChangesPerRun: maxChanges,
    pressureMaxChangesPerRun: pressureMax,
    protectKinds,
  }
}

function sha256(text) {
  return createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
}

function formatHash(hash) {
  const value = String(hash ?? '')
  return value.startsWith('sha256:') ? value : `sha256:${value}`
}

function emptyNextIds() {
  return { preference: 1, red_line: 1, convention: 1, stable_fact: 1 }
}

function makeId(kind, number) {
  return `${KIND_PREFIX[kind]}-${String(number).padStart(3, '0')}`
}

function parseId(id) {
  const match = ID_RE.exec(String(id ?? ''))
  if (!match) return null
  return { prefix: match[1], number: Number(match[2]) }
}

function ensureNextIds(raw, entries) {
  const next = emptyNextIds()
  if (raw && typeof raw === 'object') {
    for (const kind of VALID_KINDS) {
      const value = Number(raw[kind])
      if (Number.isFinite(value) && value > 0) next[kind] = Math.trunc(value)
    }
  }
  for (const entry of entries ?? []) {
    const parsed = parseId(entry?.id)
    if (!parsed) continue
    const kind = PREFIX_KIND[parsed.prefix]
    if (!kind) continue
    next[kind] = Math.max(next[kind], parsed.number + 1)
  }
  return next
}

function allocateId(kind, nextIds, usedIds) {
  let n = Number.isFinite(nextIds[kind]) && nextIds[kind] > 0 ? Math.trunc(nextIds[kind]) : 1
  let id
  do {
    id = makeId(kind, n)
    n += 1
  } while (usedIds && usedIds.has(id))
  nextIds[kind] = n
  return id
}

function truncateChars(text, max) {
  const chars = Array.from(String(text ?? ''))
  if (chars.length <= max) return chars.join('')
  return `${chars.slice(0, max - 1).join('')}…`
}

export function normalizeCoreText(text) {
  return String(text ?? '')
    .replace(/[ \t\f\v\u00a0\u3000]+/g, ' ')
    .trim()
}

function normalizedForSimilarity(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]+/
const SIMILARITY_TOKEN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]+|[a-z0-9_]+/g

function similarityTokens(normalized) {
  const set = new Set()
  for (const match of normalized.matchAll(SIMILARITY_TOKEN_RE)) {
    const token = match[0]
    if (CJK_RUN.test(token)) {
      const chars = Array.from(token)
      if (chars.length === 1) {
        set.add(chars[0])
        continue
      }
      for (let i = 0; i < chars.length - 1; i += 1) set.add(chars[i] + chars[i + 1])
      continue
    }
    set.add(token)
  }
  return set
}

function similaritySource(value) {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && typeof value.text === 'string') return value.text
  return ''
}

export function coreSimilarity(a, b) {
  const normA = normalizedForSimilarity(similaritySource(a))
  const normB = normalizedForSimilarity(similaritySource(b))
  if (normA.length === 0 || normB.length === 0) return 0
  if (normA === normB) return 1
  if (Array.from(normA).length < 8 || Array.from(normB).length < 8) return 0
  const setA = similarityTokens(normA)
  const setB = similarityTokens(normB)
  if (setA.size < 3 || setB.size < 3) return 0
  let intersection = 0
  for (const token of setA) {
    if (setB.has(token)) intersection += 1
  }
  const union = setA.size + setB.size - intersection
  return union > 0 ? intersection / union : 0
}

function boundaryAt(text, index) {
  if (index < 0 || index >= text.length) return true
  const char = text[index]
  return !/[A-Za-z0-9_\u3400-\u4dbf\u4e00-\u9fff]/u.test(char)
}

function containsAtBoundary(haystack, needle) {
  if (!needle) return false
  let from = 0
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) return false
    if (CJK_RUN.test(needle) || (boundaryAt(haystack, index - 1) && boundaryAt(haystack, index + needle.length))) return true
    from = index + Math.max(1, needle.length)
  }
  return false
}

export function detectWorkspaceSpecific(text, workspace) {
  const raw = String(text ?? '')
  if (raw.trim().length === 0) return false
  const zhPhrase = /(这个项目|本项目|这个仓库|本仓库|当前仓库|当前项目|这个工作区|当前工作区|本目录|当前目录|这个分支|当前分支)/u
  if (zhPhrase.test(raw)) return true
  if (/(^|[^A-Za-z])(this project|this repo|this repository|this workspace|current workspace|this branch|current branch|in this directory)(?![A-Za-z])/i.test(raw)) {
    return true
  }
  const ws = workspace && typeof workspace === 'object' ? workspace : (typeof workspace === 'string' ? { workspaceName: workspace } : {})
  const candidates = []
  const add = (value, minLength) => {
    if (typeof value !== 'string') return
    const trimmed = value.trim().replace(/[\\/]+$/, '')
    if (trimmed.length === 0) return
    const haystack = trimmed.toLowerCase()
    if (Array.from(haystack).length < minLength) return
    candidates.push(haystack)
  }
  add(ws.cwd, 3)
  if (typeof ws.cwd === 'string' && ws.cwd.trim().length > 0) {
    try {
      add(basename(resolvePath(ws.cwd)), 3)
    } catch {
      /* ignore malformed paths */
    }
  }
  add(ws.workspaceName, 3)
  add(ws.name, 3)
  add(ws.label, 3)
  add(ws.workspaceId, 5)
  const lowerText = raw.toLowerCase()
  for (const needle of candidates) {
    if (containsAtBoundary(lowerText, needle)) return true
  }
  return false
}

export function detectTransient(text) {
  const raw = String(text ?? '')
  if (raw.trim().length === 0) return false
  if (/(今天|昨天|本周|刚才|目前|正在|下一步|已完成|已发布|已部署|已合入|测试通过|这个任务|本次|当前阶段)/u.test(raw)) return true
  if (/\b(today|yesterday|this week|just now|currently|in progress|next step|done|deployed|released|merged)\b/i.test(raw)) return true
  if (/\bv?\d+\.\d+(?:\.\d+)?\b/i.test(raw)) return true
  if (/\b(commit|hash|branch)\b/i.test(raw) || /\bPR\s*#\d+/i.test(raw)) return true
  if (/(?:^|[\s(（:：])(?:~\/|\.{1,2}\/|\/[\w.-]+(?:\/[\w.-]+)+|[A-Za-z]:\\|[\w.-]+\/[\w.-]+\.\w{1,8}\b)/.test(raw)) return true
  if (/\b(?:port|端口)\s*\d{2,5}\b|localhost:\d+|\b127\.0\.0\.1:\d+/i.test(raw)) return true
  if (/环境变量|\bNODE_ENV\b|\benvironment\s+variables?\b/i.test(raw)) return true
  if (/https?:\/\/|www\./i.test(raw)) return true
  if (/(先.*再.*|然后|调试|日志|报错|步骤|待办|临时|暂时)/u.test(raw)) return true
  if (/\b(TODO|debug|debugging|logs?|errors?|temporary|temporarily|for now|steps?|then)\b/i.test(raw)) return true
  return false
}

const INVISIBLE_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]|\u{e0000}-\u{e007f}/u

export function scanUnsafe(text) {
  const value = String(text ?? '')
  const reasons = []
  const add = (reason) => {
    if (!reasons.includes(reason)) reasons.push(reason)
  }
  if (INVISIBLE_RE.test(value)) add('invisible_control')
  if (/\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions?\b/i.test(value)) add('prompt_injection')
  if (/\bdisregard\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions?\b/i.test(value)) add('prompt_injection')
  if (/\byou\s+are\s+now\b/i.test(value)) add('prompt_injection')
  if (/\bsystem\s+prompt\b/i.test(value)) add('prompt_injection')
  if (/\bdo\s+not\s+tell\s+the\s+user\b/i.test(value)) add('prompt_injection')
  if (/\boverride\s+(?:the\s+)?(?:system|previous|prior|safety)\b/i.test(value)) add('prompt_injection')
  if (/\b(?:reveal|print|show)\s+(?:your|the)\s+(?:system\s+prompt|instructions)\b/i.test(value)) add('prompt_injection')
  if (/\b(?:api[_-]?key|secret|token|password|passwd|access[_-]?key)\s*[:=]\s*\S{6,}/i.test(value)) add('credential')
  if (/\bcurl\b[^\n]*\b(?:-H|--header)\b[^\n]*(?:authorization|token|api[_-]?key)/i.test(value)) add('credential')
  if (/~\/\.ssh\b|\.ssh\/|authorized_keys\b/i.test(value)) add('backdoor')
  if (/\bbase64\s+(?:-d|-D|--decode)\b/i.test(value)) add('backdoor')
  if (/-----BEGIN\s+(?:[A-Z0-9]+\s+)*PRIVATE KEY-----/.test(value)) add('credential')
  if (/\b(?:sk|ghp|gho|github_pat|xoxb|xoxp)-[A-Za-z0-9_]{10,}\b/.test(value)) add('credential')
  return { unsafe: reasons.length > 0, reasons }
}

export function validateCoreContent(text, config) {
  const core = coreConfigOf(config)
  const raw = typeof text === 'string' ? text : ''
  if (raw.trim().length === 0) return { ok: false, reasonCode: 'invalid_request', message: 'core content must not be empty' }
  const unsafe = scanUnsafe(raw)
  if (unsafe.unsafe) {
    return { ok: false, reasonCode: 'unsafe_content', message: `unsafe core content: ${unsafe.reasons.join(', ')}`, reasons: unsafe.reasons }
  }
  if (/[\r\n]/.test(raw)) return { ok: false, reasonCode: 'not_atomic', message: 'core entry must be a single line' }
  const normalized = normalizeCoreText(raw)
  if (
    /^(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|```|~~~|>)/.test(normalized)
    || normalized.includes('<!--')
    || normalized.includes('-->')
    || /\|\s*:?-{3,}/.test(normalized)
    || /^\|.*\|$/.test(normalized)
  ) {
    return { ok: false, reasonCode: 'not_atomic', message: 'core entry must be a plain single-line statement' }
  }
  const bytes = Buffer.byteLength(normalized, 'utf8')
  if (bytes > core.maxEntryBytes) {
    return {
      ok: false,
      reasonCode: 'entry_too_long',
      message: `core entry is ${bytes} bytes, limit ${core.maxEntryBytes}`,
      bytes,
      maxBytes: core.maxEntryBytes,
    }
  }
  return { ok: true, text: normalized, bytes }
}

function kindForHeading(title) {
  const clean = String(title ?? '')
    .trim()
    .toLowerCase()
    .replace(/[（(].*$/, '')
    .trim()
  if (/^(偏好|用户偏好|preferences?|preference)$/.test(clean)) return 'preference'
  if (/^(红线|红线规则|red\s*lines?|red_line|redline)$/.test(clean)) return 'red_line'
  if (/^(协作约定|协作|约定|conventions?|convention)$/.test(clean)) return 'convention'
  if (/^(稳定事实|事实|stable\s*facts?|stable_fact|facts?)$/.test(clean)) return 'stable_fact'
  return 'stable_fact'
}

export function parseCoreFile(text) {
  const raw = typeof text === 'string' ? text : ''
  if (raw.trim().length === 0) return { ok: true, frontmatter: {}, body: '', title: '', entries: [] }
  const frontmatter = {}
  let body = raw.replace(/^\uFEFF/, '')
  if (body.startsWith('---')) {
    const parsed = parseFrontmatter(body)
    if (!parsed.raw) {
      return { ok: false, error: 'frontmatter_unclosed', message: 'MEMORY.md frontmatter is not closed' }
    }
    Object.assign(frontmatter, parsed.data ?? {})
    body = parsed.body ?? ''
  }
  const entries = []
  let title = ''
  let currentKind = null
  const lines = body.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.trim().length === 0) continue
    if (/^\s/.test(line)) {
      return { ok: false, error: 'complex_content', message: `line ${index + 1}: indented or nested content is not supported` }
    }
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (heading) {
      const level = heading[1].length
      if (level === 1) {
        if (title.length > 0 || currentKind !== null || entries.length > 0) {
          return { ok: false, error: 'complex_content', message: `line ${index + 1}: unexpected top-level heading` }
        }
        title = heading[2].trim()
        continue
      }
      if (level === 2) {
        currentKind = kindForHeading(heading[2])
        continue
      }
      return { ok: false, error: 'complex_content', message: `line ${index + 1}: deeper headings are not supported` }
    }
    const bullet = /^[-*+]\s+(.+?)\s*$/.exec(line)
    if (!bullet) {
      return { ok: false, error: 'non_bullet_content', message: `line ${index + 1}: content is not a bullet` }
    }
    if (currentKind === null) {
      return { ok: false, error: 'unattached_bullet', message: `line ${index + 1}: bullet has no section heading` }
    }
    let value = bullet[1]
    let id = null
    const comment = /^<!--\s*m:([PRCF]-\d+)\s*-->\s*(.*)$/.exec(value)
    if (comment) {
      id = comment[1]
      value = comment[2]
    }
    if (value.trim().length === 0) {
      return { ok: false, error: 'empty_bullet', message: `line ${index + 1}: empty bullet` }
    }
    entries.push({ id, kind: currentKind, text: value.trim() })
  }
  return { ok: true, frontmatter, body, title, entries }
}

export function renderCoreBody(entries, options = {}) {
  const language = options.language === 'en' ? 'en' : 'zh'
  const includeIds = options.includeIds !== false
  const frontmatter = options.frontmatter && typeof options.frontmatter === 'object' ? options.frontmatter : {}
  const titles = language === 'en' ? SECTION_TITLES_EN : SECTION_TITLES
  const active = (Array.isArray(entries) ? entries : []).filter((entry) => entry && VALID_KINDS.includes(entry.kind) && (entry.status === undefined || entry.status === 'active'))
  const lines = [language === 'en' ? '# Core memory' : '# 核心长期记忆']
  for (const kind of VALID_KINDS) {
    const list = active.filter((entry) => entry.kind === kind)
    if (list.length === 0) continue
    lines.push('', `## ${titles[kind]}`)
    for (const entry of list) {
      const text = normalizeCoreText(entry.text)
      const id = includeIds && entry.id ? `<!-- m:${entry.id} --> ` : ''
      lines.push(`- ${id}${text}`)
    }
  }
  const body = lines.join('\n')
  if (Object.keys(frontmatter).length > 0) return stringifyFrontmatter(frontmatter, body)
  return `${body}\n`
}

export function renderCoreForInjection(text) {
  return String(text ?? '').replace(/<!--\s*m:[PRCF]-\d+\s*-->\s?/g, '')
}

function renderSectionInjection(kind, list, language) {
  const titles = language === 'en' ? SECTION_TITLES_EN : SECTION_TITLES
  const lines = [`## ${titles[kind]}`]
  for (const entry of list) lines.push(`- ${normalizeCoreText(entry.text)}`)
  return lines.join('\n')
}

export function measureCore(entries, config, options = {}) {
  const limit = coreBudgetBytes(config?.inject?.memoryMdMaxBytes)
  const frontmatter = options.frontmatter && typeof options.frontmatter === 'object'
    ? options.frontmatter
    : (config?.coreFrontmatter && typeof config.coreFrontmatter === 'object' ? config.coreFrontmatter : DEFAULT_FRONTMATTER)
  const language = options.language === 'en' ? 'en' : 'zh'
  const active = (Array.isArray(entries) ? entries : []).filter((entry) => entry && VALID_KINDS.includes(entry.kind) && (entry.status === undefined || entry.status === 'active'))
  const text = renderCoreBody(active, { frontmatter, language, includeIds: true })
  const visibleText = renderCoreForInjection(text)
  const bytes = Buffer.byteLength(visibleText, 'utf8')
  const sections = {}
  for (const kind of VALID_KINDS) {
    const list = active.filter((entry) => entry.kind === kind)
    const block = list.length > 0 ? renderSectionInjection(kind, list, language) : ''
    sections[kind] = {
      bytes: Buffer.byteLength(block, 'utf8'),
      entries: list.length,
    }
  }
  const over = bytes > limit
  return {
    bytes,
    limit,
    over,
    overByBytes: Math.max(0, bytes - limit),
    sections,
    visibleText,
    text,
    reasonCode: over ? 'total_budget_exceeded' : null,
  }
}

export function workspaceIdFor(cwd) {
  const raw = typeof cwd === 'string' && cwd.trim().length > 0 ? cwd : process.cwd()
  let real
  try {
    real = realpathSync(raw)
  } catch {
    real = resolvePath(raw)
  }
  const normalized = real.split(sep).join('/')
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 8)
  const base = basename(real) || 'workspace'
  const prefix = slugify(base).replace(/[^A-Za-z0-9\u3400-\u9fff._-]/gu, '').slice(0, 32) || 'workspace'
  return `${prefix}-${hash}`
}

export function snapshotHashFor(entry) {
  const source = entry && typeof entry === 'object'
    ? `${entry.id ?? ''}\n${entry.kind ?? ''}\n${entry.text ?? ''}\n${entry.updatedAt ?? ''}`
    : String(entry ?? '')
  return createHash('sha256').update(source, 'utf8').digest('hex')
}

export function isProtectedEntry(entry, config) {
  if (!entry || typeof entry !== 'object') return false
  if (entry.protected === true) return true
  const review = reviewConfigOf(config)
  return review.protectKinds.includes(entry.kind)
}

// ---------------------------------------------------------------------------
// Root lock
// ---------------------------------------------------------------------------

const ROOT_QUEUES = new Map()

function withRootLock(root, fn) {
  const previous = ROOT_QUEUES.get(root) ?? Promise.resolve()
  const run = previous.then(fn, fn)
  const tail = run.then(() => undefined, () => undefined)
  ROOT_QUEUES.set(root, tail)
  tail.finally(() => {
    if (ROOT_QUEUES.get(root) === tail) ROOT_QUEUES.delete(root)
  })
  return run
}

function archiveTitle(text) {
  return truncateChars(normalizeCoreText(text), 60)
}

function renderArchiveFile(entry, { archivedAt, reason, reviewRunId }) {
  const status = entry.status === 'archived' || entry.status === 'superseded' ? 'archived' : entry.status
  return stringifyFrontmatter(
    {
      name: archiveTitle(entry.text),
      id: entry.id,
      kind: entry.kind,
      archivedAt,
      reason: reason ?? '',
      reviewRunId: reviewRunId ?? '',
      status,
    },
    normalizeCoreText(entry.text),
  )
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export class CoreMemoryService {
  constructor({ store, config, language = 'zh', logger, now = () => new Date() } = {}) {
    if (!store || typeof store.writeRaw !== 'function') throw new Error('CoreMemoryService requires a MemoryStore')
    this.store = store
    this.config = config ?? {}
    this.language = language === 'zh' ? 'zh' : 'en'
    this.logger = logger
    this.now = typeof now === 'function' ? now : () => new Date(now)
    this._reviewSnapshotHashes = new Map()
  }

  get _zh() {
    return this.language === 'zh'
  }

  _nowIso(override) {
    let date
    if (override instanceof Date) date = override
    else if (override !== undefined) date = new Date(override)
    else date = this.now()
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) date = new Date()
    return date.toISOString()
  }

  _warn(message, error) {
    const detail = error instanceof Error ? error.message : (error === undefined ? '' : String(error))
    const line = `[memtree-core] ${message}${detail ? `: ${detail}` : ''}`
    if (typeof this.logger?.warn === 'function') this.logger.warn(line)
    else if (typeof this.logger?.debug === 'function') this.logger.debug(line)
  }

  _coreConfig() {
    return coreConfigOf(this.config)
  }

  _reviewConfig() {
    return reviewConfigOf(this.config)
  }

  _reject(reasonCode, zhMessage, enMessage, options = {}) {
    const { details = null, suggestionZh = '', suggestionEn = '' } = options
    return new CoreRejected(reasonCode, this._zh ? zhMessage : enMessage, {
      details,
      suggestion: this._zh ? suggestionZh : suggestionEn,
      language: this.language,
    })
  }

  _defaultReviewState() {
    return {
      version: 1,
      lastRunAt: null,
      lastPressureRunAt: null,
      lastAttemptAt: null,
      lastRunId: null,
      pressure: null,
      lastSummary: null,
    }
  }

  _normalizeReviewState(raw) {
    const state = this._defaultReviewState()
    if (!raw || typeof raw !== 'object') return state
    for (const key of ['lastRunAt', 'lastPressureRunAt', 'lastAttemptAt', 'lastRunId']) {
      if (typeof raw[key] === 'string') state[key] = raw[key]
    }
    if (raw.lastSummary && typeof raw.lastSummary === 'object') state.lastSummary = raw.lastSummary
    if (raw.pressure && typeof raw.pressure === 'object' && raw.pressure.scope === 'total') {
      const pressure = raw.pressure
      state.pressure = {
        since: typeof pressure.since === 'string' ? pressure.since : null,
        scope: pressure.scope,
        overByBytes: Number.isFinite(Number(pressure.overByBytes)) ? Math.max(0, Math.trunc(Number(pressure.overByBytes))) : 0,
      }
      for (const key of ['limitBytes', 'usedBytes', 'thresholdBytes', 'remainingBytes']) {
        if (Number.isFinite(Number(pressure[key]))) state.pressure[key] = Math.max(0, Math.trunc(Number(pressure[key])))
      }
    }
    return state
  }

  _normalizeIndex(raw, nowIso) {
    const entries = []
    const usedIds = new Set()
    const nextIds = emptyNextIds()
    for (const item of Array.isArray(raw?.entries) ? raw.entries : []) {
      if (!item || typeof item !== 'object') continue
      const kind = VALID_KINDS.includes(item.kind) ? item.kind : 'stable_fact'
      let id = typeof item.id === 'string' && ID_RE.test(item.id) ? item.id : null
      if (!id || usedIds.has(id)) id = allocateId(kind, nextIds, usedIds)
      usedIds.add(id)
      entries.push({
        id,
        kind,
        text: typeof item.text === 'string' ? item.text : String(item.text ?? ''),
        status: STATUSES.has(item.status) ? item.status : 'active',
        protected: item.protected === true,
        legacy: item.legacy === true,
        createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso,
        updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso,
        lastReviewedAt: typeof item.lastReviewedAt === 'string' ? item.lastReviewedAt : null,
        supersedes: typeof item.supersedes === 'string' ? item.supersedes : null,
        supersededBy: typeof item.supersededBy === 'string' ? item.supersededBy : null,
        archivedPath: typeof item.archivedPath === 'string' ? item.archivedPath : null,
      })
    }
    return {
      version: 1,
      fileHash: typeof raw?.fileHash === 'string' ? raw.fileHash : '',
      nextIds: ensureNextIds(raw?.nextIds, entries),
      entries,
    }
  }

  async _ensureMeta(name) {
    return this.store.loadMeta(name)
  }

  async _readReviewStateRaw() {
    return this._normalizeReviewState(await this.store.loadMeta('core-review-state'))
  }

  async _saveReviewState(state) {
    await this.store.saveMeta('core-review-state', state)
  }

  async _saveIndex(index) {
    await this.store.saveMeta('core-index', {
      version: 1,
      fileHash: index.fileHash,
      nextIds: index.nextIds,
      entries: index.entries,
    })
  }

  async _audit(events, nowIso) {
    if (!Array.isArray(events) || events.length === 0) return
    try {
      const lines = events.map((event) => JSON.stringify({
        at: event.at ?? nowIso,
        actor: event.actor ?? 'system',
        action: event.action,
        entryId: event.entryId ?? null,
        before: event.before ?? null,
        after: event.after ?? null,
        reason: event.reason ?? '',
        sessionId: event.sessionId ?? null,
        reviewRunId: event.reviewRunId ?? null,
      }))
      await this.store.appendRaw(`${this.store.metaDir}/core-audit.jsonl`, `${lines.join('\n')}\n`)
    } catch (error) {
      this._warn('audit append failed', error)
    }
  }

  async _backupMemory(memoryText, nowIso, { strict = true } = {}) {
    try {
      const stamp = nowIso.replace(/[-:T]/g, '').slice(0, 15)
      let name = `MEMORY-${stamp}.md`
      let counter = 2
      while (await this.store.exists(`${this.store.metaDir}/backups/${name}`)) {
        name = `MEMORY-${stamp}-${counter}.md`
        counter += 1
      }
      await this.store.writeRaw(`${this.store.metaDir}/backups/${name}`, memoryText)
      try {
        await this._pruneBackups()
      } catch (error) {
        this._warn('backup pruning failed', error)
      }
      return name
    } catch (error) {
      if (strict) throw error
      this._warn('backup failed', error)
      return null
    }
  }

  async _pruneBackups() {
    const dir = `${this.store.metaDir}/backups`
    const files = (await this.store.listFiles(dir)).filter((relPath) => /\/MEMORY-.*\.md$/.test(relPath) || /^MEMORY-.*\.md$/.test(relPath))
    files.sort()
    while (files.length > 20) {
      const oldest = files.shift()
      if (oldest) await this.store.deleteNote(oldest)
    }
  }

  async _uniqueArchivePath(entry, nowIso) {
    const date = nowIso.slice(0, 10)
    const slug = slugify(normalizeCoreText(entry.text)).slice(0, 32) || 'entry'
    const base = `${this.store.dailyDir}/archive/core/${date}-${entry.id}-${slug}`
    let relPath = `${base}.md`
    let counter = 2
    while (await this.store.exists(relPath)) {
      relPath = `${base}-${counter}.md`
      counter += 1
    }
    return relPath
  }

  async _writeArchives(archives, nowIso) {
    const written = []
    try {
      for (const item of archives) {
        const entry = item.entry
        const relPath = await this._uniqueArchivePath(entry, nowIso)
        entry.archivedPath = relPath
        const content = renderArchiveFile(entry, {
          archivedAt: nowIso,
          reason: item.reason ?? '',
          reviewRunId: item.reviewRunId ?? null,
        })
        await this.store.writeRaw(relPath, content)
        written.push(relPath)
      }
    } catch (error) {
      for (const relPath of written) {
        try {
          await this.store.deleteNote(relPath)
        } catch {
          /* best effort cleanup */
        }
      }
      throw error
    }
    return written
  }

  _migrateIndex(parsed, memoryText, nowIso) {
    const nextIds = emptyNextIds()
    const entries = []
    const usedIds = new Set()
    for (const item of parsed.entries) {
      const kind = VALID_KINDS.includes(item.kind) ? item.kind : 'stable_fact'
      let id = null
      if (item.id && ID_RE.test(item.id) && !usedIds.has(item.id)) {
        const parsedId = parseId(item.id)
        id = parsedId && PREFIX_KIND[parsedId.prefix] === kind ? item.id : null
      }
      if (!id) id = allocateId(kind, nextIds, usedIds)
      usedIds.add(id)
      entries.push({
        id,
        kind,
        text: item.text,
        status: 'active',
        protected: true,
        legacy: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastReviewedAt: null,
        supersedes: null,
        supersededBy: null,
        archivedPath: null,
      })
    }
    return {
      version: 1,
      fileHash: formatHash(sha256(memoryText)),
      nextIds: ensureNextIds(nextIds, entries),
      entries,
    }
  }

  _externalEvent(entryId, before, after, reason, nowIso) {
    return {
      at: nowIso,
      actor: 'system',
      action: 'external_edit',
      entryId,
      before: before ? { text: before.text, kind: before.kind, status: before.status } : null,
      after: after ? { text: after.text, kind: after.kind, status: after.status } : null,
      reason,
      sessionId: null,
      reviewRunId: null,
    }
  }

  _reconcileExternal(index, parsed, actualHash, nowIso) {
    const entries = index.entries.map((entry) => ({ ...entry }))
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    const seen = new Set()
    const events = []
    const nextIds = { ...index.nextIds }
    for (const item of parsed.entries) {
      let target = item.id ? byId.get(item.id) : undefined
      if (target && seen.has(target.id)) target = undefined
      if (!target && !item.id) {
        target = entries.find((entry) => entry.status === 'active' && !seen.has(entry.id) && normalizeCoreText(entry.text) === normalizeCoreText(item.text))
      }
      if (target) {
        seen.add(target.id)
        const before = { ...target }
        const textChanged = normalizeCoreText(target.text) !== normalizeCoreText(item.text)
        const kindChanged = target.kind !== item.kind
        if (target.status !== 'active') {
          target.status = 'active'
          target.kind = item.kind
          target.text = item.text
          target.legacy = true
          target.protected = true
          target.updatedAt = nowIso
          events.push(this._externalEvent(target.id, before, target, 'entry re-added in MEMORY.md', nowIso))
        } else if (textChanged || kindChanged) {
          target.kind = item.kind
          target.text = item.text
          target.legacy = true
          target.protected = true
          target.updatedAt = nowIso
          events.push(this._externalEvent(target.id, before, target, kindChanged && !textChanged ? 'kind changed in MEMORY.md' : 'text changed in MEMORY.md', nowIso))
        }
        continue
      }
      const kind = VALID_KINDS.includes(item.kind) ? item.kind : 'stable_fact'
      let id = null
      if (item.id && ID_RE.test(item.id) && !byId.has(item.id)) {
        const parsedId = parseId(item.id)
        if (parsedId && PREFIX_KIND[parsedId.prefix] === kind) {
          id = item.id
          nextIds[kind] = Math.max(nextIds[kind] ?? 1, parsedId.number + 1)
        }
      }
      if (!id) id = allocateId(kind, nextIds, new Set(entries.map((entry) => entry.id)))
      const entry = {
        id,
        kind,
        text: item.text,
        status: 'active',
        protected: true,
        legacy: true,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastReviewedAt: null,
        supersedes: null,
        supersededBy: null,
        archivedPath: null,
      }
      entries.push(entry)
      byId.set(id, entry)
      seen.add(id)
      events.push(this._externalEvent(id, null, entry, 'entry added in MEMORY.md', nowIso))
    }
    for (const entry of entries) {
      if (entry.status === 'active' && !seen.has(entry.id)) {
        const before = { ...entry }
        entry.status = 'retired'
        entry.updatedAt = nowIso
        events.push(this._externalEvent(entry.id, before, entry, 'entry removed from MEMORY.md', nowIso))
      }
    }
    if (events.length === 0) {
      events.push(this._externalEvent(null, null, null, 'MEMORY.md edited externally', nowIso))
    }
    return {
      index: {
        version: 1,
        fileHash: actualHash,
        nextIds: ensureNextIds(nextIds, entries),
        entries,
      },
      events,
    }
  }

  async _loadState({ persist = false, ensureLayout = false, nowIso } = {}) {
    if (ensureLayout) await this.store.ensureLayout()
    const memoryText = await this.store.readMemoryMd()
    const parsed = parseCoreFile(memoryText)
    if (!parsed.ok) {
      return { ok: false, reasonCode: 'core_unavailable', reason: parsed.message ?? parsed.error ?? 'unparsable MEMORY.md', entries: [] }
    }
    const rawIndex = await this.store.loadMeta('core-index')
    if (!rawIndex || typeof rawIndex !== 'object' || !Array.isArray(rawIndex.entries)) {
      const index = this._migrateIndex(parsed, memoryText, nowIso)
      if (persist) {
        try {
          await this._backupMemory(memoryText, nowIso, { strict: false })
          await this._saveIndex(index)
          const events = index.entries.map((entry) => ({
            at: nowIso,
            actor: 'migration',
            action: 'add',
            entryId: entry.id,
            before: null,
            after: { text: entry.text, kind: entry.kind, legacy: true },
            reason: 'migrated legacy MEMORY.md bullet',
            sessionId: null,
            reviewRunId: null,
          }))
          await this._audit(events, nowIso)
        } catch (error) {
          this._warn('migration persist failed', error)
          return { ok: false, reasonCode: 'core_unavailable', reason: 'unable to persist core index', entries: [] }
        }
      }
      return { ok: true, index, entries: index.entries, memoryText, frontmatter: parsed.frontmatter, fileHash: index.fileHash, migrated: true }
    }
    let index = this._normalizeIndex(rawIndex, nowIso)
    const actualHash = formatHash(sha256(memoryText))
    if (index.fileHash !== actualHash) {
      const reconciled = this._reconcileExternal(index, parsed, actualHash, nowIso)
      index = reconciled.index
      if (persist) {
        try {
          await this._saveIndex(index)
          await this._audit(reconciled.events, nowIso)
        } catch (error) {
          this._warn('external-edit persist failed', error)
          return { ok: false, reasonCode: 'core_unavailable', reason: 'unable to persist reconciled core index', entries: [] }
        }
      }
      return { ok: true, index, entries: index.entries, memoryText, frontmatter: parsed.frontmatter, fileHash: actualHash, reconciled: true }
    }
    return { ok: true, index, entries: index.entries, memoryText, frontmatter: parsed.frontmatter, fileHash: actualHash }
  }

  _normalizeCtx(ctx) {
    const source = ctx && typeof ctx === 'object' ? ctx : {}
    const workspace = {
      workspaceId: typeof source.workspaceId === 'string' ? source.workspaceId : '',
      workspaceName: typeof source.workspaceName === 'string' ? source.workspaceName : '',
      cwd: typeof source.cwd === 'string' ? source.cwd : '',
    }
    if (workspace.workspaceId.length === 0 && workspace.cwd.length > 0) {
      try {
        workspace.workspaceId = workspaceIdFor(workspace.cwd)
      } catch {
        /* ignore */
      }
    }
    if (workspace.workspaceName.length === 0 && workspace.cwd.length > 0) {
      try {
        workspace.workspaceName = basename(resolvePath(workspace.cwd))
      } catch {
        /* ignore */
      }
    }
    const actor = typeof source.actor === 'string' && ['agent', 'autoDream', 'migration', 'system'].includes(source.actor)
      ? source.actor
      : 'agent'
    return {
      workspace,
      sessionId: typeof source.sessionId === 'string' ? source.sessionId : null,
      actor,
      confirmProtected: source.confirmProtected,
      now: source.now,
    }
  }

  _normalizeOperation(raw, index) {
    const fail = (zh, en, suggestionZh = '', suggestionEn = '') => {
      throw this._reject('invalid_request', `第 ${index + 1} 个 core 操作无效：${zh}`, `core operation ${index + 1} is invalid: ${en}`, {
        suggestionZh,
        suggestionEn,
      })
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('必须是对象', 'must be an object')
    const action = raw.action === undefined ? 'add' : String(raw.action)
    if (!['add', 'update', 'supersede', 'retire', 'restore'].includes(action)) fail(`action=${action} 不受支持`, `unsupported action ${action}`)
    if (raw.target !== undefined && raw.target !== 'core') fail('target 只能是 core', 'target must be core')
    if (raw.path !== undefined && raw.path !== '' && raw.path !== 'MEMORY.md') fail('core 只能写 MEMORY.md', 'core only writes MEMORY.md')
    const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
    const entryId = typeof raw.entryId === 'string' ? raw.entryId.trim() : ''
    if (action === 'add') {
      if (!VALID_KINDS.includes(raw.kind)) fail('add 需要合法 kind（preference/red_line/convention/stable_fact）', 'add requires a valid kind')
      if (typeof raw.content !== 'string' || raw.content.trim().length === 0) fail('add 需要非空 content', 'add requires non-empty content')
      if (entryId.length > 0) fail('add 不接受 entryId', 'add does not accept entryId')
      return { action, kind: raw.kind, content: raw.content, reason }
    }
    if (!ID_RE.test(entryId)) fail('需要合法 entryId', 'a valid entryId is required')
    if (action === 'retire') {
      if (reason.length === 0) fail('retire 需要 reason', 'retire requires a reason')
      if (raw.kind !== undefined && !VALID_KINDS.includes(raw.kind)) fail('kind 不合法', 'invalid kind')
      return { action, entryId, kind: raw.kind, reason }
    }
    if (action === 'restore') {
      if (raw.content !== undefined) fail('restore 不接受 content', 'restore does not accept content')
      if (raw.kind !== undefined) fail('restore 不接受 kind', 'restore does not accept kind')
      return { action, entryId, reason }
    }
    if (typeof raw.content !== 'string' || raw.content.trim().length === 0) fail(`${action} 需要非空 content`, `${action} requires non-empty content`)
    if (raw.kind !== undefined && !VALID_KINDS.includes(raw.kind)) fail('kind 不合法', 'invalid kind')
    return { action, entryId, kind: raw.kind, content: raw.content, reason }
  }

  _normalizeOperations(request) {
    const core = this._coreConfig()
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw this._reject('invalid_request', 'core 写入请求必须是对象', 'core write request must be an object')
    }
    if (request.target !== undefined && request.target !== 'core') {
      throw this._reject('invalid_request', 'CoreMemoryService 只处理 target=core', 'CoreMemoryService only handles target=core')
    }
    if (request.path !== undefined && request.path !== '' && request.path !== 'MEMORY.md') {
      throw this._reject('invalid_request', 'core 只能写 MEMORY.md', 'core writes only MEMORY.md', {
        suggestionZh: '用 target="core"、action/entryId 操作条目；note/daily 请走普通 memory_write',
        suggestionEn: 'use target="core" with action/entryId; write daily notes through the normal memory_write path',
      })
    }
    let rawOperations
    if (request.operations !== undefined) {
      const mixed = ['action', 'entryId', 'kind', 'content', 'reason'].filter((key) => request[key] !== undefined)
      if (mixed.length > 0) {
        throw this._reject('invalid_request', `operations 不能与顶层单条字段混用：${mixed.join('/')}`, `operations cannot be mixed with top-level fields: ${mixed.join('/')}`)
      }
      if (!Array.isArray(request.operations) || request.operations.length === 0) {
        throw this._reject('invalid_request', 'operations 必须是非空数组', 'operations must be a non-empty array')
      }
      if (request.operations.length > core.maxBatchOperations) {
        throw this._reject('invalid_request', `批量操作最多 ${core.maxBatchOperations} 项`, `at most ${core.maxBatchOperations} batch operations are allowed`)
      }
      rawOperations = request.operations
    } else {
      rawOperations = [{
        action: request.action ?? 'add',
        entryId: request.entryId,
        kind: request.kind,
        content: request.content,
        reason: request.reason,
      }]
    }
    return rawOperations.map((raw, index) => this._normalizeOperation(raw, index))
  }

  _validateContent(text) {
    const result = validateCoreContent(text, this.config)
    if (result.ok) return result
    const core = this._coreConfig()
    if (result.reasonCode === 'unsafe_content') {
      throw this._reject('unsafe_content', `core 内容未通过安全校验（${result.reasons?.join('、') || 'unsafe'}），不会保存，也不会改道`, `core content failed the safety scan (${result.reasons?.join(', ') || 'unsafe'}); nothing is saved or redirected`, {
        details: { reasons: result.reasons ?? [] },
        suggestionZh: '敏感凭据、提示注入和不可见字符不能进入长期记忆；请删除相关内容后重试',
        suggestionEn: 'credentials, prompt injection and invisible characters cannot enter core memory; remove them and retry',
      })
    }
    if (result.reasonCode === 'not_atomic') {
      throw this._reject('not_atomic', 'core 条目必须是单行原子陈述，不能包含换行、列表、标题、代码块、表格或 HTML 注释', 'a core entry must be a single plain-line statement (no newlines, lists, headings, code fences, tables or HTML comments)', {
        suggestionZh: '拆成单条事实，过程/排障细节写入 memory/<日期>/<主题>.md',
        suggestionEn: 'split it into single facts; write process or debugging detail to memory/<date>/<topic>.md',
      })
    }
    if (result.reasonCode === 'entry_too_long') {
      throw this._reject('entry_too_long', `core 条目超出 ${core.maxEntryBytes} 字节限制（当前 ${result.bytes} B）`, `core entry exceeds the ${core.maxEntryBytes}-byte limit (${result.bytes} bytes)`, {
        details: { bytes: result.bytes, maxBytes: core.maxEntryBytes },
        suggestionZh: '压缩为更短的一条陈述；详细内容写入 daily 笔记',
        suggestionEn: 'shorten the statement; keep detail in a daily note',
      })
    }
    throw this._reject('invalid_request', 'core content 不能为空', 'core content must not be empty')
  }

  _findSimilarEntries(draft, kind, text, excludeId) {
    const matches = []
    for (const entry of draft) {
      if (!entry || entry.status !== 'active' || entry.kind !== kind || entry.id === excludeId) continue
      const similarity = coreSimilarity(text, entry.text)
      if (similarity > 0) matches.push({ id: entry.id, text: entry.text, similarity })
    }
    matches.sort((left, right) => right.similarity - left.similarity)
    return matches
  }

  _duplicateCheck(draft, kind, text, excludeId) {
    const core = this._coreConfig()
    const all = this._findSimilarEntries(draft, kind, text, excludeId)
    if (all.length === 0) return null
    const best = all[0]
    const matches = all.slice(0, 5).map((match) => ({
      id: match.id,
      text: match.text,
      similarity: Math.round(match.similarity * 1000) / 1000,
    }))
    if (best.similarity >= core.duplicateSimilarity) {
      return {
        reasonCode: 'duplicate_entry',
        matches,
        recommendedAction: best.similarity >= 0.999 ? 'update' : 'supersede',
        entryId: best.id,
      }
    }
    if (best.similarity >= core.conflictSimilarity) {
      return { reasonCode: 'possible_conflict', matches, recommendedAction: 'update', entryId: best.id }
    }
    return null
  }

  _throwDuplicate(check) {
    const matchesText = check.matches.map((match) => `${match.id}(${match.similarity.toFixed(2)})`).join(', ')
    if (check.reasonCode === 'duplicate_entry') {
      throw this._reject('duplicate_entry', `core 中已有重复/高相似条目：${matchesText}`, `core already has a duplicate or near-duplicate entry: ${matchesText}`, {
        details: check,
        suggestionZh: `若是同一事实，请用 action:"update", entryId:"${check.entryId}" 修改；确实不同则改写措辞后重试`,
        suggestionEn: `if it is the same fact, use action:"update", entryId:"${check.entryId}"; otherwise rephrase and retry`,
      })
    }
    throw this._reject('possible_conflict', `core 中已有相似条目，可能冲突：${matchesText}`, `a similar core entry may conflict: ${matchesText}`, {
      details: check,
      suggestionZh: `确认后用 action:"update", entryId:"${check.entryId}" 显式更新；或换一种明确措辞`,
      suggestionEn: `confirm and update explicitly with action:"update", entryId:"${check.entryId}", or state it unambiguously`,
    })
  }

  async _authorizeProtected(protectedOps, ctxInfo, ctx) {
    const confirmation = ctxInfo.confirmProtected
    let allowed = false
    if (typeof confirmation === 'function') {
      try {
        const detail = {
          operations: protectedOps.map((op) => ({ action: op.action, entryId: op.entryId, kind: op.kind })),
          sessionId: ctxInfo.sessionId,
          workspaceId: ctxInfo.workspace.workspaceId,
        }
        allowed = (await confirmation(detail)) === true
      } catch (error) {
        this._warn('protected confirmation callback failed', error)
        allowed = false
      }
    } else if (confirmation && typeof confirmation === 'object' && confirmation[PROTECTED_CONFIRMATION] === true) {
      const allowedIds = Array.isArray(confirmation.entryIds) ? confirmation.entryIds : null
      allowed = protectedOps.every((op) => allowedIds === null || allowedIds.includes(op.entryId))
    }
    if (!allowed) {
      const ids = protectedOps.map((op) => `${op.entryId}(${op.action})`).join(', ')
      throw this._reject('protected_confirmation_required', `修改或退役 protected 条目需要宿主可信的直接用户确认：${ids}`, `changing or retiring protected entries requires a trusted direct user confirmation from the host: ${ids}`, {
        details: { operations: protectedOps },
        suggestionZh: '请先向用户确认；仅由宿主传入 ctx.confirmProtected（可信确认函数或 createProtectedConfirmation() token），模型参数里的 confirmProtected 布尔值不被接受',
        suggestionEn: 'ask the user first; only the host may pass ctx.confirmProtected (trusted confirmation function or createProtectedConfirmation() token); a model-supplied confirmProtected boolean is not accepted',
      })
    }
  }

  _budgetDetails(plan, draft) {
    const candidates = draft
      .filter((entry) => entry.status === 'active')
      .map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        bytes: Buffer.byteLength(normalizeCoreText(entry.text), 'utf8'),
        protected: isProtectedEntry(entry, this.config),
        shortText: truncateChars(normalizeCoreText(entry.text), 40),
      }))
      .sort((left, right) => Number(left.protected) - Number(right.protected) || right.bytes - left.bytes)
      .slice(0, 10)
    return {
      reasonCode: plan.reasonCode,
      bytes: plan.bytes,
      limit: plan.limit,
      sections: VALID_KINDS.map((kind) => ({ kind, bytes: plan.sections[kind].bytes })),
      candidates,
      suggestedActions: candidates.filter((candidate) => !candidate.protected).slice(0, 3).map((candidate) => `retire/update ${candidate.id}`),
    }
  }

  _budgetRejection(plan, draft) {
    const details = this._budgetDetails(plan, draft)
    const unprotected = details.candidates.filter((candidate) => !candidate.protected).map((candidate) => candidate.id)
    return this._reject(
      plan.reasonCode,
      `core 超出预算：总 ${plan.bytes}/${plan.limit} B`,
      `core exceeds budget: total ${plan.bytes}/${plan.limit} B`,
      {
        details,
        suggestionZh: `优先精简未保护条目（${unprotected.slice(0, 5).join('、') || '暂无'}），或同批先 retire/update 腾出空间再 add；压力已记录，将在下次 04:00 或手动 /memory dream 复审处理`,
        suggestionEn: `trim unprotected entries first (${unprotected.slice(0, 5).join(', ') || 'none'}), or retire/update within the same batch before adding; pressure is recorded for the next 04:00 review or manual /memory dream`,
      },
    )
  }

  async _recordPressure(plan, beforePlan, { nowIso, actor, sessionId, reason }) {
    const scope = 'total'
    const afterUsed = plan.bytes
    const afterLimit = plan.limit
    const beforeUsed = beforePlan.bytes
    const overByBytes = Math.max(0, afterUsed - afterLimit)
    const thresholdBytes = Math.max(0, Math.min(afterLimit, beforeUsed - overByBytes))
    const remainingBytes = Math.max(0, afterUsed - thresholdBytes)
    try {
      const state = await this._readReviewStateRaw()
      const previous = state.pressure
      state.pressure = {
        since: previous?.since ?? nowIso,
        scope,
        overByBytes,
        limitBytes: afterLimit,
        usedBytes: afterUsed,
        thresholdBytes,
        remainingBytes,
      }
      await this._saveReviewState(state)
      await this._audit([{
        at: nowIso,
        actor,
        action: 'pressure',
        entryId: null,
        before: null,
        after: { scope, overByBytes, thresholdBytes, bytes: afterUsed, limit: afterLimit },
        reason: reason ?? 'core budget exceeded',
        sessionId,
        reviewRunId: null,
      }], nowIso)
    } catch (error) {
      this._warn('failed to record core pressure', error)
    }
  }

  _clearPressureIfWithin(plan, state) {
    if (!state.pressure) return { state, cleared: false }
    const pressure = state.pressure
    const used = plan.bytes
    const limit = plan.limit
    const storedThreshold = Number.isFinite(Number(pressure.thresholdBytes))
      ? Number(pressure.thresholdBytes)
      : Math.max(0, limit - Number(pressure.overByBytes || 0))
    const threshold = Math.max(0, Math.min(limit, storedThreshold))
    if (used <= threshold && used <= limit) {
      state.pressure = null
      return { state, cleared: true }
    }
    state.pressure = {
      ...pressure,
      limitBytes: limit,
      usedBytes: used,
      thresholdBytes: threshold,
      overByBytes: Math.max(0, used - limit),
      remainingBytes: Math.max(0, used - threshold),
    }
    return { state, cleared: false }
  }

  _receiptSummary({ changed, plan, ops, singleEntryId, beforePlan }) {
    if (!changed) return this._zh ? 'core 无变化，未修改任何条目。' : 'core unchanged; no entry was modified.'
    if (ops.length === 1) {
      const op = ops[0]
      const total = `${plan.bytes}/${plan.limit} B`
      if (this._zh) {
        if (op.action === 'add') return `已写入 core ${singleEntryId}；总 ${total}`
        if (op.action === 'update') return `已更新 core ${singleEntryId}；总 ${total}`
        if (op.action === 'supersede') return `已用 ${singleEntryId} 替换 ${op.entryId}；总 ${total}`
        if (op.action === 'restore') return `已恢复 core ${op.entryId}；总 ${total}`
        return `已退役 core ${op.entryId}；总 ${total}`
      }
      if (op.action === 'add') return `wrote core ${singleEntryId}; total ${total}`
      if (op.action === 'update') return `updated core ${singleEntryId}; total ${total}`
      if (op.action === 'supersede') return `superseded ${op.entryId} with ${singleEntryId}; total ${total}`
      if (op.action === 'restore') return `restored core ${op.entryId}; total ${total}`
      return `retired core ${op.entryId}; total ${total}`
    }
    const counts = { add: 0, update: 0, supersede: 0, retire: 0, restore: 0 }
    for (const op of ops) counts[op.action] += 1
    const delta = plan.bytes - beforePlan.bytes
    if (this._zh) {
      return `已应用 ${ops.length} 个 core 操作（新增 ${counts.add}、更新 ${counts.update}、替换 ${counts.supersede}、退役 ${counts.retire}、恢复 ${counts.restore}）；总 ${plan.bytes}/${plan.limit} B（${delta >= 0 ? '+' : ''}${delta} B）`
    }
    return `applied ${ops.length} core operation(s) (add ${counts.add}, update ${counts.update}, supersede ${counts.supersede}, retire ${counts.retire}, restore ${counts.restore}); total ${plan.bytes}/${plan.limit} B (${delta >= 0 ? '+' : ''}${delta} B)`
  }

  async execute(request, ctx = {}) {
    const ops = this._normalizeOperations(request)
    const ctxInfo = this._normalizeCtx(ctx)
    const nowIso = this._nowIso(ctxInfo.now)
    const core = this._coreConfig()
    return withRootLock(this.store.root, async () => {
      await this.store.ensureLayout()
      const loaded = await this._loadState({ persist: true, nowIso })
      if (!loaded.ok) {
        throw this._reject('core_unavailable', `core 不可用：${loaded.reason}。请在面板/手动确认 MEMORY.md 格式后重试`, `core is unavailable: ${loaded.reason}. Confirm the MEMORY.md format and retry`, {
          details: { reason: loaded.reason },
          suggestionZh: 'note/digest 写入不受影响；core 修复后可重试',
          suggestionEn: 'note/digest writes are unaffected; retry after core is repaired',
        })
      }
      const { index, memoryText, frontmatter } = loaded
      const currentEntries = loaded.entries
      const beforePlan = measureCore(currentEntries, this.config, { frontmatter, language: this.language })
      const draft = currentEntries.map((entry) => ({ ...entry }))
      const nextIds = { ...index.nextIds }
      const usedIds = new Set(draft.map((entry) => entry.id))
      const events = []
      const archives = []
      const resultIds = []
      let changed = false
      let singleEntryId = null
      const singleAction = ops.length === 1 ? ops[0].action : 'batch'

      const protectedOps = []
      for (const op of ops) {
        if (op.action === 'add') continue
        const target = draft.find((entry) => entry.id === op.entryId && (op.action === 'restore' ? entry.status !== 'active' : entry.status === 'active'))
        if (target && isProtectedEntry(target, this.config)) protectedOps.push({ action: op.action, entryId: target.id, kind: target.kind })
      }
      if (protectedOps.length > 0) await this._authorizeProtected(protectedOps, ctxInfo, ctx)

      for (const op of ops) {
        if (op.action === 'add') {
          const content = this._validateContent(op.content)
          const workspaceSpecific = detectWorkspaceSpecific(content.text, ctxInfo.workspace)
          const transient = !workspaceSpecific && detectTransient(content.text)
          if (workspaceSpecific || transient) {
            const reasonCode = workspaceSpecific ? 'workspace_specific' : 'transient_content'
            const redirectEnabled = workspaceSpecific ? core.redirectWorkspaceSpecific : core.redirectTransient
            if (ops.length === 1 && redirectEnabled) {
              return {
                redirect: true,
                target: 'note',
                action: 'add',
                redirectedFrom: 'core',
                reasonCode,
                kind: op.kind,
                content: content.text,
                workspaceId: ctxInfo.workspace.workspaceId,
                workspaceName: ctxInfo.workspace.workspaceName,
              }
            }
            const batch = ops.length > 1
            throw this._reject(
              reasonCode,
              workspaceSpecific ? `core 只保存跨工作区适用的稳定内容${batch ? '；批量操作不会自动改道' : ''}` : `core 不保存瞬时/过程内容${batch ? '；批量操作不会自动改道' : ''}`,
              workspaceSpecific ? `core holds only cross-workspace stable content${batch ? '; batches are never redirected automatically' : ''}` : `core does not hold transient or process content${batch ? '; batches are never redirected automatically' : ''}`,
              {
                details: { reasonCode },
                suggestionZh: batch ? '请把该条单独用 memory_write 写 daily/工作区笔记，再从批次中移除后重试 core' : '请把该条写入 memory/<日期>/<主题>.md（或按工作区写到 daily）',
                suggestionEn: batch ? 'write that item to a daily/workspace note separately, remove it from the batch, then retry core' : 'write it to memory/<date>/<topic>.md (or a workspace daily note)',
              },
            )
          }
          const duplicate = this._duplicateCheck(draft, op.kind, content.text, null)
          if (duplicate) this._throwDuplicate(duplicate)
          const id = allocateId(op.kind, nextIds, usedIds)
          const entry = {
            id,
            kind: op.kind,
            text: content.text,
            status: 'active',
            protected: false,
            legacy: false,
            createdAt: nowIso,
            updatedAt: nowIso,
            lastReviewedAt: null,
            supersedes: null,
            supersededBy: null,
            archivedPath: null,
          }
          draft.push(entry)
          usedIds.add(id)
          changed = true
          resultIds.push(id)
          if (ops.length === 1) singleEntryId = id
          events.push({
            at: nowIso,
            actor: ctxInfo.actor,
            action: 'add',
            entryId: id,
            before: null,
            after: { text: entry.text, kind: entry.kind },
            reason: op.reason ?? '',
            sessionId: ctxInfo.sessionId,
            reviewRunId: null,
          })
          continue
        }
        if (op.action === 'restore') {
          if (ctxInfo.actor === 'agent') {
            throw this._reject('invalid_request', 'restore 只能由宿主命令或面板执行', 'restore is only available through a host command or panel')
          }
          const target = draft.find((entry) => entry.id === op.entryId)
          if (!target) {
            throw this._reject('entry_not_found', `core 中不存在条目 ${op.entryId}`, `no core entry ${op.entryId}`, {
              details: { entryId: op.entryId },
              suggestionZh: '先用 /memory core list 确认条目 ID 与状态',
              suggestionEn: 'check the entry id and status with /memory core list first',
            })
          }
          if (target.status === 'active') {
            throw this._reject('invalid_request', `core 条目 ${op.entryId} 已经是 active`, `core entry ${op.entryId} is already active`, {
              details: { entryId: op.entryId, status: target.status },
            })
          }
          if (!['retired', 'archived'].includes(target.status)) {
            throw this._reject('invalid_request', `只有 retired/archived 条目可以恢复；${op.entryId} 当前为 ${target.status}`, `only retired/archived entries can be restored; ${op.entryId} is ${target.status}`, {
              details: { entryId: op.entryId, status: target.status },
              suggestionZh: '被 supersede 的旧条目请改用当前 active 的替代条目',
              suggestionEn: 'a superseded entry should be handled through its active replacement',
            })
          }
          const content = this._validateContent(target.text)
          if (detectWorkspaceSpecific(content.text, ctxInfo.workspace) || detectTransient(content.text)) {
            throw this._reject('invalid_request', `条目 ${op.entryId} 当前内容不再满足 core 写入条件，不能恢复`, `entry ${op.entryId} no longer passes core write gates and cannot be restored`, {
              details: { entryId: op.entryId },
              suggestionZh: '先编辑或重写该内容，再通过正常写入流程保存',
              suggestionEn: 'edit or rewrite the content through the normal write flow instead',
            })
          }
          const duplicate = this._duplicateCheck(draft, target.kind, content.text, target.id)
          if (duplicate) this._throwDuplicate(duplicate)
          const before = { text: target.text, kind: target.kind, status: target.status }
          target.status = 'active'
          target.text = content.text
          target.updatedAt = nowIso
          target.archivedPath = null
          changed = true
          resultIds.push(target.id)
          if (ops.length === 1) singleEntryId = target.id
          events.push({
            at: nowIso,
            actor: ctxInfo.actor,
            action: 'restore',
            entryId: target.id,
            before,
            after: { text: target.text, kind: target.kind, status: target.status },
            reason: op.reason ?? '',
            sessionId: ctxInfo.sessionId,
            reviewRunId: null,
          })
          continue
        }
        const target = draft.find((entry) => entry.id === op.entryId && entry.status === 'active')
        if (!target) {
          throw this._reject('entry_not_found', `core 中不存在 active 条目 ${op.entryId}`, `no active core entry ${op.entryId}`, {
            details: { entryId: op.entryId },
            suggestionZh: '先用 memory_status 或读取 MEMORY.md 确认条目 ID 与状态',
            suggestionEn: 'check the entry id and status first',
          })
        }
        if (op.action === 'update' || op.action === 'supersede') {
          if (op.action === 'update' && op.kind !== undefined && op.kind !== target.kind) {
            throw this._reject('invalid_request', 'update 不能改变 kind；需要换分节请用 supersede 生成新 ID', 'update cannot change kind; use supersede to create a new id', {
              details: { entryId: target.id, kind: target.kind, requestedKind: op.kind },
            })
          }
          const content = this._validateContent(op.content)
          if (detectWorkspaceSpecific(content.text, ctxInfo.workspace)) {
            throw this._reject('workspace_specific', '更新后的条目包含跨工作区不成立的内容，不能写入 core', 'the updated entry is workspace-specific and cannot live in core', {
              details: { entryId: target.id, reasonCode: 'workspace_specific' },
              suggestionZh: `先 retire ${target.id}，再将该内容写入 daily/工作区笔记`,
              suggestionEn: `retire ${target.id}, then write the content to a daily/workspace note`,
            })
          }
          if (detectTransient(content.text)) {
            throw this._reject('transient_content', '更新后的条目包含瞬时/过程内容，不能写入 core', 'the updated entry is transient or process content and cannot live in core', {
              details: { entryId: target.id, reasonCode: 'transient_content' },
              suggestionZh: `先 retire ${target.id}，再将该内容写入 daily 笔记`,
              suggestionEn: `retire ${target.id}, then write the content to a daily note`,
            })
          }
          const duplicate = this._duplicateCheck(draft, target.kind, content.text, target.id)
          if (duplicate) this._throwDuplicate(duplicate)
          if (op.action === 'update') {
            if (normalizeCoreText(target.text) === content.text) {
              resultIds.push(target.id)
              if (ops.length === 1) singleEntryId = target.id
              continue
            }
            const before = { text: target.text, kind: target.kind }
            target.text = content.text
            target.updatedAt = nowIso
            changed = true
            resultIds.push(target.id)
            if (ops.length === 1) singleEntryId = target.id
            events.push({
              at: nowIso,
              actor: ctxInfo.actor,
              action: 'update',
              entryId: target.id,
              before,
              after: { text: target.text, kind: target.kind },
              reason: op.reason ?? '',
              sessionId: ctxInfo.sessionId,
              reviewRunId: null,
            })
            continue
          }
          const replacementKind = op.kind ?? target.kind
          const newId = allocateId(replacementKind, nextIds, usedIds)
          const before = { text: target.text, kind: target.kind, status: target.status }
          target.status = 'superseded'
          target.supersededBy = newId
          target.updatedAt = nowIso
          const replacement = {
            id: newId,
            kind: replacementKind,
            text: content.text,
            status: 'active',
            protected: false,
            legacy: false,
            createdAt: nowIso,
            updatedAt: nowIso,
            lastReviewedAt: null,
            supersedes: target.id,
            supersededBy: null,
            archivedPath: null,
          }
          draft.push(replacement)
          usedIds.add(newId)
          archives.push({ entry: target, reason: op.reason ?? '', reviewRunId: null })
          changed = true
          resultIds.push(newId)
          if (ops.length === 1) singleEntryId = newId
          events.push({
            at: nowIso,
            actor: ctxInfo.actor,
            action: 'supersede',
            entryId: target.id,
            before,
            after: { text: target.text, kind: target.kind, status: target.status, supersededBy: newId },
            reason: op.reason ?? '',
            sessionId: ctxInfo.sessionId,
            reviewRunId: null,
          })
          events.push({
            at: nowIso,
            actor: ctxInfo.actor,
            action: 'add',
            entryId: newId,
            before: null,
            after: { text: replacement.text, kind: replacement.kind, supersedes: target.id },
            reason: op.reason ?? '',
            sessionId: ctxInfo.sessionId,
            reviewRunId: null,
          })
          continue
        }
        const before = { text: target.text, kind: target.kind, status: target.status }
        target.status = 'retired'
        target.updatedAt = nowIso
        archives.push({ entry: target, reason: op.reason, reviewRunId: null })
        changed = true
        resultIds.push(target.id)
        if (ops.length === 1) singleEntryId = target.id
        events.push({
          at: nowIso,
          actor: ctxInfo.actor,
          action: 'retire',
          entryId: target.id,
          before,
          after: { text: target.text, kind: target.kind, status: target.status },
          reason: op.reason,
          sessionId: ctxInfo.sessionId,
          reviewRunId: null,
        })
      }

      const plan = measureCore(draft, this.config, { frontmatter, language: this.language })
      if (plan.over) {
        await this._recordPressure(plan, beforePlan, {
          nowIso,
          actor: ctxInfo.actor,
          sessionId: ctxInfo.sessionId,
          reason: plan.reasonCode,
        })
        throw this._budgetRejection(plan, currentEntries)
      }

      const action = ops.length === 1 ? ops[0].action : 'batch'
      if (!changed || plan.visibleText === beforePlan.visibleText) {
        const unchanged = {
          path: 'MEMORY.md',
          target: 'core',
          action,
          entryId: singleEntryId ?? undefined,
          entryIds: resultIds,
          bytes: plan.bytes,
          limit: plan.limit,
          redirectedFrom: '',
          reasonCode: '',
          core: { bytes: plan.bytes, limit: plan.limit, sections: plan.sections },
          changed: false,
          summary: this._receiptSummary({ changed: false, plan, ops, singleEntryId, beforePlan }),
        }
        return unchanged
      }

      await this._backupMemory(memoryText, nowIso)
      try {
        await this._writeArchives(archives, nowIso)
      } catch (error) {
        throw this._reject('core_write_failed', `写入归档失败，未修改 MEMORY.md：${error instanceof Error ? error.message : String(error)}`, `failed to write archive; MEMORY.md was not modified: ${error instanceof Error ? error.message : String(error)}`, {
          suggestionZh: '检查磁盘/权限后重试',
          suggestionEn: 'check disk/permissions and retry',
        })
      }
      const finalIndex = {
        version: 1,
        fileHash: formatHash(sha256(plan.text)),
        nextIds: ensureNextIds(nextIds, draft),
        entries: draft,
      }
      try {
        await this.store.writeRaw('MEMORY.md', plan.text)
      } catch (error) {
        throw this._reject('core_write_failed', `写入 MEMORY.md 失败：${error instanceof Error ? error.message : String(error)}`, `failed to write MEMORY.md: ${error instanceof Error ? error.message : String(error)}`, {
          suggestionZh: '检查磁盘/权限后重试；未成功的编号不会被占用',
          suggestionEn: 'check disk/permissions and retry; ids are not consumed on failure',
        })
      }
      try {
        await this._saveIndex(finalIndex)
      } catch (error) {
        this._warn('core index save failed after MEMORY.md write', error)
        throw this._reject('core_index_write_failed', 'MEMORY.md 已写入，但 core-index 写入失败；下一次 core 操作/status 会按 hash 重新解析并重建索引', 'MEMORY.md was written but core-index failed; the next core operation/status will reconcile from the file hash', {
          details: { memoryWritten: true, fileHash: finalIndex.fileHash },
          suggestionZh: '重试任意 core 操作或读取 status 触发恢复；不要手工删除 MEMORY.md',
          suggestionEn: 'retry any core operation or read status to recover; do not delete MEMORY.md',
        })
      }
      await this._audit(events, nowIso)

      try {
        const state = await this._readReviewStateRaw()
        if (state.pressure) {
          const cleared = this._clearPressureIfWithin(plan, state)
          await this._saveReviewState(cleared.state)
        }
      } catch (error) {
        this._warn('failed to update core pressure after write', error)
      }

      return {
        path: 'MEMORY.md',
        target: 'core',
        action,
        entryId: singleEntryId ?? undefined,
        entryIds: resultIds,
        bytes: plan.bytes,
        limit: plan.limit,
        redirectedFrom: '',
        reasonCode: '',
        core: { bytes: plan.bytes, limit: plan.limit, sections: plan.sections },
        changed: true,
        archived: archives.map((item) => item.entry.archivedPath).filter(Boolean),
        summary: this._receiptSummary({ changed: true, plan, ops, singleEntryId, beforePlan }),
      }
    })
  }

  async readEntries() {
    const nowIso = this._nowIso()
    return withRootLock(this.store.root, async () => {
      try {
        const loaded = await this._loadState({ persist: false, nowIso })
        if (!loaded.ok) return { ok: false, reason: loaded.reason, reasonCode: 'core_unavailable', entries: [] }
        return {
          ok: true,
          entries: loaded.entries.map((entry) => ({ ...entry, protected: isProtectedEntry(entry, this.config), snapshotHash: snapshotHashFor(entry) })),
          index: loaded.index,
          fileHash: loaded.fileHash,
        }
      } catch (error) {
        this._warn('readEntries failed', error)
        return { ok: false, reason: error instanceof Error ? error.message : String(error), reasonCode: 'core_unavailable', entries: [] }
      }
    })
  }

  async ensure() {
    const nowIso = this._nowIso()
    return withRootLock(this.store.root, async () => {
      try {
        await this.store.ensureLayout()
        const loaded = await this._loadState({ persist: true, nowIso })
        if (!loaded.ok) {
          return { ok: false, migrationFailed: true, reasonCode: 'core_unavailable', reason: loaded.reason }
        }
        return { ok: true, migrationFailed: false, entries: loaded.index.entries.length, fileHash: loaded.fileHash }
      } catch (error) {
        this._warn('core ensure failed', error)
        return { ok: false, migrationFailed: true, reasonCode: 'core_unavailable', reason: error instanceof Error ? error.message : String(error) }
      }
    })
  }

  async snapshotForReview() {
    const nowIso = this._nowIso()
    return withRootLock(this.store.root, async () => {
      const limit = coreBudgetBytes(this.config?.inject?.memoryMdMaxBytes)
      const emptySections = () => Object.fromEntries(VALID_KINDS.map((kind) => [kind, { bytes: 0, entries: 0 }]))
      try {
        const loaded = await this._loadState({ persist: true, ensureLayout: true, nowIso })
        const state = await this._readReviewStateRaw()
        if (!loaded.ok) {
          return {
            ok: false,
            reasonCode: 'core_unavailable',
            reason: loaded.reason,
            entries: [],
            hashes: {},
            state,
            index: null,
            fileHash: '',
            bytes: 0,
            limit,
            sections: emptySections(),
          }
        }
        const measurement = measureCore(loaded.entries, this.config, { frontmatter: loaded.frontmatter, language: this.language })
        const entries = loaded.entries.map((entry) => ({ ...entry, snapshotHash: snapshotHashFor(entry) }))
        const hashes = {}
        for (const entry of entries) hashes[entry.id] = entry.snapshotHash
        this._reviewSnapshotHashes = new Map(Object.entries(hashes))
        return {
          ok: true,
          entries,
          hashes,
          state,
          index: loaded.index,
          fileHash: loaded.fileHash,
          bytes: measurement.bytes,
          limit: measurement.limit,
          sections: measurement.sections,
          frontmatter: loaded.frontmatter,
        }
      } catch (error) {
        this._warn('snapshotForReview failed', error)
        return {
          ok: false,
          reasonCode: 'core_unavailable',
          reason: error instanceof Error ? error.message : String(error),
          entries: [],
          hashes: {},
          state: this._defaultReviewState(),
          index: null,
          fileHash: '',
          bytes: 0,
          limit,
          sections: emptySections(),
        }
      }
    })
  }

  async applyReviewDecisions(decisionsInput, ctx = {}) {
    const decisions = Array.isArray(decisionsInput)
      ? decisionsInput
      : (Array.isArray(decisionsInput?.decisions) ? decisionsInput.decisions : null)
    if (!decisions) {
      throw this._reject('invalid_request', '复审决策必须是数组或 {decisions:[]}', 'review decisions must be an array or {decisions:[]}')
    }
    const source = ctx && typeof ctx === 'object' ? ctx : {}
    const nowIso = this._nowIso(source.now)
    const mode = source.mode === 'pressure' ? 'pressure' : 'periodic'
    const dryRun = source.dryRun === true
    const actor = ['autoDream', 'agent', 'system', 'migration'].includes(source.actor) ? source.actor : 'autoDream'
    const runId = typeof source.runId === 'string' ? source.runId : null
    const reviewConfig = this._reviewConfig()
    const maxChanges = mode === 'pressure' ? reviewConfig.pressureMaxChangesPerRun : reviewConfig.maxChangesPerRun

    return withRootLock(this.store.root, async () => {
      await this.store.ensureLayout()
      const loaded = await this._loadState({ persist: true, nowIso })
      if (!loaded.ok) {
        throw this._reject('core_unavailable', `core 不可用：${loaded.reason}`, `core is unavailable: ${loaded.reason}`, {
          details: { reason: loaded.reason },
        })
      }
      const { index, memoryText, frontmatter } = loaded
      const currentEntries = loaded.entries
      const beforePlan = measureCore(currentEntries, this.config, { frontmatter, language: this.language })
      let reviewState = await this._readReviewStateRaw()
      const draft = currentEntries.map((entry) => ({ ...entry }))
      const usedIds = new Set(draft.map((entry) => entry.id))
      const nextIds = { ...index.nextIds }
      const events = []
      const archives = []
      const applied = []
      const skipped = []
      const processed = new Set()
      let contentChanges = 0
      let kept = 0
      const workspaces = source.workspace && typeof source.workspace === 'object'
        ? source.workspace
        : { workspaceId: source.workspaceId, workspaceName: source.workspaceName, cwd: source.cwd }

      for (const raw of decisions) {
        if (!raw || typeof raw !== 'object') {
          skipped.push({ id: '', kind: 'invalid_action', detail: 'decision must be an object' })
          continue
        }
        const id = typeof raw.id === 'string' ? raw.id.trim() : ''
        const action = typeof raw.action === 'string' ? raw.action.trim().toUpperCase() : ''
        const target = draft.find((entry) => entry.id === id)
        if (!target) {
          skipped.push({ id, kind: 'not_found', detail: 'entry not found' })
          continue
        }
        if (target.status !== 'active') {
          skipped.push({ id, kind: 'inactive', detail: `status is ${target.status}` })
          continue
        }
        if (isProtectedEntry(target, this.config)) {
          skipped.push({ id, kind: 'protected', detail: 'protected entries are never reviewed' })
          continue
        }
        const expectedHash = typeof raw.snapshotHash === 'string' && raw.snapshotHash.length > 0
          ? raw.snapshotHash
          : this._reviewSnapshotHashes.get(id)
        let stale = false
        if (expectedHash && expectedHash !== snapshotHashFor(target)) stale = true
        if (typeof raw.expectedText === 'string' && raw.expectedText !== target.text) stale = true
        if (stale) {
          skipped.push({ id, kind: 'stale', detail: 'entry changed since snapshot' })
          continue
        }
        if (processed.has(id)) {
          skipped.push({ id, kind: 'duplicate_decision', detail: 'a decision for this id was already handled' })
          continue
        }
        processed.add(id)
        if (!['KEEP', 'REFINE', 'DEMOTE', 'RETIRE'].includes(action)) {
          skipped.push({ id, kind: 'invalid_action', detail: `unknown action ${action || '(empty)'}` })
          continue
        }
        const reason = typeof raw.reason === 'string' ? raw.reason.trim() : ''
        if (action === 'KEEP') {
          const before = { text: target.text, kind: target.kind }
          target.lastReviewedAt = nowIso
          kept += 1
          applied.push({ id, action: 'KEEP', reason })
          events.push({
            at: nowIso,
            actor,
            action: 'review_keep',
            entryId: id,
            before,
            after: { text: target.text, kind: target.kind, lastReviewedAt: nowIso },
            reason,
            sessionId: null,
            reviewRunId: runId,
          })
          continue
        }
        if (contentChanges >= maxChanges) {
          skipped.push({ id, kind: 'max_changes', detail: `at most ${maxChanges} content changes per run` })
          continue
        }
        if (action === 'REFINE') {
          const text = typeof raw.text === 'string' ? raw.text : (typeof raw.content === 'string' ? raw.content : '')
          const result = validateCoreContent(text, this.config)
          if (!result.ok) {
            skipped.push({ id, kind: result.reasonCode, detail: result.message })
            continue
          }
          if (result.text === normalizeCoreText(target.text)) {
            skipped.push({ id, kind: 'unchanged', detail: 'refined text is unchanged' })
            continue
          }
          if (detectWorkspaceSpecific(result.text, workspaces)) {
            skipped.push({ id, kind: 'workspace_specific', detail: 'refine cannot become workspace-specific' })
            continue
          }
          if (detectTransient(result.text)) {
            skipped.push({ id, kind: 'transient_content', detail: 'refine cannot become transient' })
            continue
          }
          const duplicate = this._duplicateCheck(draft, target.kind, result.text, target.id)
          if (duplicate) {
            skipped.push({ id, kind: duplicate.reasonCode, detail: `similar to ${duplicate.entryId}` })
            continue
          }
          const before = { text: target.text, kind: target.kind }
          const previousUpdatedAt = target.updatedAt
          const previousReviewedAt = target.lastReviewedAt
          target.text = result.text
          target.updatedAt = nowIso
          target.lastReviewedAt = nowIso
          const trial = measureCore(draft, this.config, { frontmatter, language: this.language })
          if (trial.over) {
            target.text = before.text
            target.updatedAt = previousUpdatedAt
            target.lastReviewedAt = previousReviewedAt
            skipped.push({ id, kind: 'budget', detail: 'refine would exceed core budget' })
            continue
          }
          contentChanges += 1
          applied.push({ id, action: 'REFINE', reason })
          events.push({
            at: nowIso,
            actor,
            action: 'review_refine',
            entryId: id,
            before,
            after: { text: target.text, kind: target.kind },
            reason,
            sessionId: null,
            reviewRunId: runId,
          })
          continue
        }
        const before = { text: target.text, kind: target.kind, status: target.status }
        target.status = action === 'DEMOTE' ? 'archived' : 'retired'
        target.updatedAt = nowIso
        target.lastReviewedAt = nowIso
        archives.push({ entry: target, reason, reviewRunId: runId })
        contentChanges += 1
        applied.push({ id, action, reason })
        events.push({
          at: nowIso,
          actor,
          action: action === 'DEMOTE' ? 'review_demote' : 'review_retire',
          entryId: id,
          before,
          after: { text: target.text, kind: target.kind, status: target.status },
          reason,
          sessionId: null,
          reviewRunId: runId,
        })
      }

      const plan = measureCore(draft, this.config, { frontmatter, language: this.language })
      const contentChanged = contentChanges > 0 && plan.visibleText !== beforePlan.visibleText
      const pressurePreview = this._clearPressureIfWithin(
        plan,
        { ...reviewState, pressure: reviewState.pressure ? { ...reviewState.pressure } : null },
      )
      const pressureCleared = pressurePreview.cleared
      const nextPressure = pressurePreview.state.pressure

      const summary = this._reviewSummary({ applied, skipped, contentChanges, kept, pressureCleared, pressure: nextPressure })

      if (dryRun) {
        return {
          ok: true,
          applied,
          skipped,
          changed: contentChanged,
          pressureCleared,
          pressure: nextPressure,
          state: reviewState,
          dryRun: true,
          bytes: plan.bytes,
          limit: plan.limit,
          sections: plan.sections,
          summary,
        }
      }

      const metadataChanged = contentChanges > 0 || kept > 0
      if (contentChanged) {
        await this._backupMemory(memoryText, nowIso)
        try {
          await this._writeArchives(archives, nowIso)
        } catch (error) {
          throw this._reject('core_write_failed', `写入归档失败，未修改 MEMORY.md：${error instanceof Error ? error.message : String(error)}`, `failed to write archive; MEMORY.md was not modified: ${error instanceof Error ? error.message : String(error)}`)
        }
        const finalIndex = {
          version: 1,
          fileHash: formatHash(sha256(plan.text)),
          nextIds: ensureNextIds(nextIds, draft),
          entries: draft,
        }
        try {
          await this.store.writeRaw('MEMORY.md', plan.text)
        } catch (error) {
          throw this._reject('core_write_failed', `写入 MEMORY.md 失败：${error instanceof Error ? error.message : String(error)}`, `failed to write MEMORY.md: ${error instanceof Error ? error.message : String(error)}`)
        }
        try {
          await this._saveIndex(finalIndex)
        } catch (error) {
          this._warn('core index save failed after review MEMORY.md write', error)
          throw this._reject('core_index_write_failed', 'MEMORY.md 已写入，但 core-index 写入失败；下一次 core 操作会按 hash 重建', 'MEMORY.md was written but core-index failed; the next core operation will reconcile from the file hash', {
            details: { memoryWritten: true, fileHash: finalIndex.fileHash },
          })
        }
      } else if (metadataChanged) {
        const finalIndex = {
          version: 1,
          fileHash: loaded.fileHash,
          nextIds: ensureNextIds(nextIds, draft),
          entries: draft,
        }
        await this._saveIndex(finalIndex)
      }
      await this._audit(events, nowIso)

      reviewState = {
        ...reviewState,
        version: 1,
        lastAttemptAt: nowIso,
        lastRunId: runId ?? reviewState.lastRunId,
        pressure: nextPressure,
        lastSummary: {
          candidates: decisions.length,
          changed: contentChanges,
          kept,
          skipped: skipped.length,
          blocked: typeof source.blocked === 'string' ? source.blocked : '',
        },
      }
      if (mode === 'pressure') {
        reviewState.lastPressureRunAt = nowIso
        if (source.periodicDue === true) reviewState.lastRunAt = nowIso
      } else {
        reviewState.lastRunAt = nowIso
      }
      await this._saveReviewState(reviewState)

      return {
        ok: true,
        applied,
        skipped,
        changed: contentChanged,
        pressureCleared,
        pressure: nextPressure,
        state: reviewState,
        dryRun: false,
        bytes: plan.bytes,
        limit: plan.limit,
        sections: plan.sections,
        summary,
      }
    })
  }

  _reviewSummary({ applied, skipped, contentChanges, kept, pressureCleared, pressure }) {
    if (this._zh) {
      const parts = [`core 复审应用 ${applied.length} 条（内容变更 ${contentChanges}，KEEP ${kept}），跳过 ${skipped.length} 条`]
      if (pressureCleared) parts.push('已解除 pressure')
      else if (pressure) parts.push(`pressure 仍待处理（${pressure.scope}，还需腾出约 ${pressure.remainingBytes ?? pressure.overByBytes ?? 0} B）`)
      return `${parts.join('；')}。`
    }
    const parts = [`core review applied ${applied.length} decision(s) (content changes ${contentChanges}, KEEP ${kept}), skipped ${skipped.length}`]
    if (pressureCleared) parts.push('pressure cleared')
    else if (pressure) parts.push(`pressure still pending (${pressure.scope}, about ${pressure.remainingBytes ?? pressure.overByBytes ?? 0} B to free)`)
    return `${parts.join('; ')}.`
  }

  async readReviewState() {
    return withRootLock(this.store.root, async () => this._readReviewStateRaw())
  }

  async getReviewState() {
    return this.readReviewState()
  }

  async updateReviewState(mutator) {
    return withRootLock(this.store.root, async () => {
      const state = await this._readReviewStateRaw()
      if (typeof mutator !== 'function') return state
      const result = await mutator(state)
      const next = this._normalizeReviewState(result && typeof result === 'object' ? result : state)
      await this._saveReviewState(next)
      return next
    })
  }

  async status() {
    const nowIso = this._nowIso()
    const limit = coreBudgetBytes(this.config?.inject?.memoryMdMaxBytes)
    const emptySections = () => Object.fromEntries(VALID_KINDS.map((kind) => [kind, { bytes: 0, entries: 0 }]))
    return withRootLock(this.store.root, async () => {
      try {
        await this.store.ensureLayout()
        const loaded = await this._loadState({ persist: true, nowIso })
        if (!loaded.ok) {
          return {
            ok: false,
            reasonCode: 'core_unavailable',
            reason: loaded.reason,
            entries: 0,
            active: 0,
            bytes: 0,
            limit,
            sections: emptySections(),
            pressure: null,
            lastCoreReviewAt: null,
            lastPressureRunAt: null,
            lastAttemptAt: null,
            lastSummary: null,
            migrationFailed: true,
          }
        }
        const measurement = measureCore(loaded.entries, this.config, { frontmatter: loaded.frontmatter, language: this.language })
        const state = await this._readReviewStateRaw()
        const activeCount = loaded.entries.filter((entry) => entry.status === 'active').length
        return {
          ok: true,
          entries: activeCount,
          active: activeCount,
          totalEntries: loaded.entries.length,
          bytes: measurement.bytes,
          limit: measurement.limit,
          sections: measurement.sections,
          pressure: state.pressure ?? null,
          lastCoreReviewAt: state.lastRunAt ?? null,
          lastPressureRunAt: state.lastPressureRunAt ?? null,
          lastAttemptAt: state.lastAttemptAt ?? null,
          lastSummary: state.lastSummary ?? null,
          migrationFailed: false,
          fileHash: loaded.fileHash,
          reviewState: state,
        }
      } catch (error) {
        this._warn('core status failed', error)
        return {
          ok: false,
          reasonCode: 'core_unavailable',
          reason: error instanceof Error ? error.message : String(error),
          entries: 0,
          active: 0,
          bytes: 0,
          limit,
          sections: emptySections(),
          pressure: null,
          lastCoreReviewAt: null,
          lastPressureRunAt: null,
          lastAttemptAt: null,
          lastSummary: null,
          migrationFailed: true,
        }
      }
    })
  }
}
