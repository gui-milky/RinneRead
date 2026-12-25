import { useEffect, useRef, useState } from 'react'
import { Search, Copy, StickyNote, BookOpenText, Trash2, X, Check } from 'lucide-react'
import { NOTE_COLORS, NOTE_COLOR_ORDER } from '@/theme/appearance'
import type { ActiveSelection, Note, NoteColor, UpdateNoteInput } from '@/types/models'

interface SelectionToolbarProps {
  selection: ActiveSelection
  bookHash: string
  existingNote?: Note | null
  position?: { top: number; left: number; right?: number }
  popoverPosition?: {
    top: number
    bottom?: number
    left: number
    width: number
    maxHeight: number
  }
  dictionaryOpen?: boolean
  onSaveNote: (payload: {
    highlightText: string
    quotedLine: string
    noteBody: string
    color: NoteColor
    tags: string[]
  }) => Promise<void>
  onUpdateNote: (payload: UpdateNoteInput) => Promise<void>
  onDeleteNote: (id: string) => Promise<void>
  onSearch: (text: string) => void
  onLookup: (text: string) => void
  onOpenNote?: () => void
  onClose: () => void
}

// Uses shared NOTE_COLOR_ORDER & NOTE_COLORS from @/theme/appearance

/**
 * Persistent Non-Hiding Selection Toolbar.
 * Stays visibly anchored above or beside the Floating Dictionary Popover.
 * When saving a note, the exact selected EPUB passage (`highlightText`) is stored read-only
 * alongside the user's personal note, color, and tags.
 */
