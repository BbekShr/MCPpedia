import { describe, it, expect, vi, afterEach } from 'vitest'
import { decideStarAttribution, normalizeRepoUrl, repoKey, isRepoSubdirectoryUrl, fetchNpmRepositoryDirectory, fetchNpmRepositoryUrl, npmRepoMatchesGithub } from '@/bots/lib/star-attribution'

describe('normalizeRepoUrl', () => {
  // npm writes `git+https://…​.git`, GitHub writes `https://…`, and both must
  // collapse to the same key or the shared-repo census undercounts and the
  // inherited stars survive.
  it('collapses npm and GitHub spellings of one repo', () => {
    const forms = [
      'git+https://github.com/facebook/react.git',
      'https://github.com/facebook/react',
      'https://github.com/facebook/react/',
      'git://github.com/facebook/react.git',
      'git@github.com:facebook/react.git',
      'HTTPS://GitHub.com/Facebook/React',
    ]
    const keys = new Set(forms.map(normalizeRepoUrl))
    expect(keys.size).toBe(1)
    expect([...keys][0]).toBe('github.com/facebook/react')
  })

  it('returns null for nothing', () => {
    expect(normalizeRepoUrl(null)).toBeNull()
    expect(normalizeRepoUrl(undefined)).toBeNull()
    expect(normalizeRepoUrl('')).toBeNull()
  })

  it('keeps distinct repos distinct', () => {
    expect(normalizeRepoUrl('https://github.com/a/one')).not.toBe(normalizeRepoUrl('https://github.com/a/two'))
  })
})

describe('decideStarAttribution', () => {
  it('credits a server that is its own repo', () => {
    expect(decideStarAttribution({ npmDirectory: null, serversSharingRepo: 1 }))
      .toEqual({ attribute: true, reason: 'own-repo' })
  })

  // eslint-plugin-react-hooks lives at packages/eslint-plugin-react-hooks in
  // facebook/react and was credited with all 248,006 of the monorepo's stars.
  it('withholds stars from a declared monorepo subdirectory', () => {
    const v = decideStarAttribution({ npmDirectory: 'packages/eslint-plugin-react-hooks', serversSharingRepo: 1 })
    expect(v.attribute).toBe(false)
    expect(v.reason).toBe('monorepo-subdirectory')
  })

  // babel/babel and modelcontextprotocol/servers declare no directory, so the
  // census is the only thing standing between them and 43,985 stars apiece.
  it('withholds stars when several servers claim the same repo', () => {
    const v = decideStarAttribution({ npmDirectory: null, serversSharingRepo: 3 })
    expect(v.attribute).toBe(false)
    expect(v.reason).toBe('repo-shared-by-multiple-servers')
  })

  it('treats a root directory declaration as owning the repo', () => {
    for (const dir of ['.', '/', './', '']) {
      expect(decideStarAttribution({ npmDirectory: dir, serversSharingRepo: 1 }).attribute).toBe(true)
    }
  })

  // A registry hiccup returns null. Reading that as "monorepo package" would
  // zero a legitimate count on a transient network failure, so the default has
  // to stay permissive.
  it('defaults to attributing when the npm lookup yields nothing', () => {
    expect(decideStarAttribution({}).attribute).toBe(true)
    expect(decideStarAttribution({ npmDirectory: null }).attribute).toBe(true)
  })

  it('prefers the directory reason when both signals fire', () => {
    expect(decideStarAttribution({ npmDirectory: 'packages/vite', serversSharingRepo: 4 }).reason)
      .toBe('monorepo-subdirectory')
  })
})

