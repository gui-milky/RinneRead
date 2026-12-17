import { useEffect, useMemo, useState, type Ref } from 'react'
import { BookmarkPlus, Check, Search, StickyNote, X } from 'lucide-react'
import { useVocab } from '@/state/VocabContext'
import {
  findMatchingVocabForGroup,
  groupDictEntries,
  isPartialSelectionMatch,
  resolvePageLemmaForGroup,
  resolveVocabSaveTarget,
} from '@/engines/dictionaryGrouping'
import { VOCAB_STATUS_ORDER, VOCAB_STATUS_STYLES } from '@/theme/appearance'
import type { DictLookupResult, VocabStatus } from '@/types/models'

interface DictionaryPopoverProps {
  lookup: DictLookupResult | null
  loading: boolean
  isExplicitSelection?: boolean
  position: {
    top: number
    left: number
    width: number
    maxHeight: number
  }
  containerRef?: Ref<HTMLDivElement>
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onBlurCapture?: () => void
  onLookup: (query: string) => void
  onClose: () => void
}

// Status button metadata comes from shared VOCAB_STATUS_STYLES in @/theme/appearance

export function DictionaryPopover({
  lookup,
  loading,
  isExplicitSelection = false,
  position,
  containerRef,
  onMouseEnter,
  onMouseLeave,
  onBlurCapture,
  onLookup,
  onClose,
}: DictionaryPopoverProps) {
  const { vocabList, upsertVocab } = useVocab()

  const groupedWords = useMemo(
    () => groupDictEntries(lookup?.entries ?? []),
    [lookup]
  )

  const partialMatch = useMemo(
    () => isPartialSelectionMatch(lookup, isExplicitSelection),
    [lookup, isExplicitSelection]
  )

  const [activeGroupIndex, setActiveGroupIndex] = useState(0)
  const [saveTargetMode, setSaveTargetMode] = useState<'selection' | 'dictionary'>('dictionary')
  const [searchOpen, setSearchOpen] = useState(false)
  const [manualQuery, setManualQuery] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [vocabStatus, setVocabStatus] = useState<VocabStatus>('learning')
  const [vocabNote, setVocabNote] = useState('')
  const [savedFeedback, setSavedFeedback] = useState(false)

  useEffect(() => {
    let initialIndex = 0
    if (groupedWords.length > 1 && lookup?.globalVocab) {
      const target = lookup.globalVocab
      const targetForms = new Set([target.lemma, ...(target.surfaceForms ?? [])])
      const exactIdx = groupedWords.findIndex(
        (g) =>
          (targetForms.has(g.expression) || targetForms.has(resolvePageLemmaForGroup(g))) &&
          g.reading === target.reading
      )
      if (exactIdx >= 0) {
        initialIndex = exactIdx
      } else {
        const lemmaIdx = groupedWords.findIndex(
          (g) => targetForms.has(g.expression) || targetForms.has(resolvePageLemmaForGroup(g))
        )
        if (lemmaIdx >= 0) initialIndex = lemmaIdx
      }
    }
    setActiveGroupIndex(initialIndex)
    setSaveTargetMode(partialMatch ? 'selection' : 'dictionary')
    setSearchOpen(false)
    setNoteOpen(false)
    setSavedFeedback(false)
    if (lookup?.query) {
      setManualQuery(lookup.query)
    }
  }, [lookup, groupedWords, partialMatch])

  const activeGroup = groupedWords[activeGroupIndex] ?? groupedWords[0] ?? null
  const preferRawSelection = partialMatch && saveTargetMode === 'selection'
  const rawQuery = lookup?.query?.trim() ?? ''

  const fallbackVocab = useMemo(() => {
    if (activeGroup && !preferRawSelection) return null
    if (!preferRawSelection && lookup?.globalVocab) return lookup.globalVocab
    if (!rawQuery) return null
    return (
      vocabList.find(
        (v) =>
          v.lemma === rawQuery ||
          (v.surfaceForms ?? []).includes(rawQuery) ||
          (!preferRawSelection && v.reading === rawQuery)
      ) ?? null
    )
  }, [activeGroup, preferRawSelection, lookup, rawQuery, vocabList])

  const existingVocab = useMemo(() => {
    if (!activeGroup || preferRawSelection) return fallbackVocab
    const matched = findMatchingVocabForGroup(vocabList, activeGroup)
    if (matched) return matched
    if (activeGroupIndex === 0 && lookup?.globalVocab) {
      const gv = lookup.globalVocab
      const pageLemma = resolvePageLemmaForGroup(activeGroup)
      const forms = new Set([gv.lemma, ...(gv.surfaceForms ?? [])])
      if (forms.has(activeGroup.expression) || forms.has(pageLemma)) {
        return gv
      }
    }
    return null
  }, [activeGroup, preferRawSelection, fallbackVocab, activeGroupIndex, vocabList, lookup])

  const saveTarget = useMemo(
    () =>
      resolveVocabSaveTarget({
        lookup,
        activeGroup,
        existingVocab,
        preferRawSelection,
      }),
    [lookup, activeGroup, existingVocab, preferRawSelection]
  )

  useEffect(() => {
    if (existingVocab) {
      setVocabStatus(existingVocab.status)
      setVocabNote(existingVocab.customNote)
    } else {
      setVocabStatus('learning')
      setVocabNote('')
    }
    setSavedFeedback(false)
  }, [existingVocab, activeGroup?.key, saveTargetMode])

  const handleSaveGlobalVocab = async (overrideStatus?: VocabStatus) => {
    if (!saveTarget) return
    const status = overrideStatus ?? vocabStatus
    setVocabStatus(status)
    await upsertVocab({
      lemma: saveTarget.lemma,
      reading: saveTarget.reading,
      status,
      customNote: vocabNote.trim(),
      glossSummary: saveTarget.glossSummary,
      surfaceForms: saveTarget.surfaceForms,
    })
    setSavedFeedback(true)
    window.setTimeout(() => setSavedFeedback(false), 1600)
  }

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="false"
      aria-label="Dictionary"
      onMouseDown={(e) => e.stopPropagation()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onBlurCapture={onBlurCapture}
      className="absolute z-40 flex flex-col overflow-hidden rounded-ui-card border shadow-2xl"
      style={{
        top: `${position.top}px`,
        left: `${position.left}px`,
        width: `${position.width}px`,
        maxHeight: `${position.maxHeight}px`,
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        overscrollBehavior: 'contain',
      }}
    >
      {/* Unified Header */}
      <div
        className="shrink-0 px-panel py-3 border-b space-y-field"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            {activeGroup ? (
              <>
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-lg font-bold leading-tight">
                    {activeGroup.expression}
                  </span>
                  {activeGroup.reading && activeGroup.reading !== activeGroup.expression && (
                    <span
                      className="text-xs"
                      style={{ color: 'var(--ink-secondary)' }}
                    >
                      【{activeGroup.reading}】
                    </span>
                  )}
                </div>
                {activeGroup.deinflectionReasons.length > 0 && (
                  <div
                    className="text-[11px] mt-0.5 flex items-center gap-1 flex-wrap"
                    style={{ color: 'var(--ink-tertiary)' }}
                  >
                    <span>{activeGroup.matchedSurface}</span>
                    <span>←</span>
                    <span>{activeGroup.deinflectionReasons.join(' → ')}</span>
                  </div>
                )}
              </>
            ) : fallbackVocab ? (
              <div className="flex items-baseline gap-2 flex-wrap">
                <span className="text-lg font-bold leading-tight">
                  {fallbackVocab.lemma}
                </span>
                {fallbackVocab.reading && fallbackVocab.reading !== fallbackVocab.lemma && (
                  <span
                    className="text-xs"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    【{fallbackVocab.reading}】
                  </span>
                )}
              </div>
            ) : (
              <div className="text-sm font-semibold">
                {lookup?.query ? `「${lookup.query}」` : 'Dictionary'}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="Search another word"
              aria-label="Search another word"
              className="p-1 rounded-lg hover:opacity-80 cursor-pointer"
              style={{
                backgroundColor: searchOpen ? 'var(--bg-subtle)' : 'transparent',
                color: 'var(--ink-secondary)',
              }}
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close dictionary (Escape)"
              aria-label="Close dictionary"
              className="p-1 rounded-lg hover:opacity-80 cursor-pointer"
              style={{ color: 'var(--ink-tertiary)' }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Source Dictionary Pills & Homophone Switcher (all inside one box) */}
        {activeGroup && (activeGroup.dictionaries.length > 0 || groupedWords.length > 1) && (
          <div className="flex flex-col gap-1.5">
            {groupedWords.length > 1 && (
              <div className="flex items-center gap-1 flex-wrap">
                {groupedWords.map((group, idx) => {
                  const selected = idx === activeGroupIndex
                  return (
                    <button
                      key={group.key}
                      type="button"
                      onClick={() => setActiveGroupIndex(idx)}
                      className="px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: selected
                          ? 'var(--accent-soft)'
                          : 'var(--bg-surface)',
                        borderColor: selected
                          ? 'var(--accent)'
                          : 'var(--border-subtle)',
                        color: selected
                          ? 'var(--accent-deep)'
                          : 'var(--ink-secondary)',
                      }}
                    >
                      {group.expression}
                      {group.reading !== group.expression ? ` (${group.reading})` : ''}
                    </button>
                  )
                })}
              </div>
            )}

            {activeGroup.dictionaries.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap">
                {activeGroup.dictionaries.map((title) => (
                  <span
                    key={title}
                    className="text-[10px] px-1.5 py-0.5 rounded border"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--ink-tertiary)',
                    }}
                  >
                    {title}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Inline Search Form */}
        {(searchOpen || (!loading && !activeGroup && !fallbackVocab)) && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              onLookup(manualQuery)
            }}
            className="relative"
          >
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--ink-tertiary)' }}
            />
            <input
              type="search"
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
              placeholder="Look up Japanese word or conjugation…"
              autoFocus={searchOpen}
              className="w-full pl-8 pr-2.5 py-1 rounded-ui-control text-xs border outline-none"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-primary)',
              }}
            />
          </form>
        )}
      </div>

      {/* Scrollable Combined Definitions Body */}
      <div className="flex-1 min-h-0 overflow-y-auto px-panel py-3 space-y-group">
        {loading ? (
          <div className="py-6 text-center text-xs" style={{ color: 'var(--ink-tertiary)' }}>
            Searching offline dictionaries…
          </div>
        ) : !activeGroup && fallbackVocab ? (
          <div className="space-y-group">
            {fallbackVocab.customNote.trim() && !noteOpen && (
              <div
                className="rounded-ui-control px-2.5 py-2 text-xs leading-relaxed border-l-3"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderLeftColor: 'var(--accent)',
                  color: 'var(--ink-primary)',
                }}
              >
                {fallbackVocab.customNote}
              </div>
            )}
            {fallbackVocab.glossSummary.trim() ? (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
                {fallbackVocab.glossSummary}
              </p>
            ) : !fallbackVocab.customNote.trim() ? (
              <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-tertiary)' }}>
                Saved in Vocabulary (no entry in enabled dictionaries).
              </p>
            ) : null}
          </div>
        ) : !activeGroup ? (
          <div className="py-5 text-center space-y-2">
            <div className="text-xs font-medium">
              {lookup?.query
                ? `No entry found for 「${lookup.query}」`
                : 'Select or Shift + Hover any word'}
            </div>
            <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-tertiary)' }}>
              Download the offline Japanese–English dictionary in Settings → Vocabulary.
            </p>
          </div>
        ) : (
          <>
            {existingVocab?.customNote.trim() && !noteOpen && (
              <div
                className="rounded-ui-control px-2.5 py-2 text-xs leading-relaxed border-l-3"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderLeftColor: 'var(--accent)',
                  color: 'var(--ink-primary)',
                }}
              >
                {existingVocab.customNote}
              </div>
            )}

            {activeGroup.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {activeGroup.tags.slice(0, 8).map((tag) => (
                  <span
                    key={tag}
                    className="text-[10px] px-1.5 py-0.5 rounded border"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-subtle)',
                      color: 'var(--ink-tertiary)',
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}

            <ol className="list-decimal list-outside pl-4 space-y-1 text-xs leading-relaxed">
              {activeGroup.definitions.map((def, idx) => (
                <li key={idx} style={{ color: 'var(--ink-primary)' }}>
                  {def}
                </li>
              ))}
            </ol>
          </>
        )}
      </div>

      {/* Compact Global Vocabulary Footer */}
      {saveTarget && (
        <div
          className="shrink-0 px-panel py-3 border-t space-y-field"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          {partialMatch && activeGroup && rawQuery && (
            <div className="flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setSaveTargetMode('selection')}
                className="px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors"
                style={{
                  backgroundColor:
                    saveTargetMode === 'selection' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor:
                    saveTargetMode === 'selection' ? 'var(--accent)' : 'var(--border-subtle)',
                  color:
                    saveTargetMode === 'selection' ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                }}
              >
                Selected: 「{rawQuery}」
              </button>
              <button
                type="button"
                onClick={() => setSaveTargetMode('dictionary')}
                className="px-2 py-0.5 rounded-full text-[11px] border cursor-pointer transition-colors"
                style={{
                  backgroundColor:
                    saveTargetMode === 'dictionary' ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor:
                    saveTargetMode === 'dictionary' ? 'var(--accent)' : 'var(--border-subtle)',
                  color:
                    saveTargetMode === 'dictionary' ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                }}
              >
                Dictionary: 「{resolvePageLemmaForGroup(activeGroup)}」
              </button>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <div className="grid grid-cols-4 gap-1 flex-1">
              {VOCAB_STATUS_ORDER.map((statusId) => {
                const st = VOCAB_STATUS_STYLES[statusId]
                const active = vocabStatus === st.id
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => handleSaveGlobalVocab(st.id)}
                    className="py-1 rounded-ui-control text-[11px] font-medium border transition-colors cursor-pointer"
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

            <button
              type="button"
              onClick={() => setNoteOpen((v) => !v)}
              title="Add or edit personal vocabulary note"
              aria-label="Toggle vocabulary note"
              className="px-2 py-1 rounded-ui-control text-[11px] font-medium border flex items-center gap-1 cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  noteOpen || existingVocab?.customNote
                    ? 'var(--accent-soft)'
                    : 'transparent',
                borderColor:
                  noteOpen || existingVocab?.customNote
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                color:
                  noteOpen || existingVocab?.customNote
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <StickyNote className="w-3 h-3" />
              <span>Note</span>
            </button>
          </div>

          {noteOpen && (
            <div className="space-y-tight">
              <textarea
                rows={2}
                value={vocabNote}
                onChange={(e) => setVocabNote(e.target.value)}
                placeholder="Personal note for this word across all books…"
                className="w-full p-2 rounded-ui-control text-xs border outline-none resize-y"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => handleSaveGlobalVocab()}
                className="w-full py-1.5 rounded-ui-control text-xs font-medium flex items-center justify-center gap-1.5 border cursor-pointer hover:opacity-90"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  borderColor: 'var(--accent)',
                  color: 'var(--accent-deep)',
                }}
              >
                {savedFeedback ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Saved Globally</span>
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    <span>{existingVocab ? 'Update Vocabulary Note' : 'Save to Vocabulary'}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