export function SelectionToolbar({
  selection,
  existingNote = null,
  position,
  popoverPosition,
  dictionaryOpen,
  onSaveNote,
  onUpdateNote,
  onDeleteNote,
  onSearch,
  onLookup,
  onOpenNote,
  onClose,
}: SelectionToolbarProps) {
  const [composerOpen, setComposerOpen] = useState(false)
  const [selectedColor, setSelectedColor] = useState<NoteColor>(existingNote?.color ?? 'sakura')
  const [noteBody, setNoteBody] = useState(existingNote?.noteBody ?? '')
  const [tagsRaw, setTagsRaw] = useState(existingNote ? existingNote.tags.join(', ') : '')
  const [copied, setCopied] = useState(false)
  const noteBodyRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    setSelectedColor(existingNote?.color ?? 'sakura')
    setNoteBody(existingNote?.noteBody ?? '')
    setTagsRaw(existingNote ? existingNote.tags.join(', ') : '')
    setComposerOpen(false)
  }, [
    selection.cfi,
    selection.text,
    selection.sentence,
    existingNote?.id,
    existingNote?.updatedAt,
  ])

  useEffect(() => {
    if (dictionaryOpen) {
      setComposerOpen(false)
    }
  }, [dictionaryOpen])

  useEffect(() => {
    if (composerOpen) {
      noteBodyRef.current?.focus({ preventScroll: true })
    }
  }, [composerOpen])

  const quickHighlight = async (color: NoteColor) => {
    setSelectedColor(color)
    if (existingNote) {
      if (existingNote.color !== color) {
        await onUpdateNote({
          id: existingNote.id,
          color,
        })
      }
      onClose()
      return
    }
    await onSaveNote({
      highlightText: selection.text,
      quotedLine: selection.sentence,
      noteBody: '',
      color,
      tags: [],
    })
    onClose()
  }

  const handleComposerSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const tags = tagsRaw
      .split(/[,、\s]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean)
    if (existingNote) {
      await onUpdateNote({
        id: existingNote.id,
        noteBody: noteBody.trim(),
        color: selectedColor,
        tags,
      })
    } else {
      await onSaveNote({
        highlightText: selection.text,
        quotedLine: selection.sentence,
        noteBody: noteBody.trim(),
        color: selectedColor,
        tags,
      })
    }
    onClose()
  }

  const handleDeleteNote = async () => {
    if (!existingNote) return
    await onDeleteNote(existingNote.id)
    onClose()
  }

  const handleCopy = async () => {
    await navigator.clipboard.writeText(selection.text)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1200)
  }

  // Clamp toolbar horizontally inside center viewport
  const topPx = position?.top ?? Math.max(12, selection.rect.top - 56)
  const leftPx = position?.left ?? Math.max(16, selection.rect.left)
  const rightPx = position?.right

  return (
    <>
      <div
        data-reader-overlay="true"
        className="absolute z-[45] select-none"
        style={{
          top: `${topPx}px`,
          ...(rightPx !== undefined ? { right: `${rightPx}px` } : { left: `${leftPx}px` }),
          maxWidth: 'min(460px, calc(100% - 24px))',
        }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Main Compact Toolbar (Never hidden by dictionary lookups!) */}
        <div
          className="w-fit flex items-center gap-1.5 px-2.5 py-1.5 rounded-ui-control border shadow-lg"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
          }}
        >
        {/* 1-click Pastel Highlight Dots */}
        <div className="flex items-center gap-1 pr-1.5 border-r" style={{ borderColor: 'var(--border-subtle)' }}>
          {NOTE_COLOR_ORDER.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => (composerOpen ? setSelectedColor(c) : quickHighlight(c))}
              title={`Highlight ${NOTE_COLORS[c].label}`}
              className="w-5 h-5 rounded-full border transition-transform hover:scale-110 cursor-pointer"
              style={{
                backgroundColor: NOTE_COLORS[c].swatch,
                borderColor: selectedColor === c ? 'var(--ink-primary)' : NOTE_COLORS[c].border,
              }}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            setComposerOpen(false)
            onSearch(selection.text)
          }}
          className="p-1.5 rounded-lg flex items-center justify-center cursor-pointer transition-colors hover:opacity-80"
          style={{ color: 'var(--ink-primary)' }}
          aria-label="Search in book"
          title="Search in book"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            const next = !composerOpen
            setComposerOpen(next)
            if (next) onOpenNote?.()
          }}
          className="p-1.5 rounded-lg flex items-center justify-center cursor-pointer transition-colors hover:opacity-80"
          style={{
            backgroundColor: composerOpen ? 'var(--accent-soft)' : 'transparent',
            color: composerOpen ? 'var(--accent-deep)' : 'var(--ink-primary)',
          }}
          aria-label={existingNote ? 'Edit note' : 'Add note'}
          title={existingNote ? 'Edit note' : 'Add note'}
        >
          <StickyNote className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            setComposerOpen(false)
            onLookup(selection.text)
          }}
          className="p-1.5 rounded-lg flex items-center justify-center cursor-pointer transition-colors hover:opacity-80"
          style={{
            backgroundColor: dictionaryOpen ? 'var(--accent-soft)' : 'transparent',
            color: dictionaryOpen ? 'var(--accent-deep)' : 'var(--ink-primary)',
          }}
          aria-label="Dictionary"
          title="Look up in Dictionary"
        >
          <BookOpenText className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={handleCopy}
          className="p-1.5 rounded-lg flex items-center justify-center cursor-pointer hover:opacity-80"
          style={{ color: 'var(--ink-secondary)' }}
          aria-label="Copy selected text"
          title="Copy selected text"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg cursor-pointer hover:opacity-80"
          style={{ color: 'var(--ink-tertiary)' }}
          aria-label="Dismiss selection toolbar"
          title="Dismiss selection toolbar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      </div>

      {/* Note Composer: replaces DictionaryPopover in the shared popover slot */}
      {composerOpen && (
        <form
          data-reader-overlay="true"
          onMouseDown={(e) => e.stopPropagation()}
          onSubmit={handleComposerSubmit}
          className="absolute z-40 overflow-y-auto p-panel rounded-ui-card border shadow-2xl space-y-group"
          style={{
            top:
              popoverPosition?.bottom !== undefined
                ? undefined
                : `${popoverPosition?.top ?? topPx + 48}px`,
            bottom:
              popoverPosition?.bottom !== undefined ? `${popoverPosition.bottom}px` : undefined,
            left: `${popoverPosition?.left ?? leftPx}px`,
            width: `${popoverPosition?.width ?? 360}px`,
            maxHeight: popoverPosition ? `${popoverPosition.maxHeight}px` : undefined,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-strong)',
            overscrollBehavior: 'contain',
          }}
        >
          {/* Read-Only Saved Passage */}
          <div
            className="rounded-ui-control px-3 py-2 border-l-3 space-y-tight"
            style={{
              backgroundColor: NOTE_COLORS[selectedColor].badgeBg,
              borderLeftColor: NOTE_COLORS[selectedColor].border,
            }}
          >
            <div
              className="text-[10px] font-medium uppercase tracking-wider"
              style={{ color: NOTE_COLORS[selectedColor].badgeText }}
            >
              Saved Passage
            </div>
            <blockquote
              className="m-0 max-h-28 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap break-words select-text"
              style={{ color: 'var(--ink-primary)' }}
            >
              {existingNote?.highlightText ?? selection.text}
            </blockquote>
          </div>

          <div className="space-y-tight">
            <label
              htmlFor="reader-note-body"
              className="block text-[11px] font-medium"
              style={{ color: 'var(--ink-secondary)' }}
            >
              Personal Note
            </label>
            <textarea
              ref={noteBodyRef}
              id="reader-note-body"
              rows={3}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write grammar notes, translation, or thoughts…"
              className="w-full px-2.5 py-1.5 rounded-ui-control text-xs border outline-none resize-y leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
          </div>

          <div className="space-y-field">
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="Tags (comma-separated)…"
              className="w-full px-2.5 py-1.5 rounded-ui-control text-[11px] border outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
            <div
              className={`flex items-center gap-2 ${existingNote ? 'justify-between' : 'justify-end'}`}
            >
              {existingNote && (
                <button
                  type="button"
                  onClick={handleDeleteNote}
                  className="px-2.5 py-1.5 rounded-ui-control text-xs flex items-center gap-1 border cursor-pointer opacity-75 hover:opacity-100"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              )}
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent-deep)',
                }}
              >
                {existingNote ? 'Save Changes' : 'Save Note'}
              </button>
            </div>
          </div>
        </form>
      )}
    </>
  )
}
