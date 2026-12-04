/**
 * The fact-check gate for data-study posts.
 *
 * A draft passes only if every number it states is in the fact sheet it was
 * written from. This is deliberately strict: a rounded figure ("about 80,000")
 * or a number the writer worked out itself fails, and a failed draft is not
 * published. Anything worth saying has to be a fact in the sheet first.
 *
 * What it cannot catch: a number spelled out in words ("half", "one in
 * twenty"), and a correct number attached to the wrong claim. The prompt asks
 * for digits; the second is what the sheet's own labels are for.
 */

import type { FactSheet } from './data-study'

export interface FactCheckResult {
  ok: boolean
  errors: string[]
}

/** Integers this small are counts of things in the prose ("three changes"). */
const FREE_INTEGER_MAX = 10

const SUFFIX: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, billion: 1e9 }

// A number: digits with optional thousands commas and decimals, an optional
// magnitude word, not glued to a letter or to another number on its left.
const NUMBER = /(?<![\w.,-])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(k|m|thousand|million|billion)\b)?/gi

function canonical(n: number): string {
  return String(Math.round(n * 1000) / 1000)
}

/** Remove the parts of a draft where digits are not claims. */
function claimsOnly(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/<Chart\b[^>]*\/?>/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^(\s*#{1,6}\s*)\d+\.\s/gm, '$1')
    .replace(/^\s*\d+\.\s/gm, ' ')
}

export function extractNumbers(text: string): number[] {
  const out: number[] = []
  for (const m of claimsOnly(text).matchAll(NUMBER)) {
    const base = parseFloat((m[1] + (m[2] || '')).replace(/,/g, ''))
    const mult = m[3] ? SUFFIX[m[3].toLowerCase()] : 1
    out.push(base * mult)
  }
  return out
}

/** Every number the sheet states, in its facts, its wording and its charts. */
export function allowedNumbers(sheet: FactSheet): Set<string> {
  const allowed = new Set<string>()
  const add = (n: number) => allowed.add(canonical(n))
  const addText = (s: string) => extractNumbers(s).forEach(add)

  for (const f of sheet.facts) {
    add(f.value)
    addText(f.label)
  }
  addText(sheet.question)
  addText(sheet.method)
  sheet.limits.forEach(addText)
  for (const c of sheet.charts) {
    addText(c.title)
    addText(c.caption)
    addText(JSON.stringify(c.spec.data ?? []))
  }
  // The date of the count, however it is written out: 2026-12-03, 3 December 2026.
  const [y, mo, d] = sheet.asOf.split('-').map(Number)
  ;[y, mo, d].filter(Number.isFinite).forEach(add)
  return allowed
}

/**
 * Check a draft against its fact sheet. `body` is the article MDX; `extra` is
 * any other bot-written text that ships with it (title, description, hook).
 */
export function factCheck(body: string, sheet: FactSheet, extra: string[] = []): FactCheckResult {
  const errors: string[] = []
  const allowed = allowedNumbers(sheet)

  const unknown = new Set<string>()
  for (const n of extractNumbers([body, ...extra].join('\n'))) {
    if (Number.isInteger(n) && n >= 0 && n <= FREE_INTEGER_MAX) continue
    if (!allowed.has(canonical(n))) unknown.add(canonical(n))
  }
  if (unknown.size > 0) {
    errors.push(`numbers not in the fact sheet: ${[...unknown].join(', ')}`)
  }

  const chartIds = new Set(sheet.charts.map(c => c.id))
  const used = [...body.matchAll(/<Chart\b[^>]*\bid="([^"]*)"/g)].map(m => m[1])
  for (const id of used) {
    if (!chartIds.has(id)) errors.push(`<Chart id="${id}"> is not a chart in the fact sheet`)
  }
  if (used.length === 0) errors.push('the article uses no <Chart>')
  if ((body.match(/<Chart\b/g) || []).length !== used.length) errors.push('a <Chart> is missing its id')

  if ((body.match(/<KeyFindings>/g) || []).length !== 1) errors.push('the article needs exactly one <KeyFindings> block')
  if (/<Method\b/.test(body)) errors.push('the article must not write its own <Method> block')

  // Study posts take string props only, so a brace outside a code block is
  // either a JS expression or a typo. Both break or bypass the MDX compile.
  const prose = body.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`\n]*`/g, ' ')
  if (/[{}]/.test(prose)) errors.push('curly braces outside a code block')
  if (/<(script|style|iframe|img|maya-chart)\b/i.test(prose)) errors.push('raw HTML elements are not allowed')
  if (/^\s*(import|export)\s/m.test(prose)) errors.push('import/export statements are not allowed')

  return { ok: errors.length === 0, errors }
}
