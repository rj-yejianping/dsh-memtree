import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MemoryStore } from '../src/store.js'

test('ensureLayout seeds a header-only MEMORY.md, not a filled-in template', async () => {
  // Regression: the seed used to carry an example line plus three "none yet"
  // placeholders, and every Agent mode that never recorded anything inherited it
  // and injected it on every turn.
  const root = await mkdtemp(join(tmpdir(), 'memtree-layout-'))
  try {
    const store = new MemoryStore({ root })
    await store.ensureLayout()
    const text = await readFile(join(root, 'MEMORY.md'), 'utf8')
    assert.match(text, /^---\nsummary: /)
    assert.match(text, /read_when: /)
    assert.doesNotMatch(text, /新能源汽车|new-energy vehicle/)
    assert.doesNotMatch(text, /暂无|none yet/)
    assert.doesNotMatch(text, /^## /m)
    // Nothing for the user to clean up later: a header and a title only.
    assert.ok(text.trim().split('\n').length <= 8, `seed grew: ${text}`)

    // Re-running the layout pass must not rewrite an existing core file.
    await store.writeMemoryMd(`${text}\n- 用户偏好：结论先行。\n`)
    await store.ensureLayout()
    assert.match(await readFile(join(root, 'MEMORY.md'), 'utf8'), /结论先行/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
