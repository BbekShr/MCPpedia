/**
 * Schema Extractor — extracts MCP tools from server READMEs using Claude Haiku.
 * Triggered via workflow_dispatch.
 */

import { config } from 'dotenv'
config({ path: '.env.local' })

import { z } from 'zod'
import { createAdminClient } from './lib/supabase'
import { BotRun } from './lib/bot-run'
import { getReadme } from './lib/github'
import { extractToolsWithRegex, isPlausibleToolName } from './lib/readme-extract'
import { probeRemote } from './lib/remote-probe'

const supabase = createAdminClient('bot-extract-schemas')

// The model's JSON is untrusted: it can return the wrong shape (a string where
// an array belongs) or omit keys entirely. `servers.tools` is read back by
// compute-scores as `Tool[]` and `.filter()`ed, so a malformed value written
// here corrupts scoring — validate before ANY write, and skip on mismatch.
const extractionSchema = z.object({
  tools: z.array(z.object({
    name: z.string(),
    description: z.string(),
    input_schema: z.record(z.string(), z.unknown()).optional(),
  })).optional(),
  resources: z.array(z.object({
    name: z.string(),
    description: z.string(),
    uri_template: z.string().optional(),
  })).optional(),
  prompts: z.array(z.object({
    name: z.string(),
    description: z.string(),
  })).optional(),
})

type Extraction = z.infer<typeof extractionSchema>

// How many READMEs went through the regex fallback instead of the model. This
// ran at 100% for months without anyone noticing (the workflow's
// ANTHROPIC_API_KEY secret was empty, and the only trace was a console.warn per
// server), so it now lands in the run summary where the admin page shows it.
let regexFallbacks = 0
let warnedNoKey = false
function regexFallback(readme: string): Extraction {
  regexFallbacks++
  return extractToolsWithRegex(readme)
}

function parseGitHubUrl(url: string): { owner: string; repo: string } | null {
  const match = url.match(/github\.com\/([\w.-]+)\/([\w.-]+)/)
  if (!match) return null
  return { owner: match[1], repo: match[2].replace(/\.git$/, '') }
}

// Returns null when the model answered but its JSON didn't match the schema —
// the caller skips that server rather than writing or guessing.
async function extractToolsWithHaiku(readme: string): Promise<Extraction | null> {
  const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
  if (!ANTHROPIC_API_KEY) {
    if (!warnedNoKey) console.warn('No ANTHROPIC_API_KEY — every README in this run uses regex extraction')
    warnedNoKey = true
    return regexFallback(readme)
  }

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      messages: [
        {
          role: 'user',
          content: `Extract all MCP tools, resources, and prompts from this server README. Return JSON only with this exact structure:
{
  "tools": [{"name": "tool_name", "description": "what it does", "input_schema": {"type": "object", "properties": {...}, "required": [...]}}],
  "resources": [{"name": "resource_name", "description": "what it provides", "uri_template": "template"}],
  "prompts": [{"name": "prompt_name", "description": "what it does"}]
}

If you can't find any tools/resources/prompts, return empty arrays. Return ONLY valid JSON, no markdown fences.

README:
${readme.slice(0, 8000)}`,
        },
      ],
    }),
  })

  if (!res.ok) {
    console.error(`Haiku API error: ${res.status}`)
    return regexFallback(readme)
  }

  const data = await res.json()
  const text: string = data.content?.[0]?.text || '{}'

  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    // Try extracting JSON from the response
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    if (jsonMatch) {
      try {
        raw = JSON.parse(jsonMatch[0])
      } catch {
        // Fall through to the regex extractor
      }
    }
  }

  if (raw === undefined) return regexFallback(readme)

  const parsed = extractionSchema.safeParse(raw)
  if (!parsed.success) {
    // Deliberately NOT the regex fallback: a mis-shaped response is evidence the
    // model answered badly, not that the README is regex-parseable. The regex
    // patterns happily turn a `## Installation` heading into a tool named
    // "Installation", which then renders on /s/[slug] and counts toward
    // scanned_servers. Skipping leaves `tools = '[]'` so the next run retries.
    console.warn(`  Model returned a non-conforming shape (${parsed.error.issues[0]?.message}) — skipping`)
    return null
  }
  // The right shape is not the same as a real tool: drop entries whose name no
  // client could call (a heading, a sentence).
  return { ...parsed.data, tools: parsed.data.tools?.filter(t => isPlausibleToolName(t.name)) }
}

/**
 * Records that this row has been through the extractor, together with whatever
 * was extracted (if anything).
 *
 * Every row pulled off the queue must be stamped, including the attempts that
 * produced nothing. Ordering by `tools_extracted_at NULLS FIRST` only rotates
 * the queue if a fruitless attempt still counts: a row we skip silently
 * (unparseable URL, missing README, malformed model response) keeps sorting to
 * the front and re-starves everything behind it — the same failure as #70, just
 * with a different 200 rows.
 */
