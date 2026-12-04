'use client'

import { useState } from 'react'
import Link from 'next/link'
import {
  ClaudeDesktopSettingsMock,
  ClaudeDesktopToolsMock,
  TerminalMock,
  MockWindow,
  MockCode,
} from '@/components/MockWindow'
import { Icon, type IconName } from '@/components/ui/icons'

type Client = 'claude-desktop' | 'cursor' | 'claude-code' | 'vscode'

const CLIENTS: { id: Client; name: string; icon: IconName }[] = [
  { id: 'claude-desktop', name: 'Claude Desktop', icon: 'monitor' },
  { id: 'cursor', name: 'Cursor', icon: 'laptop' },
  { id: 'claude-code', name: 'Claude Code', icon: 'terminal' },
  { id: 'vscode', name: 'VS Code', icon: 'file' },
]

interface Step {
  title: string
  description: string
  visual: React.ReactNode
  code?: string
  tip?: string
}

// Every instruction below was checked against the app's own documentation in
// December 2026. These menus move: /get-started carries the same facts in
// components/learn/InstallPicker.tsx, so change both together.
const PACKAGE = '@modelcontextprotocol/server-filesystem@2.4.1'

const JSON_CONFIG = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "${PACKAGE}", "/Users/you/Desktop"]
    }
  }
}`

const VSCODE_CONFIG = `{
  "mcpServers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "${PACKAGE}", "/Users/you/Desktop"]
    }
  }
}`

const PATH_TIP =
  'Change /Users/you/Desktop to a real folder. On Windows it looks like C:\\\\Users\\\\you\\\\Desktop, with doubled backslashes. The server can only touch the folders you list.'

function getSteps(client: Client): Step[] {
  if (client === 'claude-desktop') {
    return [
      {
        title: 'Open Settings',
        description: 'In Claude Desktop, open the Claude menu in the menu bar and choose "Settings…".',
        visual: <ClaudeDesktopSettingsMock step="menu" />,
      },
      {
        title: 'Go to the Developer tab',
        description: 'In the Settings window, click "Developer", then click "Edit Config". Your config file opens in a text editor.',
        visual: <ClaudeDesktopSettingsMock step="developer" />,
        tip: 'If you don\'t see the Developer tab, update Claude Desktop to the latest version.',
      },
      {
        title: 'Paste the server config',
        description: 'Paste the config from any MCPpedia server page and save. This example is the official Filesystem server. The file is claude_desktop_config.json, found in ~/Library/Application Support/Claude/ on macOS, %APPDATA%\\Claude\\ on Windows and ~/.config/Claude/ on Linux.',
        visual: <ClaudeDesktopSettingsMock step="config" />,
        code: JSON_CONFIG,
        tip: PATH_TIP + ' You can add more servers as extra entries inside "mcpServers".',
      },
      {
        title: 'Quit, reopen and verify',
        description: 'Quit Claude Desktop completely and reopen it. Then click the + button at the bottom-left of the message box and open "Connectors". Your server should be in the list.',
        visual: <ClaudeDesktopToolsMock />,
        tip: 'If your server doesn\'t appear, there\'s likely a JSON syntax error in your config. Try pasting your config into jsonlint.com to check.',
      },
    ]
  }

  if (client === 'cursor') {
    return [
      {
        title: 'Create the config file',
        description: 'Cursor reads MCP servers from a JSON file. Use ~/.cursor/mcp.json in your home folder for every project, or .cursor/mcp.json inside one project for just that project.',
        visual: (
          <TerminalMock lines={[
            { prompt: true, text: 'mkdir -p ~/.cursor' },
            { prompt: true, text: 'touch ~/.cursor/mcp.json' },
          ]} />
        ),
      },
      {
        title: 'Paste the server config',
        description: 'Paste the config from any MCPpedia server page and save. It is the same shape Claude Desktop uses.',
        visual: (
          <MockWindow title="~/.cursor/mcp.json" dark>
            <MockCode dark>{JSON_CONFIG}</MockCode>
          </MockWindow>
        ),
        tip: PATH_TIP,
      },
      {
        title: 'Restart and verify',
        description: 'Restart the app and open its MCP settings. Your server should appear there with its tools switched on.',
        visual: (
          <MockWindow title="MCP servers" dark>
            <div className="flex items-center justify-between border border-[#333] rounded p-2">
              <div className="flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-[#28c840]" />
                <span className="text-[11px] font-medium text-[#d4d4d4]">filesystem</span>
              </div>
              <span className="text-[10px] text-[#28c840]">tools enabled</span>
            </div>
          </MockWindow>
        ),
      },
    ]
  }

  if (client === 'claude-code') {
    return [
      {
        title: 'Add the server with one command',
        description: 'Run this in your terminal. Everything after the -- is the command that starts the server, and ~/Desktop is the folder it is allowed to touch.',
        visual: (
          <TerminalMock lines={[
            { prompt: true, text: 'claude mcp add filesystem -- \\' },
            { text: `    npx -y ${PACKAGE} ~/Desktop` },
          ]} />
        ),
        code: `claude mcp add filesystem -- npx -y ${PACKAGE} ~/Desktop`,
        tip: 'For a remote server it is: claude mcp add --transport http <name> <url>',
      },
      {
        title: 'Start Claude Code and verify',
        description: 'Run claude, then type /mcp. It lists your servers, shows whether each is connected, and handles sign-in for remote ones.',
        visual: (
          <TerminalMock lines={[
            { prompt: true, text: 'claude' },
            { text: '' },
            { text: '> /mcp', color: '#58a6ff' },
            { text: '  filesystem   connected', color: '#28c840' },
          ]} />
        ),
        tip: 'You can also run "claude mcp list" outside a session.',
      },
      {
        title: 'Optional: share it with your team',
        description: 'Add --scope project to the command and Claude Code writes the server to a .mcp.json file in the project root, which you can commit so everyone on the project gets it.',
        visual: (
          <MockWindow title=".mcp.json" dark>
            <MockCode dark>{`{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "${PACKAGE}", "."]
    }
  }
}`}</MockCode>
          </MockWindow>
        ),
        tip: 'The "." means the project folder itself.',
      },
    ]
  }

  // vscode
  return [
    {
      title: 'Install GitHub Copilot',
      description: 'Open Extensions (⌘+Shift+X), search "GitHub Copilot", install it, and sign in with your GitHub account.',
      visual: (
        <MockWindow title="VS Code - Extensions" dark>
          <div className="flex items-center gap-2 px-2 py-1 bg-[#2d2d2d] border border-[#444] rounded mb-2">
            <Icon name="search" size={10} style={{ color: '#999' }} />
            <span className="text-[11px] text-[#d4d4d4]">GitHub Copilot</span>
          </div>
          <div className="flex items-center gap-3 p-2 bg-[#2d2d2d] rounded">
            <div className="w-10 h-10 rounded bg-[#0969da] flex items-center justify-center text-white text-lg">✦</div>
            <div>
              <div className="text-[11px] text-[#d4d4d4] font-medium">GitHub Copilot</div>
              <div className="text-[10px] text-[#999]">GitHub</div>
            </div>
            <span className="ml-auto px-2 py-0.5 bg-[#0969da] text-white text-[10px] rounded">Install</span>
          </div>
        </MockWindow>
      ),
    },
    {
      title: 'Run "MCP: Add Server"',
      description: 'Open the Command Palette (⌘/Ctrl+Shift+P), type "MCP: Add Server" and follow the prompts. When it asks where to save, choose "Global" so the server is available in every workspace.',
      visual: (
        <MockWindow title="VS Code - Command Palette" dark>
          <div className="px-2 py-1 bg-[#2d2d2d] border border-[#0969da] rounded text-[11px] text-[#d4d4d4] mb-1">
            &gt; MCP: Add Server
          </div>
          <div className="px-2 py-1 rounded bg-[#04395e] text-[11px] text-[#d4d4d4]">MCP: Add Server…</div>
          <div className="px-2 py-1 text-[11px] text-[#999]">MCP: Browse MCP Servers</div>
        </MockWindow>
      ),
    },
    {
      title: 'Or paste the config yourself',
      description: 'The same thing by hand: put the server in ~/.copilot/mcp-config.json. Note the extra "type" line compared with the other apps.',
      visual: (
        <MockWindow title="~/.copilot/mcp-config.json" dark>
          <MockCode dark>{VSCODE_CONFIG}</MockCode>
        </MockWindow>
      ),
      tip: PATH_TIP,
    },
    {
      title: 'Use it in Copilot Chat',
      description: 'Open Copilot Chat and ask in plain words. The server\'s tools are available to Copilot, and it will ask before it runs one.',
      visual: (
        <MockWindow title="Copilot Chat" dark>
          <div className="text-[11px] text-[#d4d4d4]">What is on my Desktop?</div>
          <div className="mt-2 border border-[#333] rounded p-2 text-[10px] text-[#999]">
            Run <span className="text-[#58a6ff]">list_directory</span> from filesystem?
            <span className="ml-2 px-1.5 py-0.5 bg-[#0969da] text-white rounded">Allow</span>
          </div>
        </MockWindow>
      ),
    },
  ]
}

function StepCard({ step, index, total }: { step: Step; index: number; total: number }) {
  return (
    <div className="border border-border rounded-md overflow-hidden">
      <div className="bg-bg-secondary px-4 py-3 border-b border-border">
        <div className="flex items-center gap-2">
          <span className="w-6 h-6 rounded-full bg-accent text-accent-fg text-xs font-bold flex items-center justify-center">
            {index + 1}
          </span>
          <h3 className="font-medium text-text-primary text-sm">{step.title}</h3>
          <span className="text-xs text-text-muted ml-auto">Step {index + 1} of {total}</span>
        </div>
      </div>

      <div className="p-4 space-y-3">
        {/* Visual mockup */}
        <div className="max-w-md">
          {step.visual}
        </div>

        <p className="text-sm text-text-primary">{step.description}</p>

        {step.code && (
          <pre className="bg-code-bg border border-border rounded-md p-3 overflow-x-auto text-xs font-mono text-text-primary">
            {step.code}
          </pre>
        )}

        {step.tip && (
          <div className="flex gap-2 p-3 rounded-md bg-accent-subtle text-sm">
            <Icon name="info" size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
            <p className="text-text-muted text-xs">{step.tip}</p>
          </div>
        )}
      </div>
    </div>
  )
}

export default function SetupPage() {
  const [client, setClient] = useState<Client>('claude-desktop')
  const steps = getSteps(client)

  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <h1 className="text-2xl font-bold text-text-primary mb-2">How to Set Up MCP Servers</h1>
      <p className="text-text-muted mb-4">
        Visual step-by-step guide. Works for any MCP server on MCPpedia.
      </p>
      <div className="flex gap-2 p-3 mb-8 rounded-md bg-accent-subtle text-sm">
        <Icon name="info" size={16} className="shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
        <p className="text-text-muted text-sm">
          New to MCP? Start with the{' '}
          <Link href="/get-started" className="text-accent hover:text-accent-hover">beginner&apos;s guide</Link>,
          which explains what a server is before you install one. Local servers like the example
          here need{' '}
          <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">Node.js</a>{' '}
          24 or newer. If your AI app is an agent that can run commands (Claude Code, Cursor, VS
          Code&apos;s Copilot), you can also just ask it to install the server for you.
        </p>
      </div>

      {/* Client picker */}
      <div className="mb-8">
        <label className="text-sm font-medium text-text-primary block mb-3">Which app are you using?</label>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {CLIENTS.map(c => (
            <button
              key={c.id}
              onClick={() => setClient(c.id)}
              className={`p-3 border rounded-md text-sm text-center transition-all ${
                client === c.id
                  ? 'border-accent bg-accent-subtle text-accent font-medium'
                  : 'border-border text-text-muted hover:border-accent/30 hover:bg-bg-tertiary'
              }`}
            >
              <span className="block mb-1.5"><Icon name={c.icon} size={20} /></span>
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {/* Steps */}
      <div className="space-y-4">
        {steps.map((step, i) => (
          <StepCard key={`${client}-${i}`} step={step} index={i} total={steps.length} />
        ))}
      </div>

      {/* Troubleshooting */}
      <div className="mt-10 border-t border-border pt-8">
        <h2 className="text-lg font-semibold text-text-primary mb-4">Troubleshooting</h2>
        <div className="space-y-3 text-sm">

          <details className="border border-border rounded-md" open>
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              Nothing happened after restart (most common)
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted space-y-3">
              <p className="font-medium text-text-primary">Check these in order:</p>

              <div className="space-y-3">
                <div className="flex gap-2">
                  <span className="font-bold text-accent shrink-0">1.</span>
                  <div>
                    <p className="font-medium text-text-primary">Did you fully quit and reopen?</p>
                    <p>Closing the window is NOT enough. You must <strong>quit the app completely</strong> (Cmd+Q on Mac, or right-click tray icon → Quit) then reopen it.</p>
                  </div>
                </div>

                <div className="flex gap-2">
                  <span className="font-bold text-accent shrink-0">2.</span>
                  <div>
                    <p className="font-medium text-text-primary">Is your JSON valid?</p>
                    <p>Paste your config into <a href="https://jsonlint.com" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">jsonlint.com</a> to check. The most common errors:</p>
                    <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`// ❌ WRONG — trailing comma
{
  "mcpServers": {
    "server-one": { ... },  ← this comma breaks it
  }
}

