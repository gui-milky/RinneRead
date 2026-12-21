import { useEffect, useRef, useState } from 'react'
import { Search, Copy, StickyNote, BookOpenText, X, Check } from 'lucide-react'
import { NOTE_COLORS, NOTE_COLOR_ORDER } from '@/theme/appearance'
import type { ActiveSelection, NoteColor } from '@/types/models'

interface SelectionToolbarProps {
  selection: ActiveSelection
  bookHash: string
  position?: { top: number; left: number }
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
  onSearch: (text: string) => void
  onLookup: (text: string) => void
  onOpenNote?: () => void
  onClose: () => void
}

// Uses shared NOTE_COLOR_ORDER & NOTE_COLORS from @/theme/appearance

/**
 * Persistent Non-Hiding Selection Toolbar.
 * Stays visibly anchored above or beside the Floating Dictionary Popover.
 * When saving a note:
 *  - Selected text is saved as the Card Title (`highlightText`).
 *  - Surrounding sentence is saved directly underneath in the Grey Line (`quotedLine`).
 */
export function SelectionToolbar({
  selection,
  position,
  popoverPosition,
  dictionaryOpen,
  onSaveNote,
  onSearch,
  onLookup,
  onOpenNote,
  onClose,
}: SelectionToolbarProps) {
  const [composerOpen, setComposerOpen] = useState(false)
  const [selectedColor, setSelectedColor] = useState<NoteColor>('sakura')
  const [titleText, setTitleText] = useState(selection.text)
  const [greyLineText, setGreyLineText] = useState(selection.sentence)
  const [noteBody, setNoteBody] = useState('')
  const [tagsRaw, setTagsRaw] = useState('')
  const [copied, setCopied] = useState(false)
  const noteBodyRef = useRef<HTMLTextAreaElement | null>(null)

  useEffect(() => {
    setTitleText(selection.text)
    setGreyLineText(selection.sentence)
    setNoteBody('')
    setTagsRaw('')
    setComposerOpen(false)
  }, [selection.cfi, selection.text, selection.sentence])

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
    await onSaveNote({
      highlightText: titleText.trim() || selection.text,
      quotedLine: greyLineText.trim() || selection.sentence,
      noteBody: noteBody.trim(),
      color: selectedColor,
      tags,
    })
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

  return (
    <>
      <div
        data-reader-overlay="true"
        className="absolute z-[45] select-none"
        style={{ top: `${topPx}px`, left: `${leftPx}px`, maxWidth: 'min(460px, calc(100% - 24px))' }}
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
          aria-label="Add note"
          title="Add note"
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
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-wider mb-1" style={{ color: 'var(--ink-tertiary)' }}>
              Note Title (shown in Grid preview)
            </label>
            <input
              type="text"
              value={titleText}
              onChange={(e) => setTitleText(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-ui-control text-sm font-semibold border outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
          </div>

          {/* Grey Line Preview */}
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-wider mb-1" style={{ color: 'var(--ink-tertiary)' }}>
              Surrounding Sentence (Grey Line)
            </label>
            <textarea
              rows={2}
              value={greyLineText}
              onChange={(e) => setGreyLineText(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-ui-control text-xs border-l-3 outline-none resize-y"
              style={{
                backgroundColor: 'var(--bg-grey-line)',
                borderLeftColor: NOTE_COLORS[selectedColor].border,
                color: 'var(--ink-secondary)',
              }}
            />
          </div>

          <div>
            <textarea
              ref={noteBodyRef}
              rows={2}
              value={noteBody}
              onChange={(e) => setNoteBody(e.target.value)}
              placeholder="Write grammar notes, translation, or thoughts…"
              className="w-full px-2.5 py-1.5 rounded-ui-control text-xs border outline-none resize-y"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={tagsRaw}
              onChange={(e) => setTagsRaw(e.target.value)}
              placeholder="Tags (comma-separated)…"
              className="flex-1 px-2 py-1 rounded-ui-control text-[11px] border outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer"
              style={{
                backgroundColor: NOTE_COLORS[selectedColor].badgeBg,
                borderColor: NOTE_COLORS[selectedColor].border,
                color: NOTE_COLORS[selectedColor].badgeText,
              }}
            >
              Save Note
            </button>
          </div>
        </form>
      )}
    </>
  )
}
