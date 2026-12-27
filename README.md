<div align="center">

<a href="https://mcppedia.org">
  <img src="public/logo.svg" alt="MCPpedia" width="96" height="96" />
</a>

<h1>MCPpedia</h1>

<p><strong>The encyclopedia of MCP servers.</strong><br />
Find, compare, and vet every Model Context Protocol server, with transparent 0–100 scores for security, maintenance, efficiency, documentation, and compatibility.</p>

<p>
  <a href="https://mcppedia.org"><strong>Website</strong></a> ·
  <a href="https://mcppedia.org/servers">Browse servers</a> ·
  <a href="https://mcppedia.org/methodology">Scoring methodology</a> ·
  <a href="#use-mcppedia-from-your-ai-client">MCP endpoint</a> ·
  <a href="#public-api">API</a> ·
  <a href="https://github.com/BbekShr/MCPpedia/issues">Report a bug</a>
</p>

<p>
  <a href="https://github.com/BbekShr/MCPpedia/actions/workflows/ci.yml"><img src="https://github.com/BbekShr/MCPpedia/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0" /></a>
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=next.js" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers" />
  <a href="https://github.com/BbekShr/MCPpedia/stargazers"><img src="https://img.shields.io/github/stars/BbekShr/MCPpedia?style=social" alt="GitHub stars" /></a>
</p>

</div>

---

## Table of contents

