/**
 * The fact-check gate for data-study posts.
 *
 * A draft passes only if every number it states is in the fact sheet it was
 * written from. This is deliberately strict: a rounded figure ("about 80,000")
 * or a number the writer worked out itself fails, and a failed draft is not
 * published. Anything worth saying has to be a fact in the sheet first.
 *
 * Every number in a draft is read with its unit, and must be one of:
 *   - a percentage that is a percent fact in the sheet;
 *   - a plain number that is a count fact or a chart value in the sheet;
 *   - a threshold from the sheet's wording, with the same unit word close
 *     after it ("90 days", "10 or more stars"; never "90%" or "90 servers");
 *   - a whole number up to ten used for plain counting ("three changes"),
 *     not as a share, a ratio or a multiple.
 * Dates pass only if the sheet states them, written in full.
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
// ...but not when they are dressed as a measurement: "9 in 10", "9 of 10",
// "9-in-10", "9/10", "7x", "7×", "5-times", "31 to 1".
const MEASURE_AFTER = /^\s*-?\s*(x\b|×|times\b|fold\b|in[\s-]+\d|of\s+(every\s+)?\d|out\s+of\b|\/\s*\d|to\s+\d)/i

/** A percentage, however it is written. */
const PERCENT_AFTER = /^\s*(%|percent|per\s+cent|pct\b|percentage)/i

/** The words that make a number a threshold and not a result. */
const UNIT = /^(day|star|point)s?$/i
/** How many words after a threshold its unit may sit ("10 or more stars"). */
const UNIT_REACH = 4

/** The only components a study draft may use. Everything else, HTML included, is refused. */
const ALLOWED_TAGS = new Set(['KeyFindings', 'Chart', 'Callout'])

const SUFFIX: Record<string, number> = {
  k: 1e3, hundred: 1e2, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, billion: 1e9, trillion: 1e12,
}

// A number: digits with optional thousands commas and decimals, an optional
// magnitude word. Not glued to a letter or another digit on its left. An
// underscore, hyphen, comma or dot on the left does NOT hide it ("_55,000_",
// "12-48%", "top-5000", ".5").
const NUMBER = /(?<![A-Za-z0-9])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(k|m|bn|hundred|thousand|million|billion|trillion)\b)?/gi

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g

function canonical(n: number): string {
  return String(Math.round(Math.abs(n) * 1000) / 1000)
}

interface Token {
  value: number
  percent: boolean
  /** The unit word found within UNIT_REACH words after the number, singular, or "". */
  unit: string
  /** The text right after the number, for the small-integer rule. */
  after: string
}

