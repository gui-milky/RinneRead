import { useEffect, useRef, useState } from 'react'
import { Bookmark as BookmarkIcon, Check, Pencil, Trash2, X } from 'lucide-react'
import { formatBookmarkProgress } from '@/engines/bookmarks'
import { sanitizeEpubLabel } from '@/engines/epubLabel'
import type { Bookmark } from '@/types/models'

interface BookmarksPanelProps {
  bookmarks: Bookmark[]
  currentPageBookmarkIds: ReadonlySet<string>
  onJumpToCfi: (cfi: string) => void
  onUpdateBookmark: (id: string, title: string | null) => Promise<void>
  onDeleteBookmark: (id: string) => Promise<void>
}

export function BookmarksPanel({
  bookmarks,
  currentPageBookmarkIds,
  onJumpToCfi,
  onUpdateBookmark,
  onDeleteBookmark,
}: BookmarksPanelProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const editInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (editingId) {
      window.setTimeout(() => editInputRef.current?.focus(), 0)
    }
  }, [editingId])

  const startEditing = (bookmark: Bookmark) => {
    setEditingId(bookmark.id)
    setEditingTitle(bookmark.title ?? '')
  }

  const cancelEditing = () => {
    setEditingId(null)
    setEditingTitle('')
  }

  const handleSave = async (e: React.FormEvent, id: string) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    try {
      await onUpdateBookmark(id, editingTitle.trim() || null)
      setEditingId(null)
      setEditingTitle('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-group">
      {bookmarks.length === 0 ? (
        <div
          className="rounded-ui-control border p-panel text-xs space-y-tight"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)',
          }}
        >
          <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
            No bookmarks yet
          </p>
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-tertiary)' }}>
            Use the Bookmark button in the top bar beside Search to save pages with an optional
            title.
          </p>
        </div>
      ) : (
        <div className="space-y-tight">
          {bookmarks.map((bm) => {
            const isActive = currentPageBookmarkIds.has(bm.id)
            const isEditing = editingId === bm.id
            const progressLabel = formatBookmarkProgress(bm.progress)
            const chapterLabel = sanitizeEpubLabel(bm.chapterTitle)

            if (isEditing) {
              return (
                <form
                  key={bm.id}
                  onSubmit={(e) => void handleSave(e, bm.id)}
                  className="p-2.5 rounded-ui-control border space-y-tight"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--accent)',
                  }}
                >
                  <input
                    ref={editInputRef}
                    type="text"
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    placeholder="Title (optional)"
                    aria-label="Edit bookmark title"
                    className="w-full px-2 py-1 rounded-md text-xs border outline-none"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--ink-primary)',
                    }}
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={cancelEditing}
                      className="px-2 py-1 rounded-md text-[11px] border flex items-center gap-1 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      <X className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="px-2 py-1 rounded-md text-[11px] font-medium border flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        borderColor: 'var(--accent)',
                        color: 'var(--accent-deep)',
                      }}
                    >
                      <Check className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                  </div>
                </form>
              )
            }

            return (
              <div
                key={bm.id}
                className="group flex items-start gap-1.5 rounded-ui-control border px-2.5 py-2 transition-colors"
                style={{
                  backgroundColor: isActive ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor: isActive ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onJumpToCfi(bm.cfi)}
                  className="flex-1 min-w-0 text-left flex items-start gap-2 cursor-pointer"
                >
                  <BookmarkIcon
                    className="w-3.5 h-3.5 shrink-0 mt-0.5"
                    style={{ color: isActive ? 'var(--accent-deep)' : 'var(--ink-tertiary)' }}
                    fill={isActive ? 'currentColor' : 'none'}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    {bm.title && (
                      <div
                        className="text-xs font-medium break-words leading-snug"
                        style={{ color: isActive ? 'var(--accent-deep)' : 'var(--ink-primary)' }}
                      >
                        {bm.title}
                      </div>
                    )}
                    <div
                      className="text-[11px] flex items-center justify-between gap-2"
                      style={{
                        color: bm.title
                          ? 'var(--ink-secondary)'
                          : isActive
                            ? 'var(--accent-deep)'
                            : 'var(--ink-primary)',
                      }}
                    >
                      {chapterLabel && <span className="truncate">{chapterLabel}</span>}
                      <span
                        className="tabular-nums shrink-0 text-[10px]"
                        style={{
                          color:
                            !bm.title && !chapterLabel
                              ? isActive
                                ? 'var(--accent-deep)'
                                : 'var(--ink-primary)'
                              : isActive
                                ? 'var(--accent-deep)'
                                : 'var(--ink-tertiary)',
                        }}
                      >
                        {progressLabel}
                      </span>
                    </div>
                    {bm.excerpt && (
                      <div
                        className="text-[11px] leading-snug break-words pt-0.5"
                        style={{ color: 'var(--ink-tertiary)' }}
                      >
                        {bm.excerpt}
                      </div>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEditing(bm)}
                    aria-label="Edit bookmark title"
                    title="Edit Title"
                    className="p-1 rounded-md opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: isActive ? 'var(--accent-deep)' : 'var(--ink-secondary)' }}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDeleteBookmark(bm.id)}
                    aria-label="Delete bookmark"
                    title="Delete Bookmark"
                    className="p-1 rounded-md opacity-60 hover:opacity-100 cursor-pointer"
                    style={{ color: isActive ? 'var(--accent-deep)' : 'var(--ink-secondary)' }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
