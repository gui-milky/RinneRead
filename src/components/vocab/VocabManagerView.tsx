import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ExternalLink, Pencil, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { useVocab } from '@/state/VocabContext'
import { useLibrary } from '@/state/LibraryContext'
import { useGlobalSearch, useNavigation } from '@/state/NavigationContext'
import { useToast } from '@/state/ToastContext'
import { findContextMatchRange } from '@/engines/dictionaryGrouping'
import { sanitizeEpubLabel } from '@/engines/epubLabel'
import { VOCAB_STATUS_ORDER, VOCAB_STATUS_STYLES } from '@/theme/appearance'
import type { GlobalVocab, VocabStatus } from '@/types/models'

function getVocabUnderlineColor(vocab: GlobalVocab): string {
  if (vocab.customNote.trim().length > 0) return 'var(--vocab-underline-annotated)'
  if (vocab.status === 'new') return 'var(--vocab-underline-new)'
  if (vocab.status === 'learning') return 'var(--vocab-underline-learning)'
  if (vocab.status === 'known') return 'var(--pastel-matcha-border)'
  return 'var(--border-strong)'
}

function renderUnderlinedSentence(vocab: GlobalVocab, sentence: string) {
  const sortedForms = [...(vocab.surfaceForms ?? [])].sort((a, b) => b.length - a.length)
  const match = findContextMatchRange(sentence, [
    vocab.contextSurface,
    vocab.lemma,
    ...sortedForms,
  ])
  if (!match) return sentence
  return (
    <>
      {sentence.slice(0, match.start)}
      <span
        className="font-medium"
        style={{
          textDecorationLine: 'underline',
          textDecorationStyle: 'solid',
          textDecorationColor: getVocabUnderlineColor(vocab),
          textDecorationThickness: '1.5px',
          textUnderlineOffset: '4px',
          color: 'var(--ink-primary)',
        }}
      >
        {sentence.slice(match.start, match.end)}
      </span>
      {sentence.slice(match.end)}
    </>
  )
}