/** Remove link targets and chart tags: digits there are addresses, not claims. */
function claimsOnly(text: string): string {
  return text
    .replace(/ /g, ' ')
    .replace(/<Chart\b[^>]*\/?>/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
}

function tokens(text: string): Token[] {
  const clean = claimsOnly(text)
  const out: Token[] = []
  for (const m of clean.matchAll(NUMBER)) {
    const base = parseFloat((m[1] + (m[2] || '')).replace(/,/g, ''))
    const mult = m[3] ? SUFFIX[m[3].toLowerCase()] : 1
    const after = clean.slice((m.index ?? 0) + m[0].length)
    // Words up to the end of the clause: a unit in the next sentence is not this number's unit.
    const words = (after.match(/^[^.,;:!?()\n]*/)?.[0] ?? '').match(/[A-Za-z]+/g) ?? []
    const unit = words.slice(0, UNIT_REACH).find(w => UNIT.test(w)) ?? ''
    out.push({
      value: base * mult,
      percent: PERCENT_AFTER.test(after),
      unit: unit.toLowerCase().replace(/s$/, ''),
      after,
    })
  }
  return out
}

export function extractNumbers(text: string): number[] {
  return tokens(text).map(t => t.value)
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Patterns for every way a draft may write one of the sheet's dates. */
function datePatterns(iso: string): RegExp[] {
  const [y, m, d] = iso.split('-').map(Number)
  const month = MONTHS[m - 1]
  const whole = (s: string) => new RegExp(`(?<![\\d-])${escapeRe(s)}(?![\\d-])`, 'g')
  if (!month) return [whole(iso)]
  return [
    whole(iso),
    whole(`${d} ${month} ${y}`),
    whole(`${month} ${d}, ${y}`),
    // "December 2026" alone, never as the tail of a different day ("13 December 2026").
    new RegExp(`(?<!\\d\\s?)${month} ${y}(?!\\d)`, 'g'),
  ]
}

export interface Allowed {
  /** Count facts and chart values. A plain number must be one of these. */
  counts: Set<string>
  /** Percent facts. A percentage must be one of these. */
  percents: Set<string>
  /** Thresholds from the sheet's wording, as "number unit" ("90 day", "10 star"). */
  thresholds: Set<string>
  /** Patterns for the dates the sheet states. */
  dates: RegExp[]
}

export function allowedNumbers(sheet: FactSheet): Allowed {
  const counts = new Set<string>()
  const percents = new Set<string>()
  const thresholds = new Set<string>()
  const wording = [sheet.question, sheet.method, ...sheet.limits, ...sheet.facts.map(f => f.label), ...sheet.charts.flatMap(c => [c.title, c.caption])]

  for (const f of sheet.facts) (f.unit === 'percent' ? percents : counts).add(canonical(f.value))

  // Chart DATA values are measured values; a category label such as
  // "31 to 90 days" is wording. A chart's value is a percentage when the same
  // number is a percent fact, which every chart value is required to be
  // (see the "every chart value is also a stated fact" test).
  const rows = sheet.charts.flatMap(c => (Array.isArray(c.spec.data) ? (c.spec.data as Array<Record<string, unknown>>) : []))
  for (const row of rows) {
    for (const v of Object.values(row)) {
      if (typeof v === 'number' && !percents.has(canonical(v))) counts.add(canonical(v))
      else if (typeof v === 'string') wording.push(v)
    }
  }

  const text = wording.join('\n')
  const isoDates = new Set<string>([sheet.asOf, ...(text.match(ISO_DATE) ?? [])])
  for (const t of tokens(text.replace(ISO_DATE, ' '))) {
    if (t.unit && !t.percent) thresholds.add(`${canonical(t.value)} ${t.unit}`)
  }
  return { counts, percents, thresholds, dates: [...isoDates].flatMap(datePatterns) }
}

/**
 * Check a draft against its fact sheet. `body` is the article MDX; `extra` is
 * any other bot-written text that ships with it (title, description, hook).
 */
export function factCheck(body: string, sheet: FactSheet, extra: string[] = []): FactCheckResult {
  const errors: string[] = []
  const allowed = allowedNumbers(sheet)

  let text = [body, ...extra].join('\n')
  // Only ASCII digits are read below, so any other digit would be invisible.
  if (/[^\P{Nd}0-9]/u.test(text)) errors.push('non-ASCII digits are not allowed')
  for (const date of allowed.dates) text = text.replace(date, ' ')

  const unknown = new Set<string>()
  for (const t of tokens(text)) {
    const key = canonical(t.value)
    if (t.percent) {
      if (!allowed.percents.has(key)) unknown.add(`${key}%`)
      continue
    }
    if (allowed.counts.has(key)) continue
    if (t.unit && allowed.thresholds.has(`${key} ${t.unit}`)) continue
    if (Number.isInteger(t.value) && t.value <= FREE_INTEGER_MAX && !MEASURE_AFTER.test(t.after)) continue
    unknown.add(key)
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

  // The draft is model output and MDX is executable, so the checks below look
  // at the WHOLE body, code blocks included: a study has no reason to contain
  // code, and anything hidden from these checks by a fence or a backtick could
  // still be live to the MDX compiler.
  if (/[{}]/.test(body)) errors.push('curly braces are not allowed')
  if (/^\s*(import|export)\s/m.test(body)) errors.push('import/export statements are not allowed')
  const tags = new Set([...body.matchAll(/<\/?\s*([A-Za-z][\w.-]*)/g)].map(m => m[1]))
  for (const tag of tags) {
    if (!ALLOWED_TAGS.has(tag)) errors.push(`<${tag}> is not allowed; only ${[...ALLOWED_TAGS].join(', ')}`)
  }
  // Links stay on the site: a study cites the catalog, not the open web.
  for (const m of body.matchAll(/\]\(([^)\s]*)/g)) {
    if (!/^\/(?!\/)/.test(m[1])) errors.push(`link to "${m[1]}" is not a site-relative path`)
  }
  if (/\b[a-z][a-z0-9+.-]*:\/\//i.test(body) || /(^|[\s(<])\/\/\w/.test(body)) errors.push('URLs are not allowed; link to site pages by path')
  if (/^\s*\[[^\]]+\]:\s/m.test(body)) errors.push('reference-style links are not allowed')

  return { ok: errors.length === 0, errors }
}
