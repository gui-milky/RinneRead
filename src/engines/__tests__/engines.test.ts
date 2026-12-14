import { describe, expect, it } from 'vitest'
import {
  buildReaderStylesheet,
  normalizeChapterDocument,
  normalizeVerticalPunctuation,
} from '@/engines/jpLtrNormalizer'
import {
  applyAutoFurigana,
  applyGlobalVocabHighlights,
  extractChapterTextIndex,
  extractSurroundingSentence,
  findMarkedVocabForToken,
  findMarkedVocabHitAtPoint,
  findTokenAtOffset,
  isPointInPopoverBridge,
  isPointInRect,
  offsetsToRanges,
  resolveMarkedVocabSpans,
  setHoveredVocabHighlight,
} from '@/engines/highlightLayer'
import {
  exportBundleToJson,
  exportNotesToAnkiTsv,
  exportNotesToCsv,
  exportNotesToMarkdown,
} from '@/engines/exportNotes'
import type { GlobalVocab, JpToken, Note, ReadingOverride } from '@/types/models'

describe('JP Vertical-to-Horizontal LTR Normalizer', () => {
  it('converts vertical Unicode presentation forms 1:1 without changing string length', () => {
    const input = '︵遠い季節の約束︶︱静かに響いた︙'
    const out = normalizeVerticalPunctuation(input)
    expect(out).toBe('（遠い季節の約束）—静かに響いた…')
    expect(out.length).toBe(input.length)
  })

  it('normalizes chapter DOM inline writing-mode and vertical punctuation', () => {
    const doc = document.implementation.createHTMLDocument('ch1')
    doc.body.innerHTML =
      '<div style="writing-mode: vertical-rl"><p>そこには︵約束︶と書かれていた。</p></div>'
    normalizeChapterDocument(doc, true)
    expect(doc.documentElement.getAttribute('dir')).toBe('ltr')
    expect(doc.body.querySelector('p')?.textContent).toBe('そこには（約束）と書かれていた。')
    const div = doc.body.querySelector('div') as HTMLElement
    expect(div.style.writingMode).toBe('horizontal-tb')
  })

  it('generates horizontal-tb and ruby visibility CSS cleanly', () => {
    const css = buildReaderStylesheet({
      theme: 'sepia',
      forceLtr: true,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'hide_known',
      paragraphSpacingEm: 0.9,
    })
    expect(css).toContain('writing-mode: horizontal-tb !important')
    expect(css).toContain('text-combine-upright: none !important')
    expect(css).toContain('ruby.rinneread-known rt')
    expect(css).toContain('::highlight(rinneread-vocab-hover)')
    expect(css).toContain('rgba(181, 101, 114, 0.22)')
    expect(css).toContain('text-underline-position: under')
    expect(css).toContain('ruby.rinneread-vocab-learning')
    expect(css).toContain('ruby rt {')

    const darkCss = buildReaderStylesheet({
      theme: 'dark',
      forceLtr: false,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'show',
      paragraphSpacingEm: 0.9,
    })
    expect(darkCss).toContain('::highlight(rinneread-vocab-hover)')
    expect(darkCss).toContain('rgba(234, 184, 192, 0.28)')
    expect(darkCss).toContain('text-underline-position: left')

    const forcedVerticalCss = buildReaderStylesheet({
      theme: 'sepia',
      forceLtr: false,
      forceVertical: true,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'show',
      paragraphSpacingEm: 0.9,
    })
    expect(forcedVerticalCss).toContain('writing-mode: vertical-rl !important')
  })
})

