# Score badge outreach

Goal: get maintainers of well-scored MCP servers to put the live MCPpedia score badge in their README. Each badge is a link back to mcppedia.org from a repository Google already trusts, which is what the site lacks: on 2026-12-03 Search Console showed 1 indexed page and 12,441 crawled but not indexed.

Sending these is the maintainer's job, by hand, from their own GitHub account. Do not automate it: bulk issues or PRs across repositories read as spam and can get the account flagged.

## Who is on the list

Pulled on 2026-12-03 from `GET /api/v1/servers?sort=stars&status=active&min_score=80`, then narrowed to rows that:

- have no open advisory (`cve_count = 0`), so the badge is good news,
- have between 200 and 60,000 stars,
- point at a repository whose name contains "mcp", which drops monorepo packages that inherit a whole repository's stars.

Check each server page before writing. The catalog still holds mis-scraped rows, and a wrong score in an opening message costs the reply.

## How to send

1. Start with community-maintained servers under about 5,000 stars. They answer, and a badge is a credential for them. Company-owned repos rarely merge third-party README changes.
2. Open a pull request that adds one line to the README badge row. A PR is one click to accept; an issue is a task.
3. Send five to ten a day and write the first sentence by hand for each.
4. Record the result in the last column, and stop contacting anyone who declines.

## Pull request text

Title: `Add MCPpedia score badge`

