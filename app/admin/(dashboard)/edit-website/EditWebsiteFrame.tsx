'use client'

import { useEffect, useRef, useState } from 'react'
import { ImagePicker } from '@/components/admin/ImagePicker'
import { updateField } from './actions'

const PAGES = [
  { path: '/', label: 'Home' },
  { path: '/about/', label: 'About' },
  { path: '/venues/', label: 'Venues' },
  { path: '/luxury-stays/', label: 'Luxury Stays' },
  { path: '/faq/', label: 'FAQ' },
  { path: '/contact/', label: 'Contact' },
]

interface EditPanel {
  field: string
  type: string
  value: string
}

export function EditWebsiteFrame() {
  const [path, setPath] = useState(PAGES[0].path)
  const [reloadKey, setReloadKey] = useState(0)
  const [frameReady, setFrameReady] = useState(false)
  const [panel, setPanel] = useState<EditPanel | null>(null)
  const [saving, setSaving] = useState(false)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  // The public site and this admin editor are the same origin now (admin
  // lives at /admin on this same site), so the iframe and postMessage
  // target can both just use the page's own origin.
  const siteOrigin = typeof window !== 'undefined' ? window.location.origin : ''

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return
      const data = e.data as { source?: string; ready?: boolean; field?: string; editType?: string; value?: string }
      if (data?.source !== 'bougainvilla-edit-bridge') return
      if (data.ready) {
        setFrameReady(true)
        return
      }
      if (data.field) {
        setPanel({ field: data.field, type: data.editType || 'text', value: data.value ?? '' })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  function goToPage(newPath: string) {
    setPath(newPath)
    setPanel(null)
    setFrameReady(false)
    setReloadKey((k) => k + 1)
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setSaving(true)
    const formData = new FormData(e.currentTarget)
    const field = String(formData.get('field') ?? '')
    const type = panel?.type ?? 'text'
    const value = String(formData.get('value') ?? '')

    try {
      await updateField(formData)
      setPanel(null)

      // List-type edits change how many DOM nodes exist (one per array
      // item), which isn't safe to patch in place — reload for those. Text
      // and image edits touch exactly one element, so update it directly
      // instead of reloading the whole iframe (full page load + hydration
      // + on-load animations, which is what made this feel slow).
      if (type === 'list') {
        setFrameReady(false)
        setReloadKey((k) => k + 1)
      } else {
        iframeRef.current?.contentWindow?.postMessage(
          { source: 'bougainvilla-admin-apply-edit', field, editType: type, value },
          window.location.origin
        )
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex h-[calc(100vh-6rem)] flex-col gap-3">
      <div className="flex flex-shrink-0 gap-1.5">
        {PAGES.map((p) => (
          <button
            key={p.path}
            type="button"
            onClick={() => goToPage(p.path)}
            className={`rounded px-3 py-1.5 text-sm font-medium ${
              path === p.path ? 'bg-neutral-900 text-white' : 'bg-white text-neutral-600 hover:bg-neutral-100'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="flex flex-1 gap-4 overflow-hidden">
        <div className="relative flex-1 overflow-hidden rounded-lg border border-black/10 bg-white">
          {!frameReady && (
            <div className="absolute inset-0 z-10 flex items-center justify-center bg-white/80 text-sm text-neutral-500">
              Loading live preview…
            </div>
          )}
          <iframe
            ref={iframeRef}
            key={reloadKey}
            src={`${siteOrigin}${path}?bgEdit=1`}
            className="h-full w-full border-0"
            title="Live site preview"
          />
        </div>

        {panel && (
          <div className="w-80 flex-shrink-0 overflow-y-auto rounded-lg border border-black/10 bg-white p-5">
            <h2 className="mb-1 text-sm font-semibold text-neutral-900">Edit</h2>
            <p className="mb-4 truncate text-xs text-neutral-400" title={panel.field}>{panel.field}</p>

            <form onSubmit={handleSave}>
              <input type="hidden" name="field" value={panel.field} />

              {panel.type === 'image' ? (
                <ImagePicker name="value" defaultValue={panel.value || null} />
              ) : panel.type === 'number' ? (
                <input
                  type="number" name="value" defaultValue={panel.value} autoFocus
                  className="w-full rounded border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                />
              ) : (
                <>
                  <textarea
                    name="value"
                    defaultValue={panel.value}
                    rows={panel.type === 'list' ? 8 : 4}
                    autoFocus
                    className="w-full rounded border border-neutral-300 px-3 py-2 text-sm outline-none focus:border-[var(--color-accent)]"
                  />
                  {panel.type === 'list' && (
                    <p className="mt-1 text-xs text-neutral-400">One item per line.</p>
                  )}
                </>
              )}

              <div className="mt-4 flex gap-2">
                <button
                  type="submit" disabled={saving}
                  className="rounded bg-[var(--color-accent)] px-3 py-1.5 text-sm font-medium text-white hover:bg-[var(--color-accent-dark)] disabled:opacity-60"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button" onClick={() => setPanel(null)}
                  className="rounded px-3 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </div>
  )
}
