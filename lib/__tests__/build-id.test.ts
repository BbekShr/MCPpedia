import { describe, expect, it } from 'vitest'
import { buildIdFrom } from '../build-id'

const line = (hash: string, path: string) => `100644 ${hash} 0\t${path}`
const base = [
  line('aaa', 'app/page.tsx'),
  line('bbb', 'content/blog/post.mdx'),
  line('ccc', 'data/comparison-pairs.json'),
  line('ddd', 'data/blog-index.json'),
  line('eee', 'data/skills.json'),
]
const env = { NEXT_PUBLIC_SITE_URL: 'https://example.test', OTHER: '1' }
const id = (files: string[], e: Record<string, string | undefined> = env) => buildIdFrom(files.join('\n') + '\n', e)
const swap = (from: string, to: string) => base.map(l => l.replace(from, to))

describe('buildIdFrom', () => {
  it('keeps the ID when bots only change blog posts or comparison pairs', () => {
    expect(id([...swap('bbb', 'b2'), line('new', 'content/blog/new.mdx')])).toBe(id(base))
    expect(id(swap('ccc', 'c2'))).toBe(id(base))
    expect(id(swap('ddd', 'd2'))).toBe(id(base))
  })

  it('changes the ID when code or skills data changes', () => {
    expect(id(swap('aaa', 'a2'))).not.toBe(id(base))
    expect(id(swap('eee', 'e2'))).not.toBe(id(base))
    expect(id([...base, line('fff', 'content/guides/new.mdx')])).not.toBe(id(base))
  })

  it('changes with public env values and ignores the rest', () => {
    expect(id(base, { ...env, NEXT_PUBLIC_SITE_URL: 'https://other.test' })).not.toBe(id(base))
    expect(id(base, { ...env, OTHER: '2' })).toBe(id(base))
  })

  it('throws instead of returning one ID for every build when git lists nothing', () => {
    expect(() => id([])).toThrow(/no source files/)
  })
})