export function VocabManagerView() {
  const { vocabList, upsertVocab, deleteVocab } = useVocab()
  const { books } = useLibrary()
  const { openBook } = useNavigation()
  const { globalSearchQuery } = useGlobalSearch()
  const showToast = useToast()

  const [statusFilter, setStatusFilter] = useState<VocabStatus | 'all'>('all')
  const [showAddForm, setShowAddForm] = useState(false)
  const [newLemma, setNewLemma] = useState('')
  const [newReading, setNewReading] = useState('')
  const [newSentence, setNewSentence] = useState('')
  const [newNote, setNewNote] = useState('')

  // Detail modal state
  const [activeVocab, setActiveVocab] = useState<GlobalVocab | null>(null)
  const [editStatus, setEditStatus] = useState<VocabStatus>('learning')
  const [editSentence, setEditSentence] = useState('')
  const [editingSentence, setEditingSentence] = useState(false)
  const [editNote, setEditNote] = useState('')
  const [savedPing, setSavedPing] = useState(false)

  const detailDialogRef = useRef<HTMLDialogElement | null>(null)

  const filtered = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase()
    return vocabList.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false
      if (!q) return true
      return (
        v.lemma.toLowerCase().includes(q) ||
        v.reading.toLowerCase().includes(q) ||
        v.customNote.toLowerCase().includes(q) ||
        v.glossSummary.toLowerCase().includes(q) ||
        v.contextSentence.toLowerCase().includes(q) ||
        (v.bookTitle ?? '').toLowerCase().includes(q) ||
        (v.chapterTitle ?? '').toLowerCase().includes(q)
      )
    })
  }, [vocabList, statusFilter, globalSearchQuery])

  const counts = useMemo(() => {
    const map: Record<VocabStatus, number> = { new: 0, learning: 0, known: 0, ignored: 0 }
    for (const v of vocabList) map[v.status] += 1
    return map
  }, [vocabList])

  const openVocabDetail = (vocab: GlobalVocab) => {
    setActiveVocab(vocab)
    setEditStatus(vocab.status)
    setEditSentence(vocab.contextSentence)
    setEditingSentence(!vocab.contextSentence.trim())
    setEditNote(vocab.customNote)
    setSavedPing(false)
    requestAnimationFrame(() => {
      if (detailDialogRef.current && !detailDialogRef.current.open) {
        detailDialogRef.current.showModal()
      }
    })
  }

  const closeDetail = () => {
    detailDialogRef.current?.close()
    setActiveVocab(null)
  }

  // Fallback light-dismiss for browsers without native dialog closedby
  useEffect(() => {
    const dialog = detailDialogRef.current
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
      if (pressedOutside && isOutside(e)) closeDetail()
    }
    dialog.addEventListener('pointerdown', onDown)
    dialog.addEventListener('pointerup', onUp)
    return () => {
      dialog.removeEventListener('pointerdown', onDown)
      dialog.removeEventListener('pointerup', onUp)
    }
  }, [])

  const handleJumpToBook = (vocab: GlobalVocab) => {
    if (!vocab.bookHash || !vocab.cfiRange) return
    if (!books.some((b) => b.bookHash === vocab.bookHash)) {
      showToast('This book was removed from your library. Re-import the EPUB to open it.')
      return
    }
    if (detailDialogRef.current?.open) {
      closeDetail()
    }
    openBook(vocab.bookHash, vocab.cfiRange)
  }

  const handleAddWord = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newLemma.trim()) return
    await upsertVocab({
      lemma: newLemma.trim(),
      reading: newReading.trim() || newLemma.trim(),
      status: 'learning',
      customNote: newNote.trim(),
      glossSummary: '',
      contextSentence: newSentence.trim() || undefined,
    })
    setNewLemma('')
    setNewReading('')
    setNewSentence('')
    setNewNote('')
    setShowAddForm(false)
  }

  const handleSaveDetail = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!activeVocab) return
    const trimmedSentence = editSentence.trim()
    const saved = await upsertVocab({
      lemma: activeVocab.lemma,
      reading: activeVocab.reading,
      status: editStatus,
      customNote: editNote.trim(),
      glossSummary: activeVocab.glossSummary,
      surfaceForms: activeVocab.surfaceForms,
      contextSentence: trimmedSentence,
      contextSurface: trimmedSentence ? activeVocab.contextSurface : '',
      bookHash: trimmedSentence ? activeVocab.bookHash : null,
      chapterTitle: trimmedSentence ? activeVocab.chapterTitle : null,
      cfiRange: trimmedSentence ? activeVocab.cfiRange : null,
      replaceContext: true,
    })
    setActiveVocab(saved)
    setEditSentence(saved.contextSentence)
    if (saved.contextSentence.trim()) {
      setEditingSentence(false)
    }
    setSavedPing(true)
    window.setTimeout(() => setSavedPing(false), 1400)
  }

  return (
    <main className="flex-1 overflow-y-auto px-page-x py-page-y">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Compact Header & Status Pills */}
        <div className="space-y-group">
          <div className="flex items-center justify-between gap-4">
            <h1 className="font-jp-serif text-2xl font-semibold tracking-tight">Vocabulary</h1>

            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 border cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--accent-deep)',
              }}
            >
              {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{showAddForm ? 'Cancel' : 'Add Word'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['all', ...VOCAB_STATUS_ORDER] as const).map((st) => {
              const count = st === 'all' ? vocabList.length : counts[st]
              const active = statusFilter === st
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className="px-3.5 py-1 rounded-full text-xs capitalize border cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface)',
                    borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                    color: active ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                  }}
                >
                  {st} ({count})
                </button>
              )
            })}
          </div>
        </div>

        {/* Toggleable Quick Add Word Form */}
        {showAddForm && (
          <form
            onSubmit={handleAddWord}
            className="rounded-ui-card p-panel border grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <input
              type="text"
              value={newLemma}
              onChange={(e) => setNewLemma(e.target.value)}
              placeholder="Dictionary form (e.g. 食べる)"
              autoFocus
              className="md:col-span-3 px-3 py-2 rounded-ui-control text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={newReading}
              onChange={(e) => setNewReading(e.target.value)}
              placeholder="Reading (e.g. たべる)"
              className="md:col-span-3 px-3 py-2 rounded-ui-control text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={newNote}
              onChange={(e) => setNewNote(e.target.value)}
              placeholder="Personal note or nuance…"
              className="md:col-span-4 px-3 py-2 rounded-ui-control text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="submit"
              className="md:col-span-2 py-2 rounded-ui-control text-xs font-medium flex items-center justify-center gap-1.5 border cursor-pointer"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--accent-deep)',
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
            <input
              type="text"
              value={newSentence}
              onChange={(e) => setNewSentence(e.target.value)}
              placeholder="Context sentence (optional)…"
              className="md:col-span-12 px-3 py-2 rounded-ui-control text-xs border outline-none"
              style={{ backgroundColor: 'var(--bg-grey-line)', borderColor: 'var(--border-subtle)' }}
            />
          </form>
        )}

        {/* Vocabulary Grid */}
        {filtered.length === 0 ? (
          <div
            className="rounded-ui-card border border-dashed p-14 text-center"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
          >
            <Sparkles className="w-7 h-7 mx-auto mb-2" style={{ color: 'var(--accent-deep)' }} />
            <p className="text-base mb-1">No vocabulary entries</p>
            <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
              Save words from the Dictionary while reading to track them across all books.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filtered.map((v) => {
              const badge = VOCAB_STATUS_STYLES[v.status]
              const bookLabel = sanitizeEpubLabel(v.bookTitle)
              const chapterLabel = sanitizeEpubLabel(v.chapterTitle)
              const hasSource = Boolean(bookLabel || chapterLabel || (v.bookHash && v.cfiRange))
              const hasBody = Boolean(v.contextSentence.trim() || v.customNote.trim())

              return (
                <article
                  key={v.id}
                  className="rounded-ui-card p-panel border flex flex-col gap-3 interactive-card"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openVocabDetail(v)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-lg font-bold">{v.lemma}</span>
                        {v.reading && v.reading !== v.lemma && (
                          <span className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                            {v.reading}
                          </span>
                        )}
                        {v.surfaceForms.length > 0 && (
                          <span className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                            ({v.surfaceForms.join('・')})
                          </span>
                        )}
                      </div>
                      {v.glossSummary && (
                        <p className="text-xs mt-0.5 line-clamp-1" style={{ color: 'var(--ink-tertiary)' }}>
                          {v.glossSummary}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <select
                        aria-label={`Status for ${v.lemma}`}
                        value={v.status}
                        onChange={(e) =>
                          upsertVocab({
                            lemma: v.lemma,
                            reading: v.reading,
                            status: e.target.value as VocabStatus,
                            customNote: v.customNote,
                            glossSummary: v.glossSummary,
                            surfaceForms: v.surfaceForms,
                            replaceContext: false,
                          })
                        }
                        className="px-2 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer"
                        style={{
                          backgroundColor: badge.bg,
                          borderColor: badge.border,
                          color: badge.text,
                        }}
                      >
                        <option value="new">New</option>
                        <option value="learning">Learning</option>
                        <option value="known">Known</option>
                        <option value="ignored">Ignored</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => deleteVocab(v.id)}
                        title="Delete word"
                        aria-label={`Delete ${v.lemma}`}
                        className="p-1 rounded-md opacity-60 hover:opacity-100 cursor-pointer"
                        style={{ color: 'var(--ink-tertiary)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {hasBody && (
                    <button
                      type="button"
                      onClick={() => openVocabDetail(v)}
                      className="w-full text-left cursor-pointer space-y-tight"
                    >
                      {v.contextSentence.trim() && (
                        <div
                          className="rounded-ui-control px-3 py-2 text-xs leading-relaxed border-l-3 line-clamp-3"
                          style={{
                            backgroundColor: 'var(--bg-grey-line)',
                            borderLeftColor: badge.border,
                            color: 'var(--ink-primary)',
                          }}
                        >
                          {renderUnderlinedSentence(v, v.contextSentence)}
                        </div>
                      )}

                      {v.customNote.trim() && (
                        <div
                          className="rounded-ui-control px-3 py-2 text-xs leading-relaxed border line-clamp-2"
                          style={{
                            backgroundColor: 'var(--bg-surface)',
                            borderColor: 'var(--border-subtle)',
                            color: 'var(--ink-secondary)',
                          }}
                        >
                          {v.customNote}
                        </div>
                      )}
                    </button>
                  )}

                  {hasSource && (
                    <div
                      className="mt-auto pt-2 border-t flex items-center justify-between gap-2 text-[11px]"
                      style={{
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--ink-tertiary)',
                      }}
                    >
                      <div className="min-w-0 flex items-center gap-1.5 truncate">
                        <span className="truncate">{bookLabel || 'Book'}</span>
                        {chapterLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{chapterLabel}</span>
                          </>
                        )}
                      </div>
                      {v.bookHash && v.cfiRange && (
                        <button
                          type="button"
                          onClick={() => handleJumpToBook(v)}
                          className="shrink-0 flex items-center gap-1 font-medium hover:underline cursor-pointer"
                          style={{ color: 'var(--accent-deep)' }}
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Jump to Book</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </div>

      {/* EXPANDED VOCABULARY DETAIL DIALOG */}
      <dialog
        ref={detailDialogRef}
        aria-labelledby="vocab-detail-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setActiveVocab(null)}
        className="w-full"
      >
        {activeVocab && (
          <form onSubmit={handleSaveDetail} className="p-modal space-y-section">
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                {(sanitizeEpubLabel(activeVocab.bookTitle) ||
                  sanitizeEpubLabel(activeVocab.chapterTitle)) && (
                  <div
                    className="flex items-center gap-2 mb-1.5 text-[11px]"
                    style={{ color: 'var(--ink-tertiary)' }}
                  >
                    <span className="truncate">
                      {sanitizeEpubLabel(activeVocab.bookTitle) || 'Book'}
                    </span>
                    {sanitizeEpubLabel(activeVocab.chapterTitle) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">
                          {sanitizeEpubLabel(activeVocab.chapterTitle)}
                        </span>
                      </>
                    )}
                  </div>
                )}

                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <h1 id="vocab-detail-title" className="text-2xl font-bold leading-tight">
                    {activeVocab.lemma}
                  </h1>
                  {activeVocab.reading && activeVocab.reading !== activeVocab.lemma && (
                    <span className="text-sm" style={{ color: 'var(--ink-secondary)' }}>
                      {activeVocab.reading}
                    </span>
                  )}
                  {activeVocab.surfaceForms.length > 0 && (
                    <span className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                      ({activeVocab.surfaceForms.join('・')})
                    </span>
                  )}
                </div>

                {activeVocab.glossSummary && (
                  <p className="text-xs mt-1 leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                    {activeVocab.glossSummary}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={closeDetail}
                aria-label="Close vocabulary detail"
                className="p-1.5 rounded-lg hover:opacity-80 cursor-pointer shrink-0"
                style={{ color: 'var(--ink-tertiary)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Status Selector Pills */}
            <div className="grid grid-cols-4 gap-1.5">
              {VOCAB_STATUS_ORDER.map((statusId) => {
                const st = VOCAB_STATUS_STYLES[statusId]
                const active = editStatus === st.id
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setEditStatus(st.id)}
                    className="py-1.5 rounded-ui-control text-xs font-medium border transition-colors cursor-pointer"
                    style={{
                      backgroundColor: active ? st.bg : 'transparent',
                      borderColor: active ? st.border : 'var(--border-subtle)',
                      color: active ? st.text : 'var(--ink-secondary)',
                    }}
                  >
                    {st.shortLabel}
                  </button>
                )
              })}
            </div>

            {/* Context Sentence (Grey Line) */}
            <div className="space-y-field">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="vocab-detail-sentence"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  Context Sentence
                </label>
                {editSentence.trim() && (
                  <button
                    type="button"
                    onClick={() => setEditingSentence((prev) => !prev)}
                    className="text-[11px] font-medium flex items-center gap-1 cursor-pointer hover:underline"
                    style={{ color: 'var(--accent-deep)' }}
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{editingSentence ? 'Preview' : 'Edit'}</span>
                  </button>
                )}
              </div>

              {!editingSentence && editSentence.trim() ? (
                <div
                  className="rounded-ui-control p-panel border-l-4"
                  style={{
                    backgroundColor: 'var(--bg-grey-line)',
                    borderLeftColor: VOCAB_STATUS_STYLES[editStatus].border,
                  }}
                >
                  <p className="text-sm leading-loose" style={{ color: 'var(--ink-primary)' }}>
                    {renderUnderlinedSentence(activeVocab, editSentence)}
                  </p>
                </div>
              ) : (
                <textarea
                  id="vocab-detail-sentence"
                  rows={3}
                  value={editSentence}
                  onChange={(e) => setEditSentence(e.target.value)}
                  placeholder="Add the Japanese sentence where you encountered this word…"
                  className="w-full p-3 rounded-ui-control text-sm border-l-4 outline-none resize-y leading-relaxed"
                  style={{
                    backgroundColor: 'var(--bg-grey-line)',
                    borderLeftColor: VOCAB_STATUS_STYLES[editStatus].border,
                    color: 'var(--ink-primary)',
                  }}
                />
              )}
            </div>

            {/* Personal Note Editor */}
            <div className="space-y-field">
              <label
                htmlFor="vocab-detail-note"
                className="block text-[11px] font-medium"
                style={{ color: 'var(--ink-secondary)' }}
              >
                Personal Note
              </label>
              <textarea
                id="vocab-detail-note"
                rows={3}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                placeholder="Add nuance, usage reminders, or personal notes…"
                className="w-full p-3 rounded-ui-control text-sm border outline-none resize-y leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              />
            </div>

            {/* Actions Footer */}
            <div
              className="pt-3 border-t flex items-center justify-between gap-2"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2">
                {activeVocab.bookHash && activeVocab.cfiRange && (
                  <button
                    type="button"
                    onClick={() => handleJumpToBook(activeVocab)}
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
                )}
                <button
                  type="button"
                  onClick={async () => {
                    await deleteVocab(activeVocab.id)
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
    </main>
  )
}