// ✅ CORRECT — no trailing comma
{
  "mcpServers": {
    "server-one": { ... }
  }
}`}</pre>
                  </div>
                </div>

                <div className="flex gap-2">
                  <span className="font-bold text-accent shrink-0">3.</span>
                  <div>
                    <p className="font-medium text-text-primary">Is the config file in the right place?</p>
                    <p>Open a terminal and run this to check if your file exists:</p>
                    <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`# macOS - Claude Desktop
cat ~/Library/Application\\ Support/Claude/claude_desktop_config.json

# Windows - Claude Desktop
type %APPDATA%\\Claude\\claude_desktop_config.json`}</pre>
                    <p className="mt-1">If it says &quot;No such file&quot;, you saved it in the wrong location.</p>
                  </div>
                </div>

                <div className="flex gap-2">
                  <span className="font-bold text-accent shrink-0">4.</span>
                  <div>
                    <p className="font-medium text-text-primary">Did you merge correctly with existing config?</p>
                    <p>If your config file already has data (like preferences), don&apos;t replace it. Add <code className="bg-code-bg px-1 rounded">mcpServers</code> as a new key alongside the existing content:</p>
                    <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`// ❌ WRONG — replaced everything
{
  "mcpServers": {
    "my-server": { ... }
  }
}