describe('Highlight Layer, Sentence Capture & Auto-Furigana', () => {
  it('skips <rt> furigana when extracting chapter plain text and surrounding sentence', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML =
      '<p>古い<ruby>木造<rt>もくぞう</rt></ruby>の古書店の窓を開けると、優しい春の風が吹いた。次の文もある。</p>'

    const idx = extractChapterTextIndex(doc)
    expect(idx.plainText).toBe('古い木造の古書店の窓を開けると、優しい春の風が吹いた。次の文もある。')
    expect(idx.plainText).not.toContain('もくぞう')

    // Select "春の風"
    const lastText = idx.segments[idx.segments.length - 1].node
    const localStart = lastText.nodeValue!.indexOf('春の風')
    const range = doc.createRange()
    range.setStart(lastText, localStart)
    range.setEnd(lastText, localStart + 3)

    const sentence = extractSurroundingSentence(range)
    expect(sentence).toBe('古い木造の古書店の窓を開けると、優しい春の風が吹いた。')
  })

  it('finds token via binary search and injects auto-furigana without overwriting existing <ruby>', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML = '<p><ruby>木造<rt>もくぞう</rt></ruby>の古書店で珈琲を飲む。</p>'

    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '木造', lemma: '木造', reading: 'もくぞう', pos: 'n', hasKanji: true },
      { start: 3, end: 6, surface: '古書店', lemma: '古書店', reading: 'こしょてん', pos: 'n', hasKanji: true },
      { start: 7, end: 9, surface: '珈琲', lemma: '珈琲', reading: 'こーひー', pos: 'n', hasKanji: true },
    ]
    expect(findTokenAtOffset(tokens, 4)?.surface).toBe('古書店')

    const vocabMap = new Map<string, GlobalVocab>([
      [
        '珈琲',
        {
          id: 'v1',
          lemma: '珈琲',
          reading: 'こーひー',
          status: 'known',
          customNote: '',
          glossSummary: 'coffee',
          encounterCount: 3,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    ])

    applyAutoFurigana(doc, tokens, true, vocabMap, 'hide_known')
    // Author <ruby> untouched (no data-rinneread-auto)
    const allRubies = doc.body.querySelectorAll('ruby')
    expect(allRubies.length).toBe(3)
    expect(allRubies[0].getAttribute('data-rinneread-auto')).toBeNull()
    expect(allRubies[1].getAttribute('data-rinneread-auto')).toBe('1')
    expect(allRubies[1].querySelector('rt')?.textContent).toBe('こしょてん')
    // Known word receives rinneread-known class for smart hide
    expect(allRubies[2].classList.contains('rinneread-known')).toBe(true)
  })

  it('applies pinned Name Readings independently when Dynamic Auto-Furigana is OFF', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML =
      '<p><ruby>小鳥遊<rt>たかなし</rt></ruby>は笑った。次の日も小鳥遊はアリスと会った。</p>'

    const overrides: ReadingOverride[] = [
      { bookHash: 'b1', surface: '小鳥遊', customReading: 'たかなし', updatedAt: 1 },
      { bookHash: 'b1', surface: 'アリス', customReading: 'ありす', updatedAt: 2 },
    ]

    // Dynamic Auto-Furigana disabled and no tokens needed
    applyAutoFurigana(doc, [], false, new Map(), 'show', overrides)

    const rubies = Array.from(doc.body.querySelectorAll('ruby'))
    expect(rubies.length).toBe(3)
    // Author <ruby> preserved without auto/override attributes
    expect(rubies[0].getAttribute('data-rinneread-auto')).toBeNull()
    expect(rubies[0].getAttribute('data-rinneread-override')).toBeNull()
    // Bare Kanji name injected
    expect(rubies[1].getAttribute('data-rinneread-auto')).toBe('1')
    expect(rubies[1].getAttribute('data-rinneread-override')).toBe('1')
    expect(rubies[1].firstChild?.textContent).toBe('小鳥遊')
    expect(rubies[1].querySelector('rt')?.textContent).toBe('たかなし')
    // Non-kanji katakana override also injected
    expect(rubies[2].getAttribute('data-rinneread-override')).toBe('1')
    expect(rubies[2].firstChild?.textContent).toBe('アリス')
    expect(rubies[2].querySelector('rt')?.textContent).toBe('ありす')

    // Removing overrides unwraps cleanly back to original bare text
    applyAutoFurigana(doc, [], false, new Map(), 'show', [])
    expect(doc.body.querySelectorAll('ruby').length).toBe(1)
    expect(extractChapterTextIndex(doc).plainText).toBe(
      '小鳥遊は笑った。次の日も小鳥遊はアリスと会った。'
    )
  })

  it('uses longest-match for Name Readings, never hides them under Hide Known, and takes precedence over Auto-Furigana', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML = '<p>桜花さんと桜が珈琲を飲んだ。</p>'

    const vocabMap = new Map<string, GlobalVocab>([
      [
        '桜',
        {
          id: 'v-sakura',
          lemma: '桜',
          reading: 'さくら',
          status: 'known',
          customNote: '',
          glossSummary: 'cherry blossom',
          encounterCount: 5,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
      [
        '珈琲',
        {
          id: 'v-coffee',
          lemma: '珈琲',
          reading: 'こーひー',
          status: 'known',
          customNote: '',
          glossSummary: 'coffee',
          encounterCount: 2,
          createdAt: 0,
          updatedAt: 0,
        },
      ],
    ])

    const overrides: ReadingOverride[] = [
      { bookHash: 'b1', surface: '桜', customReading: 'おうか', updatedAt: 1 },
      { bookHash: 'b1', surface: '桜花', customReading: 'さくらばな', updatedAt: 2 },
    ]

    // Vibrato tokens intentionally disagree with overrides and split across boundaries
    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '桜花', lemma: '桜花', reading: 'おうか', pos: 'n', hasKanji: true },
      { start: 5, end: 6, surface: '桜', lemma: '桜', reading: 'さくら', pos: 'n', hasKanji: true },
      { start: 7, end: 9, surface: '珈琲', lemma: '珈琲', reading: 'こーひー', pos: 'n', hasKanji: true },
      { start: 10, end: 11, surface: '飲', lemma: '飲む', reading: 'の', pos: 'v', hasKanji: true },
    ]

    applyAutoFurigana(doc, tokens, true, vocabMap, 'hide_known', overrides)

    const rubies = Array.from(doc.body.querySelectorAll('ruby[data-rinneread-auto="1"]'))
    expect(rubies.length).toBe(4)

    // Longest-match override wins over shorter override and Vibrato reading
    expect(rubies[0].firstChild?.textContent).toBe('桜花')
    expect(rubies[0].querySelector('rt')?.textContent).toBe('さくらばな')
    expect(rubies[0].classList.contains('rinneread-known')).toBe(false)

    // Known kanji 桜 still stays visible (NOT marked rinneread-known) when pinned as Name Reading
    expect(rubies[1].firstChild?.textContent).toBe('桜')
    expect(rubies[1].querySelector('rt')?.textContent).toBe('おうか')
    expect(rubies[1].getAttribute('data-rinneread-override')).toBe('1')
    expect(rubies[1].classList.contains('rinneread-known')).toBe(false)

    // Non-overridden Known word 珈琲 still receives rinneread-known under Hide Known
    expect(rubies[2].firstChild?.textContent).toBe('珈琲')
    expect(rubies[2].getAttribute('data-rinneread-override')).toBeNull()
    expect(rubies[2].classList.contains('rinneread-known')).toBe(true)

    // Remaining bare Kanji still receives Dynamic Auto-Furigana
    expect(rubies[3].firstChild?.textContent).toBe('飲')
    expect(rubies[3].querySelector('rt')?.textContent).toBe('の')
  })
})