async function markAttempted(id: string, updates: Record<string, unknown> = {}) {
  const { error } = await supabase
    .from('servers')
    .update({ ...updates, tools_extracted_at: new Date().toISOString() })
    .eq('id', id)
  return error
}

async function main() {
  const run = await BotRun.start('extract-schemas')
  try {
  console.log('=== MCPpedia Schema Extractor ===')
  console.log(new Date().toISOString())

  // Get servers that need tool extraction (empty tools array), oldest attempt
  // first. Without the ordering Postgres was free to return the same 200 rows
  // every run, so anything outside that window starved for good once the
  // empty-tools backlog grew past the batch size (#70). Same queue pattern
  // compute-scores uses with `score_computed_at`.
  const { data: servers } = await supabase
    .from('servers')
    .select('id, slug, github_url, remote_url, has_authentication, tools')
    // Hosted servers with no public repo have no README, but their endpoint
    // can still be asked for its tools (#203, #206).
    .or('github_url.not.is.null,remote_url.not.is.null')
    .filter('tools', 'eq', '[]')
    .order('tools_extracted_at', { ascending: true, nullsFirst: true })
    .order('id', { ascending: true }) // stable tiebreak within the same stamp
    .limit(200)

  if (!servers || servers.length === 0) {
    console.log('No servers need schema extraction.')
    return
  }

  console.log(`Extracting schemas for ${servers.length} servers...`)

  let extracted = 0
  let failed = 0
  let skipped = 0
  let fromRemote = 0
  let authDetected = 0

  for (const server of servers) {
    // One bad README/API response must not abort the whole batch — without this
    // the remaining servers of the 200-row batch are dropped for the day.
    // Declared outside the try so an auth signal survives a README failure.
    const remoteUpdates: Record<string, unknown> = {}
    try {
      console.log(`  Processing ${server.slug}...`)

      // A hosted server is asked directly first: its own tool list beats
      // anything read out of a README, and a 401 is the only reliable sign
      // that it needs OAuth (the registry has no field for that).
      if (server.remote_url) {
        const probe = await probeRemote(server.remote_url)
        if (probe.authRequired && !server.has_authentication) {
          remoteUpdates.has_authentication = true
          authDetected++
        }
        if (probe.tools.length) {
          remoteUpdates.tools = probe.tools
          console.log(`  ${probe.tools.length} tools from ${probe.toolsSource}`)
        }
      }
      if (remoteUpdates.tools) {
        const error = await markAttempted(server.id, remoteUpdates)
        if (error) {
          console.error(`  Error updating ${server.slug}: ${error.message}`)
          failed++
        } else {
          extracted++
          fromRemote++
        }
        continue
      }

      const parsed = server.github_url ? parseGitHubUrl(server.github_url) : null
      if (!parsed) {
        await markAttempted(server.id, remoteUpdates)
        continue
      }

      const readme = await getReadme(parsed.owner, parsed.repo)
      if (!readme) {
        console.warn(`  No README found for ${server.slug}`)
        await markAttempted(server.id, remoteUpdates)
        continue
      }

      const extraction = await extractToolsWithHaiku(readme)
      if (!extraction) skipped++

      // Write only what was actually extracted: always sending all three keys
      // blanks any existing resources/prompts on a row selected purely for
      // having `tools = '[]'`.
      const { tools, resources, prompts } = extraction ?? {}
      const updates: Record<string, unknown> = { ...remoteUpdates }
      if (tools?.length) updates.tools = tools
      if (resources?.length) updates.resources = resources
      if (prompts?.length) updates.prompts = prompts

      const error = await markAttempted(server.id, updates)
      if (error) {
        console.error(`  Error updating ${server.slug}: ${error.message}`)
        failed++
      } else if (tools?.length || resources?.length || prompts?.length) {
        console.log(`  Extracted ${tools?.length ?? 0} tools, ${resources?.length ?? 0} resources, ${prompts?.length ?? 0} prompts`)
        extracted++
      }
    } catch (err) {
      console.error(`  Exception for ${server.slug}: ${String(err).slice(0, 200)}`)
      failed++
      // Stamp failures too, otherwise a row that throws on every run holds the
      // head of the queue forever.
      await markAttempted(server.id, remoteUpdates)
    }

    // Rate limit
    await new Promise(r => setTimeout(r, 500))
  }

  run.addProcessed(servers.length)
  run.addUpdated(extracted)
  run.setSummary({ extracted, fromRemote, authDetected, failed, skipped, regexFallbacks })
  console.log(`\nDone. Extracted schemas for ${extracted} servers (${fromRemote} from the server itself, ${authDetected} newly marked as requiring auth, ${failed} failed, ${skipped} skipped on a bad model response, ${regexFallbacks} via regex fallback).`)
  await run.finish()
  } catch (err) {
    await run.fail(String(err))
    throw err
  }
}

main().catch(console.error)
