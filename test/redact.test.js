import test from 'node:test'
import assert from 'node:assert/strict'

import { redactSecrets } from '../src/redact.js'

test('redacts common credentials while preserving surrounding note text', () => {
  const input = [
    '部署记录：仓库密钥 ghp_abcdefghijklmnopqrstuvwxyz123456，',
    'OpenAI key sk-proj-abcdefghijklmnopqrstuvwxyz123456，',
    '密码 password=hunter2secret，',
    '请求头 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature。',
  ].join('\n')
  const result = redactSecrets(input)
  assert.ok(result.count >= 4)
  assert.match(result.text, /部署记录/)
  assert.match(result.text, /password=\[REDACTED\]/)
  assert.match(result.text, /Bearer \[REDACTED\]/)
  assert.doesNotMatch(result.text, /ghp_abcdefghijklmnopqrstuvwxyz123456/)
  assert.doesNotMatch(result.text, /sk-proj-abcdefghijklmnopqrstuvwxyz123456/)
  assert.doesNotMatch(result.text, /hunter2secret/)
  assert.ok(result.kinds.includes('github_token'))
  assert.ok(result.kinds.includes('openai_key'))
  assert.ok(result.kinds.includes('secret_assignment'))
  assert.ok(result.kinds.includes('bearer_token'))
})

test('redacts private key blocks without touching ordinary prose', () => {
  const input = '前文\n-----BEGIN OPENSSH PRIVATE KEY-----\nsecret-body\n-----END OPENSSH PRIVATE KEY-----\n后文'
  const result = redactSecrets(input)
  assert.equal(result.count, 1)
  assert.equal(result.text, '前文\n[REDACTED PRIVATE KEY]\n后文')

  const plain = redactSecrets('普通笔记：记住先给结论。')
  assert.equal(plain.count, 0)
  assert.equal(plain.text, '普通笔记：记住先给结论。')
})
