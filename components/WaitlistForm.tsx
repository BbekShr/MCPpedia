'use client'

import { useState } from 'react'

interface WaitlistFormProps {
  product: 'watch' | 'sponsor'
  noteLabel?: string
  buttonLabel?: string
  successTitle?: string
  successBody?: string
}

export default function WaitlistForm({
  product,
  noteLabel = 'Which servers do you run, and for how many people?',
  buttonLabel = 'Join the waitlist',
  successTitle = "You're on the list.",
  successBody = "We'll email you once, when early access opens. This does not subscribe you to the newsletter.",
}: WaitlistFormProps) {
  const [email, setEmail] = useState('')
  const [note, setNote] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle')

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setStatus('loading')
    try {
      const res = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, product, note: note || undefined }),
      })
      setStatus(res.ok ? 'success' : 'error')
    } catch {
      setStatus('error')
    }
  }

  if (status === 'success') {
    return (
      <div className="rounded-lg border border-green/20 bg-green/5 p-5">
        <p className="text-sm font-medium text-green">&#10003; {successTitle}</p>
        <p className="text-xs text-text-muted mt-1">{successBody}</p>
      </div>
    )
  }

  const inputClass =
    'w-full px-3 py-2 text-sm rounded-md border border-border bg-bg text-text-primary placeholder-text-muted focus:outline-none focus:ring-1 focus:ring-accent'

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-accent/20 bg-accent/5 p-5 space-y-3">
      <div>
        <label htmlFor="waitlist-email" className="block text-sm font-medium text-text-primary mb-1">
          Work email
        </label>
        <input
          id="waitlist-email"
          type="email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
          maxLength={320}
          className={inputClass}
        />
      </div>
      <div>
        <label htmlFor="waitlist-note" className="block text-sm font-medium text-text-primary mb-1">
          {noteLabel} <span className="text-text-muted font-normal">(optional)</span>
        </label>
        <textarea
          id="waitlist-note"
          value={note}
          onChange={e => setNote(e.target.value)}
          rows={2}
          maxLength={500}
          className={inputClass}
        />
      </div>
      <button
        type="submit"
        disabled={status === 'loading'}
        className="px-4 py-2 text-sm rounded-md bg-accent text-accent-fg hover:bg-accent-hover transition-colors disabled:opacity-60"
      >
        {status === 'loading' ? 'Sending…' : buttonLabel}
      </button>
      {status === 'error' && <p className="text-xs text-red">Something went wrong. Please try again.</p>}
    </form>
  )
}
