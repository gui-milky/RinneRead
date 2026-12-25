import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bookmark as BookmarkIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleX,
  Palette,
  PanelRight,
  List,
  SlidersHorizontal,
  Sparkles,
  Search as SearchIcon,
  Languages,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import '@foliate/view.js'
import { makeBook, type View as FoliateViewElement } from '@foliate/view.js'
import { Overlayer } from '@foliate/overlayer.js'

import { useNavigation } from '@/state/NavigationContext'
import { usePreferences } from '@/state/PreferencesContext'
import { useLibrary } from '@/state/LibraryContext'
import { useNotes } from '@/state/NotesContext'
import { useToast } from '@/state/ToastContext'
import { useVocab } from '@/state/VocabContext'
import { useDictionaryLookup } from '@/hooks/useDictionaryLookup'
import { useReadingOverrides } from '@/hooks/useReadingOverrides'
import { useBookmarks } from '@/hooks/useBookmarks'
import { useBookReaderSession } from '@/hooks/useBookReaderSession'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { backend, isTauriRuntime } from '@/services/backend'
import {
  buildReaderStylesheet,
  normalizeChapterDocument,
  normalizeHangingIndents,
} from '@/engines/jpLtrNormalizer'
import {
  applyAutoFurigana,
  applyGlobalVocabHighlights,
  buildVocabIndex,
  cleanRangeText,
  domPointToOffset,
  extractChapterTextIndex,
  extractSurroundingSentence,
  findMarkedVocabHitAtPoint,
  findTokenAtOffset,
  isPointInPopoverBridge,
  lookupVocabForForm,
  offsetsToRange,
  resolveMarkedVocabSpans,
  type MarkedVocabSpan,
  type SimpleRect,
  type TextSegment,
} from '@/engines/highlightLayer'
import {
  computeDictionaryLayout,
  computeDictionaryTypography,
} from '@/engines/popoverPosition'
import {
  getNextSearchIndex,
  getPrevSearchIndex,
  groupSearchResultsBySection,
  type SearchResultItem,
} from '@/engines/readerSearch'
import { resolveWritingMode } from '@/engines/bookAppearance'
import {
  BOOKMARK_EXCERPT_MAX_CHARS,
  canonicalizeBookmarkCfi,
  expandAnchorRangeForFlash,
  extractBookmarkExcerptFromRange,
  findBookmarksOnPage,
} from '@/engines/bookmarks'
import { sanitizeEpubLabel, sanitizeTocItems } from '@/engines/epubLabel'
import {
  DRAG_THRESHOLD_PX,
  markInspectableImages,
  resolveInspectableImage,
  type InspectedImage,
} from '@/engines/imageViewer'
import {
  findNoteByCfi,
  findNoteHitAtPoint,
  selectNoteRangeInDocument,
} from '@/engines/noteAnchors'
import { createWheelPaginator, normalizeWheelDelta } from '@/engines/wheelPaginator'
import { DictionaryPopover } from '@/components/dictionary/DictionaryPopover'
import { TypographyControls } from '@/components/ui/TypographyControls'
import { BookmarkPopover } from './BookmarkPopover'
import { BookmarksPanel } from './BookmarksPanel'
import { ImageLightbox } from './ImageLightbox'
import { SelectionToolbar } from './SelectionToolbar'
import { ThemePopover } from './ThemePopover'
import { DEFAULT_APP_PREFERENCES, NOTE_COLORS, THEMES } from '@/theme/appearance'
import type {
  ActiveSelection,
  FuriganaMode,
  JpToken,
  NoteColor,
  TocItem,
  WritingMode,
} from '@/types/models'

const WRITING_MODES: Array<{ id: WritingMode; label: string }> = [
  { id: 'horizontal', label: 'Horizontal' },
  { id: 'vertical', label: 'Vertical' },
]

const FURIGANA_MODES: Array<{ id: FuriganaMode; label: string }> = [
  { id: 'show', label: 'Show All' },
  { id: 'hide_known', label: 'Hide Known' },
  { id: 'hover', label: 'Hover Only' },
  { id: 'hide', label: 'Hide All' },
]

interface LoadedChapterMeta {
  doc: Document
  index: number
  plainText: string
  segments: TextSegment[]
  tokens: JpToken[]
  markedSpans: MarkedVocabSpan[]
}

type PopoverMode = 'closed' | 'vocab-hover' | 'pinned'

const VOCAB_HOVER_OPEN_DELAY_MS = 150
const VOCAB_HOVER_CLOSE_DELAY_MS = 120

function resolveCaretPoint(
  doc: Document,
  clientX: number,
  clientY: number
): { node: Node; offset: number } | null {
  const caretRange = doc.caretRangeFromPoint?.(clientX, clientY)
  if (caretRange) {
    return { node: caretRange.startContainer, offset: caretRange.startOffset }
  }
  const docWithPos = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const pos = docWithPos.caretPositionFromPoint?.(clientX, clientY)
  if (pos) {
    return { node: pos.offsetNode, offset: pos.offset }
  }
  return null
}

function ClearSearchButton({
  onClear,
  className = '',
}: {
  onClear: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClear}
      aria-label="Clear search"
      title="Clear search"
      className={`p-0.5 rounded-full hover:opacity-80 cursor-pointer shrink-0 ${className}`.trim()}
      style={{ color: 'var(--ink-tertiary)' }}
    >
      <CircleX className="w-3.5 h-3.5" />
    </button>
  )
}