- [Why MCPpedia](#why-mcppedia)
- [Features](#features)
- [Use MCPpedia from your AI client](#use-mcppedia-from-your-ai-client)
- [Public API](#public-api)
- [How scoring works](#how-scoring-works)
- [Getting started (local development)](#getting-started-local-development)
- [Project structure](#project-structure)
- [Data pipeline (bots)](#data-pipeline-bots)
- [Tech stack](#tech-stack)
- [Contributing](#contributing)
- [License](#license)

## Why MCPpedia

There are tens of thousands of MCP servers, and most of them are hard to judge before you install one. Is it maintained? Does it ship a known CVE? How much of your context window will its tool schemas eat?

MCPpedia answers those questions for every server it can find (the live count is on [the homepage](https://mcppedia.org)). It pulls from the official MCP Registry, GitHub, npm, and PyPI, then scores each server with automated checks you can read about in full on the [methodology page](https://mcppedia.org/methodology).

## Features

**Discover**
- **Search and filters**: filter by score tier, health, transport, and category; sort by score, stars, downloads, activity, or name.
- **Best-of lists**: ranked top picks per category and use case (developers, AI agents, databases, security, monitoring, and more).
- **Trending**: the servers climbing fastest this week, on the homepage.
- **Skills directory**: a catalog of Claude Code skills and plugins at [`/skills`](https://mcppedia.org/skills).

**Evaluate**
- **0–100 score with letter grades**: across security, maintenance, efficiency, documentation, and compatibility.
- **CVE scanning**: known vulnerabilities in npm and PyPI packages, from [OSV.dev](https://osv.dev).
- **Token-cost measurement**: the real context-window cost of each server's tool schemas.
- **Side-by-side comparison**: any two servers, opening with a plain verdict.
- **Rendered READMEs and tool listings** on every server page.

**Install**
- **Copy-paste configs** for Claude Desktop, Claude Code, Cursor, and Windsurf.
- **My Servers**: save favorites and export all their configs as one JSON file.

**Community**
- **Reviews and "works for me" verifications** from real users.
- **Edits, submissions, and discussions** that earn karma, shown on public `/profile/[username]` pages.
- **Sign in with GitHub or Google.**
- **Blog and weekly newsletter** covering new, trending, and newly vulnerable servers.

**Build on it**
- **Hosted MCP endpoint** at `https://mcppedia.org/mcp`.
- **Public REST API** at `GET /api/v1/servers`.
- **Embeddable SVG score badges** via `/api/widget/[slug]`.

## Use MCPpedia from your AI client

MCPpedia runs a hosted, stateless MCP server over Streamable HTTP. Add it to any client that supports remote MCP servers:

```json
{
  "mcpServers": {
    "mcppedia": { "url": "https://mcppedia.org/mcp" }
  }
}
```

It exposes tools such as `search_servers`, `get_trending`, `get_server_details`, `compare_servers`, `get_install_config`, `get_category_tree`, and `what_changed`, plus prompts like `audit-my-mcp-setup`, `find-alternative`, and `security-review`.

A standalone stdio version lives in its own repository, [BbekShr/mcp-server-mcppedia](https://github.com/BbekShr/mcp-server-mcppedia).

## Public API

```bash
curl "https://mcppedia.org/api/v1/servers?limit=5"
```

The endpoint supports filtering, sorting, and pagination, and sends CORS headers so you can call it from the browser.

To show a server's score in your own README, embed its badge:

```markdown
[![MCPpedia score](https://mcppedia.org/api/widget/<server-slug>)](https://mcppedia.org/s/<server-slug>)
```

## How scoring works

Every server gets a score from 0 to 100, built from five weighted categories (defined in [`lib/scoring.ts`](lib/scoring.ts)):

| Category | Points | What it looks at |
|---|---:|---|
| Security | 30 | OSV.dev CVEs, license, authentication, archive status |
| Maintenance | 25 | Commit recency, stars, downloads, open issues |
| Efficiency | 20 | Token cost of tool schemas in the context window |
| Documentation | 15 | README quality, tool docs, install configs, examples |
| Compatibility | 10 | Transport support (stdio/HTTP), tested clients |

The full methodology is at [mcppedia.org/methodology](https://mcppedia.org/methodology).

## Getting started (local development)

### Prerequisites

- Node.js 20 or later (CI uses 22)
- A [Neon](https://neon.com) project with the Data API and Neon Auth enabled (see [docs/NEON.md](docs/NEON.md))
- A GitHub personal access token, used by the bots to fetch repository metadata
- An Anthropic API key, only if you run the AI-powered bots

### Setup

```bash
git clone https://github.com/BbekShr/MCPpedia.git
cd MCPpedia
npm install
cp .env.example .env.local   # then fill in your keys
```

### Database

```bash
npx supabase db push --db-url "$NEON_DATABASE_URL"
```

### Run

```bash
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000).

### Useful scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm test` | Run the Vitest suite |
| `npm run lint` | Lint with ESLint |
| `npx tsc --noEmit` | Typecheck |
| `npm run cf:preview` | Build and preview on the Cloudflare Workers runtime |

## Project structure

```
app/              Next.js App Router pages and API routes
  api/v1/         Public REST API
  api/widget/     Embeddable SVG badges
  mcp/            Hosted MCP endpoint (https://mcppedia.org/mcp)
bots/             Data pipeline scripts, run on a schedule by GitHub Actions
components/       React components
lib/              Domain logic: scoring engine, validators, database clients, MCP tools
content/          Blog posts and guides
data/             Generated data (comparison pairs and so on)
cli/              `mcppedia` CLI (own npm package): audit a client config, install servers
scripts/          One-off maintenance scripts
supabase/         Database migrations
docs/             Hosting and operations notes
```

## Data pipeline (bots)

Scheduled GitHub Actions keep the catalog fresh. Run any of them locally with `npx tsx bots/<name>.ts`.

<details>
<summary><strong>Bot schedule</strong> (all times UTC)</summary>

| Bot | Schedule | What it does |
|---|---|---|
| `sync-registry` | Daily 04:00 | Syncs servers from the official MCP Registry |
| `discover` | Mon & Thu 05:00 | Finds new MCP servers on GitHub and npm |
| `update-metadata` | Daily 06:00 | Refreshes stars, commits, issues, and downloads |
| `cost-anomaly-probe` | Daily 06:30 | Flags unusual hosting cost |
| `extract-install-info` | Mon & Thu 07:00 | Extracts install configs and categories |
| `enrich-descriptions` | Mon & Thu 07:30 | Improves server descriptions with Claude |
| `compute-scores` | Daily 08:00 | Computes every server's score |
| `extract-schemas` | Daily 08:00 | Extracts tool schemas from server packages |
| `snapshot-metrics` | Daily 08:30 | Snapshots ecosystem metrics for history |
| `track-trending` | Daily 09:30 | Tracks trending servers |
| `blog-security-alerts` | Daily 09:30 | Writes posts about new security advisories |
| `publish-scheduled-blog` | Daily 12:00 | Publishes scheduled blog posts |
| `freshness-probe` | Every 6 hours | Checks that the data pipeline is still running |
| `generate-blog` | Tue 09:00 | Generates blog articles |
| `send-digest` | Tue 15:00 | Sends the weekly newsletter |
| `scan-skills` | Wed 10:00 | Refreshes the skills directory |
| `generate-comparisons` | Sun 09:00 | Pre-generates head-to-head comparison pages |
| `check-broken-links` | Sun 09:00 | Checks the site for broken links |
| `detect-duplicates` | Mon 09:00 | Finds duplicate server entries |

</details>

## Tech stack

| Layer | Choice |
|---|---|
| Framework | [Next.js 16](https://nextjs.org) (App Router), React 19, TypeScript |
| Styling | Tailwind CSS 4 |
| Database and auth | [Neon](https://neon.com) (PostgreSQL) |
| Hosting | Cloudflare Workers via [@opennextjs/cloudflare](https://opennext.js.org/cloudflare) ([details](docs/CLOUDFLARE.md)) |
| Security data | [OSV.dev](https://osv.dev) |
| Server registry | [registry.modelcontextprotocol.io](https://registry.modelcontextprotocol.io) |
| AI | Anthropic Claude (schema extraction, descriptions, blog posts) |
| Tests | Vitest |

## Contributing

Contributions are welcome, with or without code:

- **Fix server data** by editing any server page on [mcppedia.org](https://mcppedia.org). No code required.
- **Submit a server** that's missing at [mcppedia.org/submit](https://mcppedia.org/submit).
- **Report bugs or request features** in [GitHub issues](https://github.com/BbekShr/MCPpedia/issues).
- **Send a pull request.** Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## License

MCPpedia is licensed under the [GNU Affero General Public License v3.0](LICENSE). You can use, modify, and distribute it freely. If you run a modified version as a network service, you must publish your source under the same license.

<div align="center">
<sub>If MCPpedia helped you pick a server, consider giving the repo a ⭐</sub>
</div>