> Hi, I maintain MCPpedia (https://mcppedia.org), an open catalog that scores MCP servers on security, maintenance, documentation, compatibility and token efficiency.
>
> NAME scores SCORE/100 there, with no open advisories: https://mcppedia.org/s/SLUG
>
> This PR adds a badge that shows the live score. It updates on its own as the score changes. The scoring method is public at https://mcppedia.org/methodology, and if anything on the page is wrong, tell me and I will fix it.
>
> No obligation, close this if you would rather not have it.

README line:

```markdown
[![MCPpedia score](https://mcppedia.org/api/badge/SLUG)](https://mcppedia.org/s/SLUG)
```

## Targets

| # | Server | Stars | Score | Owner | Slug | Result |
|---|---|---|---|---|---|---|
| 1 | [Codebase Memory Mcp](https://github.com/DeusData/codebase-memory-mcp) | 49,543 | 95 | community | `codebase-memory-mcp` | |
| 2 | [Playwright Mcp](https://github.com/microsoft/playwright-mcp) | 40,463 | 82 | official | `playwright-mcp` | |
| 3 | [io.github.feder-cr/aihawk](https://github.com/feder-cr/aihawk_mcp_server) | 32,726 | 92 | community | `io-github-feder-cr-aihawk` | |
| 4 | [Fastmcp](https://github.com/PrefectHQ/fastmcp) | 28,867 | 90 | community | `fastmcp` | |
| 5 | [N8n Mcp](https://github.com/czlonkowski/n8n-mcp) | 23,341 | 90 | community | `n8n-mcp` | |
| 6 | [Apify Mcp Server](https://github.com/apify/apify-mcp-server) | 19,073 | 95 | official | `apify-mcp-server` | |
| 7 | [Ida Pro Mcp](https://github.com/mrexodia/ida-pro-mcp) | 13,679 | 91 | community | `ida-pro-mcp` | |
| 8 | [Windows MCP](https://github.com/CursorTouch/Windows-MCP) | 12,441 | 92 | community | `windows-mcp` | |
| 9 | [Pal Mcp Server](https://github.com/BeehiveInnovations/pal-mcp-server) | 11,872 | 88 | community | `pal-mcp-server` | |
| 10 | [Mcp Use](https://github.com/mcp-use/mcp-use) | 11,048 | 90 | community | `mcp-use` | |
| 11 | [Ha Mcp](https://github.com/homeassistant-ai/ha-mcp) | 8,250 | 84 | community | `ha-mcp` | |
| 12 | [Firecrawl Mcp Server](https://github.com/firecrawl/firecrawl-mcp-server) | 7,982 | 95 | official | `firecrawl-mcp-server` | |
| 13 | [Gemini Notebook Mcp Cli](https://github.com/jacob-bd/gemini-notebook-mcp-cli) | 6,665 | 92 | community | `gemini-notebook-mcp-cli` | |
| 14 | [XcodeBuildMCP](https://github.com/getsentry/XcodeBuildMCP) | 6,623 | 97 | official | `xcodebuildmcp` | |
| 15 | [Zotero Mcp](https://github.com/54yyyu/zotero-mcp) | 6,190 | 87 | community | `zotero-mcp` | |
| 16 | [Mcp Context Forge](https://github.com/IBM/mcp-context-forge) | 4,943 | 85 | official | `mcp-context-forge` | |
| 17 | [Excel Mcp Server](https://github.com/haris-musa/excel-mcp-server) | 4,395 | 91 | community | `excel-mcp-server` | |
| 18 | [Linkedin Mcp Server](https://github.com/stickerdaniel/linkedin-mcp-server) | 4,382 | 85 | community | `linkedin-mcp-server` | |
| 19 | [Mcp Feedback Enhanced](https://github.com/Minidoracat/mcp-feedback-enhanced) | 3,745 | 91 | community | `mcp-feedback-enhanced` | |
| 20 | [Mcp Grafana](https://github.com/grafana/mcp-grafana) | 3,728 | 82 | official | `mcp-grafana` | |
| 21 | [KiCAD MCP Server](https://github.com/mixelpixx/KiCAD-MCP-Server) | 3,713 | 87 | community | `kicad-mcp-server` | |
| 22 | [Google_workspace_mcp](https://github.com/taylorwilsdon/google_workspace_mcp) | 3,620 | 85 | community | `google-workspace-mcp` | |
| 23 | [Arxiv Mcp Server](https://github.com/blazickjp/arxiv-mcp-server) | 3,319 | 89 | community | `arxiv-mcp-server` | |
| 24 | [Glama](https://github.com/punkpeye/fastmcp) | 3,289 | 87 | community | `glama` | |
| 25 | [Jadx Ai Mcp](https://github.com/zinja-coder/jadx-ai-mcp) | 3,076 | 91 | community | `jadx-ai-mcp` | |
| 26 | [Supabase MCP Server](https://github.com/supabase-community/supabase-mcp) | 3,032 | 94 | official | `supabase` | |
| 27 | [Korean Law Mcp](https://github.com/chrisryugj/korean-law-mcp) | 2,959 | 95 | community | `korean-law-mcp` | |
| 28 | [Jcodemunch Mcp](https://github.com/jgravelle/jcodemunch-mcp) | 2,887 | 91 | community | `jcodemunch-mcp` | |
| 29 | [Brightdata Mcp](https://github.com/brightdata/brightdata-mcp) | 2,798 | 91 | official | `brightdata-mcp` | |
| 30 | [Tavily Mcp](https://github.com/tavily-ai/tavily-mcp) | 2,510 | 93 | official | `tavily-mcp` | |
| 31 | [Gemini Mcp Tool](https://github.com/jamubc/gemini-mcp-tool) | 2,316 | 93 | community | `gemini-mcp-tool` | |
| 32 | [Ios Simulator Mcp](https://github.com/joshuayoes/ios-simulator-mcp) | 2,241 | 85 | community | `ios-simulator-mcp` | |
| 33 | [io.github.vmoranv/jshookmcp](https://github.com/vmoranv/jshookmcp) | 2,140 | 95 | community | `io-github-vmoranv-jshookmcp` | |
| 34 | [Mcp Gitlab](https://github.com/zereight/gitlab-mcp) | 2,134 | 96 | community | `mcp-gitlab` | |
| 35 | [Anysearch Mcp Server](https://github.com/anysearch-ai/anysearch-mcp-server) | 2,072 | 96 | community | `anysearch-mcp-server` | |
| 36 | [MeiGen AI Design MCP](https://github.com/jau123/MeiGen-AI-Design-MCP) | 1,815 | 91 | community | `meigen-ai-design-mcp` | |
| 37 | [io.github.Get-Concord-AI/concord-mcp](https://github.com/get-concord-ai/concord-mcp) | 1,789 | 92 | community | `io-github-get-concord-ai-concord-mcp` | |
| 38 | [Mcp Windbg](https://github.com/svnscha/mcp-windbg) | 1,687 | 89 | community | `mcp-windbg` | |
| 39 | [MiniMax MCP](https://github.com/MiniMax-AI/MiniMax-MCP) | 1,618 | 89 | official | `minimax-mcp` | |
| 40 | [Mcp Server Kubernetes](https://github.com/Flux159/mcp-server-kubernetes) | 1,616 | 90 | community | `mcp-server-kubernetes` | |
| 41 | [Brave Search Mcp Server](https://github.com/brave/brave-search-mcp-server) | 1,606 | 83 | official | `brave-search-mcp-server` | |
| 42 | [Mcp Server Qdrant](https://github.com/qdrant/mcp-server-qdrant) | 1,582 | 90 | official | `mcp-server-qdrant` | |
| 43 | [Xmcp](https://github.com/basementstudio/xmcp) | 1,357 | 95 | community | `xmcp` | |
| 44 | [Jupyter Mcp Server](https://github.com/datalayer/jupyter-mcp-server) | 1,335 | 87 | community | `jupyter-mcp-server` | |
| 45 | [Ms 365 Mcp Server](https://github.com/Softeria/ms-365-mcp-server) | 1,187 | 92 | community | `ms-365-mcp-server` | |
| 46 | [Mongodb Mcp Server](https://github.com/mongodb-js/mongodb-mcp-server) | 1,169 | 92 | official | `mongodb-mcp-server` | |
| 47 | [Alpaca Mcp Server](https://github.com/alpacahq/alpaca-mcp-server) | 1,145 | 85 | official | `alpaca-mcp-server` | |
| 48 | [Awwwards MCP](https://github.com/INSANE0777/Awwwards-mcp) | 1,082 | 95 | community | `awwwards-mcp` | |
| 49 | [FinanceMCP](https://github.com/guangxiangdebizi/FinanceMCP) | 876 | 84 | community | `financemcp` | |
| 50 | [Next Devtools Mcp](https://github.com/vercel/next-devtools-mcp) | 836 | 88 | official | `next-devtools-mcp` | |
| 51 | [io.github.docling-project/docling-mcp](https://github.com/docling-project/docling-mcp) | 807 | 90 | community | `io-github-docling-project-docling-mcp` | |
| 52 | [Maverick Mcp](https://github.com/wshobson/maverick-mcp) | 737 | 88 | community | `maverick-mcp` | |
| 53 | [MCP Nest](https://github.com/rekog-labs/MCP-Nest) | 735 | 95 | community | `mcp-nest` | |
| 54 | [Audio Studio MCP](https://github.com/kanaworksai-hue/audio-studio-mcp) | 726 | 88 | community | `audio-studio-mcp` | |
| 55 | [Obsidian Mcp Server](https://github.com/cyanheads/obsidian-mcp-server) | 722 | 86 | community | `obsidian-mcp-server` | |
| 56 | [Invisible Playwright MCP](https://github.com/feder-cr/invisible_playwright_mcp) | 690 | 90 | community | `invisible-playwright-mcp` | |
| 57 | [Biomcp](https://github.com/genomoncology/biomcp) | 687 | 88 | community | `biomcp` | |
| 58 | [io.github.RekklesNA/proxmox-mcp-plus](https://github.com/rekklesna/proxmoxmcp-plus) | 683 | 90 | community | `io-github-rekklesna-proxmox-mcp-plus-rekklesna` | |
| 59 | [Mcp Server Neon](https://github.com/neondatabase/mcp-server-neon) | 667 | 86 | official | `mcp-server-neon` | |
| 60 | [Openapi Mcp Generator](https://github.com/harsha-iiiv/openapi-mcp-generator) | 647 | 93 | community | `openapi-mcp-generator` | |

## Listings to fix first

Checked on 2026-12-03. These take minutes and put the MCPpedia server where agent users already look.

- **Official MCP Registry**: `registry.modelcontextprotocol.io/v0/servers?search=mcppedia` returns no entries. Publish `mcp-server-mcppedia` there with a `server.json` and the `mcp-publisher` CLI, from the `BbekShr/mcp-server-mcppedia` repository.
- **GitHub topics**: `BbekShr/mcppedia` has none. Add `mcp`, `model-context-protocol`, `mcp-servers`, `mcp-registry`.
- **Stale count**: the `mcp-server-mcppedia` repository description still says "17,000+ MCP servers".
- **npm**: `mcp-server-mcppedia` is published (49 downloads in the week checked), so the package itself is fine.
- **Not checked**: Smithery, Glama, PulseMCP, mcp.so and the awesome-mcp-servers lists. Look each one up by hand before submitting.
