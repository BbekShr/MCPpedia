'use client'

import { useState } from 'react'
import { Icon } from '@/components/ui/icons'

/** Copies a literal string (an install command) to the clipboard. */
export default function CopyTextButton({
  text,
  label,
  className = '',
}: {
  text: string
  /** What is being copied, for the accessible name: "install command for X". */
  label: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)

  async function handleCopy(e: React.MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable (insecure context, denied permission): the
      // command is still visible and selectable next to the button.
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-border text-text-muted hover:text-accent hover:border-accent/30 hover:bg-accent/5 transition-colors shrink-0 ${className}`}
      aria-label={copied ? 'Copied' : `Copy ${label}`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={11} />
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}
