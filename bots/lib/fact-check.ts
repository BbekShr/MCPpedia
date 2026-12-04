/**
 * The fact-check gate for data-study posts.
 *
 * A draft passes only if every number it states is in the fact sheet it was
 * written from. This is deliberately strict: a rounded figure ("about 80,000")
 * or a number the writer worked out itself fails, and a failed draft is not
 * published. Anything worth saying has to be a fact in the sheet first.
 *
 * Three kinds of number pass: a measured value from the sheet, used anywhere;
 * a threshold from the sheet's wording, only with the same word after it
 * ("90 days", never "90%"); and a whole number up to ten used for plain
 * counting. Dates pass only if the sheet states them.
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
// ...but not when they are dressed as a measurement: "3%", "9 in 10", "7x".
const MEASURE_AFTER = /^\s*(%|percent\b|x\b|times\b|-?fold\b|in\s+\d|out\s+of\b)/i

/** The only components a study draft may use. Everything else, HTML included, is refused. */
const ALLOWED_TAGS = new Set(['KeyFindings', 'Chart', 'Callout'])

const SUFFIX: Record<string, number> = { k: 1e3, hundred: 1e2, thousand: 1e3, m: 1e6, million: 1e6, billion: 1e9 }

// A number: digits with optional thousands commas and decimals, an optional
// magnitude word. Not glued to a letter or a decimal point on its left; a
// hyphen or comma on the left does NOT hide it ("12-48%", "top-5000").
const NUMBER = /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?:\s?(k|m|hundred|thousand|million|billion)\b)?/gi

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/g

function canonical(n: number): string {
  return String(Math.round(Math.abs(n) * 1000) / 1000)
}

interface Token {
  value: number
  /** "%", or the word that follows the number ("days", "or"), singular, or "". */
  next: string
  /** The text right after the number, for the small-integer rule. */
  after: string
}

/** Remove link targets, URLs and chart tags: digits there are addresses, not claims. */
function claimsOnly(text: string): string {
  return text
    .replace(/<Chart\b[^>]*\/?>/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/https?:\/\/\S+/g, ' ')
}

function tokens(text: string): Token[] {
  const clean = claimsOnly(text)
  const out: Token[] = []
  for (const m of clean.matchAll(NUMBER)) {
    const base = parseFloat((m[1] + (m[2] || '')).replace(/,/g, ''))
    const mult = m[3] ? SUFFIX[m[3].toLowerCase()] : 1
    const after = clean.slice((m.index ?? 0) + m[0].length)
    const word = after.startsWith('%') ? '%' : (after.match(/^[ -]*([A-Za-z]+)/)?.[1] ?? '').toLowerCase().replace(/s$/, '')
    out.push({ value: base * mult, next: word, after })
  }
  return out
}

export function extractNumbers(text: string): number[] {
  return tokens(text).map(t => t.value)
}

/** Every way a draft may write one of the sheet's dates. */
function dateForms(iso: string): string[] {
  const [y, m, d] = iso.split('-').map(Number)
  const month = MONTHS[m - 1]
  if (!month) return [iso]
  return [iso, `${d} ${month} ${y}`, `${month} ${d}, ${y}`, `${month} ${y}`]
}

export interface Allowed {
  /** Measured values: fact values and chart data. Usable anywhere. */
  values: Set<string>
  /**
   * Thresholds that appear in the sheet's wording ("90 days", "10 or more
   * stars"), keyed by number, with the word that followed each. A draft may
   * repeat a threshold only with the same word after it, so "90 days" passes
   * and "90% of servers" does not.
   */
  thresholds: Map<string, Set<string>>
  /** Dates the sheet states, in every accepted written form. */
  dates: string[]
}

export function allowedNumbers(sheet: FactSheet): Allowed {
  const values = new Set<string>()
  const thresholds = new Map<string, Set<string>>()
  const wording = [sheet.question, sheet.method, ...sheet.limits, ...sheet.facts.map(f => f.label), ...sheet.charts.flatMap(c => [c.title, c.caption])]
  const data = JSON.stringify(sheet.charts.map(c => c.spec.data ?? []))

  const isoDates = new Set<string>([sheet.asOf, ...(wording.join(' ') + data).match(ISO_DATE) ?? []])
  const dates = [...isoDates].flatMap(dateForms).sort((a, b) => b.length - a.length)

  for (const f of sheet.facts) values.add(canonical(f.value))
  // Chart DATA values only. A category label such as "31 to 90 days" is
  // wording, so its numbers are thresholds like any other.
  const rows = sheet.charts.flatMap(c => (Array.isArray(c.spec.data) ? (c.spec.data as Array<Record<string, unknown>>) : []))
  for (const row of rows) {
    for (const v of Object.values(row)) {
      if (typeof v === 'number') values.add(canonical(v))
      else if (typeof v === 'string') wording.push(v)
    }
  }
  for (const t of tokens(wording.join('\n').replace(ISO_DATE, ' '))) {
    const key = canonical(t.value)
    if (!thresholds.has(key)) thresholds.set(key, new Set())
    thresholds.get(key)!.add(t.next)
  }
  return { values, thresholds, dates }
}

/**
 * Check a draft against its fact sheet. `body` is the article MDX; `extra` is
 * any other bot-written text that ships with it (title, description, hook).
 */
export function factCheck(body: string, sheet: FactSheet, extra: string[] = []): FactCheckResult {
  const errors: string[] = []
  const allowed = allowedNumbers(sheet)

  let text = [body, ...extra].join('\n')
  for (const date of allowed.dates) text = text.split(date).join(' ')

  const unknown = new Set<string>()
  for (const t of tokens(text)) {
    const key = canonical(t.value)
    if (allowed.values.has(key)) continue
    if (Number.isInteger(t.value) && t.value <= FREE_INTEGER_MAX && !MEASURE_AFTER.test(t.after)) continue
    if (allowed.thresholds.get(key)?.has(t.next)) continue
    unknown.add(t.next === '%' ? `${key}%` : key)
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
    if (!m[1].startsWith('/')) errors.push(`link to "${m[1]}" is not a site-relative path`)
  }

  return { ok: errors.length === 0, errors }
}
