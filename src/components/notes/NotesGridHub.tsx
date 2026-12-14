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

function renderHighlightedSentence(sentence: string, title: string) {
  if (!title.trim()) return sentence
  const idx = sentence.indexOf(title)
  if (idx < 0) return sentence
  return (
    <>
      {sentence.slice(0, idx)}
      <mark
        className="px-0.5 rounded font-medium"
        style={{
          backgroundColor: 'var(--pastel-honey-soft)',
          color: 'var(--ink-primary)',
        }}
      >
        {sentence.slice(idx, idx + title.length)}
      </mark>
      {sentence.slice(idx + title.length)}
    </>
  )
}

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

  // Editable fields inside native <dialog> detail view
  const [editTitle, setEditTitle] = useState('')
  const [editGreyLine, setEditGreyLine] = useState('')
  const [editBody, setEditBody] = useState('')
  const [editColor, setEditColor] = useState<NoteColor>('sakura')
  const [editTags, setEditTags] = useState('')
  const [savedPing, setSavedPing] = useState(false)

  const detailDialogRef = useRef<HTMLDialogElement | null>(null)
  const exportDialogRef = useRef<HTMLDialogElement | null>(null)

  const filteredNotes = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase()
    return notes.filter((n) => {
      if (filterBook !== 'all' && n.bookHash !== filterBook) return false
      if (filterColor !== 'all' && n.color !== filterColor) return false
      if (!q) return true
      return (
        n.highlightText.toLowerCase().includes(q) ||
        n.quotedLine.toLowerCase().includes(q) ||
        n.noteBody.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [notes, filterBook, filterColor, globalSearchQuery])

  const openNoteDetail = (note: Note) => {
    setActiveNote(note)
    setEditTitle(note.highlightText)
    setEditGreyLine(note.quotedLine)
    setEditBody(note.noteBody)
    setEditColor(note.color)
    setEditTags(note.tags.join(', '))
    setSavedPing(false)
    requestAnimationFrame(() => {
      if (detailDialogRef.current && !detailDialogRef.current.open) {
        detailDialogRef.current.showModal()
      }
    })
  }

  const closeDetail = () => {
    detailDialogRef.current?.close()
    setActiveNote(null)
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
      highlightText: editTitle.trim() || activeNote.highlightText,
      quotedLine: editGreyLine.trim() || activeNote.quotedLine,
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
              className="px-3.5 py-1.5 rounded-full text-xs border outline-none cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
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

        {/* Notes Grid — PREVIEW SHOWS ONLY TITLE (per user specification!) */}
        {filteredNotes.length === 0 ? (
          <div
            className="rounded-ui-card border border-dashed p-14 text-center"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <p className="text-base mb-1">まだ保存されたノートがありません</p>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Highlight any phrase while reading to save its Title and surrounding Grey-Line sentence here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {filteredNotes.map((note) => {
              const palette = NOTE_COLORS[note.color] ?? NOTE_COLORS.sakura
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => openNoteDetail(note)}
                  className="group text-left rounded-ui-card p-card border transition-all hover:-translate-y-0.5 hover:shadow-md cursor-pointer relative overflow-hidden min-h-[112px] flex items-center"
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

                  {/* Title ONLY in Preview State */}
                  <h2 className="pl-2 text-lg font-semibold leading-snug line-clamp-3">
                    {note.highlightText}
                  </h2>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* EXPANDED NOTE DETAIL DIALOG: Title + Grey Line (Surrounding Sentence) + Personal Note */}
      <dialog
        ref={detailDialogRef}
        aria-labelledby="note-detail-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setActiveNote(null)}
        className="w-full"
      >
        {activeNote && (
          <form onSubmit={handleSaveDetail} className="p-modal space-y-section">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1.5 text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                  <span className="truncate">{sanitizeEpubLabel(activeNote.bookTitle) || 'Book'}</span>
                  {sanitizeEpubLabel(activeNote.chapterTitle) && (
                    <>
                      <span>·</span>
                      <span className="truncate">{sanitizeEpubLabel(activeNote.chapterTitle)}</span>
                    </>
                  )}
                </div>
                <h1 id="note-detail-title" className="sr-only">
                  {activeNote.highlightText}
                </h1>
                {/* Editable Title (Selected Text) */}
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full text-2xl font-bold bg-transparent border-b border-transparent focus:border-[var(--border-strong)] outline-none pb-1"
                  style={{ color: 'var(--ink-primary)' }}
                />
              </div>

              <button
                type="button"
                onClick={closeDetail}
                aria-label="Close note detail"
                className="p-1.5 rounded-lg hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--ink-tertiary)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* THE GREY LINE — Surrounding Sentence directly underneath the Title */}
            <div
              className="rounded-ui-control p-panel border-l-4 space-y-field"
              style={{
                backgroundColor: 'var(--bg-grey-line)',
                borderLeftColor: NOTE_COLORS[editColor].border,
              }}
            >
              <div className="text-[10px] uppercase tracking-wider font-medium" style={{ color: 'var(--ink-tertiary)' }}>
                Surrounding Sentence
              </div>
              <p className="text-sm leading-loose" style={{ color: 'var(--ink-primary)' }}>
                {renderHighlightedSentence(editGreyLine, editTitle)}
              </p>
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
        )}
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
            Every exported entry preserves your Note Title, Grey-Line surrounding sentence, personal note,
            book/chapter metadata, and tags.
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
                  Obsidian & Notion ready with YAML frontmatter and grey-line blockquotes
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
                  Front = Note Title, Back = Note + Surrounding Sentence context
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
