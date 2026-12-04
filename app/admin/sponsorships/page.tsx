'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { CATEGORIES, CATEGORY_LABELS } from '@/lib/constants'

interface Booking {
  id: string
  sponsor_name: string
  headline: string
  url: string
  server_slug: string | null
  placement: 'home' | 'category'
  category: string | null
  starts_on: string
  ends_on: string
  active: boolean
  views: number
  clicks: number
}

const EMPTY = {
  sponsor_name: '',
  headline: '',
  body: '',
  url: 'https://',
  server_slug: '',
  placement: 'home',
  category: CATEGORIES[0] as string,
  starts_on: '',
  ends_on: '',
}

const inputClass =
  'w-full rounded-md border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-accent'

function status(b: Booking, today: string): string {
  if (!b.active) return 'Off'
  if (today < b.starts_on) return 'Scheduled'
  if (today > b.ends_on) return 'Ended'
  return 'Live'
}

async function fetchBookings(): Promise<{ bookings?: Booking[]; error: string }> {
  const res = await fetch('/api/admin/sponsorships')
  if (!res.ok) {
    return { error: res.status === 401 || res.status === 403 ? 'Admin access is required.' : 'Could not load bookings.' }
  }
  return { bookings: (await res.json()).sponsorships, error: '' }
}

export default function AdminSponsorshipsPage() {
  const [bookings, setBookings] = useState<Booking[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(EMPTY)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')

  const load = useCallback(async () => {
    const result = await fetchBookings()
    setLoadError(result.error)
    if (result.bookings) setBookings(result.bookings)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchBookings().then(result => {
      if (cancelled) return
      setLoadError(result.error)
      if (result.bookings) setBookings(result.bookings)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setForm(f => ({ ...f, [key]: e.target.value }))

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setFormError('')
    const { category, server_slug, ...rest } = form
    const res = await fetch('/api/admin/sponsorships', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...rest,
        ...(server_slug.trim() ? { server_slug: server_slug.trim() } : {}),
        ...(form.placement === 'category' ? { category } : {}),
      }),
    })
    setSaving(false)
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      setFormError(typeof body.error === 'string' ? body.error : 'Check the fields and try again.')
      return
    }
    setForm(EMPTY)
    await load()
  }

  async function toggle(b: Booking) {
    const res = await fetch('/api/admin/sponsorships', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: b.id, active: !b.active }),
    })
    if (!res.ok) setLoadError('Could not update the booking.')
    await load()
  }

  const today = new Date().toISOString().slice(0, 10)

  return (
    <div className="max-w-[1200px] mx-auto px-4 py-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-text-primary">Sponsorships</h1>
        <Link href="/admin" className="text-sm text-accent hover:text-accent-hover">
          Back to admin
        </Link>
      </div>

      {loadError && <p className="mb-4 text-sm text-red">{loadError}</p>}

      <section className="mb-10">
        <h2 className="text-lg font-semibold text-text-primary mb-3">Bookings</h2>
        {bookings === null && !loadError && <p className="text-sm text-text-muted">Loading…</p>}
        {bookings?.length === 0 && <p className="text-sm text-text-muted">No bookings yet.</p>}
        {bookings && bookings.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-text-muted border-b border-border">
                  <th className="py-2 pr-4 font-medium">Sponsor</th>
                  <th className="py-2 pr-4 font-medium">Slot</th>
                  <th className="py-2 pr-4 font-medium">Dates (UTC)</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium text-right">Views</th>
                  <th className="py-2 pr-4 font-medium text-right">Clicks</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {bookings.map(b => (
                  <tr key={b.id} className="border-b border-border align-top">
                    <td className="py-2 pr-4">
                      <div className="font-medium text-text-primary">{b.sponsor_name}</div>
                      <div className="text-xs text-text-muted">{b.headline}</div>
                      <div className="text-xs text-text-muted break-all">{b.url}</div>
                    </td>
                    <td className="py-2 pr-4 text-text-muted">
                      {b.placement === 'home' ? 'Homepage' : `Category: ${b.category}`}
                    </td>
                    <td className="py-2 pr-4 text-text-muted whitespace-nowrap">
                      {b.starts_on} to {b.ends_on}
                    </td>
                    <td className="py-2 pr-4 text-text-primary">{status(b, today)}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-text-primary">{b.views.toLocaleString()}</td>
                    <td className="py-2 pr-4 text-right tabular-nums text-text-primary">{b.clicks.toLocaleString()}</td>
                    <td className="py-2 text-right">
                      <button
                        onClick={() => toggle(b)}
                        className="text-xs border border-border rounded-md px-2 py-1 text-text-primary hover:border-accent"
                      >
                        {b.active ? 'Turn off' : 'Turn on'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="max-w-xl">
        <h2 className="text-lg font-semibold text-text-primary mb-1">New booking</h2>
        <p className="text-xs text-text-muted mb-3">
          The slot is always marked “Sponsored”. Do not book a server with an unpatched critical or high advisory.
        </p>
        <form onSubmit={create} className="space-y-3">
          <label className="block text-sm text-text-primary">
            Sponsor name
            <input className={inputClass} value={form.sponsor_name} onChange={set('sponsor_name')} required maxLength={80} />
          </label>
          <label className="block text-sm text-text-primary">
            Headline
            <input className={inputClass} value={form.headline} onChange={set('headline')} required maxLength={80} />
          </label>
          <label className="block text-sm text-text-primary">
            Body
            <textarea className={inputClass} value={form.body} onChange={set('body')} required maxLength={200} rows={2} />
          </label>
          <label className="block text-sm text-text-primary">
            Link (https)
            <input className={inputClass} type="url" value={form.url} onChange={set('url')} required maxLength={500} />
          </label>
          <label className="block text-sm text-text-primary">
            Server slug <span className="text-text-muted">(optional; shows its real score in the slot)</span>
            <input className={inputClass} value={form.server_slug} onChange={set('server_slug')} maxLength={200} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm text-text-primary">
              Slot
              <select className={inputClass} value={form.placement} onChange={set('placement')}>
                <option value="home">Homepage</option>
                <option value="category">Category page</option>
              </select>
            </label>
            {form.placement === 'category' && (
              <label className="block text-sm text-text-primary">
                Category
                <select className={inputClass} value={form.category} onChange={set('category')}>
                  {CATEGORIES.map(c => (
                    <option key={c} value={c}>
                      {CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm text-text-primary">
              Starts
              <input className={inputClass} type="date" value={form.starts_on} onChange={set('starts_on')} required />
            </label>
            <label className="block text-sm text-text-primary">
              Ends
              <input className={inputClass} type="date" value={form.ends_on} onChange={set('ends_on')} required />
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm rounded-md bg-accent text-accent-fg hover:bg-accent-hover transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Create booking'}
          </button>
          {formError && <p className="text-xs text-red">{formError}</p>}
        </form>
      </section>
    </div>
  )
}