// Babel's packuments store the url as `…/babel/babel/tree/master/packages/<pkg>`
// and declare no `directory`. Keyed on the full url, each package got its own
// census entry, the shared count stayed 1, and every package was credited with
// babel/babel's 44,078 stars.
describe('subdirectory github urls', () => {
  const babel = 'https://github.com/babel/babel/tree/master/packages/babel-plugin-syntax-object-rest-spread'

  it('withholds stars from a /tree/<branch>/<path> url with no npm directory', () => {
    expect(decideStarAttribution({ githubUrl: babel, npmDirectory: null, serversSharingRepo: 1 }))
      .toEqual({ attribute: false, reason: 'monorepo-subdirectory' })
  })

  it('recognises the url form across case, trailing slash and fragments', () => {
    expect(isRepoSubdirectoryUrl(babel)).toBe(true)
    expect(isRepoSubdirectoryUrl('HTTPS://GitHub.com/Babel/Babel/tree/main/packages/x/')).toBe(true)
    expect(isRepoSubdirectoryUrl('https://www.github.com/acme/mono/tree/main/src/mcp#readme')).toBe(true)
  })

  it('still credits a plain repo url', () => {
    for (const url of ['https://github.com/acme/widget', 'https://github.com/acme/widget#readme', 'git+https://github.com/acme/widget.git']) {
      expect(isRepoSubdirectoryUrl(url)).toBe(false)
      expect(decideStarAttribution({ githubUrl: url, npmDirectory: null, serversSharingRepo: 1 }))
        .toEqual({ attribute: true, reason: 'own-repo' })
    }
  })

  // `/tree/<branch>` with nothing after it is the repo root, not a subdirectory.
  it('treats a bare /tree/<branch> url as the repo root', () => {
    expect(isRepoSubdirectoryUrl('https://github.com/acme/widget/tree/main')).toBe(false)
    expect(isRepoSubdirectoryUrl('https://github.com/acme/widget/tree/main/')).toBe(false)
  })

  // n8n is its own repo with no directory and no second claimant: it must keep
  // its stars exactly as before.
  it('leaves an n8n-style own-repo row untouched', () => {
    expect(decideStarAttribution({ githubUrl: 'https://github.com/n8n-io/n8n', npmDirectory: null, serversSharingRepo: 1 }))
      .toEqual({ attribute: true, reason: 'own-repo' })
  })

  it('reduces a /tree/ url to the same census key as its repo', () => {
    expect(repoKey(babel)).toBe('github.com/babel/babel')
    expect(repoKey('git+https://github.com/Babel/babel.git')).toBe('github.com/babel/babel')
    expect(repoKey('https://www.github.com/babel/babel#readme')).toBe('github.com/babel/babel')
    expect(repoKey('https://github.com/n8n-io/n8n')).not.toBe(repoKey(babel))
    expect(repoKey(null)).toBeNull()
  })
})

describe('fetchNpmRepositoryDirectory', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  const packument = {
    'dist-tags': { latest: '1.0.0' },
    versions: { '1.0.0': { repository: { type: 'git', url: 'git+https://github.com/facebook/react.git', directory: 'packages/eslint-plugin-react-hooks' } } },
  }

  it('reads the directory off the latest version', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => packument })))
    expect(await fetchNpmRepositoryDirectory('eslint-plugin-react-hooks')).toBe('packages/eslint-plugin-react-hooks')
  })

  // npm's abbreviated packument (application/vnd.npm.install-v1+json) omits
  // `repository` entirely. Requesting it makes this function return null for
  // every package, silently disabling the monorepo signal and re-attributing
  // every inherited star count. That shipped once; this stops it shipping twice.
  it('does not request the abbreviated packument', async () => {
    const spy = vi.fn(async (_url: string, init?: { headers?: Record<string, string> }) => {
      void _url
      void init
      return { ok: true, json: async () => packument }
    })
    vi.stubGlobal('fetch', spy)
    await fetchNpmRepositoryDirectory('any-package')
    const accept = String(spy.mock.calls[0]?.[1]?.headers?.Accept ?? '')
    expect(accept).not.toContain('install-v1')
  })

  it('falls back to the top-level repository field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ repository: { directory: 'sub/pkg' } }) })))
    expect(await fetchNpmRepositoryDirectory('x')).toBe('sub/pkg')
  })

  it('returns null when the package declares no directory', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ 'dist-tags': { latest: '1.0.0' }, versions: { '1.0.0': { repository: { url: 'https://github.com/n8n-io/n8n' } } } }) })))
    expect(await fetchNpmRepositoryDirectory('n8n')).toBeNull()
  })

  // `npm_package` is often scraped off a README's tooling line. redamon was
  // stored with `prisma`, and prisma's `packages/prisma` directory zeroed the
  // stars of a repo that has nothing to do with it.
  it('ignores the directory of a package published from a different repo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => packument })))
    expect(await fetchNpmRepositoryDirectory('x', 'https://github.com/samugit83/redamon')).toBeNull()
    expect(await fetchNpmRepositoryDirectory('x', 'git+https://github.com/Facebook/react.git')).toBe('packages/eslint-plugin-react-hooks')
  })

  it('ignores a directory it cannot tie to the server repo (no repository url)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ repository: { directory: 'sub/pkg' } }) })))
    expect(await fetchNpmRepositoryDirectory('x', 'https://github.com/acme/widget')).toBeNull()
  })

  // A registry hiccup must read as "unknown", never as "monorepo package" —
  // the latter would zero a legitimate star count on a transient failure.
  it('returns null on a failed or throwing request', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })))
    expect(await fetchNpmRepositoryDirectory('x')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
    expect(await fetchNpmRepositoryDirectory('x')).toBeNull()
  })
})

