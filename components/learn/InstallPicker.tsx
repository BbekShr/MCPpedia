'use client'

import { useState, type ReactNode } from 'react'
import { CodeBlock } from './parts'

/**
 * The first-install walkthrough, one tab per app.
 *
 * Every instruction here was checked against the app's own documentation in
 * December 2026 (sources in the PR that added this file). These menus move:
 * when one is reported stale, fix it here and nowhere else.
 */

const PACKAGE = '@modelcontextprotocol/server-filesystem@2.4.1'

const JSON_CONFIG = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": [
        "-y",
        "${PACKAGE}",
        "/Users/you/Desktop"
      ]
    }
  }
}`

const VSCODE_CONFIG = `{
  "mcpServers": {
    "filesystem": {
      "type": "stdio",
      "command": "npx",
      "args": [
        "-y",
        "${PACKAGE}",
        "/Users/you/Desktop"
      ]
    }
  }
}`

const CLAUDE_CODE_CMD = `claude mcp add filesystem -- npx -y ${PACKAGE} ~/Desktop`

interface InstallStep {
  title: string
  body: ReactNode
  code?: { text: string; filename?: string; label: string }
}

const C = ({ children }: { children: ReactNode }) => (
  <code className="font-mono text-[0.9em] rounded bg-code-bg border border-border-muted px-1 py-px">
    {children}
  </code>
)

const PATH_HINT = (
  <>
    Change <C>/Users/you/Desktop</C> to a real folder on your computer. On Windows it looks like{' '}
    <C>C:\\Users\\you\\Desktop</C>, with the doubled backslashes. The server can only touch the
    folders you list here.
  </>
)

const APPS: { id: string; name: string; note: string; steps: InstallStep[] }[] = [
  {
    id: 'claude-desktop',
    name: 'Claude Desktop',
    note: 'The friendliest place to start if you do not write code.',
    steps: [
      {
        title: 'Open the config file',
        body: (
          <>
            In Claude Desktop, open the <strong>Claude</strong> menu, choose{' '}
            <strong>Settings…</strong>, go to the <strong>Developer</strong> tab and click{' '}
            <strong>Edit Config</strong>. A file named <C>claude_desktop_config.json</C> opens in
            your text editor.
          </>
        ),
      },
      {
        title: 'Paste this in and save',
        body: PATH_HINT,
        code: { text: JSON_CONFIG, filename: 'claude_desktop_config.json', label: 'Claude Desktop config' },
      },
      {
        title: 'Quit Claude completely, then reopen it',
        body: (
          <>
            Closing the window is not enough. Quit the app so it re-reads the file on the way back
            up.
          </>
        ),
      },
      {
        title: 'Check that it connected',
        body: (
          <>
            Click the <strong>+</strong> button at the bottom-left of the message box and open{' '}
            <strong>Connectors</strong>. You should see <C>filesystem</C> in the list.
          </>
        ),
      },
    ],
  },
  {
    id: 'claude-code',
    name: 'Claude Code',
    note: 'One command in your terminal. No file to edit.',
    steps: [
      {
        title: 'Add the server',
        body: (
          <>
            Run this once. Everything after the <C>--</C> is the command that starts the server, and{' '}
            <C>~/Desktop</C> is the folder it is allowed to touch.
          </>
        ),
        code: { text: CLAUDE_CODE_CMD, label: 'Claude Code command' },
      },
      {
        title: 'Start Claude Code and check',
        body: (
          <>
            Run <C>claude</C>, then type <C>/mcp</C>. You should see <C>filesystem</C> listed as
            connected, along with its tools.
          </>
        ),
      },
    ],
  },
  {
    id: 'cursor',
    name: 'Cursor',
    note: 'A JSON file, the same shape Claude Desktop uses.',
    steps: [
      {
        title: 'Create the config file',
        body: (
          <>
            For every project, use <C>~/.cursor/mcp.json</C> in your home folder. For a single
            project, use <C>.cursor/mcp.json</C> inside it.
          </>
        ),
      },
      {
        title: 'Paste this in and save',
        body: PATH_HINT,
        code: { text: JSON_CONFIG, filename: '~/.cursor/mcp.json', label: 'Cursor config' },
      },
      {
        title: 'Restart and check',
        body: (
          <>
            Restart the app and open its MCP settings. <C>filesystem</C> should appear with its
            tools switched on.
          </>
        ),
      },
    ],
  },
  {
    id: 'vscode',
    name: 'VS Code',
    note: 'Needs GitHub Copilot signed in. The editor walks you through it.',
    steps: [
      {
        title: 'Run “MCP: Add Server”',
        body: (
          <>
            Open the Command Palette (<C>Cmd/Ctrl + Shift + P</C>), type{' '}
            <strong>MCP: Add Server</strong> and follow the prompts. When it asks where to save,
            choose <strong>Global</strong> so the server is available everywhere.
          </>
        ),
      },
      {
        title: 'Or paste the config yourself',
        body: (
          <>
            The same thing by hand: put this in <C>~/.copilot/mcp-config.json</C>. {PATH_HINT}
          </>
        ),
        code: { text: VSCODE_CONFIG, filename: '~/.copilot/mcp-config.json', label: 'VS Code config' },
      },
      {
        title: 'Open Copilot Chat and ask',
        body: <>The server’s tools are available to Copilot in chat. Try one of the prompts below.</>,
      },
    ],
  },
]

export default function InstallPicker() {
  const [active, setActive] = useState(APPS[0].id)

  return (
    <div className="mt-8 rounded-xl border border-border overflow-hidden bg-bg">
      <div
        role="tablist"
        aria-label="Which app do you use?"
        className="lesson-chips flex overflow-x-auto border-b border-border bg-bg-secondary"
      >
        {APPS.map(app => {
          const on = app.id === active
          return (
            <button
              key={app.id}
              type="button"
              role="tab"
              id={`install-tab-${app.id}`}
              aria-selected={on}
              aria-controls={`install-panel-${app.id}`}
              onClick={() => setActive(app.id)}
              className={`shrink-0 px-4 py-3 text-sm border-b-2 -mb-px cursor-pointer ${
                on
                  ? 'border-accent text-text-primary font-semibold bg-bg'
                  : 'border-transparent text-text-muted hover:text-text-primary'
              }`}
            >
              {app.name}
            </button>
          )
        })}
      </div>

      {APPS.map(app => (
        <div
          key={app.id}
          role="tabpanel"
          id={`install-panel-${app.id}`}
          aria-labelledby={`install-tab-${app.id}`}
          hidden={app.id !== active}
          className="p-5 md:p-6"
        >
          <p className="m-0 mb-5 text-sm text-text-muted">{app.note}</p>
          <ol className="m-0 p-0 list-none space-y-6">
            {app.steps.map((step, idx) => (
              <li key={step.title} className="flex gap-3.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg text-xs font-semibold tabular-nums">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <h3 className="m-0 text-[15px] font-semibold text-text-primary leading-snug">
                    {step.title}
                  </h3>
                  <p className="m-0 mt-1 text-sm leading-relaxed text-text-muted max-w-[600px]">
                    {step.body}
                  </p>
                  {step.code && (
                    <div className="mt-3 max-w-[600px]">
                      <CodeBlock
                        code={step.code.text}
                        filename={step.code.filename ?? 'Terminal'}
                        copyLabel={step.code.label}
                      />
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  )
}
