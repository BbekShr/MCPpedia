# mcppedia

Check the MCP servers you already run against [MCPpedia](https://mcppedia.org): a 0-100 score, open security advisories and maintenance health for each one.

```bash
npx mcppedia audit
```

```
MCPpedia audit: 5 servers in 1 config file

.mcp.json
  ! filesystem  score  86/100  2 open advisories  active
      @modelcontextprotocol/server-filesystem  ->  https://mcppedia.org/s/filesystem
    context7    score  91/100  no open advisories  active
      @upstash/context7-mcp  ->  https://mcppedia.org/s/context7
    todoist     score  94/100  no open advisories  active
      ai.todoist.net  ->  https://mcppedia.org/s/net-todoist-mcp-doist

Not checked (2)
    git             PyPI package mcp-server-git has no verified MCPpedia entry
    internal-tools  local command (node)

1 of 3 matched servers has open advisories.
Get alerted when this changes: https://mcppedia.org/watch
```

## Usage

```bash
npx mcppedia audit [path] [--json]
```

With no path it reads the configs it finds among `./.mcp.json`, `~/.cursor/mcp.json` and the Claude Desktop config. Pass a file, or a directory containing `.mcp.json`, to check just that one.

| Exit code | Meaning |
|---|---|
| 0 | No matched server has an open advisory |
| 1 | At least one matched server has an open advisory |
| 2 | The audit could not run (no config, invalid JSON, API error) |

### In CI

```yaml
- run: npx mcppedia audit .mcp.json
```

`--json` prints the same report as JSON (`servers`, `unmatched`, `summary`) for scripts.

## How servers are matched

Each entry under `mcpServers` is reduced to one identifier:

- the npm package from `npx`, `bunx`, `pnpm dlx`, `yarn dlx` or `bun x`
- the PyPI package from `uvx`, `uv tool run` or `pipx run`
- the endpoint for remote servers (`url`, or the URL handed to `mcp-remote`)

A server is reported only when MCPpedia can tie the package to the repository behind a catalog entry. Entries that merely mention a package are not used, so a package can show up under "Not checked" even though it is popular. Local commands (`node`, `docker`, a path) and local endpoints are listed there too.

## What leaves your machine

Package names and the host of each remote endpoint, sent to `https://mcppedia.org/api/v1/servers`. Nothing else: no env values, no headers, no other arguments, no URL paths or query strings. The path of a remote URL is compared on your machine.

## Other commands

```bash
npx mcppedia search "database"
npx mcppedia info <server-slug>
npx mcppedia install <server-slug> [--client claude-desktop|cursor|claude-code]
```

## Development

The CLI lives in `cli/` of the [MCPpedia repository](https://github.com/BbekShr/MCPpedia) and has no runtime dependencies.

```bash
cd cli
npm run build      # compiles to dist/
node dist/index.js audit path/to/.mcp.json
```

Set `MCPPEDIA_API_URL` to point it at another origin, for example a local `npm run dev`. Tests are in the repository root: `__tests__/cli-audit.test.ts`.
