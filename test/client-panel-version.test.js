import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('panel header version matches the published package version', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
  const match = client.match(/const PANEL_VERSION = '([^']+)'/)
  assert.ok(match, 'PANEL_VERSION constant should exist in client.js')
  assert.equal(match[1], pkg.version)
})