export function ReaderStudio() {
  const {
    activeBookHash,
    pendingJumpCfi,
    clearPendingJump,
    setWorkspace,
  } = useNavigation()
  const { hoverLookupEnabled } = usePreferences()
  const { books } = useLibrary()
  const { notes, createNote, updateNote, deleteNote } = useNotes()
  const showToast = useToast()
  const { vocabList } = useVocab()

  const [activeRightDrawer, setActiveRightDrawer] = useState<'none' | 'menu' | 'search'>('none')
  const [activeSelection, setActiveSelection] = useState<ActiveSelection | null>(null)
  const [inspectedImage, setInspectedImage] = useState<InspectedImage | null>(null)
  const {
    dictLookup,
    dictLoading,
    dictPopoverAnchor,
    dictLookupContext,
    lookupWord,
    closeDictPopover,
  } = useDictionaryLookup()

  const activeBook = useMemo(
    () => books.find((b) => b.bookHash === activeBookHash) ?? null,
    [books, activeBookHash]
  )

  const session = useBookReaderSession(activeBook)
  const {
    appearance,
    hasAppearanceOverrides,
    preferencesHydrated,
    beginRestore,
    finishRestore,
    handleRelocate,
    flushProgress,
    getRestoreTargetCfi,
    setBookTheme,
    setBookWritingMode,
    setBookFuriganaMode,
    setBookAutoFurigana,
    updateBookAppearance,
    setBookFlow,
    resetBookAppearance,
  } = session

  const { readingOverrides, upsertReadingOverride, deleteReadingOverride } = useReadingOverrides(
    activeBook?.bookHash ?? null
  )
  const { bookmarks, createBookmark, updateBookmark, deleteBookmark } = useBookmarks(
    activeBook?.bookHash ?? null
  )

  const toggleReaderMenu = useCallback(() => {
    setActiveTopPopover('none')
    setActiveRightDrawer((drawer) => (drawer === 'menu' ? 'none' : 'menu'))
  }, [])

  const toggleSearchDrawer = useCallback(() => {
    setActiveTopPopover('none')
    setActiveRightDrawer((drawer) => (drawer === 'search' ? 'none' : 'search'))
  }, [])

  const bookNotes = useMemo(
    () => notes.filter((n) => n.bookHash === activeBookHash),
    [notes, activeBookHash]
  )

  const matchedNote = useMemo(() => {
    if (!activeSelection) return null
    if (activeSelection.noteId) {
      const byId = bookNotes.find((n) => n.id === activeSelection.noteId)
      if (byId) return byId
    }
    return findNoteByCfi(bookNotes, activeSelection.cfi)
  }, [activeSelection, bookNotes])

  const vocabIndex = useMemo(() => buildVocabIndex(vocabList), [vocabList])
  const [lookupFromSelection, setLookupFromSelection] = useState(false)

  const viewRef = useRef<FoliateViewElement | null>(null)
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const loadedChaptersRef = useRef<Map<number, LoadedChapterMeta>>(new Map())
  const renderedNoteCfisRef = useRef<Set<string>>(new Set())
  const lastHoverTokenRef = useRef<string>('')
  const wheelPaginatorRef = useRef(createWheelPaginator())

  const popoverModeRef = useRef<PopoverMode>('closed')
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const pointerInPopoverRef = useRef(false)
  const vocabHoverOpenTimerRef = useRef<number | undefined>(undefined)
  const vocabHoverCloseTimerRef = useRef<number | undefined>(undefined)
  const activeVocabHoverKeyRef = useRef<string>('')
  const activeVocabHoverLemmaRef = useRef<string>('')
  const activeVocabAnchorRectRef = useRef<SimpleRect | null>(null)
  const pendingVocabHoverKeyRef = useRef<string>('')
  const dismissedVocabHoverKeyRef = useRef<string>('')
  const cursorDocRef = useRef<Document | null>(null)

  const [toc, setToc] = useState<TocItem[]>([])
  const [currentChapterLabel, setCurrentChapterLabel] = useState<string>('')
  const [currentPageCfi, setCurrentPageCfi] = useState<string | null>(null)
  const currentPageRangeRef = useRef<Range | null>(null)
  const bookmarkFlashCleanupRef = useRef<(() => void) | null>(null)
  const [fraction, setFraction] = useState<number>(0)
  const [menuTab, setMenuTab] = useState<'toc' | 'bookmarks' | 'typography' | 'names'>('toc')
  const [activeTopPopover, setActiveTopPopover] = useState<'none' | 'theme' | 'bookmark'>('none')
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 640,
  })
  const [searchQuery, setSearchQuery] = useState('')
  const [activeSearchQuery, setActiveSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([])
  const [collapsedSearchSections, setCollapsedSearchSections] = useState<Record<string, boolean>>({})
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1)
  const [searching, setSearching] = useState(false)
  const searchRunIdRef = useRef(0)
  const activeSearchIterRef = useRef<AsyncGenerator<unknown> | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const searchResultRefs = useRef<Array<HTMLButtonElement | null>>([])
  const [overrideSurface, setOverrideSurface] = useState('')
  const [overrideReading, setOverrideReading] = useState('')
  const [loadingBook, setLoadingBook] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  // Keep latest refs accessible inside iframe DOM listeners
  const activeSelectionRef = useRef(activeSelection)
  activeSelectionRef.current = activeSelection
  const inspectedImageRef = useRef(inspectedImage)
  inspectedImageRef.current = inspectedImage
  const vocabIndexRef = useRef(vocabIndex)
  vocabIndexRef.current = vocabIndex
  const hoverEnabledRef = useRef(hoverLookupEnabled)
  hoverEnabledRef.current = hoverLookupEnabled
  const activeBookRef = useRef(activeBook)
  activeBookRef.current = activeBook
  const bookNotesRef = useRef(bookNotes)
  bookNotesRef.current = bookNotes
  const readingOverridesRef = useRef(readingOverrides)
  readingOverridesRef.current = readingOverrides
  const currentChapterRef = useRef(currentChapterLabel)
  currentChapterRef.current = currentChapterLabel
  const appearanceRef = useRef(appearance)
  appearanceRef.current = appearance
  const flowRef = useRef(appearance?.flow ?? 'paginated')
  flowRef.current = appearance?.flow ?? 'paginated'

  const clearVocabHoverTimers = useCallback(() => {
    window.clearTimeout(vocabHoverOpenTimerRef.current)
    window.clearTimeout(vocabHoverCloseTimerRef.current)
    vocabHoverOpenTimerRef.current = undefined
    vocabHoverCloseTimerRef.current = undefined
    pendingVocabHoverKeyRef.current = ''
  }, [])

  const syncChapterVocabHighlights = useCallback((ch: LoadedChapterMeta) => {
    const book = activeBookRef.current
    if (!book) return
    const app = appearanceRef.current
    const theme = app?.theme ?? DEFAULT_APP_PREFERENCES.theme
    const furiganaMode = app?.furiganaMode ?? book.furiganaMode
    const overlayer =
      viewRef.current?.renderer?.getContents().find((c) => c.index === ch.index)?.overlayer ?? null
    applyGlobalVocabHighlights(
      ch.doc,
      ch.segments,
      ch.markedSpans,
      vocabIndexRef.current,
      furiganaMode,
      overlayer,
      THEMES[theme].reader.vocabHighlights
    )
  }, [])

  const setMarkedVocabCursor = useCallback((doc: Document | null, active: boolean) => {
    if (!active || !doc) {
      if (cursorDocRef.current?.body) {
        cursorDocRef.current.body.style.cursor = ''
      }
      cursorDocRef.current = null
      return
    }
    if (cursorDocRef.current && cursorDocRef.current !== doc && cursorDocRef.current.body) {
      cursorDocRef.current.body.style.cursor = ''
    }
    if (doc.body && doc.body.style.cursor !== 'help') {
      doc.body.style.cursor = 'help'
    }
    cursorDocRef.current = doc
  }, [])

  const isPopoverEditorFocused = useCallback(() => {
    const active = document.activeElement
    if (!active || !popoverRef.current) return false
    return (
      popoverRef.current.contains(active) &&
      (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')
    )
  }, [])

  const closeVocabHoverNow = useCallback(
    (rememberDismissed = false) => {
      clearVocabHoverTimers()
      setMarkedVocabCursor(null, false)
      if (rememberDismissed && activeVocabHoverKeyRef.current) {
        dismissedVocabHoverKeyRef.current = activeVocabHoverKeyRef.current
      }
      activeVocabHoverKeyRef.current = ''
      activeVocabHoverLemmaRef.current = ''
      activeVocabAnchorRectRef.current = null
      pointerInPopoverRef.current = false
      popoverModeRef.current = 'closed'
      closeDictPopover()
    },
    [clearVocabHoverTimers, setMarkedVocabCursor, closeDictPopover]
  )

  const scheduleVocabHoverClose = useCallback(() => {
    if (popoverModeRef.current !== 'vocab-hover') return
    if (vocabHoverCloseTimerRef.current !== undefined) return
    vocabHoverCloseTimerRef.current = window.setTimeout(() => {
      vocabHoverCloseTimerRef.current = undefined
      if (
        popoverModeRef.current === 'vocab-hover' &&
        !pointerInPopoverRef.current &&
        !isPopoverEditorFocused()
      ) {
        closeVocabHoverNow(false)
      }
    }, VOCAB_HOVER_CLOSE_DELAY_MS)
  }, [closeVocabHoverNow, isPopoverEditorFocused])

  const closeAllDictionary = useCallback(
    (rememberDismissed = false) => {
      if (popoverModeRef.current === 'vocab-hover') {
        closeVocabHoverNow(rememberDismissed)
      } else {
        clearVocabHoverTimers()
        setMarkedVocabCursor(null, false)
        activeVocabHoverKeyRef.current = ''
        activeVocabHoverLemmaRef.current = ''
        activeVocabAnchorRectRef.current = null
        pointerInPopoverRef.current = false
        popoverModeRef.current = 'closed'
        lastHoverTokenRef.current = ''
        closeDictPopover()
      }
    },
    [
      closeVocabHoverNow,
      clearVocabHoverTimers,
      setMarkedVocabCursor,
      closeDictPopover,
    ]
  )

  const openInspectedImage = useCallback((next: InspectedImage) => {
    setInspectedImage((prev) => {
      if (prev?.isObjectUrlOwned && prev.src !== next.src) {
        URL.revokeObjectURL(prev.src)
      }
      return next
    })
  }, [])

  const closeInspectedImage = useCallback(() => {
    setInspectedImage((prev) => {
      if (prev?.isObjectUrlOwned) {
        URL.revokeObjectURL(prev.src)
      }
      return null
    })
  }, [])

  const onEscapeDismiss = useEffectEvent(() => {
    if (inspectedImageRef.current) {
      closeInspectedImage()
    } else if (activeTopPopover !== 'none') {
      setActiveTopPopover('none')
    } else if (dictPopoverAnchor) {
      closeAllDictionary(true)
    } else if (activeSelection) {
      setActiveSelection(null)
      viewRef.current?.deselect()
    } else if (activeRightDrawer !== 'none') {
      setActiveRightDrawer('none')
    }
  })

  const onReaderKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (inspectedImageRef.current) return
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      setActiveTopPopover('none')
      setActiveRightDrawer('search')
      window.setTimeout(() => searchInputRef.current?.focus(), 0)
      return
    }
    if (e.key === 'Escape') {
      onEscapeDismiss()
      return
    }
    const target = e.target as HTMLElement | null
    if (
      target &&
      (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
    ) {
      return
    }
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return

    // Identical page-flip shortcuts across Horizontal and Vertical reading modes
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault()
      viewRef.current?.next()
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault()
      viewRef.current?.prev()
    } else if (e.key === 'b' || e.key === 'B') {
      toggleReaderMenu()
    } else if (e.key === 'g' || e.key === 'G') {
      setWorkspace('notes')
    } else if ((e.key === 'f' || e.key === 'F') && activeBookRef.current) {
      const modes: FuriganaMode[] = ['show', 'hide_known', 'hover', 'hide']
      const nextIdx = (modes.indexOf(activeBookRef.current.furiganaMode) + 1) % modes.length
      setBookFuriganaMode(modes[nextIdx])
    }
  })

  const onReaderWheel = useEffectEvent((e: WheelEvent, fromIframe: boolean) => {
    if (inspectedImageRef.current) return
    if (e.ctrlKey || e.metaKey) return

    if (!fromIframe) {
      const targetEl =
        e.target instanceof Element
          ? e.target
          : (e.target as Node | null)?.parentElement ?? null
      if (targetEl?.closest('[role="dialog"], aside, [data-reader-overlay="true"]')) {
        return
      }
    }

    if (flowRef.current === 'scrolled') {
      const renderer = viewRef.current?.renderer
      if (!renderer?.scrolled || !renderer.isVertical) return
      const dx = normalizeWheelDelta(e.deltaX, e.deltaMode)
      const dy = normalizeWheelDelta(e.deltaY, e.deltaMode)
      if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) >= 0.5) {
        e.preventDefault()
        renderer.scrollByDelta?.(dy)
      }
      return
    }

    if (flowRef.current !== 'paginated') return

    e.preventDefault()
    const turn = wheelPaginatorRef.current.consume({
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      deltaMode: e.deltaMode,
      // Always use the parent window's monotonic clock so iframe & outer canvas events share one time origin
      timestamp: performance.now(),
    })
    if (turn === 'next') {
      viewRef.current?.next()
    } else if (turn === 'prev') {
      viewRef.current?.prev()
    }
  })

  // Keep canvas size updated and wire mouse-wheel pagination on the canvas margin surface
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const update = () => {
      setCanvasSize({
        width: el.clientWidth || 960,
        height: el.clientHeight || 640,
      })
    }
    update()

    const handleWheel = (ev: WheelEvent) => onReaderWheel(ev, false)
    el.addEventListener('wheel', handleWheel, { passive: false })

    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(update)
      observer.observe(el)
    }

    return () => {
      el.removeEventListener('wheel', handleWheel)
      observer?.disconnect()
    }
  }, [activeBook?.bookHash])

  const applyStylesToRenderer = useCallback(() => {
    const view = viewRef.current
    const book = activeBookRef.current
    const app = appearanceRef.current
    if (!view?.renderer || !book || !app) return
    const css = buildReaderStylesheet({
      theme: app.theme,
      forceLtr: app.forceLtr,
      forceVertical: app.forceVertical,
      fontSizePx: app.fontSizePx,
      lineHeight: app.lineHeight,
      fontFamily: app.fontFamily,
      furiganaMode: app.furiganaMode,
      paragraphSpacingEm: app.paragraphSpacingEm,
    })
    view.renderer.setStyles?.(css)
    if (!view.isFixedLayout) {
      const setAttrIfChanged = (name: string, value: string) => {
        if (view.renderer.getAttribute(name) !== value) {
          view.renderer.setAttribute(name, value)
        }
      }
      setAttrIfChanged('flow', app.flow)
      setAttrIfChanged('max-inline-size', '780px')
      setAttrIfChanged('gap', '6%')
      setAttrIfChanged('margin', `${Math.max(app.marginTopPx, app.marginBottomPx)}px`)
      setAttrIfChanged('margin-top', `${app.marginTopPx}px`)
      setAttrIfChanged('margin-bottom', `${app.marginBottomPx}px`)
      setAttrIfChanged('margin-horizontal', `${app.marginHorizontalPx}px`)
    }
  }, [])

  // Re-apply CSS styles & layout attributes whenever visual/layout appearance changes
  useEffect(() => {
    applyStylesToRenderer()
    if (!activeBookRef.current) return
    const forceLtr = Boolean(appearanceRef.current?.forceLtr)
    for (const ch of loadedChaptersRef.current.values()) {
      normalizeHangingIndents(ch.doc, forceLtr)
      syncChapterVocabHighlights(ch)
    }
  }, [
    applyStylesToRenderer,
    syncChapterVocabHighlights,
    appearance?.theme,
    appearance?.fontFamily,
    appearance?.fontSizePx,
    appearance?.lineHeight,
    appearance?.paragraphSpacingEm,
    appearance?.marginTopPx,
    appearance?.marginBottomPx,
    appearance?.marginHorizontalPx,
    appearance?.flow,
    appearance?.forceLtr,
    appearance?.forceVertical,
    appearance?.furiganaMode,
  ])

  // Inject or remove dynamic Auto-Furigana <ruby> nodes only when autoFurigana changes
  useEffect(() => {
    const book = activeBookRef.current
    if (!book) return
    for (const ch of loadedChaptersRef.current.values()) {
      applyAutoFurigana(
        ch.doc,
        ch.tokens,
        book.autoFurigana,
        vocabIndexRef.current,
        book.furiganaMode,
        readingOverridesRef.current
      )
      const freshIndex = extractChapterTextIndex(ch.doc)
      ch.plainText = freshIndex.plainText
      ch.segments = freshIndex.segments
      ch.markedSpans = resolveMarkedVocabSpans(ch.plainText, ch.tokens, vocabIndexRef.current)
      syncChapterVocabHighlights(ch)
    }
  }, [appearance?.autoFurigana, syncChapterVocabHighlights])

  // Repaint Global Vocab underlines & known-furigana classes in place without touching layout or DOM nodes
  useEffect(() => {
    const book = activeBookRef.current
    if (!book) return
    for (const ch of loadedChaptersRef.current.values()) {
      ch.markedSpans = resolveMarkedVocabSpans(ch.plainText, ch.tokens, vocabIndex)
      syncChapterVocabHighlights(ch)
    }
    if (activeVocabHoverLemmaRef.current) {
      const updated = lookupVocabForForm(vocabIndex, activeVocabHoverLemmaRef.current, undefined, true)
      if (!updated) {
        setMarkedVocabCursor(null, false)
      }
    }
  }, [syncChapterVocabHighlights, setMarkedVocabCursor, appearance?.furiganaMode, vocabIndex])

  // Re-tokenize already-loaded chapters if bundled Vibrato finishes loading after cold start
  useEffect(() => {
    if (!isTauriRuntime()) return
    let disposed = false
    let unlisten: UnlistenFn | null = null

    listen('nlp-ready', async () => {
      const book = activeBookRef.current
      if (!book || disposed) return
      for (const ch of loadedChaptersRef.current.values()) {
        const idx = extractChapterTextIndex(ch.doc)
        if (!idx.plainText.trim()) continue
        const tokens = await backend.tokenizeText(book.bookHash, idx.plainText)
        if (disposed) return
        ch.tokens = tokens
        applyAutoFurigana(
          ch.doc,
          tokens,
          book.autoFurigana,
          vocabIndexRef.current,
          book.furiganaMode,
          readingOverridesRef.current
        )
        const fresh = extractChapterTextIndex(ch.doc)
        ch.plainText = fresh.plainText
        ch.segments = fresh.segments
        ch.markedSpans = resolveMarkedVocabSpans(ch.plainText, tokens, vocabIndexRef.current)
        syncChapterVocabHighlights(ch)
      }
    })
      .then((fn) => {
        if (disposed) {
          fn()
        } else {
          unlisten = fn
        }
      })
      .catch(() => {})

    return () => {
      disposed = true
      if (unlisten) unlisten()
    }
  }, [syncChapterVocabHighlights])

  // Apply pinned Name Readings immediately and re-tokenize active chapters when overrides change
  useEffect(() => {
    const book = activeBookRef.current
    if (!book) return
    let cancelled = false

    // Immediate DOM pass so Name Readings appear/disappear with zero IPC delay
    for (const ch of loadedChaptersRef.current.values()) {
      applyAutoFurigana(
        ch.doc,
        ch.tokens,
        book.autoFurigana,
        vocabIndexRef.current,
        book.furiganaMode,
        readingOverrides
      )
      const fresh = extractChapterTextIndex(ch.doc)
      ch.plainText = fresh.plainText
      ch.segments = fresh.segments
      ch.markedSpans = resolveMarkedVocabSpans(ch.plainText, ch.tokens, vocabIndexRef.current)
      syncChapterVocabHighlights(ch)
    }

    ;(async () => {
      for (const ch of loadedChaptersRef.current.values()) {
        const idx = extractChapterTextIndex(ch.doc)
        if (!idx.plainText.trim()) continue
        const tokens = await backend.tokenizeText(book.bookHash, idx.plainText)
        if (cancelled) return
        ch.tokens = tokens
        applyAutoFurigana(
          ch.doc,
          tokens,
          book.autoFurigana,
          vocabIndexRef.current,
          book.furiganaMode,
          readingOverrides
        )
        const fresh = extractChapterTextIndex(ch.doc)
        ch.plainText = fresh.plainText
        ch.segments = fresh.segments
        ch.markedSpans = resolveMarkedVocabSpans(ch.plainText, tokens, vocabIndexRef.current)
        syncChapterVocabHighlights(ch)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [readingOverrides, syncChapterVocabHighlights])

  // Sync saved Note highlights with Foliate's Overlayer whenever bookNotes or theme changes
  useEffect(() => {
    const view = viewRef.current
    if (!view || !activeBook?.bookHash) return
    const theme = appearance?.theme ?? DEFAULT_APP_PREFERENCES.theme
    const noteHighlights = THEMES[theme].reader.noteHighlights
    const nextCfis = new Set(bookNotes.map((n) => n.cfiRange))
    for (const oldCfi of renderedNoteCfisRef.current) {
      if (!nextCfis.has(oldCfi)) {
        view.deleteAnnotation({ value: oldCfi }).catch(() => {})
      }
    }
    for (let i = bookNotes.length - 1; i >= 0; i--) {
      const note = bookNotes[i]
      view
        .addAnnotation({
          value: note.cfiRange,
          color: noteHighlights[note.color] ?? noteHighlights.sakura,
          noteId: note.id,
        })
        .catch(() => {})
    }
    renderedNoteCfisRef.current = nextCfis
  }, [bookNotes, activeBook?.bookHash, appearance?.theme])

  // Handle jump-to-CFI from Notes Grid Hub
  useEffect(() => {
    if (!pendingJumpCfi || !viewRef.current || loadingBook) return
    viewRef.current
      .goTo(pendingJumpCfi)
      .then(() => clearPendingJump())
      .catch(() => clearPendingJump())
  }, [pendingJumpCfi, loadingBook, clearPendingJump])

  // Open & wire <foliate-view> once preferences are hydrated and activeBookHash / forceLtr are ready
  useEffect(() => {
    const view = viewRef.current
    if (!view || !activeBook || !preferencesHydrated) return

    let disposed = false
    loadedChaptersRef.current.clear()
    renderedNoteCfisRef.current.clear()
    setLoadingBook(true)
    setLoadError(null)
    setActiveSelection(null)
    beginRestore(activeBook.lastCfi)

    const onLoad = async (e: Event) => {
      const { doc, index } = (e as CustomEvent<{ doc: Document; index: number }>).detail
      const book = activeBookRef.current
      if (!book || disposed) return

      normalizeChapterDocument(doc, Boolean(appearanceRef.current?.forceLtr))
      // Phase 1: mark using intrinsic size while Foliate's chapter iframe is still display:none
      markInspectableImages(doc, { allowHiddenRect: true })
      // Phase 2: refine once Foliate switches iframe to display:block and runs setImageSize()
      window.requestAnimationFrame(() => {
        if (disposed) return
        const frameEl = doc.defaultView?.frameElement as HTMLElement | null
        if (!frameEl || frameEl.style.display !== 'none') {
          normalizeHangingIndents(doc, Boolean(appearanceRef.current?.forceLtr))
          markInspectableImages(doc, { allowHiddenRect: false })
        }
      })

      // Apply pinned Name Readings immediately on chapter load (independent of Auto-Furigana)
      applyAutoFurigana(
        doc,
        [],
        false,
        vocabIndexRef.current,
        book.furiganaMode,
        readingOverridesRef.current
      )

      // Tokenize chapter in Rust for Global Vocab highlights, Auto-Furigana, and Shift+Hover lookup
      const textIdx = extractChapterTextIndex(doc)
      const initialSpans = resolveMarkedVocabSpans(textIdx.plainText, [], vocabIndexRef.current)
      const chapterMeta: LoadedChapterMeta = {
        doc,
        index,
        plainText: textIdx.plainText,
        segments: textIdx.segments,
        tokens: [],
        markedSpans: initialSpans,
      }
      loadedChaptersRef.current.set(index, chapterMeta)
      syncChapterVocabHighlights(chapterMeta)

      if (textIdx.plainText.trim().length > 0) {
        backend
          .tokenizeText(book.bookHash, textIdx.plainText)
          .then((tokens) => {
            if (disposed) return
            const latestBook = activeBookRef.current ?? book
            chapterMeta.tokens = tokens
            applyAutoFurigana(
              doc,
              tokens,
              latestBook.autoFurigana,
              vocabIndexRef.current,
              latestBook.furiganaMode,
              readingOverridesRef.current
            )
            const fresh = extractChapterTextIndex(doc)
            chapterMeta.plainText = fresh.plainText
            chapterMeta.segments = fresh.segments
            chapterMeta.markedSpans = resolveMarkedVocabSpans(
              chapterMeta.plainText,
              tokens,
              vocabIndexRef.current
            )
            syncChapterVocabHighlights(chapterMeta)
          })
          .catch(() => {})
      }

      // Clear hover popover immediately on mousedown so drag-selection is unimpeded
      let lastMouseDown: { x: number; y: number } | null = null
      doc.addEventListener('mousedown', (ev: MouseEvent) => {
        lastMouseDown = { x: ev.clientX, y: ev.clientY }
        setActiveTopPopover('none')
        setMarkedVocabCursor(null, false)
        window.clearTimeout(vocabHoverOpenTimerRef.current)
        vocabHoverOpenTimerRef.current = undefined
        pendingVocabHoverKeyRef.current = ''
        if (popoverModeRef.current === 'vocab-hover') {
          closeVocabHoverNow(false)
        }
      })

      // Single-click inspectable illustrations (cross-realm safe for iframe DOM nodes)
      doc.addEventListener('click', (ev: MouseEvent) => {
        if (
          ev.defaultPrevented ||
          ev.button !== 0 ||
          ev.shiftKey ||
          ev.ctrlKey ||
          ev.metaKey ||
          ev.altKey
        ) {
          return
        }
        if (
          lastMouseDown &&
          Math.hypot(ev.clientX - lastMouseDown.x, ev.clientY - lastMouseDown.y) >= DRAG_THRESHOLD_PX
        ) {
          return
        }
        const sel = doc.defaultView?.getSelection()
        if (sel && !sel.isCollapsed) return

        const resolved = resolveInspectableImage(ev.target, activeBookRef.current?.title)
        if (!resolved) return

        ev.preventDefault()
        setActiveTopPopover('none')
        setActiveSelection(null)
        closeAllDictionary(false)
        openInspectedImage(resolved)
      })

      // Bridge the pointer gap from iframe text onto floating DictionaryPopover
      doc.documentElement.addEventListener('mouseleave', () => {
        setMarkedVocabCursor(null, false)
        window.clearTimeout(vocabHoverOpenTimerRef.current)
        vocabHoverOpenTimerRef.current = undefined
        pendingVocabHoverKeyRef.current = ''
        if (popoverModeRef.current === 'vocab-hover') {
          scheduleVocabHoverClose()
        }
      })

      // Snap selection cleanly around an existing highlighted note when double-clicked
      const selectExistingNoteAtPoint = (ev: MouseEvent): boolean => {
        if (
          ev.button !== 0 ||
          ev.shiftKey ||
          ev.ctrlKey ||
          ev.metaKey ||
          ev.altKey
        ) {
          return false
        }
        if (
          lastMouseDown &&
          Math.hypot(ev.clientX - lastMouseDown.x, ev.clientY - lastMouseDown.y) >= DRAG_THRESHOLD_PX
        ) {
          return false
        }
        const hit = findNoteHitAtPoint({
          doc,
          chapterIndex: index,
          notes: bookNotesRef.current,
          resolveCfi: (cfi) => view.resolveCFI(cfi),
          clientX: ev.clientX,
          clientY: ev.clientY,
        })
        if (!hit) return false

        selectNoteRangeInDocument(doc, hit.range)
        const selectedText = cleanRangeText(hit.range) || hit.note.highlightText
        const sentence = extractSurroundingSentence(hit.range) || hit.note.quotedLine

        const rangeRect = hit.range.getBoundingClientRect()
        const frameEl = doc.defaultView?.frameElement as HTMLElement | null
        const frameRect = frameEl?.getBoundingClientRect() ?? { top: 0, left: 0 }
        const canvasRect = canvasRef.current?.getBoundingClientRect() ?? { top: 0, left: 0 }

        const rect = {
          top: frameRect.top + rangeRect.top - canvasRect.top,
          left: frameRect.left + rangeRect.left - canvasRect.left,
          bottom: frameRect.top + rangeRect.bottom - canvasRect.top,
          right: frameRect.left + rangeRect.right - canvasRect.left,
        }

        setActiveTopPopover('none')
        closeAllDictionary(false)
        setActiveSelection({
          text: selectedText,
          sentence,
          cfi: hit.note.cfiRange,
          chapterTitle: hit.note.chapterTitle ?? (currentChapterRef.current || null),
          rect,
          noteId: hit.note.id,
        })
        return true
      }

      // Wire selection listener -> SelectionToolbar + floating DictionaryPopover for word-length selections
      doc.addEventListener('mouseup', (ev: MouseEvent) => {
        if (ev.detail === 2 && selectExistingNoteAtPoint(ev)) {
          return
        }
        const sel = doc.defaultView?.getSelection()
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
          setActiveSelection(null)
          closeAllDictionary(false)
          return
        }
        const range = sel.getRangeAt(0)
        const selectedText = cleanRangeText(range)
        if (!selectedText) {
          setActiveSelection(null)
          closeAllDictionary(false)
          return
        }
        const sentence = extractSurroundingSentence(range)
        const cfi = view.getCFI(index, range)

        // Translate iframe coordinates into center canvas coordinates
        const rangeRect = range.getBoundingClientRect()
        const frameEl = doc.defaultView?.frameElement as HTMLElement | null
        const frameRect = frameEl?.getBoundingClientRect() ?? { top: 0, left: 0 }
        const canvasRect = canvasRef.current?.getBoundingClientRect() ?? { top: 0, left: 0 }

        const rect = {
          top: frameRect.top + rangeRect.top - canvasRect.top,
          left: frameRect.left + rangeRect.left - canvasRect.left,
          bottom: frameRect.top + rangeRect.bottom - canvasRect.top,
          right: frameRect.left + rangeRect.right - canvasRect.left,
        }

        setActiveSelection({
          text: selectedText,
          sentence,
          cfi,
          chapterTitle: currentChapterRef.current || null,
          rect,
        })

        // Auto-open floating dictionary for word/short-phrase selections (<= 20 chars)
        if (selectedText.length <= 20) {
          clearVocabHoverTimers()
          activeVocabHoverKeyRef.current = ''
          activeVocabHoverLemmaRef.current = ''
          popoverModeRef.current = 'pinned'
          setLookupFromSelection(true)
          lookupWord(selectedText, rect, {
            sentence,
            surface: selectedText,
            bookHash: activeBookRef.current?.bookHash ?? null,
            bookTitle: activeBookRef.current?.title ?? null,
            chapterTitle: currentChapterRef.current || null,
            cfiRange: cfi || null,
          })
        } else {
          closeAllDictionary(false)
        }
      })

      doc.addEventListener('dblclick', (ev: MouseEvent) => {
        if (selectExistingNoteAtPoint(ev)) {
          ev.preventDefault()
        }
      })

      // Wire Yomitan-style Shift+Hover and plain Marked-Vocabulary Hover dictionary lookup
      doc.addEventListener('mousemove', (ev: MouseEvent) => {
        // Priority 1: Shift + Hover instant lookup across all words
        if (ev.shiftKey && hoverEnabledRef.current) {
          clearVocabHoverTimers()
          setMarkedVocabCursor(null, false)
          activeVocabHoverKeyRef.current = ''
          activeVocabHoverLemmaRef.current = ''
          activeVocabAnchorRectRef.current = null

          const caretRange = doc.caretRangeFromPoint?.(ev.clientX, ev.clientY)
          if (!caretRange || caretRange.startContainer.nodeType !== Node.TEXT_NODE) return
          const offset = domPointToOffset(
            chapterMeta.segments,
            caretRange.startContainer,
            caretRange.startOffset
          )
          if (offset === null) return

          const tok = findTokenAtOffset(chapterMeta.tokens, offset)
          const textNode = caretRange.startContainer as Text
          const scanStart = tok ? tok.start : offset
          const rawWindow = chapterMeta.plainText.slice(scanStart, scanStart + 16)
          const clauseSlice = rawWindow.split(/[。！？!?「」『』（）()\r\n\t 　、，,]/)[0] ?? ''
          const query = clauseSlice.trim() || tok?.surface || ''
          const hoverKey = `${index}:${scanStart}:${query}`
          if (!query || hoverKey === lastHoverTokenRef.current) return
          lastHoverTokenRef.current = hoverKey

          let hoverRange: Range | null = null
          if (tok) {
            hoverRange = offsetsToRange(doc, chapterMeta.segments, tok.start, tok.end)
          }
          if (!hoverRange) {
            try {
              hoverRange = doc.createRange()
              const start = Math.min(caretRange.startOffset, textNode.length)
              const end = Math.min(textNode.length, start + Math.max(1, query.length))
              hoverRange.setStart(textNode, start)
              hoverRange.setEnd(textNode, end)
            } catch {
              hoverRange = null
            }
          }

          const rangeRect = (hoverRange ?? caretRange).getBoundingClientRect()
          const frameEl = doc.defaultView?.frameElement as HTMLElement | null
          const frameRect = frameEl?.getBoundingClientRect() ?? { top: 0, left: 0 }
          const canvasRect = canvasRef.current?.getBoundingClientRect() ?? { top: 0, left: 0 }

          const rect = {
            top: frameRect.top + rangeRect.top - canvasRect.top,
            left: frameRect.left + rangeRect.left - canvasRect.left,
            bottom: frameRect.top + rangeRect.bottom - canvasRect.top,
            right: frameRect.left + rangeRect.right - canvasRect.left,
          }

          const contextRange = hoverRange ?? caretRange
          const sentence = extractSurroundingSentence(contextRange)
          let cfiRange: string | null = null
          try {
            cfiRange = view.getCFI(index, contextRange) || null
          } catch {
            cfiRange = null
          }

          popoverModeRef.current = 'pinned'
          setLookupFromSelection(false)
          lookupWord(query, rect, {
            sentence,
            surface: tok?.surface || query,
            bookHash: activeBookRef.current?.bookHash ?? null,
            bookTitle: activeBookRef.current?.title ?? null,
            chapterTitle: currentChapterRef.current || null,
            cfiRange,
          })
          return
        }

        // Priority 2: Plain hover over visually marked Global Vocabulary words
        if (
          ev.buttons !== 0 ||
          activeSelectionRef.current !== null ||
          popoverModeRef.current === 'pinned'
        ) {
          setMarkedVocabCursor(null, false)
          return
        }

        const caret = resolveCaretPoint(doc, ev.clientX, ev.clientY)
        const hit = caret
          ? findMarkedVocabHitAtPoint({
              doc,
              segments: chapterMeta.segments,
              markedSpans: chapterMeta.markedSpans,
              caretNode: caret.node,
              caretOffset: caret.offset,
              clientX: ev.clientX,
              clientY: ev.clientY,
            })
          : null

        if (!hit) {
          setMarkedVocabCursor(null, false)
          dismissedVocabHoverKeyRef.current = ''
          window.clearTimeout(vocabHoverOpenTimerRef.current)
          vocabHoverOpenTimerRef.current = undefined
          pendingVocabHoverKeyRef.current = ''
          if (popoverModeRef.current === 'vocab-hover') {
            const anchorRect = activeVocabAnchorRectRef.current
            const popoverElRect = popoverRef.current?.getBoundingClientRect()
            const canvasRect = canvasRef.current?.getBoundingClientRect()
            if (anchorRect && popoverElRect && canvasRect) {
              const frameEl = doc.defaultView?.frameElement as HTMLElement | null
              const frameRect = frameEl?.getBoundingClientRect() ?? { top: 0, left: 0 }
              const canvasX = frameRect.left + ev.clientX - canvasRect.left
              const canvasY = frameRect.top + ev.clientY - canvasRect.top
              const popoverCanvasRect: SimpleRect = {
                top: popoverElRect.top - canvasRect.top,
                left: popoverElRect.left - canvasRect.left,
                bottom: popoverElRect.bottom - canvasRect.top,
                right: popoverElRect.right - canvasRect.left,
              }
              if (isPointInPopoverBridge(canvasX, canvasY, anchorRect, popoverCanvasRect)) {
                window.clearTimeout(vocabHoverCloseTimerRef.current)
                vocabHoverCloseTimerRef.current = undefined
                return
              }
            }
            scheduleVocabHoverClose()
          }
          return
        }

        setMarkedVocabCursor(doc, true)
        window.clearTimeout(vocabHoverCloseTimerRef.current)
        vocabHoverCloseTimerRef.current = undefined

        const hoverKey = `${index}:${hit.span.start}:${hit.span.end}:${hit.vocab.lemma}`
        if (hoverKey === dismissedVocabHoverKeyRef.current) return
        if (
          (popoverModeRef.current === 'vocab-hover' &&
            activeVocabHoverKeyRef.current === hoverKey) ||
          pendingVocabHoverKeyRef.current === hoverKey
        ) {
          return
        }

        window.clearTimeout(vocabHoverOpenTimerRef.current)
        pendingVocabHoverKeyRef.current = hoverKey

        const delayMs = popoverModeRef.current === 'vocab-hover' ? 0 : VOCAB_HOVER_OPEN_DELAY_MS
        const openHitPopover = () => {
          vocabHoverOpenTimerRef.current = undefined
          pendingVocabHoverKeyRef.current = ''
          if (
            disposed ||
            activeSelectionRef.current !== null ||
            popoverModeRef.current === 'pinned'
          ) {
            return
          }

          const frameEl = doc.defaultView?.frameElement as HTMLElement | null
          const frameRect = frameEl?.getBoundingClientRect() ?? { top: 0, left: 0 }
          const canvasRect = canvasRef.current?.getBoundingClientRect() ?? { top: 0, left: 0 }

          const rect = {
            top: frameRect.top + hit.rect.top - canvasRect.top,
            left: frameRect.left + hit.rect.left - canvasRect.left,
            bottom: frameRect.top + hit.rect.bottom - canvasRect.top,
            right: frameRect.left + hit.rect.right - canvasRect.left,
          }

          activeVocabHoverKeyRef.current = hoverKey
          activeVocabHoverLemmaRef.current = hit.vocab.lemma
          activeVocabAnchorRectRef.current = rect
          const spanRange = offsetsToRange(doc, chapterMeta.segments, hit.span.start, hit.span.end)
          const sentence = spanRange ? extractSurroundingSentence(spanRange) : ''
          let cfiRange: string | null = null
          if (spanRange) {
            try {
              cfiRange = view.getCFI(index, spanRange) || null
            } catch {
              cfiRange = null
            }
          }

          popoverModeRef.current = 'vocab-hover'
          setLookupFromSelection(false)
          lookupWord(hit.vocab.lemma, rect, {
            sentence,
            surface: hit.span.surface,
            bookHash: activeBookRef.current?.bookHash ?? null,
            bookTitle: activeBookRef.current?.title ?? null,
            chapterTitle: currentChapterRef.current || null,
            cfiRange,
          })
        }

        if (delayMs === 0) {
          openHitPopover()
        } else {
          vocabHoverOpenTimerRef.current = window.setTimeout(openHitPopover, delayMs)
        }
      })

      // Route keyboard & wheel navigation inside the EPUB iframe using unified handlers
      doc.addEventListener('keydown', (ev: KeyboardEvent) => {
        onReaderKeyDown(ev)
      })
      doc.addEventListener(
        'wheel',
        (ev: WheelEvent) => {
          onReaderWheel(ev, true)
        },
        { passive: false }
      )
    }

    const onRelocate = (e: Event) => {
      const detail = (e as CustomEvent).detail
      if (!detail || disposed) return
      const frac = typeof detail.fraction === 'number' ? detail.fraction : 0
      const label = sanitizeEpubLabel(detail.tocItem?.label)
      setFraction(frac)
      setCurrentChapterLabel(label)
      setCurrentPageCfi(typeof detail.cfi === 'string' ? detail.cfi : null)
      currentPageRangeRef.current = detail.range ?? null
      setActiveTopPopover('none')
      setActiveSelection(null)
      closeInspectedImage()
      closeAllDictionary(false)
      dismissedVocabHoverKeyRef.current = ''

      for (const content of view.renderer?.getContents() ?? []) {
        const frameEl = content.doc?.defaultView?.frameElement as HTMLElement | null
        if (content.doc && (!frameEl || frameEl.style.display !== 'none')) {
          normalizeHangingIndents(content.doc, Boolean(appearanceRef.current?.forceLtr))
          markInspectableImages(content.doc, { allowHiddenRect: false })
        }
      }

      if (detail.cfi && activeBookRef.current) {
        handleRelocate({
          cfi: detail.cfi,
          progress: frac,
          chapterTitle: label || null,
        })
      }
    }

    const onDrawAnnotation = (e: Event) => {
      const { draw, annotation } = (e as CustomEvent).detail
      draw(Overlayer.highlight, { color: annotation.color || NOTE_COLORS.sakura.highlightFill })
    }

    const onCreateOverlay = (e: Event) => {
      const { index } = (e as CustomEvent<{ index?: number }>).detail ?? {}
      const currentNotes = bookNotesRef.current
      const theme = appearanceRef.current?.theme ?? DEFAULT_APP_PREFERENCES.theme
      const noteHighlights = THEMES[theme].reader.noteHighlights
      const rendered = new Set<string>()
      for (let i = currentNotes.length - 1; i >= 0; i--) {
        const note = currentNotes[i]
        rendered.add(note.cfiRange)
        view
          .addAnnotation({
            value: note.cfiRange,
            color: noteHighlights[note.color] ?? noteHighlights.sakura,
            noteId: note.id,
          })
          .catch(() => {})
      }
      renderedNoteCfisRef.current = rendered
      queueMicrotask(() => {
        if (disposed) return
        if (typeof index === 'number') {
          const ch = loadedChaptersRef.current.get(index)
          if (ch) syncChapterVocabHighlights(ch)
        } else {
          for (const ch of loadedChaptersRef.current.values()) {
            syncChapterVocabHighlights(ch)
          }
        }
      })
    }

    view.addEventListener('load', onLoad)
    view.addEventListener('relocate', onRelocate)
    view.addEventListener('draw-annotation', onDrawAnnotation)
    view.addEventListener('create-overlay', onCreateOverlay)

    ;(async () => {
      try {
        view.close()
        const file = await backend.readBookBlob(activeBook.bookHash)
        if (disposed) return
        const parsedBook = await makeBook(file)
        if (disposed) return

        const effectiveWritingMode = resolveWritingMode(activeBook)
        if (
          effectiveWritingMode === 'horizontal' &&
          (activeBook.writingMode === 'horizontal' || activeBook.forceLtr)
        ) {
          parsedBook.dir = 'ltr'
        } else if (effectiveWritingMode === 'vertical' && activeBook.originalDir !== 'rtl') {
          parsedBook.dir = 'rtl'
        }

        await view.open(parsedBook)
        if (disposed) {
          view.close()
          return
        }
        setToc(sanitizeTocItems(parsedBook.toc as TocItem[] | undefined))
        applyStylesToRenderer()

        const initialTarget =
          pendingJumpCfi ||
          getRestoreTargetCfi(activeBook.bookHash, activeBook.lastCfi) ||
          undefined
        await view.init({
          lastLocation: initialTarget,
          showTextStart: !initialTarget,
        })
        if (disposed) {
          view.close()
          return
        }
        finishRestore(view.lastLocation?.cfi ?? initialTarget ?? null)
        if (view.lastLocation?.cfi) {
          setCurrentPageCfi(view.lastLocation.cfi)
        }
        if (view.lastLocation?.range) {
          currentPageRangeRef.current = view.lastLocation.range
        }
        if (pendingJumpCfi) clearPendingJump()
      } catch (err) {
        console.error('Failed opening EPUB in foliate-view:', err)
        if (!disposed) {
          const message = err instanceof Error ? err.message : String(err)
          setLoadError(message || 'Unable to open EPUB file.')
        }
      } finally {
        if (!disposed) setLoadingBook(false)
      }
    })()

    return () => {
      disposed = true
      renderedNoteCfisRef.current.clear()
      bookmarkFlashCleanupRef.current?.()
      bookmarkFlashCleanupRef.current = null
      currentPageRangeRef.current = null
      closeInspectedImage()
      flushProgress()
      clearVocabHoverTimers()
      setMarkedVocabCursor(null, false)
      activeVocabHoverKeyRef.current = ''
      activeVocabHoverLemmaRef.current = ''
      activeVocabAnchorRectRef.current = null
      dismissedVocabHoverKeyRef.current = ''
      pointerInPopoverRef.current = false
      popoverModeRef.current = 'closed'
      wheelPaginatorRef.current.reset()
      cancelInFlightSearch()
      setActiveSearchQuery('')
      setSearchResults([])
      setCollapsedSearchSections({})
      setActiveSearchIndex(-1)
      searchResultRefs.current = []
      view.removeEventListener('load', onLoad)
      view.removeEventListener('relocate', onRelocate)
      view.removeEventListener('draw-annotation', onDrawAnnotation)
      view.removeEventListener('create-overlay', onCreateOverlay)
      view.close()
    }
    // Re-open book cleanly when activeBookHash, writing mode, preferencesHydrated, or manual retry changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBook?.bookHash, activeBook?.forceLtr, activeBook?.writingMode, preferencesHydrated, reloadNonce])

  const cancelInFlightSearch = useCallback(() => {
    searchRunIdRef.current += 1
    const iter = activeSearchIterRef.current
    activeSearchIterRef.current = null
    if (iter && typeof iter.return === 'function') {
      void iter.return(undefined).catch(() => {})
    }
    setSearching(false)
  }, [])

  const searchSections = useMemo(
    () => groupSearchResultsBySection(searchResults),
    [searchResults]
  )

  const toggleSearchSection = useCallback((sectionKey: string) => {
    setCollapsedSearchSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }))
  }, [])

  const handleClearSearch = useCallback(() => {
    cancelInFlightSearch()
    viewRef.current?.clearSearch()
    setSearchQuery('')
    setActiveSearchQuery('')
    setSearchResults([])
    setCollapsedSearchSections({})
    setActiveSearchIndex(-1)
    searchResultRefs.current = []
  }, [cancelInFlightSearch])

  // Reset search input, active search state, and bookmark popover when switching books
  useEffect(() => {
    cancelInFlightSearch()
    setSearchQuery('')
    setActiveSearchQuery('')
    setSearchResults([])
    setCollapsedSearchSections({})
    setActiveSearchIndex(-1)
    searchResultRefs.current = []
    setCurrentPageCfi(null)
    currentPageRangeRef.current = null
    bookmarkFlashCleanupRef.current?.()
    bookmarkFlashCleanupRef.current = null
    closeInspectedImage()
    setActiveTopPopover('none')
  }, [activeBook?.bookHash, cancelInFlightSearch, closeInspectedImage])

  // Focus search input when opening the Search sidebar
  useEffect(() => {
    if (activeRightDrawer === 'search') {
      window.setTimeout(() => searchInputRef.current?.focus(), 0)
    }
  }, [activeRightDrawer])

  // Auto-expand the section containing the active search match
  useEffect(() => {
    if (activeSearchIndex < 0) return
    const ownerSection = searchSections.find((sec) =>
      sec.items.some((entry) => entry.flatIndex === activeSearchIndex)
    )
    if (!ownerSection) return
    setCollapsedSearchSections((prev) =>
      prev[ownerSection.key] ? { ...prev, [ownerSection.key]: false } : prev
    )
  }, [activeSearchIndex, searchSections])

  // Scroll the active search result box into view when the Search sidebar is open
  useEffect(() => {
    if (activeRightDrawer === 'search' && activeSearchIndex >= 0) {
      searchResultRefs.current[activeSearchIndex]?.scrollIntoView({ block: 'nearest' })
    }
  }, [activeRightDrawer, activeSearchIndex, collapsedSearchSections])

  // Keyboard shortcuts for desktop flagship ergonomics
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => onReaderKeyDown(e)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const runInBookSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim()
      if (!viewRef.current || !trimmed) return
      cancelInFlightSearch()
      const runId = (searchRunIdRef.current += 1)
      setSearching(true)
      setActiveSearchQuery(trimmed)
      setSearchResults([])
      setCollapsedSearchSections({})
      setActiveSearchIndex(-1)
      searchResultRefs.current = []
      const collected: SearchResultItem[] = []
      const iter = viewRef.current.search({ query: trimmed })
      activeSearchIterRef.current = iter
      try {
        for await (const res of iter) {
          if (searchRunIdRef.current !== runId || res === 'done') break
          if (res.subitems) {
            for (const item of res.subitems) {
              collected.push({
                cfi: item.cfi,
                pre: item.excerpt.pre,
                match: item.excerpt.match,
                post: item.excerpt.post,
                chapter: sanitizeEpubLabel(item.label || res.label),
              })
            }
            setSearchResults([...collected])
          }
        }
      } finally {
        if (searchRunIdRef.current === runId) {
          activeSearchIterRef.current = null
          setSearching(false)
        }
      }
    },
    [cancelInFlightSearch]
  )

  const handleInBookSearch = (e: React.FormEvent) => {
    e.preventDefault()
    void runInBookSearch(searchQuery)
  }

  const handleSearchFromSelection = useCallback(
    (selectedText: string) => {
      const trimmed = selectedText.trim()
      if (!trimmed) return
      setSearchQuery(trimmed)
      setActiveRightDrawer('search')
      setActiveSelection(null)
      closeAllDictionary(false)
      viewRef.current?.deselect()
      void runInBookSearch(trimmed)
    },
    [closeAllDictionary, runInBookSearch]
  )

  const jumpToSearchResult = useCallback(
    (index: number) => {
      if (index < 0 || index >= searchResults.length) return
      setActiveSearchIndex(index)
      viewRef.current?.goTo(searchResults[index].cfi)
    },
    [searchResults]
  )

  const jumpToPrevSearchMatch = useCallback(() => {
    const prevIdx = getPrevSearchIndex(activeSearchIndex, searchResults.length)
    if (prevIdx >= 0) jumpToSearchResult(prevIdx)
  }, [activeSearchIndex, searchResults.length, jumpToSearchResult])

  const jumpToNextSearchMatch = useCallback(() => {
    const nextIdx = getNextSearchIndex(activeSearchIndex, searchResults.length)
    if (nextIdx >= 0) jumpToSearchResult(nextIdx)
  }, [activeSearchIndex, searchResults.length, jumpToSearchResult])

  const bookmarksOnCurrentPage = useMemo(
    () => findBookmarksOnPage(bookmarks, currentPageCfi),
    [bookmarks, currentPageCfi]
  )

  const currentPageBookmarkIds = useMemo(
    () => new Set(bookmarksOnCurrentPage.map((b) => b.id)),
    [bookmarksOnCurrentPage]
  )

  const handleAddBookmarkOnCurrentPage = useCallback(
    async (title: string | null) => {
      const rawCfi = currentPageCfi ?? viewRef.current?.lastLocation?.cfi ?? null
      if (!rawCfi) return
      const range = currentPageRangeRef.current ?? viewRef.current?.lastLocation?.range ?? null
      const excerpt = extractBookmarkExcerptFromRange(range, BOOKMARK_EXCERPT_MAX_CHARS)
      await createBookmark({
        cfi: canonicalizeBookmarkCfi(rawCfi),
        title,
        excerpt,
        chapterTitle: currentChapterLabel || null,
        progress: fraction,
      })
    },
    [currentPageCfi, currentChapterLabel, fraction, createBookmark]
  )

  const handleJumpToBookmark = useCallback(async (cfi: string) => {
    const view = viewRef.current
    if (!view) return
    bookmarkFlashCleanupRef.current?.()
    bookmarkFlashCleanupRef.current = null

    const resolved = await view.goTo(cfi)
    if (!resolved || !view.renderer) return

    const content = view.renderer.getContents().find((c) => c.index === resolved.index)
    if (!content?.doc || !content.overlayer) return

    const anchorTarget = resolved.anchor?.(content.doc) ?? null
    const flashRange = expandAnchorRangeForFlash(
      content.doc,
      anchorTarget,
      BOOKMARK_EXCERPT_MAX_CHARS
    )
    if (!flashRange) return

    const flashKey = '__rinneread-bookmark-flash__'
    const accentColor =
      getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e89eb8'
    let fadeTimer: number | undefined
    let removeTimer: number | undefined
    const overlayer = content.overlayer

    overlayer.add(
      flashKey,
      flashRange,
      (rects, opts) => {
        const g = Overlayer.highlight(Array.from(rects), {
          color: (opts?.color as string | undefined) ?? accentColor,
        })
        g.style.opacity = '0.45'
        g.style.transition = 'opacity 600ms ease-out'
        window.requestAnimationFrame(() => {
          fadeTimer = window.setTimeout(() => {
            g.style.opacity = '0'
          }, 600)
        })
        return g
      },
      { color: accentColor }
    )

    const cleanup = () => {
      window.clearTimeout(fadeTimer)
      window.clearTimeout(removeTimer)
      overlayer.remove(flashKey)
    }

    removeTimer = window.setTimeout(() => {
      cleanup()
      if (bookmarkFlashCleanupRef.current === cleanup) {
        bookmarkFlashCleanupRef.current = null
      }
    }, 1250)

    bookmarkFlashCleanupRef.current = cleanup
  }, [])

  const openBookmarksSidebar = useCallback(() => {
    setActiveTopPopover('none')
    setMenuTab('bookmarks')
    setActiveRightDrawer('menu')
  }, [])

  if (!activeBook) {
    return (
      <main className="flex-1 flex flex-col items-center justify-center p-10 text-center">
        <div
          aria-hidden="true"
          className="w-16 h-16 rounded-ui-card flex items-center justify-center text-3xl mb-4 border select-none"
          style={{
            backgroundColor: 'var(--bg-surface)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          🌀
        </div>
        <h2 className="text-xl font-semibold mb-2">No Book Open</h2>
        <p className="text-sm mb-6 max-w-md" style={{ color: 'var(--ink-secondary)' }}>
          Pick a Japanese EPUB from your Library to start reading.
        </p>
        <button
          type="button"
          onClick={() => setWorkspace('library')}
          className="px-4 py-2 rounded-ui-control text-xs font-medium border cursor-pointer"
          style={{
            backgroundColor: 'var(--accent-soft)',
            borderColor: 'var(--accent)',
            color: 'var(--accent-deep)',
          }}
        >
          Go to Library
        </button>
      </main>
    )
  }

  const popoverAnchor = dictPopoverAnchor ?? activeSelection?.rect ?? null
  const isVerticalText =
    Boolean(appearance?.writingMode === 'vertical') ||
    Boolean(popoverAnchor && popoverAnchor.bottom - popoverAnchor.top > (popoverAnchor.right - popoverAnchor.left) * 1.4)

  const dictTypography = computeDictionaryTypography(
    appearance?.fontSizePx ?? DEFAULT_APP_PREFERENCES.fontSizePx
  )

  const floatingLayout = popoverAnchor
    ? computeDictionaryLayout({
        anchorRect: popoverAnchor,
        canvasSize,
        popoverSize: {
          width: dictTypography.popoverWidth,
          height: dictTypography.popoverHeight,
        },
        toolbarSize: { width: 290, height: 38 },
        showToolbar: Boolean(activeSelection),
        isVertical: isVerticalText,
      })
    : null

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* FULL-WIDTH READING CANVAS (never resizes on dictionary or menu toggle) */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 relative">
        {/* Top Bar: ONLY Back to Library on top left, title centered, controls & menu button on top right */}
        <div
          className="h-10 px-bar-x border-b grid grid-cols-[auto_1fr_auto] items-center gap-3 text-xs shrink-0 select-none"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--ink-secondary)',
          }}
        >
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setWorkspace('library')}
              title="Back to Library"
              className="px-2 py-1 rounded-md flex items-center gap-1 hover:bg-[var(--bg-subtle)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Library</span>
            </button>
          </div>

          <span className="truncate text-center px-2">
            {currentChapterLabel || activeBook.title}
          </span>

          <div className="flex items-center gap-2.5 justify-end">
            <button
              type="button"
              data-theme-trigger="true"
              onClick={() =>
                setActiveTopPopover((popover) => (popover === 'theme' ? 'none' : 'theme'))
              }
              title="Theme"
              aria-label="Theme"
              aria-expanded={activeTopPopover === 'theme'}
              className="relative p-1.5 rounded-md flex items-center justify-center border cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  activeTopPopover === 'theme' ? 'var(--accent-soft)' : 'transparent',
                borderColor:
                  activeTopPopover === 'theme' ? 'var(--accent)' : 'var(--border-subtle)',
                color:
                  activeTopPopover === 'theme'
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <Palette className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-bookmark-trigger="true"
              onClick={() =>
                setActiveTopPopover((popover) => (popover === 'bookmark' ? 'none' : 'bookmark'))
              }
              title={
                bookmarksOnCurrentPage.length > 0
                  ? 'Manage page bookmark'
                  : 'Bookmark this page'
              }
              aria-label="Bookmark"
              aria-expanded={activeTopPopover === 'bookmark'}
              className="relative p-1.5 rounded-md flex items-center justify-center border cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  activeTopPopover === 'bookmark' || bookmarksOnCurrentPage.length > 0
                    ? 'var(--accent-soft)'
                    : 'transparent',
                borderColor:
                  activeTopPopover === 'bookmark' || bookmarksOnCurrentPage.length > 0
                    ? 'var(--accent)'
                    : 'var(--border-subtle)',
                color:
                  activeTopPopover === 'bookmark' || bookmarksOnCurrentPage.length > 0
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <BookmarkIcon
                className="w-3.5 h-3.5"
                fill={bookmarksOnCurrentPage.length > 0 ? 'currentColor' : 'none'}
              />
            </button>
            <button
              type="button"
              onClick={toggleSearchDrawer}
              title="Search (Ctrl+F)"
              aria-label="Search"
              aria-expanded={activeRightDrawer === 'search'}
              className="relative p-1.5 rounded-md flex items-center justify-center border cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  activeRightDrawer === 'search' ? 'var(--accent-soft)' : 'transparent',
                borderColor:
                  activeRightDrawer === 'search' ? 'var(--accent)' : 'var(--border-subtle)',
                color:
                  activeRightDrawer === 'search'
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <SearchIcon className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={toggleReaderMenu}
              title="Reader Menu (B)"
              aria-label="Reader Menu"
              aria-expanded={activeRightDrawer === 'menu'}
              className="px-2 py-1 rounded-md flex items-center gap-1 border cursor-pointer shrink-0"
              style={{
                backgroundColor:
                  activeRightDrawer === 'menu' ? 'var(--accent-soft)' : 'transparent',
                borderColor:
                  activeRightDrawer === 'menu' ? 'var(--accent)' : 'var(--border-subtle)',
                color:
                  activeRightDrawer === 'menu'
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <PanelRight className="w-3.5 h-3.5" />
              <span className="text-[11px]">Menu</span>
            </button>
          </div>
        </div>

        {/* Foliate-JS Book Surface + Non-Reflowing Floating Overlays */}
        <div ref={canvasRef} className="flex-1 relative min-h-0 overflow-hidden">
          {/* Interactive Top-of-Page Bookmark Ribbon Indicator */}
          {bookmarksOnCurrentPage.length > 0 && !loadingBook && !loadError && (
            <button
              type="button"
              data-reader-overlay="true"
              onClick={openBookmarksSidebar}
              aria-label={
                bookmarksOnCurrentPage.length > 1
                  ? `${bookmarksOnCurrentPage.length} bookmarks on this page — open Bookmarks`
                  : bookmarksOnCurrentPage[0].title
                    ? `Bookmarked: ${bookmarksOnCurrentPage[0].title} — open Bookmarks`
                    : 'Bookmarked page — open Bookmarks'
              }
              title={
                bookmarksOnCurrentPage.length > 1
                  ? `${bookmarksOnCurrentPage.length} bookmarks on this page — Open Bookmarks`
                  : bookmarksOnCurrentPage[0].title
                    ? `${bookmarksOnCurrentPage[0].title} — Open Bookmarks`
                    : 'Bookmarked page — Open Bookmarks'
              }
              className="absolute top-0 left-5 z-20 px-0.5 pb-1 cursor-pointer transition-transform hover:translate-y-0.5"
              style={{ color: 'var(--accent-deep)' }}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 38"
                className="w-6 h-[38px] block drop-shadow-sm"
                fill="currentColor"
              >
                <path d="M3 0h18v35.5l-9-6.5-9 6.5V0z" />
              </svg>
            </button>
          )}

          {/* Quick Theme Popover anchored beneath top-bar Theme button */}
          {activeTopPopover === 'theme' && appearance && (
            <ThemePopover
              activeTheme={appearance.theme}
              onSelectTheme={setBookTheme}
              onClose={() => setActiveTopPopover('none')}
            />
          )}

          {/* Quick Bookmark Popover anchored beneath top-bar Bookmark button */}
          {activeTopPopover === 'bookmark' && (
            <BookmarkPopover
              chapterTitle={currentChapterLabel || null}
              progress={fraction}
              canBookmark={Boolean(
                (currentPageCfi ?? viewRef.current?.lastLocation?.cfi) && !loadingBook && !loadError
              )}
              pageBookmarks={bookmarksOnCurrentPage}
              onAddBookmark={handleAddBookmarkOnCurrentPage}
              onUpdateBookmark={async (id, title) => {
                await updateBookmark(id, title)
              }}
              onDeleteBookmark={deleteBookmark}
              onOpenBookmarksTab={openBookmarksSidebar}
              onClose={() => setActiveTopPopover('none')}
            />
          )}

          {loadingBook && (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center text-sm"
              style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-secondary)' }}
            >
              本を開いています…
            </div>
          )}

          {loadError && !loadingBook && (
            <div
              role="alert"
              className="absolute inset-0 z-20 flex flex-col items-center justify-center p-8 text-center"
              style={{ backgroundColor: 'var(--bg-canvas)' }}
            >
              <div
                className="max-w-md rounded-ui-card border p-modal space-y-group"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--accent)',
                }}
              >
                <h3 className="text-base font-semibold">
                  Could not open EPUB
                </h3>
                <p
                  className="text-xs leading-relaxed break-words"
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  {loadError}
                </p>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setReloadNonce((n) => n + 1)}
                    className="px-3.5 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--accent-soft)',
                      borderColor: 'var(--accent)',
                      color: 'var(--accent-deep)',
                    }}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    onClick={() => setWorkspace('library')}
                    className="px-3.5 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      borderColor: 'var(--border-strong)',
                    }}
                  >
                    Back to Library
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Selection Toolbar */}
          {activeSelection && (
            <SelectionToolbar
              selection={activeSelection}
              bookHash={activeBook.bookHash}
              existingNote={matchedNote}
              position={floatingLayout?.toolbar}
              popoverPosition={floatingLayout?.popover}
              dictionaryOpen={Boolean(dictPopoverAnchor)}
              onSearch={handleSearchFromSelection}
              onLookup={(txt) => {
                clearVocabHoverTimers()
                activeVocabHoverKeyRef.current = ''
                activeVocabHoverLemmaRef.current = ''
                popoverModeRef.current = 'pinned'
                setLookupFromSelection(true)
                lookupWord(txt, activeSelection.rect, {
                  sentence: activeSelection.sentence,
                  surface: activeSelection.text,
                  bookHash: activeBook.bookHash,
                  bookTitle: activeBook.title,
                  chapterTitle: activeSelection.chapterTitle,
                  cfiRange: activeSelection.cfi || null,
                })
              }}
              onOpenNote={() => {
                closeAllDictionary(false)
              }}
              onSaveNote={async (payload) => {
                await createNote({
                  bookHash: activeBook.bookHash,
                  cfiRange: activeSelection.cfi,
                  chapterTitle: activeSelection.chapterTitle,
                  highlightText: payload.highlightText,
                  quotedLine: payload.quotedLine,
                  noteBody: payload.noteBody,
                  color: payload.color as NoteColor,
                  tags: payload.tags,
                })
                viewRef.current?.deselect()
              }}
              onUpdateNote={async (payload) => {
                const updated = await updateNote(payload)
                showToast(`Updated note 「${updated.highlightText.slice(0, 18)}」`)
                viewRef.current?.deselect()
              }}
              onDeleteNote={async (id) => {
                await deleteNote(id)
                viewRef.current?.deselect()
              }}
              onClose={() => {
                setActiveSelection(null)
                closeAllDictionary(true)
                viewRef.current?.deselect()
              }}
            />
          )}

          {/* Unified Floating Dictionary Dialogue Box */}
          {dictPopoverAnchor && floatingLayout && (
            <DictionaryPopover
              containerRef={popoverRef}
              lookup={dictLookup}
              lookupContext={dictLookupContext}
              loading={dictLoading}
              isExplicitSelection={lookupFromSelection}
              position={floatingLayout.popover}
              typography={dictTypography}
              onMouseEnter={() => {
                pointerInPopoverRef.current = true
                window.clearTimeout(vocabHoverCloseTimerRef.current)
                vocabHoverCloseTimerRef.current = undefined
              }}
              onMouseLeave={() => {
                pointerInPopoverRef.current = false
                if (popoverModeRef.current === 'vocab-hover') {
                  scheduleVocabHoverClose()
                }
              }}
              onBlurCapture={() => {
                window.setTimeout(() => {
                  if (
                    popoverModeRef.current === 'vocab-hover' &&
                    !pointerInPopoverRef.current &&
                    !isPopoverEditorFocused()
                  ) {
                    scheduleVocabHoverClose()
                  }
                }, 0)
              }}
              onLookup={(q) => {
                setLookupFromSelection(true)
                lookupWord(q, undefined, null)
              }}
              onClose={() => closeAllDictionary(true)}
            />
          )}

          {/* SHARED RIGHT OVERLAY SIDEBAR: Reader Menu or Search */}
          {activeRightDrawer !== 'none' && (
            <aside
              aria-label={activeRightDrawer === 'search' ? 'Search' : 'Reader menu'}
              className="absolute top-0 right-0 bottom-0 z-30 w-[312px] max-w-[85vw] border-l shadow-2xl flex flex-col overflow-hidden"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
              }}
            >
              <div
                className="px-panel py-3 border-b flex items-center justify-between"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <span className="text-xs font-semibold">
                  {activeRightDrawer === 'search' ? 'Search' : 'Reader Menu'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveRightDrawer('none')}
                  aria-label={
                    activeRightDrawer === 'search' ? 'Close search' : 'Close reader menu'
                  }
                  title="Close (Escape)"
                  className="p-1 rounded-md hover:opacity-80 cursor-pointer"
                  style={{ color: 'var(--ink-tertiary)' }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {activeRightDrawer === 'menu' && (
                <div
                  className="grid grid-cols-2 border-b p-2 gap-1.5"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  {(
                    [
                      { id: 'toc', label: 'Table of Contents', icon: List, count: null },
                      {
                        id: 'bookmarks',
                        label: 'Bookmarks',
                        icon: BookmarkIcon,
                        count: bookmarks.length > 0 ? bookmarks.length : null,
                      },
                      { id: 'typography', label: 'Typography', icon: SlidersHorizontal, count: null },
                      { id: 'names', label: 'Name Readings', icon: Languages, count: null },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon
                    const active = menuTab === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setMenuTab(tab.id)}
                        className="py-1.5 px-2.5 rounded-ui-control text-[11px] font-medium flex items-center justify-between gap-1.5 cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                          color: active ? 'var(--ink-primary)' : 'var(--ink-tertiary)',
                        }}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{tab.label}</span>
                        </span>
                        {tab.count !== null && (
                          <span
                            className="text-[10px] tabular-nums shrink-0"
                            style={{ color: active ? 'var(--accent-deep)' : 'var(--ink-tertiary)' }}
                          >
                            {tab.count}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}

              <div className="flex-1 overflow-y-auto p-panel">
                {activeRightDrawer === 'menu' && menuTab === 'toc' && (
                  <div className="space-y-1">
                    {toc.length === 0 ? (
                      <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        No table of contents found.
                      </p>
                    ) : (
                      toc.map((item, idx) => (
                        <button
                          key={`${item.href}-${idx}`}
                          type="button"
                          onClick={() => viewRef.current?.goTo(item.href)}
                          className="w-full text-left px-2.5 py-2 rounded-ui-control text-xs transition-colors cursor-pointer hover:opacity-85"
                          style={{
                            backgroundColor:
                              currentChapterLabel === item.label
                                ? 'var(--accent-soft)'
                                : 'transparent',
                            color:
                              currentChapterLabel === item.label
                                ? 'var(--accent-deep)'
                                : 'var(--ink-primary)',
                          }}
                        >
                          {item.label}
                        </button>
                      ))
                    )}
                  </div>
                )}

                {activeRightDrawer === 'menu' && menuTab === 'bookmarks' && (
                  <BookmarksPanel
                    bookmarks={bookmarks}
                    currentPageBookmarkIds={currentPageBookmarkIds}
                    onJumpToCfi={(cfi) => {
                      void handleJumpToBookmark(cfi)
                    }}
                    onUpdateBookmark={async (id, title) => {
                      await updateBookmark(id, title)
                    }}
                    onDeleteBookmark={deleteBookmark}
                  />
                )}

                {activeRightDrawer === 'menu' && menuTab === 'typography' && appearance && (
                  <div className="space-y-section text-xs">
                    {/* Writing Mode */}
                    <div className="space-y-field">
                      <span className="font-semibold block">Writing Mode</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {WRITING_MODES.map((m) => {
                          const active = appearance.writingMode === m.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setBookWritingMode(m.id)}
                              className="py-1.5 rounded-ui-control text-[11px] font-medium border cursor-pointer"
                              style={{
                                backgroundColor: active
                                  ? 'var(--accent-soft)'
                                  : 'var(--bg-elevated)',
                                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                                color: active ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                              }}
                            >
                              {m.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    {/* Furigana Controls */}
                    <div className="space-y-field">
                      <div className="font-semibold flex items-center justify-between">
                        <span>Furigana</span>
                        <span className="text-[10px]" style={{ color: 'var(--ink-tertiary)' }}>
                          Hotkey: F
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {FURIGANA_MODES.map((m) => {
                          const active = appearance.furiganaMode === m.id
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setBookFuriganaMode(m.id)}
                              className="py-1.5 px-2 rounded-ui-control text-[11px] font-medium border cursor-pointer"
                              style={{
                                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                                color: active ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                              }}
                            >
                              {m.label}
                            </button>
                          )
                        })}
                      </div>

                      <label className="flex items-center justify-between pt-1 cursor-pointer">
                        <span className="flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--accent-deep)' }} />
                          <span>Dynamic Auto-Furigana</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={appearance.autoFurigana}
                          onChange={(e) => setBookAutoFurigana(e.target.checked)}
                          className="w-4 h-4 cursor-pointer"
                        />
                      </label>
                    </div>

                    {/* Layout Flow */}
                    <div className="space-y-field">
                      <span className="font-semibold block">Reading Flow</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(['paginated', 'scrolled'] as const).map((f) => (
                          <button
                            key={f}
                            type="button"
                            onClick={() => setBookFlow(f)}
                            className="py-1.5 rounded-ui-control text-[11px] font-medium border capitalize cursor-pointer"
                            style={{
                              backgroundColor:
                                appearance.flow === f ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                              borderColor:
                                appearance.flow === f ? 'var(--accent)' : 'var(--border-subtle)',
                              color:
                                appearance.flow === f
                                  ? 'var(--accent-deep)'
                                  : 'var(--ink-secondary)',
                            }}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                    </div>

                    <TypographyControls
                      idPrefix="reader"
                      layout="sidebar"
                      values={appearance}
                      onChange={updateBookAppearance}
                    />

                    {hasAppearanceOverrides && (
                      <button
                        type="button"
                        onClick={resetBookAppearance}
                        className="w-full py-2 px-3 rounded-ui-control text-[11px] font-medium border cursor-pointer hover:opacity-85"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--ink-secondary)',
                        }}
                      >
                        Reset to Global Defaults
                      </button>
                    )}
                  </div>
                )}

                {activeRightDrawer === 'search' && (
                  <div className="space-y-group">
                    <form onSubmit={handleInBookSearch} className="flex gap-1.5">
                      <div className="relative flex-1 min-w-0">
                        <input
                          ref={searchInputRef}
                          type="text"
                          aria-label="Search in book"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="w-full pl-2.5 pr-7 py-1.5 rounded-ui-control text-xs border outline-none"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        />
                        {(searchQuery.length > 0 ||
                          activeSearchQuery.length > 0 ||
                          searchResults.length > 0) && (
                          <ClearSearchButton
                            onClear={handleClearSearch}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2"
                          />
                        )}
                      </div>
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-ui-control text-xs font-medium border cursor-pointer shrink-0"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'var(--accent)',
                          color: 'var(--accent-deep)',
                        }}
                      >
                        Search
                      </button>
                    </form>
                    {searching && (
                      <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        Searching chapters…
                      </p>
                    )}
                    {!searching && activeSearchQuery && searchResults.length === 0 && (
                      <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                        No matches found.
                      </p>
                    )}
                    <div className="space-y-group">
                      {searchSections.map((section) => {
                        const isCollapsed = Boolean(collapsedSearchSections[section.key])
                        return (
                          <div key={section.key} className="space-y-tight">
                            <button
                              type="button"
                              onClick={() => toggleSearchSection(section.key)}
                              aria-expanded={!isCollapsed}
                              className="w-full flex items-center gap-1.5 px-1 py-1 rounded-md text-left hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                              style={{ color: 'var(--ink-secondary)' }}
                            >
                              {isCollapsed ? (
                                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span className="text-[11px] font-semibold truncate">
                                {section.label}
                              </span>
                            </button>
                            {!isCollapsed && (
                              <div className="space-y-tight pl-2">
                                {section.items.map(({ item: r, flatIndex }) => {
                                  const isActiveMatch = flatIndex === activeSearchIndex
                                  return (
                                    <button
                                      key={`${r.cfi}-${flatIndex}`}
                                      ref={(el) => {
                                        searchResultRefs.current[flatIndex] = el
                                      }}
                                      type="button"
                                      onClick={() => jumpToSearchResult(flatIndex)}
                                      className="w-full text-left p-2.5 rounded-ui-control border text-xs leading-relaxed cursor-pointer transition-colors"
                                      style={{
                                        backgroundColor: isActiveMatch
                                          ? 'var(--accent-soft)'
                                          : 'var(--bg-elevated)',
                                        borderColor: isActiveMatch
                                          ? 'var(--accent)'
                                          : 'var(--border-subtle)',
                                      }}
                                    >
                                      <span style={{ color: 'var(--ink-tertiary)' }}>{r.pre}</span>
                                      <mark
                                        className="px-0.5 rounded font-medium"
                                        style={{
                                          backgroundColor: 'var(--pastel-honey-soft)',
                                          color: 'var(--ink-primary)',
                                        }}
                                      >
                                        {r.match}
                                      </mark>
                                      <span style={{ color: 'var(--ink-tertiary)' }}>{r.post}</span>
                                    </button>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                {activeRightDrawer === 'menu' && menuTab === 'names' && (
                  <div className="space-y-group text-xs">
                    <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                      Pin custom furigana readings for character names or ateji in this book (for example: 小鳥遊 → たかなし).
                    </p>
                    {appearance?.furiganaMode === 'hide' && (
                      <p className="text-[11px] leading-relaxed" style={{ color: 'var(--ink-tertiary)' }}>
                        Furigana is currently set to Hide All in Typography.
                      </p>
                    )}
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault()
                        if (!overrideSurface.trim() || !overrideReading.trim()) return
                        await upsertReadingOverride(
                          overrideSurface.trim(),
                          overrideReading.trim()
                        )
                        setOverrideSurface('')
                        setOverrideReading('')
                      }}
                      className="space-y-tight"
                    >
                      <input
                        type="text"
                        value={overrideSurface}
                        onChange={(e) => setOverrideSurface(e.target.value)}
                        placeholder="Kanji surface (for example: 小鳥遊)"
                        className="w-full px-2.5 py-1.5 rounded-ui-control border"
                        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                      />
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={overrideReading}
                          onChange={(e) => setOverrideReading(e.target.value)}
                          placeholder="Reading (for example: たかなし)"
                          className="flex-1 px-2.5 py-1.5 rounded-ui-control border"
                          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                        />
                        <button
                          type="submit"
                          aria-label="Add name reading"
                          className="px-2.5 rounded-ui-control border cursor-pointer"
                          style={{
                            backgroundColor: 'var(--accent-soft)',
                            borderColor: 'var(--accent)',
                            color: 'var(--accent-deep)',
                          }}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </form>

                    <div className="space-y-tight">
                      {readingOverrides.map((o) => (
                        <div
                          key={o.surface}
                          className="flex items-center justify-between px-2.5 py-1.5 rounded-ui-control border"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            borderColor: 'var(--border-subtle)',
                          }}
                        >
                          <span>
                            <strong>{o.surface}</strong> → {o.customReading}
                          </span>
                          <button
                            type="button"
                            onClick={() => deleteReadingOverride(o.surface)}
                            aria-label={`Remove ${o.surface}`}
                            className="p-1 cursor-pointer opacity-60 hover:opacity-100"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </aside>
          )}

          {/* FLOATING BOTTOM SEARCH SQUIRCLE: active search reminder + Prev/Next jump + Clear */}
          {activeSearchQuery.length > 0 && (
            <div
              data-reader-overlay="true"
              className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 max-w-[calc(100%-24px)] select-none"
            >
              <button
                type="button"
                onClick={jumpToPrevSearchMatch}
                disabled={searchResults.length === 0}
                aria-label="Previous search match"
                title="Previous match"
                className="h-8 w-8 rounded-xl border shadow-md flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-85 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div
                className="h-8 rounded-2xl border shadow-md flex items-center pl-2.5 pr-1.5 gap-1.5 min-w-0"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setActiveRightDrawer('search')}
                  title="Open Search"
                  aria-label={`Open Search for ${activeSearchQuery}`}
                  className="flex items-center gap-1.5 min-w-0 cursor-pointer hover:opacity-80"
                >
                  <SearchIcon
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--ink-tertiary)' }}
                  />
                  <span
                    className="text-xs truncate max-w-[180px]"
                    style={{ color: 'var(--ink-primary)' }}
                  >
                    {activeSearchQuery}
                  </span>
                </button>
                <ClearSearchButton onClear={handleClearSearch} />
              </div>

              <button
                type="button"
                onClick={jumpToNextSearchMatch}
                disabled={searchResults.length === 0}
                aria-label="Next search match"
                title="Next match"
                className="h-8 w-8 rounded-xl border shadow-md flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-85 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--ink-secondary)',
                }}
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <foliate-view
            ref={viewRef as React.RefObject<HTMLElement>}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              display: 'block',
            }}
          />
        </div>

        {/* Bottom Page Navigation Bar */}
        <footer
          className="h-11 px-bar-x border-t flex items-center justify-between gap-4 shrink-0 select-none"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => viewRef.current?.prev()}
            className="px-2.5 py-1 rounded-ui-control text-xs flex items-center gap-1 border cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]"
            style={{
              backgroundColor: 'transparent',
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Previous</span>
          </button>

          <div className="flex-1 flex items-center gap-3 max-w-xl">
            <input
              type="range"
              aria-label="Reading progress scrubber"
              min={0}
              max={1000}
              value={Math.round(fraction * 1000)}
              onChange={(e) => {
                const frac = Number(e.target.value) / 1000
                setFraction(frac)
                viewRef.current?.goToFraction(frac)
              }}
              className="flex-1 min-w-0 cursor-pointer"
            />
            <span
              className="text-[11px] tabular-nums shrink-0 min-w-[3.5ch] text-right"
              style={{ color: 'var(--ink-tertiary)' }}
            >
              {Math.round(fraction * 100)}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => viewRef.current?.next()}
            className="px-2.5 py-1 rounded-ui-control text-xs flex items-center gap-1 border cursor-pointer transition-colors hover:bg-[var(--bg-subtle)]"
            style={{
              backgroundColor: 'transparent',
              borderColor: 'var(--border-subtle)',
              color: 'var(--ink-secondary)',
            }}
          >
            <span>Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </footer>
      </section>

      <ImageLightbox image={inspectedImage} onClose={closeInspectedImage} />
    </div>
  )
}
