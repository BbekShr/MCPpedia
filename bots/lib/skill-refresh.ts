/**
 * Keeps existing data/skills.json entries honest. The scanner used to only
 * append, so every entry's stars and "last updated" were frozen on the day it
 * was added — the /skills page promised a freshness signal it did not have.
 * These are the pure parts of the weekly refresh; bots/scan-skills.ts does the
 * GitHub calls and the file write.
 */
import { genericInstallText, isGenericInstall, type Skill } from '../../lib/skills'
import type { GitHubRepo } from './github'

type RepoSnapshot = Pick<GitHubRepo, 'full_name' | 'html_url' | 'stargazers_count' | 'pushed_at' | 'archived' | 'license'>

/** Apply a fresh GitHub snapshot to one entry. Curated fields (name, tagline,
 *  category, tags, install commands) are never touched; only what GitHub is
 *  the source of truth for. A renamed/transferred repo is followed, because
 *  GitHub answers the old name with the new one. */
export function applyRepoSnapshot(skill: Skill, repo: RepoSnapshot): Skill {
  const next: Skill = {
    ...skill,
    repo: repo.full_name,
    github_url: repo.html_url,
    stars: repo.stargazers_count,
    last_updated: repo.pushed_at.slice(0, 10),
    license: repo.license?.spdx_id ?? null,
  }
  if (repo.archived) next.hidden = skill.hidden ?? 'archived'
  else if (skill.hidden === 'archived') delete next.hidden
  if (isGenericInstall(skill.install) && repo.full_name !== skill.repo) {
    next.install = { manual: genericInstallText(repo.full_name) }
  }
  return next
}

/**
 * Two entries can end up on one repo after a rename (the bot found the new
 * name and added it again). Hand-written entries that share a repo on purpose
 * — the individual skills inside anthropics/skills — carry real install
 * instructions and are kept; a bot-added placeholder entry is dropped when
 * another entry already covers its repo.
 */
export function dedupeByRepo(skills: Skill[]): Skill[] {
  const byRepo = new Map<string, Skill[]>()
  for (const s of skills) {
    const key = s.repo.toLowerCase()
    byRepo.set(key, [...(byRepo.get(key) ?? []), s])
  }
  const drop = new Set<Skill>()
  for (const group of byRepo.values()) {
    if (group.length < 2) continue
    const curated = group.filter(s => !isGenericInstall(s.install))
    const generic = group.filter(s => isGenericInstall(s.install))
    // Keep every curated entry; keep one placeholder only if nothing curated covers the repo.
    for (const s of curated.length > 0 ? generic : generic.slice(1)) drop.add(s)
  }
  return skills.filter(s => !drop.has(s))
}

/** data/skills.json keeps `tags`/`compatible_with` as one-line arrays and only
 *  breaks `install` across lines — plain `JSON.stringify(arr, null, 2)`
 *  ignores that and reformats every array multi-line, which would turn a
 *  handful of new rows into a thousand-line diff against the existing file.
 *  Mirror the file's own style instead of reformatting it. */
export function stringifySkills(skills: Skill[]): string {
  const objLines = skills.map((skill, i) => {
    const keys = Object.keys(skill) as (keyof Skill)[]
    const fieldLines = keys.map((key, ki) => {
      const value = skill[key]
      const comma = ki === keys.length - 1 ? '' : ','
      let rendered: string
      if (Array.isArray(value)) {
        rendered = `[${value.map(v => JSON.stringify(v)).join(', ')}]`
      } else if (value !== null && typeof value === 'object') {
        const innerKeys = Object.keys(value)
        const innerLines = innerKeys.map((ik, iki) => {
          const innerComma = iki === innerKeys.length - 1 ? '' : ','
          return `      ${JSON.stringify(ik)}: ${JSON.stringify((value as Record<string, unknown>)[ik])}${innerComma}`
        })
        rendered = `{\n${innerLines.join('\n')}\n    }`
      } else {
        rendered = JSON.stringify(value)
      }
      return `    ${JSON.stringify(key)}: ${rendered}${comma}`
    })
    const closer = i === skills.length - 1 ? '  }' : '  },'
    return `  {\n${fieldLines.join('\n')}\n${closer}`
  })
  return `[\n${objLines.join('\n')}\n]\n`
}
