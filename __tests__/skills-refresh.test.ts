import { describe, it, expect } from 'vitest'
import { applyRepoSnapshot, dedupeByRepo, stringifySkills } from '../bots/lib/skill-refresh'
import {
  genericInstallText,
  getAllSkills,
  getInstallCommand,
  getSkillFreshness,
  type Skill,
} from '../lib/skills'

const base: Skill = {
  slug: 'demo',
  name: 'Demo',
  tagline: 'A demo skill.',
  repo: 'old-owner/demo',
  github_url: 'https://github.com/old-owner/demo',
  author: 'old-owner',
  author_type: 'community',
  license: 'MIT',
  stars: 10,
  last_updated: '2026-01-01',
  category: 'other',
  tags: ['a'],
  compatible_with: ['claude-code'],
  type: 'skill',
  install: { manual: genericInstallText('old-owner/demo') },
}

const snap = {
  full_name: 'new-owner/demo',
  html_url: 'https://github.com/new-owner/demo',
  stargazers_count: 99,
  pushed_at: '2026-11-30T08:00:00Z',
  archived: false,
  license: { spdx_id: 'Apache-2.0' },
}

describe('applyRepoSnapshot', () => {
  it('refreshes the fields GitHub owns and follows a rename', () => {
    const next = applyRepoSnapshot(base, snap)
    expect(next).toMatchObject({
      repo: 'new-owner/demo',
      github_url: 'https://github.com/new-owner/demo',
      stars: 99,
      last_updated: '2026-11-30',
      license: 'Apache-2.0',
      install: { manual: genericInstallText('new-owner/demo') },
    })
  })

  it('never touches curated fields or a hand-written install', () => {
    const curated: Skill = { ...base, install: { claude_code: '/plugin install demo' }, featured: true }
    const next = applyRepoSnapshot(curated, snap)
    expect(next.install).toEqual({ claude_code: '/plugin install demo' })
    expect(next).toMatchObject({ slug: 'demo', name: 'Demo', tagline: 'A demo skill.', category: 'other', tags: ['a'], featured: true })
  })

  it('hides an archived repo and un-hides it if it is unarchived', () => {
    const hidden = applyRepoSnapshot(base, { ...snap, archived: true })
    expect(hidden.hidden).toBe('archived')
    expect(applyRepoSnapshot(hidden, snap).hidden).toBeUndefined()
  })

  it('leaves a curation hide in place whatever GitHub says', () => {
    const notASkill: Skill = { ...base, hidden: 'not-a-skill' }
    expect(applyRepoSnapshot(notASkill, snap).hidden).toBe('not-a-skill')
    expect(applyRepoSnapshot(notASkill, { ...snap, archived: true }).hidden).toBe('not-a-skill')
  })

  it('records a null license when GitHub reports none', () => {
    expect(applyRepoSnapshot(base, { ...snap, license: null }).license).toBeNull()
  })
})

describe('dedupeByRepo', () => {
  const generic = (slug: string, repo: string): Skill => ({ ...base, slug, repo, install: { manual: genericInstallText(repo) } })
  const curated = (slug: string, repo: string): Skill => ({ ...base, slug, repo, install: { manual: 'npx demo init' } })

  it('drops a bot placeholder when a curated entry covers the same repo', () => {
    const out = dedupeByRepo([curated('a', 'o/r'), generic('a-2', 'O/R')])
    expect(out.map(s => s.slug)).toEqual(['a'])
  })

  it('keeps the first of two placeholders on one repo', () => {
    const out = dedupeByRepo([generic('a', 'o/r'), generic('a-2', 'o/r')])
    expect(out.map(s => s.slug)).toEqual(['a'])
  })

  it('keeps curated entries that share a repo on purpose', () => {
    const out = dedupeByRepo([curated('pdf', 'anthropics/skills'), curated('docx', 'anthropics/skills')])
    expect(out).toHaveLength(2)
  })

  it('leaves entries on distinct repos alone', () => {
    expect(dedupeByRepo([generic('a', 'o/a'), generic('b', 'o/b')])).toHaveLength(2)
  })
})

describe('stringifySkills', () => {
  it('round-trips through JSON.parse', () => {
    const skills = [base, { ...base, slug: 'b', hidden: 'archived' as const }]
    expect(JSON.parse(stringifySkills(skills))).toEqual(skills)
  })
})

describe('getInstallCommand', () => {
  it('prefers a documented Claude Code command', () => {
    expect(getInstallCommand({ ...base, install: { claude_code: '/plugin marketplace add o/r', manual: 'See README' } })).toEqual({
      command: '/plugin marketplace add o/r',
      where: 'Claude Code',
      universal: false,
    })
  })

  it('uses a runnable manual command', () => {
    expect(getInstallCommand({ ...base, install: { manual: 'npx demo init' } })).toMatchObject({
      command: 'npx demo init',
      where: 'Terminal',
      universal: false,
    })
  })

  it('falls back to the skills CLI when the instructions are prose', () => {
    for (const manual of [genericInstallText(base.repo), 'See repo README for setup.', 'git clone https://github.com/o/r — see README']) {
      expect(getInstallCommand({ ...base, install: { manual } })).toEqual({
        command: 'npx skills add old-owner/demo',
        where: 'Terminal',
        universal: true,
      })
    }
  })

  it('targets one skill inside a collection repo', () => {
    const pdf: Skill = { ...base, repo: 'anthropics/skills', install: { manual: 'Copy skills/pdf/ from anthropics/skills into your .claude/skills/ directory.' } }
    expect(getInstallCommand(pdf)?.command).toBe('npx skills add anthropics/skills --skill pdf')
  })

  it('offers nothing for a marketplace with no runnable command', () => {
    expect(getInstallCommand({ ...base, type: 'marketplace', install: { manual: 'Browse the README.' } })).toBeNull()
  })
})

describe('getSkillFreshness', () => {
  const now = new Date('2026-12-01')
  it('buckets by days since the last push', () => {
    expect(getSkillFreshness({ last_updated: '2026-10-01' }, now)).toBe('active')
    expect(getSkillFreshness({ last_updated: '2026-03-01' }, now)).toBe('quiet')
    expect(getSkillFreshness({ last_updated: '2025-06-01' }, now)).toBe('stale')
    expect(getSkillFreshness({}, now)).toBe('stale')
  })
})

describe('data/skills.json', () => {
  it('lists no hidden entry and no repo twice by accident', () => {
    const all = getAllSkills()
    expect(all.every(s => !s.hidden)).toBe(true)
    expect(dedupeByRepo(all)).toHaveLength(all.length)
  })

  it('gives every non-marketplace entry an install command', () => {
    for (const s of getAllSkills()) {
      if (s.type !== 'marketplace') expect(getInstallCommand(s), s.slug).not.toBeNull()
    }
  })
})
