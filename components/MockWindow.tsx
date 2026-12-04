/**
 * Simulated app window mockups for setup guides.
 * Pure CSS — no images or screenshots needed.
 */

export function MockWindow({ title, children, dark = false }: {
  title: string
  children: React.ReactNode
  dark?: boolean
}) {
  return (
    <div className={`rounded-lg border overflow-hidden text-xs ${dark ? 'bg-[#1e1e1e] border-[#333]' : 'bg-white border-[#d0d7de]'}`}>
      {/* Title bar */}
      <div className={`flex items-center gap-2 px-3 py-2 border-b ${dark ? 'bg-[#2d2d2d] border-[#333]' : 'bg-[#f6f8fa] border-[#d0d7de]'}`}>
        <div className="flex gap-1.5">
          <div className="w-3 h-3 rounded-full bg-[#ff5f57]" />
          <div className="w-3 h-3 rounded-full bg-[#febc2e]" />
          <div className="w-3 h-3 rounded-full bg-[#28c840]" />
        </div>
        <span className={`text-[11px] mx-auto ${dark ? 'text-[#999]' : 'text-[#656d76]'}`}>{title}</span>
      </div>
      {/* Content */}
      <div className="p-3">
        {children}
      </div>
    </div>
  )
}

export function MockSidebar({ items, active }: { items: string[]; active: string }) {
  return (
    <div className="w-32 border-r border-[#d0d7de] pr-2 space-y-0.5">
      {items.map(item => (
        <div
          key={item}
          className={`px-2 py-1 rounded text-[11px] ${
            item === active ? 'bg-[#0969da] text-white font-medium' : 'text-[#656d76]'
          }`}
        >
          {item}
        </div>
      ))}
    </div>
  )
}

export function MockButton({ children, primary = false }: { children: React.ReactNode; primary?: boolean }) {
  return (
    <span className={`inline-block px-3 py-1 rounded text-[11px] font-medium border ${
      primary ? 'bg-[#0969da] text-white border-[#0550ae]' : 'bg-[#f6f8fa] text-[#24292f] border-[#d0d7de]'
    }`}>
      {children}
    </span>
  )
}

export function MockInput({ value, placeholder }: { value?: string; placeholder?: string }) {
  return (
    <span className="inline-block px-2 py-1 rounded border border-[#d0d7de] bg-white text-[11px] text-[#24292f] min-w-[120px]">
      {value || <span className="text-[#999]">{placeholder}</span>}
    </span>
  )
}

export function MockCode({ children, dark = false }: { children: string; dark?: boolean }) {
  return (
    <pre className={`p-2 rounded text-[10px] font-mono leading-relaxed overflow-x-auto ${
      dark ? 'bg-[#1e1e1e] text-[#d4d4d4]' : 'bg-[#f6f8fa] text-[#24292f]'
    }`}>
      {children}
    </pre>
  )
}

export function MockToolbar({ items }: { items: string[] }) {
  return (
    <div className="flex items-center gap-3 px-3 py-1.5 bg-[#f6f8fa] border-b border-[#d0d7de] text-[11px] text-[#656d76]">
      {items.map((item, i) => (
        <span key={i}>{item}</span>
      ))}
    </div>
  )
}

// Specific mockups for each client

export function ClaudeDesktopSettingsMock({ step }: { step: 'menu' | 'developer' | 'config' }) {
  if (step === 'menu') {
    return (
      <MockWindow title="Claude">
        <div className="w-44 rounded border border-[#d0d7de] bg-white shadow-sm overflow-hidden">
          <div className="px-3 py-1 bg-[#f6f8fa] border-b border-[#d0d7de] text-[11px] font-semibold text-[#24292f]">Claude</div>
          <div className="px-3 py-1 text-[11px] text-[#656d76]">About Claude</div>
          <div className="px-3 py-1 text-[11px] bg-[#0969da] text-white font-medium flex items-center justify-between">
            <span>Settings…</span>
            <span>← Click</span>
          </div>
          <div className="px-3 py-1 text-[11px] text-[#656d76]">Check for Updates…</div>
        </div>
      </MockWindow>
    )
  }

  if (step === 'developer') {
    return (
      <MockWindow title="Settings">
        <div className="flex gap-3">
          <MockSidebar items={['General', 'Appearance', 'Developer']} active="Developer" />
          <div className="flex-1 space-y-3">
            <div className="text-[12px] font-medium text-[#24292f]">Developer Settings</div>
            <div className="space-y-2">
              <div className="text-[11px] text-[#656d76]">MCP Server Configuration</div>
              <div className="flex items-center gap-2">
                <MockButton primary>Edit Config</MockButton>
                <span className="text-[10px] text-[#0969da] ring-2 ring-[#0969da] ring-offset-1 px-1 rounded">← Click this</span>
              </div>
            </div>
          </div>
        </div>
      </MockWindow>
    )
  }

  // config
  return (
    <MockWindow title="claude_desktop_config.json" dark>
      <MockCode dark>{`{
  "mcpServers": {
    "your-server": {
      "command": "npx",
      "args": ["-y", "@package/name"],
      "env": {
        "API_KEY": "your-key"
      }
    }
  }
}`}</MockCode>
      <div className="mt-2 text-[10px] text-[#999] flex items-center gap-1">
        <span className="text-[#0969da]">↑</span> Paste the config from MCPpedia here
      </div>
    </MockWindow>
  )
}

export function ClaudeDesktopToolsMock() {
  return (
    <MockWindow title="Claude">
      <div className="space-y-2">
        <div className="w-48 rounded border border-[#d0d7de] bg-white shadow-sm p-2 space-y-1.5">
          <div className="text-[10px] uppercase tracking-wide text-[#656d76]">Connectors</div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-[#28c840]" />
              <span className="text-[11px] font-medium text-[#24292f]">your-server</span>
            </div>
            <span className="text-[10px] text-[#1a7f37]">On</span>
          </div>
          <div className="text-[10px] text-[#656d76] border-t border-[#d0d7de] pt-1.5">Manage connectors</div>
        </div>
        <div className="flex items-center gap-2 rounded border border-[#d0d7de] px-2 py-1.5">
          <span className="w-5 h-5 rounded border border-[#0969da] text-[#0969da] flex items-center justify-center text-[12px] font-bold ring-2 ring-[#0969da] ring-offset-1">+</span>
          <span className="text-[11px] text-[#999]">Message Claude…</span>
        </div>
      </div>
    </MockWindow>
  )
}

export function TerminalMock({ lines }: { lines: Array<{ prompt?: boolean; text: string; color?: string }> }) {
  return (
    <MockWindow title="Terminal" dark>
      <div className="space-y-0.5 font-mono">
        {lines.map((line, i) => (
          <div key={i} className="text-[11px]">
            {line.prompt && <span className="text-[#28c840]">$ </span>}
            <span style={{ color: line.color || '#d4d4d4' }}>{line.text}</span>
          </div>
        ))}
      </div>
    </MockWindow>
  )
}