// ✅ CORRECT — added alongside existing data
{
  "preferences": {
    "coworkWebSearchEnabled": true,
    "sidebarMode": "task"
  },
  "mcpServers": {
    "my-server": {
      "command": "npx",
      "args": ["mcp-remote", "https://example.com/mcp"]
    }
  }
}`}</pre>
                  </div>
                </div>

                <div className="flex gap-2">
                  <span className="font-bold text-accent shrink-0">5.</span>
                  <div>
                    <p className="font-medium text-text-primary">Is Node.js installed?</p>
                    <p>Run <code className="bg-code-bg px-1 rounded">node --version</code> in your terminal. If it says &quot;command not found&quot;, install Node.js from <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">nodejs.org</a> (LTS version).</p>
                  </div>
                </div>
              </div>
            </div>
          </details>

          <details className="border border-border rounded-md">
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              Remote MCP server won&apos;t connect
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted space-y-2">
              <p>Remote servers connect over the internet instead of running locally. Two ways to set them up:</p>
              <p className="font-medium text-text-primary">Option A: Add it the way your app expects</p>
              <ul className="list-disc list-inside space-y-1">
                <li><strong>Claude Desktop:</strong> Settings → Connectors → &quot;Add custom connector&quot;, then paste the server&apos;s URL. Remote servers do not go in the config file.</li>
                <li><strong>Claude Code:</strong> <code className="bg-code-bg px-1 rounded">claude mcp add --transport http server-name https://the-server-url.com/mcp</code></li>
              </ul>
              <p className="font-medium text-text-primary mt-2">Option B: Via mcp-remote proxy (works everywhere)</p>
              <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`{
  "mcpServers": {
    "server-name": {
      "command": "npx",
      "args": ["mcp-remote", "https://the-server-url.com/mcp"]
    }
  }
}`}</pre>
              <p>If your app has no option for remote servers, or Option A doesn&apos;t work, try Option B. If neither works, the server might be down - use the &quot;Test This Server&quot; button on its MCPpedia page.</p>
            </div>
          </details>

          <details className="border border-border rounded-md">
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              OAuth popup appeared but authentication failed
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted space-y-2">
              <p>Some remote servers use OAuth for authentication. If the auth popup fails:</p>
              <ul className="list-disc list-inside space-y-1">
                <li>Make sure you have an account with the service</li>
                <li>Clear stale auth: <code className="bg-code-bg px-1 rounded">rm -rf ~/.mcp-auth</code> then restart</li>
                <li>Check if your company has CORS/SAML restrictions that block the auth flow</li>
              </ul>
            </div>
          </details>

          <details className="border border-border rounded-md">
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              &quot;Command not found: npx&quot; or &quot;npm ERR&quot;
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted space-y-2">
              <p>Install Node.js from <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer" className="text-accent hover:text-accent-hover">nodejs.org</a> (the current LTS version). After installing:</p>
              <ul className="list-disc list-inside space-y-1">
                <li><strong>Restart your terminal</strong> (close and reopen)</li>
                <li>Verify: <code className="bg-code-bg px-1 rounded">node --version</code> should print a version (the official Filesystem server needs 24 or newer)</li>
                <li>Verify: <code className="bg-code-bg px-1 rounded">npx --version</code> should work</li>
                <li>Then restart Claude Desktop / Cursor</li>
              </ul>
            </div>
          </details>

          <details className="border border-border rounded-md">
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              How to add multiple servers
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted">
              <p>Add more entries inside <code className="bg-code-bg px-1 rounded">mcpServers</code> - each server gets its own key:</p>
              <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem@2.4.1", "/Users/you/Desktop"]
    },
    "with-a-key": {
      "command": "npx",
      "args": ["-y", "some-server-package"],
      "env": {
        "API_KEY": "your-api-key"
      }
    },
    "remote-server": {
      "command": "npx",
      "args": ["mcp-remote", "https://example.com/mcp"]
    }
  }
}`}</pre>
            </div>
          </details>

          <details className="border border-border rounded-md">
            <summary className="px-4 py-3 cursor-pointer text-text-primary hover:bg-bg-tertiary font-medium">
              Still not working?
            </summary>
            <div className="px-4 py-3 border-t border-border text-text-muted space-y-2">
              <p>Try running the server manually in your terminal to see the actual error:</p>
              <pre className="bg-code-bg p-2 rounded mt-1 text-xs font-mono">{`# For npm servers:
npx -y @modelcontextprotocol/server-filesystem@2.4.1 /tmp

# For remote servers:
npx mcp-remote https://example.com/mcp`}</pre>
              <p>If you see an error message, search for it on the server&apos;s GitHub issues page, or ask in the MCPpedia discussion on the server&apos;s page.</p>
            </div>
          </details>
        </div>
      </div>

      <div className="mt-8 p-4 rounded-md bg-accent-subtle">
        <p className="text-sm font-medium text-text-primary mb-2">Ready to install a server?</p>
        <div className="flex gap-3">
          <Link href="/servers" className="text-sm text-accent hover:text-accent-hover">Browse all servers &rarr;</Link>
          <Link href="/best-for/developers" className="text-sm text-accent hover:text-accent-hover">Best for developers &rarr;</Link>
        </div>
      </div>
    </div>
  )
}