describe('fetchNpmRepositoryUrl', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('reads the latest version repository url, object or string form', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ 'dist-tags': { latest: '2.0.0' }, versions: { '2.0.0': { repository: { url: 'git+https://github.com/cloudflare/workers-sdk.git' } } } }) })))
    expect(await fetchNpmRepositoryUrl('wrangler')).toBe('git+https://github.com/cloudflare/workers-sdk.git')
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ repository: 'acme/widget' }) })))
    expect(await fetchNpmRepositoryUrl('widget')).toBe('acme/widget')
  })

  it('returns null for a missing package or one with no repository', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })))
    expect(await fetchNpmRepositoryUrl('nope')).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })))
    expect(await fetchNpmRepositoryUrl('bare')).toBeNull()
  })

  // A failed lookup must stay distinguishable from "no repository", or the bot
  // drops a correct package and never selects the row again.
  it('returns undefined when the lookup itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })))
    expect(await fetchNpmRepositoryUrl('x')).toBeUndefined()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network') }))
    expect(await fetchNpmRepositoryUrl('x')).toBeUndefined()
  })
})

describe('npmRepoMatchesGithub', () => {
  it('matches the same repo across git+, .git, case and shorthand forms', () => {
    expect(npmRepoMatchesGithub('git+https://github.com/Acme/Widget.git', 'https://github.com/acme/widget')).toBe(true)
    expect(npmRepoMatchesGithub('github:acme/widget', 'https://github.com/acme/widget')).toBe(true)
    expect(npmRepoMatchesGithub('acme/widget', 'https://github.com/acme/widget')).toBe(true)
  })

  // The three reported listings: each scraped name belongs to a different repo.
  it('rejects a package published from another repository (#172, #176, #186)', () => {
    expect(npmRepoMatchesGithub('git+https://github.com/cloudflare/workers-sdk.git', 'https://github.com/seancrecord/scvd-general-store-repo')).toBe(false)
    expect(npmRepoMatchesGithub('git+https://github.com/pnpm/pnpm.git', 'https://github.com/arcmira/arcmira')).toBe(false)
  })

  it('compares the repo only, ignoring subpaths, fragments and www', () => {
    expect(npmRepoMatchesGithub('git+https://github.com/acme/mono.git', 'https://github.com/acme/mono/tree/main/packages/mcp')).toBe(true)
    expect(npmRepoMatchesGithub('https://github.com/acme/widget#readme', 'https://www.github.com/acme/widget')).toBe(true)
    expect(npmRepoMatchesGithub('https://github.com/acme/widget-two', 'https://github.com/acme/widget')).toBe(false)
  })

  it('never treats an unknown repository as a match', () => {
    expect(npmRepoMatchesGithub(null, 'https://github.com/acme/widget')).toBe(false)
    expect(npmRepoMatchesGithub(undefined, 'https://github.com/acme/widget')).toBe(false)
    expect(npmRepoMatchesGithub('https://github.com/acme/widget', null)).toBe(false)
  })
})
