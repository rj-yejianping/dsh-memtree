/**
 * Deterministic secret redaction for free-form memory notes.
 *
 * Core writes reject credentials before they reach disk; daily notes and digest
 * files are free-form and may legitimately contain commands or logs, so they
 * are redacted instead of rejected. The redactor is intentionally conservative
 * and never depends on a model or network call.
 *
 * @module dsh-memtree/redact
 */

const RULES = [
  {
    kind: 'private_key',
    pattern: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
    replace: () => '[REDACTED PRIVATE KEY]',
  },
  {
    kind: 'bearer_token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
    replace: () => 'Bearer [REDACTED]',
  },
  {
    kind: 'secret_assignment',
    pattern: /\b((?:[A-Za-z0-9_-]*(?:api[_-]?key|secret|token|password|passwd|access[_-]?key)))\s*([:=])\s*(["']?)([^\s"'`]{6,})\3/gi,
    replace: (match, key, separator, quote, value) => {
      if (value.startsWith('[REDACTED')) return match
      return `${key}${separator}${quote}[REDACTED]${quote}`
    },
  },
  {
    kind: 'openai_key',
    pattern: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}\b/g,
    replace: () => '[REDACTED]',
  },
  {
    kind: 'github_token',
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
    replace: () => '[REDACTED]',
  },
  {
    kind: 'aws_access_key',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: () => '[REDACTED]',
  },
  {
    kind: 'google_api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    replace: () => '[REDACTED]',
  },
  {
    kind: 'slack_token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replace: () => '[REDACTED]',
  },
]

/**
 * Redact common credential shapes from one text.
 *
 * @param {unknown} input - text to scan.
 * @returns {{text: string, count: number, kinds: string[]}} redacted text and summary.
 */
export function redactSecrets(input) {
  let text = String(input ?? '')
  let count = 0
  const kinds = []
  for (const rule of RULES) {
    rule.pattern.lastIndex = 0
    const next = text.replace(rule.pattern, (...args) => {
      const replaced = rule.replace(...args)
      if (replaced !== args[0]) {
        count += 1
        if (!kinds.includes(rule.kind)) kinds.push(rule.kind)
      }
      return replaced
    })
    rule.pattern.lastIndex = 0
    text = next
  }
  return { text, count, kinds }
}
