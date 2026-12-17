import { useMemo, useState } from 'react'
import { Plus, Trash2, Sparkles, X } from 'lucide-react'
import { useVocab } from '@/state/VocabContext'
import { useGlobalSearch } from '@/state/NavigationContext'
import { VOCAB_STATUS_STYLES } from '@/theme/appearance'
import type { VocabStatus } from '@/types/models'

export function VocabManagerView() {
  const { vocabList, upsertVocab, deleteVocab } = useVocab()
  const { globalSearchQuery } = useGlobalSearch()

  const [statusFilter, setStatusFilter] = useState<VocabStatus | 'all'>('all')
  const [showAddForm, setShowAddForm] = useState(false)
  const [newLemma, setNewLemma] = useState('')
  const [newReading, setNewReading] = useState('')
  const [newNote, setNewNote] = useState('')

  const filtered = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase()
    return vocabList.filter((v) => {
      if (statusFilter !== 'all' && v.status !== statusFilter) return false
      if (!q) return true
      return (
        v.lemma.toLowerCase().includes(q) ||
        v.reading.toLowerCase().includes(q) ||
        v.customNote.toLowerCase().includes(q) ||
        v.glossSummary.toLowerCase().includes(q)
      )
    })
  }, [vocabList, statusFilter, globalSearchQuery])

  const counts = useMemo(() => {
    const map: Record<VocabStatus, number> = { new: 0, learning: 0, known: 0, ignored: 0 }
    for (const v of vocabList) map[v.status] += 1
    return map
  }, [vocabList])

  const handleAddWord = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!newLemma.trim()) return
    await upsertVocab({
      lemma: newLemma.trim(),
      reading: newReading.trim() || newLemma.trim(),
      status: 'learning',
      customNote: newNote.trim(),
      glossSummary: '',
    })
    setNewLemma('')
    setNewReading('')
    setNewNote('')
    setShowAddForm(false)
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
            {(['all', 'new', 'learning', 'known', 'ignored'] as const).map((st) => {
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
              placeholder="Global personal annotation / nuance…"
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
              return (
                <article
                  key={v.id}
                  className="rounded-ui-card p-panel border space-y-group"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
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
                    </div>
                    <div className="flex items-center gap-1.5">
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
                        className="p-1 rounded-md opacity-60 hover:opacity-100 cursor-pointer"
                        style={{ color: 'var(--ink-tertiary)' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {v.customNote && (
                    <div
                      className="rounded-lg px-3 py-2 text-xs leading-relaxed"
                      style={{
                        backgroundColor: 'var(--bg-grey-line)',
                        color: 'var(--ink-primary)',
                      }}
                    >
                      {v.customNote}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
