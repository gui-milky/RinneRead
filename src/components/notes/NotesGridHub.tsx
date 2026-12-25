import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Download,
  ExternalLink,
  Trash2,
  X,
  FileText,
  Table,
  FileJson,
  Sparkles,
  Check,
  Copy,
} from 'lucide-react'
import { useNotes } from '@/state/NotesContext'
import { useLibrary } from '@/state/LibraryContext'
import { useVocab } from '@/state/VocabContext'
import { useGlobalSearch, useNavigation } from '@/state/NavigationContext'
import { useToast } from '@/state/ToastContext'
import { backend } from '@/services/backend'
import {
  exportBundleToJson,
  exportNotesToAnkiTsv,
  exportNotesToCsv,
  exportNotesToMarkdown,
} from '@/engines/exportNotes'
import { sanitizeEpubLabel } from '@/engines/epubLabel'
import { NOTE_COLORS, NOTE_COLOR_ORDER } from '@/theme/appearance'
import type { Note, NoteColor } from '@/types/models'

export function NotesGridHub() {
  const { notes, updateNote, deleteNote } = useNotes()
  const { books } = useLibrary()
  const { vocabList } = useVocab()
  const { openBook } = useNavigation()
  const { globalSearchQuery } = useGlobalSearch()
  const showToast = useToast()

  const [filterBook, setFilterBook] = useState<string>('all')
  const [filterColor, setFilterColor] = useState<NoteColor | 'all'>('all')
  const [activeNote, setActiveNote] = useState<Note | null>(null)

  // Editable fields inside native <dialog> detail view (saved passage is read-only)
  const [editBody, setEditBody] = useState('')
  const [editColor, setEditColor] = useState<NoteColor>('sakura')
  const [editTags, setEditTags] = useState('')
  const [savedPing, setSavedPing] = useState(false)
  const [copiedPassage, setCopiedPassage] = useState(false)

  const detailDialogRef = useRef<HTMLDialogElement | null>(null)
  const exportDialogRef = useRef<HTMLDialogElement | null>(null)
  const noteBodyRef = useRef<HTMLTextAreaElement | null>(null)

  const filteredNotes = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase()
    return notes.filter((n) => {
      if (filterBook !== 'all' && n.bookHash !== filterBook) return false
      if (filterColor !== 'all' && n.color !== filterColor) return false
      if (!q) return true
      return (
        n.highlightText.toLowerCase().includes(q) ||
        n.noteBody.toLowerCase().includes(q) ||
        (n.bookTitle ?? '').toLowerCase().includes(q) ||
        (n.chapterTitle ?? '').toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [notes, filterBook, filterColor, globalSearchQuery])

  const openNoteDetail = (note: Note) => {
    setActiveNote(note)
    setEditBody(note.noteBody)
    setEditColor(note.color)
    setEditTags(note.tags.join(', '))
    setSavedPing(false)
    setCopiedPassage(false)
    requestAnimationFrame(() => {
      if (detailDialogRef.current && !detailDialogRef.current.open) {
        detailDialogRef.current.showModal()
      }
      noteBodyRef.current?.focus({ preventScroll: true })
    })
  }

  const closeDetail = () => {
    detailDialogRef.current?.close()
    setActiveNote(null)
    setCopiedPassage(false)
  }

  const handleCopyPassage = async () => {
    if (!activeNote) return
    await navigator.clipboard.writeText(activeNote.highlightText)
    setCopiedPassage(true)
    window.setTimeout(() => setCopiedPassage(false), 1200)
  }

  // Fallback light-dismiss for browsers without native dialog closedby
  useEffect(() => {
    const attachBackdropDismiss = (dialog: HTMLDialogElement | null, onDismiss: () => void) => {
      if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return undefined
      let pressedOutside = false
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect()
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      }
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e)
      }
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) onDismiss()
      }
      dialog.addEventListener('pointerdown', onDown)
      dialog.addEventListener('pointerup', onUp)
      return () => {
        dialog.removeEventListener('pointerdown', onDown)
        dialog.removeEventListener('pointerup', onUp)
      }
    }
    const clean1 = attachBackdropDismiss(detailDialogRef.current, closeDetail)
    const clean2 = attachBackdropDismiss(exportDialogRef.current, () =>
      exportDialogRef.current?.close()
    )
    return () => {
      clean1?.()
      clean2?.()
    }
  }, [])

  const handleSaveDetail = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeNote) return
    const tags = editTags
      .split(/[,、\s]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter(Boolean)
    const updated = await updateNote({
      id: activeNote.id,
      noteBody: editBody,
      color: editColor,
      tags,
    })
    setActiveNote(updated)
    setSavedPing(true)
    window.setTimeout(() => setSavedPing(false), 1400)
  }

  const runExport = async (format: 'md' | 'csv' | 'tsv' | 'json') => {
    const stamp = new Date().toISOString().slice(0, 10)
    let content = ''
    let fileName = ''
    let ext: string = format

    if (format === 'md') {
      content = exportNotesToMarkdown(filteredNotes)
      fileName = `rinneread-notes-${stamp}.md`
    } else if (format === 'csv') {
      content = exportNotesToCsv(filteredNotes)
      fileName = `rinneread-notes-${stamp}.csv`
    } else if (format === 'tsv') {
      content = exportNotesToAnkiTsv(filteredNotes)
      fileName = `rinneread-anki-${stamp}.tsv`
    } else {
      content = exportBundleToJson(filteredNotes, vocabList)
      fileName = `rinneread-backup-${stamp}.json`
      ext = 'json'
    }

    const ok = await backend.saveExportFile(fileName, ext, content)
    if (ok) {
      showToast(`Exported ${filteredNotes.length} notes as ${format.toUpperCase()}`)
      exportDialogRef.current?.close()
    }
  }

  return (
    <main className="flex-1 overflow-y-auto px-page-x py-page-y">
      <div className="max-w-6xl mx-auto">
        {/* Compact Header & Filter Pills */}
        <div className="mb-6 space-y-group">
          <div className="flex items-center justify-between gap-4">
            <h1 className="font-jp-serif text-2xl font-semibold tracking-tight">Notes</h1>

            <button
              type="button"
              onClick={() => exportDialogRef.current?.showModal()}
              disabled={filteredNotes.length === 0}
              className="px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-2 border cursor-pointer disabled:opacity-40"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--accent-deep)',
              }}
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export ({filteredNotes.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter by book"
              value={filterBook}
              onChange={(e) => setFilterBook(e.target.value)}
              className="pill-select"
            >
              <option value="all">All Books ({notes.length})</option>
              {books.map((b) => (
                <option key={b.bookHash} value={b.bookHash}>
                  {b.title}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterColor('all')}
                className="px-3 py-1 rounded-full text-[11px] border cursor-pointer"
                style={{
                  backgroundColor: filterColor === 'all' ? 'var(--bg-elevated)' : 'transparent',
                  borderColor: filterColor === 'all' ? 'var(--border-strong)' : 'var(--border-subtle)',
                }}
              >
                All
              </button>
              {NOTE_COLOR_ORDER.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setFilterColor(filterColor === c ? 'all' : c)}
                  title={NOTE_COLORS[c].label}
                  className="w-5 h-5 rounded-full border transition-transform hover:scale-110 cursor-pointer"
                  style={{
                    backgroundColor: NOTE_COLORS[c].swatch,
                    borderColor:
                      filterColor === c ? 'var(--ink-primary)' : NOTE_COLORS[c].border,
                  }}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Notes Grid — Compact two-part cards: Saved Passage + optional Personal Note preview */}
        {filteredNotes.length === 0 ? (
          <div
            className="rounded-ui-card border border-dashed p-14 text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <p className="text-base mb-1">No saved notes yet</p>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Highlight any passage while reading to save it and add your personal notes here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredNotes.map((note) => {
              const palette = NOTE_COLORS[note.color] ?? NOTE_COLORS.sakura
              const personalNotePreview = note.noteBody.trim()
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => openNoteDetail(note)}
                  className="group text-left rounded-ui-card p-card border interactive-card cursor-pointer relative overflow-hidden min-h-[112px] flex flex-col justify-start gap-2.5"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  {/* Delicate Pastel Spine Accent */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-1.5"
                    style={{ backgroundColor: palette.swatch }}
                  />

                  {/* Saved Passage */}
                  <p
                    className={`pl-2 text-[15px] font-medium leading-relaxed ${
                      personalNotePreview ? 'line-clamp-3' : 'line-clamp-4'
                    }`}
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    {note.highlightText}
                  </p>

                  {/* Personal Note Preview (shown when present) */}
                  {personalNotePreview && (
                    <p
                      className="pl-2 pt-2 border-t text-xs leading-relaxed line-clamp-2 w-full"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      {personalNotePreview}
                    </p>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* EXPANDED NOTE DETAIL DIALOG: Clean Header + Read-Only Saved Passage + Personal Note */}
      <dialog
        ref={detailDialogRef}
        aria-labelledby="note-detail-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setActiveNote(null)
          setCopiedPassage(false)
        }}
        className="w-full"
      >
        {activeNote && (() => {
          const bookLabel = sanitizeEpubLabel(activeNote.bookTitle) || 'Note'
          const chapterLabel = sanitizeEpubLabel(activeNote.chapterTitle)
          return (
            <form onSubmit={handleSaveDetail} className="p-modal space-y-section">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <h1
                    id="note-detail-title"
                    className="text-base font-semibold leading-snug truncate"
                    style={{ color: 'var(--ink-primary)' }}
                    title={bookLabel}
                  >
                    {bookLabel}
                  </h1>
                  {chapterLabel && (
                    <p
                      className="text-xs truncate mt-0.5"
                      style={{ color: 'var(--ink-tertiary)' }}
                      title={chapterLabel}
                    >
                      {chapterLabel}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={closeDetail}
                  aria-label="Close note detail"
                  className="p-1.5 rounded-lg hover:opacity-80 cursor-pointer shrink-0"
                  style={{ color: 'var(--ink-tertiary)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Read-Only Saved Passage Quote Box */}
              <div
                className="rounded-ui-control p-panel border-l-4 space-y-field"
                style={{
                  backgroundColor: NOTE_COLORS[editColor].badgeBg,
                  borderLeftColor: NOTE_COLORS[editColor].border,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="text-[10px] uppercase tracking-wider font-medium"
                    style={{ color: NOTE_COLORS[editColor].badgeText }}
                  >
                    Saved Passage
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyPassage}
                    aria-label="Copy saved passage"
                    title="Copy saved passage"
                    className="px-2 py-0.5 rounded-md text-[11px] flex items-center gap-1 cursor-pointer hover:opacity-80"
                    style={{ color: NOTE_COLORS[editColor].badgeText }}
                  >
                    {copiedPassage ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <blockquote
                  className="m-0 max-h-48 overflow-y-auto text-[15px] leading-relaxed whitespace-pre-wrap break-words select-text"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  {activeNote.highlightText}
                </blockquote>
              </div>

              {/* Personal Note Editor */}
              <div className="space-y-field">
                <label
                  htmlFor="detail-note-body"
                  className="block text-[11px] font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Personal Note
                </label>
                <textarea
                  ref={noteBodyRef}
                  id="detail-note-body"
                  rows={4}
                  value={editBody}
                  onChange={(e) => setEditBody(e.target.value)}
                  placeholder="Add grammar explanation, nuance, or translation…"
                  className="w-full p-3 rounded-ui-control text-sm border outline-none resize-y leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--ink-primary)',
                  }}
                />
              </div>

              {/* Pastel Color & Tags */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  {NOTE_COLOR_ORDER.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setEditColor(c)}
                      aria-label={NOTE_COLORS[c].label}
                      aria-pressed={editColor === c}
                      className="w-6 h-6 rounded-full border cursor-pointer"
                      style={{
                        backgroundColor: NOTE_COLORS[c].swatch,
                        borderColor: editColor === c ? 'var(--ink-primary)' : NOTE_COLORS[c].border,
                      }}
                      title={NOTE_COLORS[c].label}
                    />
                  ))}
                </div>
                <input
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  placeholder="Tags (comma-separated)…"
                  className="flex-1 min-w-[180px] px-3 py-1.5 rounded-ui-control text-xs border outline-none"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                />
              </div>

              {/* Actions Footer */}
              <div
                className="pt-3 border-t flex items-center justify-between gap-2"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const hash = activeNote.bookHash
                      const cfi = activeNote.cfiRange
                      if (!books.some((b) => b.bookHash === hash)) {
                        showToast('This book was removed from your library. Re-import the EPUB to open it.')
                        return
                      }
                      closeDetail()
                      openBook(hash, cfi)
                    }}
                    className="px-3 py-1.5 rounded-ui-control text-xs font-medium flex items-center gap-1.5 border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent-deep)',
                    }}
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Jump to Book</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteNote(activeNote.id)
                      closeDetail()
                    }}
                    className="px-3 py-1.5 rounded-ui-control text-xs flex items-center gap-1 border cursor-pointer opacity-75 hover:opacity-100"
                    style={{
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--ink-secondary)',
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>

                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-ui-control text-xs font-medium flex items-center gap-1.5 border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent-deep)',
                  }}
                >
                  {savedPing ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Saved</span>
                    </>
                  ) : (
                    <span>Save Changes</span>
                  )}
                </button>
              </div>
            </form>
          )
        })()}
      </dialog>

      {/* EXPORT NOTES DIALOG (Native <dialog>) */}
      <dialog
        ref={exportDialogRef}
        aria-labelledby="export-notes-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        className="w-full max-w-md"
      >
        <div className="p-modal space-y-section">
          <div className="flex items-center justify-between">
            <h1 id="export-notes-title" className="text-lg font-semibold">
              Export {filteredNotes.length} Notes
            </h1>
            <button
              type="button"
              onClick={() => exportDialogRef.current?.close()}
              aria-label="Close export dialog"
              className="p-1 rounded-lg cursor-pointer"
              style={{ color: 'var(--ink-tertiary)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
            Every exported entry preserves your saved passage, personal note, book/chapter metadata,
            and tags.
          </p>

          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => runExport('md')}
              className="p-3 rounded-ui-control border text-left flex items-center gap-3 cursor-pointer hover:opacity-90"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <FileText className="w-4 h-4 shrink-0" style={{ color: 'var(--pastel-sakura-deep)' }} />
              <div>
                <div className="text-xs font-semibold">Markdown (.md)</div>
                <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  Obsidian & Notion ready with YAML frontmatter and passage blockquotes
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runExport('csv')}
              className="p-3 rounded-ui-control border text-left flex items-center gap-3 cursor-pointer hover:opacity-90"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <Table className="w-4 h-4 shrink-0" style={{ color: 'var(--pastel-matcha-deep)' }} />
              <div>
                <div className="text-xs font-semibold">Spreadsheet CSV (.csv)</div>
                <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  UTF-8 BOM encoded so Japanese opens cleanly in Microsoft Excel
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runExport('tsv')}
              className="p-3 rounded-ui-control border text-left flex items-center gap-3 cursor-pointer hover:opacity-90"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <Sparkles className="w-4 h-4 shrink-0" style={{ color: 'var(--pastel-wisteria-deep)' }} />
              <div>
                <div className="text-xs font-semibold">Anki Flashcards TSV (.tsv)</div>
                <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  Front = Saved Passage, Back = Personal Note
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => runExport('json')}
              className="p-3 rounded-ui-control border text-left flex items-center gap-3 cursor-pointer hover:opacity-90"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <FileJson className="w-4 h-4 shrink-0" style={{ color: 'var(--pastel-honey-deep)' }} />
              <div>
                <div className="text-xs font-semibold">Full JSON Backup (.json)</div>
                <div className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  Includes both filtered notes and your complete Global Vocabulary List
                </div>
              </div>
            </button>
          </div>
        </div>
      </dialog>
    </main>
  )
}
