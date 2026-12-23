/**
 * Assistant reply citation accounting for memory maintenance.
 *
 * This is a cheap deterministic signal, not an exact usage meter: it records
 * which core entry IDs or memory file paths a final assistant reply mentions.
 * Only counts and refs are stored; the reply text is never persisted.
 *
 * @module dsh-memtree/citation-stats
 */

const CORE_REF_RE = /\b[PRCF]-\d{3}\b/g
const MEMORY_PATH_RE = /(?:MEMORY\.md|(?:memory|digest)\/[A-Za-z0-9_.\-/]+\.md)/g
const MAX_RECENT = 100

/**
 * Extract memory references from one assistant reply.
 * @param {unknown} input - assistant text.
 * @returns {string[]} sorted unique refs.
 */
export function scanCitations(input) {
  const text = String(input ?? '')
  const refs = new Set()
  for (const match of text.matchAll(CORE_REF_RE)) refs.add(match[0])
  for (const match of text.matchAll(MEMORY_PATH_RE)) refs.add(match[0])
  return [...refs].sort()
}

/**
 * Extract the latest assistant text for one turn from the session event log.
 * @param {object|undefined} agent - live Agent.
 * @param {number} [turn] - optional turn filter.
 * @returns {string} latest assistant text, or '' when unavailable.
 */
export function latestAssistantText(agent, turn) {
  let events = []
  try {
    events = agent?.session?.snapshotEvents?.(0) ?? []
  } catch {
    return ''
  }
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event?.type !== 'assistant/message') continue
    if (Number.isFinite(turn) && Number.isFinite(Number(event.data?.turn)) && Number(event.data.turn) !== turn) continue
    const message = event.data?.message ?? event.message
    const content = Array.isArray(message?.content) ? message.content : []
    const text = content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n').trim()
    if (text.length > 0) return text
  }
  return ''
}

export class CitationStatsStore {
  /**
   * @param {object} options - dependencies.
   * @param {import('./store.js').MemoryStore} options.store - memory store.
   * @param {() => Date} [options.now] - clock.
   */
  constructor({ store, now = () => new Date() } = {}) {
    if (!store || typeof store.loadMeta !== 'function') throw new Error('CitationStatsStore requires a MemoryStore')
    this.store = store
    this.now = now
    this.writeChain = Promise.resolve()
  }

  async read() {
    let value
    try {
      value = await this.store.loadMeta('citation-stats')
    } catch {
      value = undefined
    }
    return {
      totalTurns: Math.max(0, Number(value?.totalTurns) || 0),
      repliesWithCitations: Math.max(0, Number(value?.repliesWithCitations) || 0),
      totalCitations: Math.max(0, Number(value?.totalCitations) || 0),
      byRef: value && typeof value.byRef === 'object' && value.byRef !== null ? { ...value.byRef } : {},
      recent: Array.isArray(value?.recent) ? value.recent.slice(-MAX_RECENT) : [],
      updatedAt: typeof value?.updatedAt === 'string' ? value.updatedAt : null,
    }
  }

  /**
   * Record one assistant reply's refs.
   * @param {{sessionId?: string, turn?: number, replyText: string}} input - reply data.
   * @returns {Promise<{totalTurns: number, repliesWithCitations: number, totalCitations: number, byRef: Record<string, number>, refs: string[], updatedAt: string}>} updated stats.
   */
  record({ sessionId, turn, replyText } = {}) {
    const run = this.writeChain.catch(() => {}).then(async () => {
      const stats = await this.read()
      const refs = scanCitations(replyText)
      stats.totalTurns += 1
      if (refs.length > 0) stats.repliesWithCitations += 1
      stats.totalCitations += refs.length
      for (const ref of refs) stats.byRef[ref] = (Number(stats.byRef[ref]) || 0) + 1
      const at = this.now().toISOString()
      stats.recent.push({ at, sessionId: typeof sessionId === 'string' ? sessionId : null, turn: Number.isFinite(turn) ? turn : null, refs })
      stats.recent = stats.recent.slice(-MAX_RECENT)
      stats.updatedAt = at
      await this.store.saveMeta('citation-stats', { version: 1, ...stats })
      return { ...stats, refs }
    })
    this.writeChain = run
    return run
  }
}
