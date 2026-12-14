import { useEffect, useRef, useState } from 'react'
import { Bookmark as BookmarkIcon, Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { formatBookmarkProgress } from '@/engines/bookmarks'
import { sanitizeEpubLabel } from '@/engines/epubLabel'
import type { Bookmark } from '@/types/models'

interface BookmarkPopoverProps {
  chapterTitle: string | null
  progress: number
  canBookmark: boolean
  pageBookmarks: Bookmark[]
  onAddBookmark: (title: string | null) => Promise<void>
  onUpdateBookmark: (id: string, title: string | null) => Promise<void>
  onDeleteBookmark: (id: string) => Promise<void>
  onOpenBookmarksTab: () => void
  onClose: () => void
}

export function BookmarkPopover({
  chapterTitle,
  progress,
  canBookmark,
  pageBookmarks,
  onAddBookmark,
  onUpdateBookmark,
  onDeleteBookmark,
  onOpenBookmarksTab,
  onClose,
}: BookmarkPopoverProps) {
  const [titleInput, setTitleInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showAddForm, setShowAddForm] = useState(pageBookmarks.length === 0)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')

  const containerRef = useRef<HTMLDivElement | null>(null)
  const addInputRef = useRef<HTMLInputElement | null>(null)
  const editInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (pageBookmarks.length === 0) {
      setShowAddForm(true)
    }
  }, [pageBookmarks.length])

  useEffect(() => {
    if (showAddForm) {
      window.setTimeout(() => addInputRef.current?.focus(), 0)
    }
  }, [showAddForm])

  useEffect(() => {
    if (editingId) {
      window.setTimeout(() => editInputRef.current?.focus(), 0)
    }
  }, [editingId])

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (containerRef.current?.contains(target)) return
      if (target.closest('[data-bookmark-trigger="true"]')) return
      onClose()
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [onClose])

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canBookmark || submitting) return
    setSubmitting(true)
    try {
      await onAddBookmark(titleInput.trim() || null)
      setTitleInput('')
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  const startEditing = (bookmark: Bookmark) => {
    setEditingId(bookmark.id)
    setEditingTitle(bookmark.title ?? '')
  }

  const handleEditSubmit = async (e: React.FormEvent, id: string) => {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    try {
      await onUpdateBookmark(id, editingTitle.trim() || null)
      setEditingId(null)
      setEditingTitle('')
    } finally {
      setSubmitting(false)
    }
  }

  const progressLabel = formatBookmarkProgress(progress)
  const cleanChapterTitle = sanitizeEpubLabel(chapterTitle)

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Bookmark page"
      data-reader-overlay="true"
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-2 right-4 z-40 w-[300px] max-w-[calc(100%-24px)] rounded-ui-card border p-panel space-y-group shadow-xl"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--dialog-shadow)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <BookmarkIcon
              className="w-3.5 h-3.5 shrink-0"
              style={{ color: 'var(--accent-deep)' }}
              fill={pageBookmarks.length > 0 ? 'currentColor' : 'none'}
            />
            <span>{pageBookmarks.length > 0 ? 'Bookmarked Page' : 'Bookmark Page'}</span>
          </div>
          <p
            className="text-[11px] truncate mt-0.5"
            style={{ color: 'var(--ink-tertiary)' }}
            title={cleanChapterTitle || undefined}
          >
            {cleanChapterTitle ? `${cleanChapterTitle} · ${progressLabel}` : progressLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close bookmark popover"
          title="Close (Escape)"
          className="p-1 rounded-md hover:opacity-80 cursor-pointer shrink-0"
          style={{ color: 'var(--ink-tertiary)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {pageBookmarks.length > 0 && (
        <div className="space-y-tight">
          {pageBookmarks.map((bm) => {
            const isEditing = editingId === bm.id
            return (
              <div
                key={bm.id}
                className="rounded-ui-control border px-2.5 py-2 text-xs"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => void handleEditSubmit(e, bm.id)}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      ref={editInputRef}
                      type="text"
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      placeholder="Title (optional)"
                      aria-label="Bookmark title"
                      className="flex-1 min-w-0 px-2 py-1 rounded-md text-xs border outline-none"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--accent)',
                        color: 'var(--ink-primary)',
                      }}
                    />
                    <button
                      type="submit"
                      disabled={submitting}
                      aria-label="Save title"
                      title="Save"
                      className="p-1.5 rounded-md border cursor-pointer shrink-0"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        borderColor: 'var(--accent)',
                        color: 'var(--accent-deep)',
                      }}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null)
                        setEditingTitle('')
                      }}
                      aria-label="Cancel editing title"
                      title="Cancel"
                      className="p-1.5 rounded-md border cursor-pointer shrink-0"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--ink-tertiary)',
                      }}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      {bm.title && (
                        <div
                          className="font-medium truncate"
                          style={{ color: 'var(--ink-primary)' }}
                        >
                          {bm.title}
                        </div>
                      )}
                      <div
                        className="text-[11px] truncate"
                        style={{
                          color: bm.title ? 'var(--ink-secondary)' : 'var(--ink-primary)',
                        }}
                      >
                        {(() => {
                          const bmChapter = sanitizeEpubLabel(bm.chapterTitle)
                          const bmProgress = formatBookmarkProgress(bm.progress)
                          return bmChapter ? `${bmChapter} · ${bmProgress}` : bmProgress
                        })()}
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
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditing(bm)}
                        aria-label="Edit bookmark title"
                        title="Edit Title"
                        className="p-1 rounded-md hover:opacity-100 opacity-70 cursor-pointer"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteBookmark(bm.id)}
                        aria-label="Delete bookmark"
                        title="Delete Bookmark"
                        className="p-1 rounded-md hover:opacity-100 opacity-70 cursor-pointer"
                        style={{ color: 'var(--ink-secondary)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {showAddForm ? (
        <form onSubmit={(e) => void handleAddSubmit(e)} className="space-y-field">
          <input
            ref={addInputRef}
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="Title (optional)"
            aria-label="Bookmark title (optional)"
            className="w-full px-2.5 py-1.5 rounded-ui-control text-xs border outline-none"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-primary)',
            }}
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onOpenBookmarksTab}
              className="text-[11px] hover:underline cursor-pointer"
              style={{ color: 'var(--ink-secondary)' }}
            >
              View All Bookmarks
            </button>
            <button
              type="submit"
              disabled={!canBookmark || submitting}
              className="px-3 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--accent-deep)',
              }}
            >
              Add Bookmark
            </button>
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={onOpenBookmarksTab}
            className="text-[11px] hover:underline cursor-pointer"
            style={{ color: 'var(--ink-secondary)' }}
          >
            View All Bookmarks
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm(true)}
            disabled={!canBookmark}
            className="px-2.5 py-1 rounded-ui-control text-[11px] font-medium border flex items-center gap-1 cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-primary)',
            }}
          >
            <Plus className="w-3 h-3" />
            <span>Add Another</span>
          </button>
        </div>
      )}
    </div>
  )
}