describe('Marked Vocabulary Hover Hit-Testing', () => {
  const makeVocab = (lemma: string, status: GlobalVocab['status'], customNote = ''): GlobalVocab => ({
    id: `v-${lemma}`,
    lemma,
    reading: lemma,
    status,
    customNote,
    glossSummary: 'gloss',
    encounterCount: 1,
    createdAt: 0,
    updatedAt: 0,
  })

  it('filters marked vocabulary consistently for new, learning, annotated, known, and ignored words', () => {
    const vocabMap = new Map<string, GlobalVocab>([
      ['古書店', makeVocab('古書店', 'new')],
      ['飲む', makeVocab('飲む', 'learning')],
      ['春', makeVocab('春', 'known', 'annotated known')],
      ['風', makeVocab('風', 'ignored')],
      ['木漏れ日', makeVocab('木漏れ日', 'learning', 'sunlight')],
    ])

    const tok = (surface: string, lemma: string): JpToken => ({
      start: 0,
      end: surface.length,
      surface,
      lemma,
      reading: '',
      pos: 'n',
      hasKanji: true,
    })

    expect(findMarkedVocabForToken(tok('古書店', '古書店'), vocabMap)?.status).toBe('new')
    expect(findMarkedVocabForToken(tok('飲ん', '飲む'), vocabMap)?.lemma).toBe('飲む')
    expect(findMarkedVocabForToken(tok('木漏れ日', '木漏れ日'), vocabMap)?.customNote).toBe('sunlight')
    expect(findMarkedVocabForToken(tok('春', '春'), vocabMap)).toBeNull()
    expect(findMarkedVocabForToken(tok('風', '風'), vocabMap)).toBeNull()
    expect(findMarkedVocabForToken(tok('窓', '窓'), vocabMap)).toBeNull()
  })

  it('checks rect containment with edge padding and rejects zero-area rects', () => {
    const rect = { left: 100, right: 140, top: 50, bottom: 72, width: 40, height: 22 }
    expect(isPointInRect(120, 60, rect)).toBe(true)
    expect(isPointInRect(98, 50, rect, 2)).toBe(true)
    expect(isPointInRect(97, 50, rect, 2)).toBe(false)
    expect(isPointInRect(10, 10, { left: 10, right: 10, top: 10, bottom: 10, width: 0, height: 0 })).toBe(
      false
    )
  })

  it('matches marked tokens inside client rects including trailing boundary and wrapped fragments', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML = '<p>古い古書店で珈琲を飲む。</p>'
    const idx = extractChapterTextIndex(doc)
    const textNode = idx.segments[0].node

    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '古い', lemma: '古い', reading: 'ふるい', pos: 'adj', hasKanji: true },
      { start: 2, end: 5, surface: '古書店', lemma: '古書店', reading: 'こしょてん', pos: 'n', hasKanji: true },
      { start: 6, end: 8, surface: '珈琲', lemma: '珈琲', reading: 'こーひー', pos: 'n', hasKanji: true },
      { start: 9, end: 11, surface: '飲む', lemma: '飲む', reading: 'のむ', pos: 'v', hasKanji: true },
    ]

    const vocabMap = new Map<string, GlobalVocab>([
      ['古書店', makeVocab('古書店', 'learning')],
      ['珈琲', makeVocab('珈琲', 'known')],
    ])
    const markedSpans = resolveMarkedVocabSpans(idx.plainText, tokens, vocabMap)

    const rectLine1 = new DOMRect(120, 40, 24, 20)
    const rectLine2 = new DOMRect(20, 70, 32, 20)
    const knownRect = new DOMRect(200, 40, 40, 20)

    const origCreateRange = doc.createRange.bind(doc)
    doc.createRange = () => {
      const r = origCreateRange()
      r.getClientRects = () => {
        if (r.startOffset === 2 && r.endOffset === 5) {
          return [rectLine1, rectLine2] as unknown as DOMRectList
        }
        if (r.startOffset === 6 && r.endOffset === 8) {
          return [knownRect] as unknown as DOMRectList
        }
        return [] as unknown as DOMRectList
      }
      return r
    }

    // Direct hit inside first rect
    const hit1 = findMarkedVocabHitAtPoint({
      doc,
      segments: idx.segments,
      markedSpans,
      caretNode: textNode,
      caretOffset: 3,
      clientX: 130,
      clientY: 50,
    })
    expect(hit1?.vocab.lemma).toBe('古書店')
    expect(hit1?.rect).toBe(rectLine1)

    // Trailing-edge caret offset === tok.end (offset 5) still resolves to 古書店, and returns the wrapped rect under cursor
    const hitWrapped = findMarkedVocabHitAtPoint({
      doc,
      segments: idx.segments,
      markedSpans,
      caretNode: textNode,
      caretOffset: 5,
      clientX: 35,
      clientY: 80,
    })
    expect(hitWrapped?.vocab.lemma).toBe('古書店')
    expect(hitWrapped?.rect).toBe(rectLine2)

    // Blank margin snap protection: caret snapped to 古書店, but cursor is far away in the margin
    const marginMiss = findMarkedVocabHitAtPoint({
      doc,
      segments: idx.segments,
      markedSpans,
      caretNode: textNode,
      caretOffset: 3,
      clientX: 10,
      clientY: 50,
    })
    expect(marginMiss).toBeNull()

    // Known word does not trigger plain hover
    const knownMiss = findMarkedVocabHitAtPoint({
      doc,
      segments: idx.segments,
      markedSpans,
      caretNode: textNode,
      caretOffset: 7,
      clientX: 215,
      clientY: 50,
    })
    expect(knownMiss).toBeNull()
  })

  it('extracts clean base text from pretty-printed <ruby> and resolves untokenized/split furigana spans', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML =
      '<p>古い <ruby>\n  <rb>木</rb><rt>もく</rt>\n  <rb>造</rb><rt>ぞう</rt>\n</ruby>の古書店で青春の珈琲を飲んで。</p>'

    const idx = extractChapterTextIndex(doc)
    expect(idx.plainText).toBe('古い 木造の古書店で青春の珈琲を飲んで。')

    // Simulate Vibrato splitting 古書店 and omitting rare 木造, while keeping 青春 and conjugated 飲んで
    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '古い', lemma: '古い', reading: 'ふるい', pos: 'adj', hasKanji: true },
      { start: 6, end: 8, surface: '古書', lemma: '古書', reading: 'こしょ', pos: 'n', hasKanji: true },
      { start: 8, end: 9, surface: '店', lemma: '店', reading: 'みせ', pos: 'n', hasKanji: true },
      { start: 10, end: 12, surface: '青春', lemma: '青春', reading: 'せいしゅん', pos: 'n', hasKanji: true },
      { start: 16, end: 18, surface: '飲ん', lemma: '飲む', reading: 'のん', pos: 'v', hasKanji: true },
    ]

    const vocabMap = new Map<string, GlobalVocab>([
      ['木造', makeVocab('木造', 'new')],
      ['古書店', makeVocab('古書店', 'learning')],
      ['春', makeVocab('春', 'learning')],
      ['飲む', makeVocab('飲む', 'learning', 'to drink')],
    ])

    const spans = resolveMarkedVocabSpans(idx.plainText, tokens, vocabMap)
    expect(spans.map((s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`)).toEqual([
      '木造:木造@3-5',
      '古書店:古書店@6-9',
      '飲ん:飲む@16-18',
    ])
    // 春 inside longer token 青春 must not be falsely matched
    expect(spans.some((s) => s.vocab.lemma === '春')).toBe(false)

    // Per-kanji ruby produces two strict intra-node ranges on base text only (no <rt>)
    const rubyRanges = offsetsToRanges(doc, idx.segments, 3, 5)
    expect(rubyRanges).toHaveLength(2)
    expect(rubyRanges.map((r) => r.range.toString())).toEqual(['木', '造'])
  })

  it('paints <ruby> words with status classes and bare/okurigana text with CSS.highlights without double-painting', () => {
    const doc = document.implementation.createHTMLDocument('ch')
    doc.body.innerHTML =
      '<p><ruby>木造<rt>もくぞう</rt></ruby>と<ruby data-rinneread-auto="1">珈琲<rt>こーひー</rt></ruby>と<ruby>優<rt>やさ</rt></ruby>しい。</p>'

    const idx = extractChapterTextIndex(doc)
    expect(idx.plainText).toBe('木造と珈琲と優しい。')

    const vocabMap = new Map<string, GlobalVocab>([
      ['木造', makeVocab('木造', 'new')],
      ['珈琲', makeVocab('珈琲', 'learning', 'coffee')],
      ['優しい', makeVocab('優しい', 'learning')],
    ])
    const spans = resolveMarkedVocabSpans(idx.plainText, [], vocabMap)

    const fakeHighlights = new Map<string, { ranges: AbstractRange[]; priority?: number }>()
    class FakeHighlight {
      ranges: AbstractRange[]
      priority?: number
      constructor(...ranges: AbstractRange[]) {
        this.ranges = ranges
      }
    }
    const win = doc.defaultView as unknown as {
      CSS?: { highlights?: unknown }
      Highlight?: unknown
    }
    Object.defineProperty(doc, 'defaultView', {
      value: {
        ...win,
        CSS: { highlights: fakeHighlights },
        Highlight: FakeHighlight,
      },
      configurable: true,
    })

    applyGlobalVocabHighlights(doc, idx.segments, spans, vocabMap, 'show')

    const rubies = doc.body.querySelectorAll('ruby')
    expect(rubies[0].classList.contains('rinneread-vocab-new')).toBe(true)
    expect(rubies[1].classList.contains('rinneread-vocab-annotated')).toBe(true)
    // Stem <ruby>優</ruby> is fully covered by 優しい, while okurigana しい goes to CSS.highlights
    expect(rubies[2].classList.contains('rinneread-vocab-learning')).toBe(true)

    const learningHl = fakeHighlights.get('rinneread-vocab-learning')
    expect(learningHl?.ranges).toHaveLength(1)
    expect((learningHl?.ranges[0] as Range).toString()).toBe('しい')
    expect(fakeHighlights.has('rinneread-vocab-new')).toBe(false)
    expect(fakeHighlights.has('rinneread-vocab-annotated')).toBe(false)

    // Hover highlight applies to <ruby> via class and bare text via CSS.highlights
    setHoveredVocabHighlight(doc, {
      ranges: learningHl?.ranges as Range[],
      rubies: [rubies[2]],
    })
    expect(rubies[2].classList.contains('rinneread-vocab-hover')).toBe(true)
    expect(fakeHighlights.get('rinneread-vocab-hover')?.ranges).toHaveLength(1)

    // Marking words known clears classes cleanly
    const updatedMap = new Map<string, GlobalVocab>([
      ['木造', makeVocab('木造', 'known')],
      ['珈琲', makeVocab('珈琲', 'known')],
      ['優しい', makeVocab('優しい', 'known')],
    ])
    const updatedSpans = resolveMarkedVocabSpans(idx.plainText, [], updatedMap)
    applyGlobalVocabHighlights(doc, idx.segments, updatedSpans, updatedMap, 'hide_known')
    expect(rubies[0].classList.contains('rinneread-vocab-new')).toBe(false)
    expect(rubies[0].classList.contains('rinneread-known')).toBe(true)
    expect(rubies[2].classList.contains('rinneread-vocab-hover')).toBe(false)
    expect(fakeHighlights.has('rinneread-vocab-learning')).toBe(false)
  })

  it('detects the transit bridge corridor between a hovered word and DictionaryPopover in horizontal and vertical modes', () => {
    const hAnchor = { top: 200, left: 300, bottom: 224, right: 360 }
    const belowPopover = { top: 234, left: 300, bottom: 520, right: 656 }
    expect(isPointInPopoverBridge(330, 229, hAnchor, belowPopover)).toBe(true)
    expect(isPointInPopoverBridge(420, 229, hAnchor, belowPopover)).toBe(false)
    expect(isPointInPopoverBridge(330, 190, hAnchor, belowPopover)).toBe(false)

    const abovePopover = { top: 40, left: 300, bottom: 190, right: 656 }
    expect(isPointInPopoverBridge(330, 195, hAnchor, abovePopover)).toBe(true)
    expect(isPointInPopoverBridge(330, 235, hAnchor, abovePopover)).toBe(false)

    const vAnchor = { top: 180, left: 600, bottom: 260, right: 626 }
    const leftPopover = { top: 180, left: 234, bottom: 480, right: 590 }
    expect(isPointInPopoverBridge(595, 220, vAnchor, leftPopover)).toBe(true)
    expect(isPointInPopoverBridge(595, 310, vAnchor, leftPopover)).toBe(false)
    expect(isPointInPopoverBridge(640, 220, vAnchor, leftPopover)).toBe(false)

    const rightPopover = { top: 180, left: 636, bottom: 480, right: 992 }
    expect(isPointInPopoverBridge(631, 220, vAnchor, rightPopover)).toBe(true)
    expect(isPointInPopoverBridge(590, 220, vAnchor, rightPopover)).toBe(false)
  })
})

describe('Notes Exporters', () => {
  const sampleNote: Note = {
    id: 'n1',
    bookHash: 'h1',
    bookTitle: '春の古書店',
    cfiRange: 'epubcfi(/6/4!/4/2)',
    chapterTitle: '第一章',
    highlightText: '木漏れ日',
    quotedLine: '窓からの木漏れ日が柔らかく落ちている。',
    noteBody: 'Sunlight through leaves, "poetic"',
    color: 'matcha',
    tags: ['nature', 'literary'],
    createdAt: 1733400000000,
    updatedAt: 1733400000000,
  }

  it('exports Markdown with Title heading and grey-line blockquote', () => {
    const md = exportNotesToMarkdown([sampleNote])
    expect(md).toContain('### 木漏れ日')
    expect(md).toContain('> 窓からの木漏れ日が柔らかく落ちている。')
    expect(md).toContain('#nature #literary')
  })

  it('exports RFC-4180 escaped CSV with UTF-8 BOM', () => {
    const csv = exportNotesToCsv([sampleNote])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('"Sunlight through leaves, ""poetic"""')
  })

  it('exports Anki TSV and lossless JSON bundle', () => {
    const tsv = exportNotesToAnkiTsv([sampleNote])
    expect(tsv).toContain('木漏れ日\t')
    const json = JSON.parse(exportBundleToJson([sampleNote], []))
    expect(json.notes).toHaveLength(1)
    expect(json.notes[0].highlightText).toBe('木漏れ日')
  })
})
