import { describe, expect, it } from 'vitest'
import {
  buildReaderStylesheet,
  normalizeChapterDocument,
  normalizeHangingIndents,
  normalizeVerticalPunctuation,
} from '@/engines/jpLtrNormalizer'
import {
  VOCAB_OVERLAY_KEYS,
  VOCAB_UNDERLINE_OFFSET_PX,
  VOCAB_UNDERLINE_STROKE_PX,
  applyAutoFurigana,
  applyGlobalVocabHighlights,
  buildVocabIndex,
  drawVocabUnderlines,
  extractChapterTextIndex,
  extractSurroundingSentence,
  findMarkedVocabForToken,
  findMarkedVocabHitAtPoint,
  findTokenAtOffset,
  isPointInPopoverBridge,
  isPointInRect,
  offsetsToRanges,
  resolveMarkedVocabSpans,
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
    expect(css).toContain('margin-block-end: 0.9em !important')
    expect(css).toContain('ruby.rinneread-known rt')
    expect(css).toContain('ruby rt {')
    expect(css).not.toContain('::highlight(rinneread-vocab-')
    expect(css).not.toContain('rinneread-vocab-hover')
    expect(css).not.toContain('wavy')

    const darkCss = buildReaderStylesheet({
      theme: 'dark',
      forceLtr: false,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'show',
      paragraphSpacingEm: 0.9,
    })
    expect(darkCss).not.toContain('::highlight(rinneread-vocab-')
    expect(darkCss).not.toContain('rinneread-vocab-hover')
    expect(darkCss).not.toContain('wavy')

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
    expect(forcedVerticalCss).toContain('margin-block-end: 0.9em !important')
  })

  it('adds matching em-based left clearance for negative text-indent speaker names and is idempotent', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const doc = iframe.contentDocument!
      doc.body.style.fontSize = '20px'
      doc.body.innerHTML = `
        <p id="speaker" style="margin-left: 0; text-indent: -3em;"><b><ruby>片淵<rt>かたぶち</rt></ruby></b>　はい。</p>
        <p id="pad-top" style="padding-top: 3em; text-indent: -3em;"><b>栗原</b>　え？</p>
        <p id="normal" style="text-indent: 1em;">――片淵さんは指さした。</p>
        <p id="offscreen" style="text-indent: -9999px;">hidden</p>
      `

      normalizeHangingIndents(doc, true)

      const speaker = doc.getElementById('speaker') as HTMLElement
      expect(speaker.style.getPropertyValue('padding-left')).toBe('3em')
      expect(speaker.style.getPropertyPriority('padding-left')).toBe('important')
      expect(speaker.getAttribute('data-rinneread-hanging-indent')).toBe('1')

      const padTop = doc.getElementById('pad-top') as HTMLElement
      expect(padTop.style.getPropertyValue('padding-left')).toBe('3em')
      expect(padTop.style.getPropertyValue('padding-top')).toBe('0px')
      expect(padTop.getAttribute('data-rinneread-cleared-pt')).toBe('1')

      const normal = doc.getElementById('normal') as HTMLElement
      expect(normal.style.getPropertyValue('padding-left')).toBe('')

      const offscreen = doc.getElementById('offscreen') as HTMLElement
      expect(offscreen.style.getPropertyValue('padding-left')).toBe('')

      // Calling a second time must not compound padding-left
      normalizeHangingIndents(doc, true)
      expect(speaker.style.getPropertyValue('padding-left')).toBe('3em')
      expect(padTop.style.getPropertyValue('padding-left')).toBe('3em')

      // Disabling forceLtr restores original inline styles cleanly
      normalizeHangingIndents(doc, false)
      expect(speaker.style.getPropertyValue('padding-left')).toBe('')
      expect(padTop.style.getPropertyValue('padding-top')).toBe('3em')
      expect(speaker.getAttribute('data-rinneread-hanging-indent')).toBeNull()
    } finally {
      iframe.remove()
    }
  })

  it('avoids double-indenting cleared wrappers, respects bordered blockquotes, and clears wrapper top space', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const doc = iframe.contentDocument!
      doc.body.style.fontSize = '20px'
      doc.body.innerHTML = `
        <div id="already-cleared" style="padding-left: 3em;">
          <p id="child-ok" style="text-indent: -3em;"><b>筆者</b>　なるほど。</p>
        </div>
        <blockquote id="bq" style="margin-left: 1em; border-left: 2px solid #999; padding-left: 1em;">
          <p id="bq-child" style="text-indent: -3em;"><b>片淵</b>　引用。</p>
        </blockquote>
        <div id="vertical-wrap" style="margin-top: 3em;">
          <p id="wrap-p1" style="text-indent: -3em;"><b>筆者</b>　質問。</p>
          <p id="wrap-p2" style="text-indent: -3em;"><b>片淵</b>　回答。</p>
        </div>
        <ul>
          <li id="list-item" style="margin-top: 2em; text-indent: -2em;">項目</li>
        </ul>
      `

      normalizeHangingIndents(doc, true)

      // Parent already provides 3em left padding -> child needs no extra padding-left
      expect((doc.getElementById('child-ok') as HTMLElement).style.getPropertyValue('padding-left')).toBe('')

      // Bordered blockquote stops clearance at border (1em inside border -> needs 2em more on child)
      expect((doc.getElementById('bq-child') as HTMLElement).style.getPropertyValue('padding-left')).toBe('2em')

      // Dedicated vertical-rl dialogue wrapper has its remnant margin-top cleared
      expect((doc.getElementById('vertical-wrap') as HTMLElement).style.getPropertyValue('margin-top')).toBe('0px')
      expect((doc.getElementById('wrap-p1') as HTMLElement).style.getPropertyValue('padding-left')).toBe('3em')

      // Non-<p> hanging block clears its own remnant margin-top
      const li = doc.getElementById('list-item') as HTMLElement
      expect(li.style.getPropertyValue('padding-left')).toBe('2em')
      expect(li.style.getPropertyValue('margin-top')).toBe('0px')
    } finally {
      iframe.remove()
    }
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
          surfaceForms: [],
          contextSentence: '',
          contextSurface: '',
          bookHash: null,
          bookTitle: null,
          chapterTitle: null,
          cfiRange: null,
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
          surfaceForms: [],
          contextSentence: '',
          contextSurface: '',
          bookHash: null,
          bookTitle: null,
          chapterTitle: null,
          cfiRange: null,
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
          surfaceForms: [],
          contextSentence: '',
          contextSurface: '',
          bookHash: null,
          bookTitle: null,
          chapterTitle: null,
          cfiRange: null,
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
  const makeVocab = (
    lemma: string,
    status: GlobalVocab['status'],
    customNote = '',
    overrides: Partial<GlobalVocab> = {}
  ): GlobalVocab => ({
    id: `v-${lemma}-${overrides.reading ?? lemma}`,
    lemma,
    reading: lemma,
    status,
    customNote,
    glossSummary: 'gloss',
    surfaceForms: [],
    contextSentence: '',
    contextSurface: '',
    bookHash: null,
    bookTitle: null,
    chapterTitle: null,
    cfiRange: null,
    encounterCount: 1,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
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

  it('draws solid offset SVG underlines in horizontal and vertical-rl modes via Overlayer and clears them when marked known', () => {
    // Direct geometry check for Horizontal vs Vertical RTL
    const hGroup = drawVocabUnderlines([new DOMRect(100, 40, 60, 20)], {
      color: '#B85A6A',
      writingMode: 'horizontal-tb',
    })
    expect(hGroup.getAttribute('fill')).toBe('#B85A6A')
    const hRect = hGroup.querySelector('rect')!
    expect(Number(hRect.getAttribute('x'))).toBe(100)
    expect(Number(hRect.getAttribute('y'))).toBe(60 + VOCAB_UNDERLINE_OFFSET_PX)
    expect(Number(hRect.getAttribute('width'))).toBe(60)
    expect(Number(hRect.getAttribute('height'))).toBe(VOCAB_UNDERLINE_STROKE_PX)

    const vGroup = drawVocabUnderlines([new DOMRect(200, 30, 20, 80)], {
      color: '#A9781A',
      writingMode: 'vertical-rl',
    })
    expect(vGroup.getAttribute('fill')).toBe('#A9781A')
    const vRect = vGroup.querySelector('rect')!
    expect(Number(vRect.getAttribute('x'))).toBe(
      200 - VOCAB_UNDERLINE_OFFSET_PX - VOCAB_UNDERLINE_STROKE_PX
    )
    expect(Number(vRect.getAttribute('y'))).toBe(30)
    expect(Number(vRect.getAttribute('width'))).toBe(VOCAB_UNDERLINE_STROKE_PX)
    expect(Number(vRect.getAttribute('height'))).toBe(80)

    // Full Overlayer integration with <ruby> + okurigana (base text only, never <rt>)
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const doc = iframe.contentDocument!
      doc.body.innerHTML =
        '<p style="writing-mode: vertical-rl"><ruby>木造<rt>もくぞう</rt></ruby>と<ruby data-rinneread-auto="1">珈琲<rt>こーひー</rt></ruby>と<ruby>優<rt>やさ</rt></ruby>しい。</p>'

      const idx = extractChapterTextIndex(doc)
      expect(idx.plainText).toBe('木造と珈琲と優しい。')

      const origCreateRange = doc.createRange.bind(doc)
      doc.createRange = () => {
        const r = origCreateRange()
        r.getClientRects = () => [new DOMRect(240, 50, 20, 40)] as unknown as DOMRectList
        return r
      }

      const vocabMap = new Map<string, GlobalVocab>([
        ['木造', makeVocab('木造', 'new')],
        ['珈琲', makeVocab('珈琲', 'learning', 'coffee')],
        ['優しい', makeVocab('優しい', 'learning')],
      ])
      const spans = resolveMarkedVocabSpans(idx.plainText, [], vocabMap)

      const entries = new Map<string, SVGElement>()
      const mockOverlayer = {
        add: (
          key: string,
          range: { getClientRects(): DOMRectList | DOMRect[] },
          draw: (rects: DOMRectList | DOMRect[]) => SVGElement
        ) => {
          entries.set(key, draw(range.getClientRects()))
        },
        remove: (key: string) => {
          entries.delete(key)
        },
        redraw: () => {},
      }

      applyGlobalVocabHighlights(doc, idx.segments, spans, vocabMap, 'show', mockOverlayer)

      expect(entries.has(VOCAB_OVERLAY_KEYS.new)).toBe(true)
      expect(entries.has(VOCAB_OVERLAY_KEYS.annotated)).toBe(true)
      expect(entries.has(VOCAB_OVERLAY_KEYS.learning)).toBe(true)
      // 優しい spans two base text segments (優 + しい) -> 2 SVG underline rects
      expect(entries.get(VOCAB_OVERLAY_KEYS.learning)!.querySelectorAll('rect')).toHaveLength(2)
      // Vertical-rl places underlines to the left of the text column
      const firstLearningRect = entries.get(VOCAB_OVERLAY_KEYS.learning)!.querySelector('rect')!
      expect(Number(firstLearningRect.getAttribute('x'))).toBe(
        240 - VOCAB_UNDERLINE_OFFSET_PX - VOCAB_UNDERLINE_STROKE_PX
      )

      // Marking words known removes their Overlayer keys and marks <ruby> as known
      const updatedMap = new Map<string, GlobalVocab>([
        ['木造', makeVocab('木造', 'known')],
        ['珈琲', makeVocab('珈琲', 'known')],
        ['優しい', makeVocab('優しい', 'known')],
      ])
      const updatedSpans = resolveMarkedVocabSpans(idx.plainText, [], updatedMap)
      applyGlobalVocabHighlights(doc, idx.segments, updatedSpans, updatedMap, 'hide_known', mockOverlayer)
      const rubies = doc.body.querySelectorAll('ruby')
      expect(rubies[0].classList.contains('rinneread-known')).toBe(true)
      expect(entries.size).toBe(0)
    } finally {
      iframe.remove()
    }
  })

  it('updates known furigana classes in place for inflected auto-ruby and preserves pinned Name Readings without DOM mutation', () => {
    const doc = document.implementation.createHTMLDocument('inplace-ruby')
    doc.body.innerHTML = '<p>桜の下で珈琲を飲んだ</p>'

    const tokens: JpToken[] = [
      { surface: '桜', lemma: '桜', reading: 'さくら', pos: 'n', start: 0, end: 1, hasKanji: true },
      { surface: '珈琲', lemma: '珈琲', reading: 'コーヒー', pos: 'n', start: 4, end: 6, hasKanji: true },
      { surface: '飲ん', lemma: '飲む', reading: 'のん', pos: 'v', start: 7, end: 9, hasKanji: true },
    ]
    const overrides: ReadingOverride[] = [
      {
        bookHash: 'book-1',
        surface: '桜',
        customReading: 'おう',
        updatedAt: 1,
      },
    ]

    const initialIndex = buildVocabIndex([makeVocab('飲む', 'learning')])
    applyAutoFurigana(doc, tokens, true, initialIndex, 'hide_known', overrides)
    const idx = extractChapterTextIndex(doc)

    const rubiesBefore = Array.from(doc.body.querySelectorAll('ruby'))
    expect(rubiesBefore).toHaveLength(3)
    expect(rubiesBefore[0].getAttribute('data-rinneread-override')).toBe('1')
    expect(rubiesBefore[2].getAttribute('data-rinneread-lemma')).toBe('飲む')
    expect(rubiesBefore[2].classList.contains('rinneread-known')).toBe(false)

    // Saving 桜 and 飲む as known updates classes in place without calling applyAutoFurigana again
    const updatedIndex = buildVocabIndex([
      makeVocab('桜', 'known'),
      makeVocab('飲む', 'known'),
    ])
    const updatedSpans = resolveMarkedVocabSpans(idx.plainText, tokens, updatedIndex)
    applyGlobalVocabHighlights(doc, idx.segments, updatedSpans, updatedIndex, 'hide_known')

    const rubiesAfter = Array.from(doc.body.querySelectorAll('ruby'))
    expect(rubiesAfter).toHaveLength(3)
    // Exact same DOM nodes — zero unwrap/replace/normalize churn
    expect(rubiesAfter[0]).toBe(rubiesBefore[0])
    expect(rubiesAfter[1]).toBe(rubiesBefore[1])
    expect(rubiesAfter[2]).toBe(rubiesBefore[2])
    // Pinned Name Reading stays visible even when marked known
    expect(rubiesAfter[0].classList.contains('rinneread-known')).toBe(false)
    // Inflected auto-furigana (飲ん -> lemma 飲む) hides in place under Hide Known
    expect(rubiesAfter[2].classList.contains('rinneread-known')).toBe(true)

    // Reverting 飲む back to learning restores furigana in place
    const revertedIndex = buildVocabIndex([
      makeVocab('桜', 'known'),
      makeVocab('飲む', 'learning'),
    ])
    const revertedSpans = resolveMarkedVocabSpans(idx.plainText, tokens, revertedIndex)
    applyGlobalVocabHighlights(doc, idx.segments, revertedSpans, revertedIndex, 'hide_known')
    expect(rubiesAfter[2].classList.contains('rinneread-known')).toBe(false)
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

  it('highlights Hiragana, Kanji, and Katakana variants via surfaceForms without false particle matches', () => {
    const text = '彼女はうなずいた。次も頷いた。白いウサギははしを歩いた。'
    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '彼女', lemma: '彼女', reading: 'かのじょ', pos: '名詞', hasKanji: true },
      { start: 2, end: 3, surface: 'は', lemma: 'は', reading: 'は', pos: '助詞', hasKanji: false },
      { start: 3, end: 7, surface: 'うなずい', lemma: 'うなずく', reading: 'うなずい', pos: '動詞', hasKanji: false },
      { start: 7, end: 8, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
      { start: 11, end: 13, surface: '頷い', lemma: '頷く', reading: 'うなずい', pos: '動詞', hasKanji: true },
      { start: 13, end: 14, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
      { start: 17, end: 20, surface: 'ウサギ', lemma: 'ウサギ', reading: 'うさぎ', pos: '名詞', hasKanji: false },
      { start: 20, end: 21, surface: 'は', lemma: 'は', reading: 'は', pos: '助詞', hasKanji: false },
      { start: 21, end: 23, surface: 'はし', lemma: 'はし', reading: 'はし', pos: '名詞', hasKanji: false },
    ]

    const vocabIndex = buildVocabIndex([
      makeVocab('うなずく', 'learning', '', { reading: 'うなずく', surfaceForms: ['頷く'] }),
      makeVocab('うさぎ', 'new', '', { reading: 'うさぎ', surfaceForms: ['兎'] }),
      // Kanji-only words whose readings collide with particles/homophones must NOT falsely match kana
      makeVocab('歯', 'learning', '', { reading: 'は', surfaceForms: [] }),
      makeVocab('橋', 'learning', '', { reading: 'はし', surfaceForms: [] }),
    ])

    const spans = resolveMarkedVocabSpans(text, tokens, vocabIndex)
    expect(spans.map((s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`)).toEqual([
      'うなずい:うなずく@3-7',
      '頷い:うなずく@11-13',
      'ウサギ:うさぎ@17-20',
    ])
  })

  it('highlights Vibrato-split conjugated Hiragana and Kanji compounds via multi-token matching', () => {
    const text = 'もったいなかったし、さりげなく気が付いた。'
    const tokens: JpToken[] = [
      { start: 0, end: 4, surface: 'もったい', lemma: 'もったい', reading: 'もったい', pos: '名詞', hasKanji: false },
      { start: 4, end: 7, surface: 'なかっ', lemma: 'ない', reading: 'なかっ', pos: '形容詞', hasKanji: false },
      { start: 7, end: 8, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
      { start: 8, end: 9, surface: 'し', lemma: 'し', reading: 'し', pos: '助詞', hasKanji: false },
      { start: 10, end: 13, surface: 'さりげ', lemma: 'さりげ', reading: 'さりげ', pos: '名詞', hasKanji: false },
      { start: 13, end: 15, surface: 'なく', lemma: 'ない', reading: 'なく', pos: '形容詞', hasKanji: false },
      { start: 15, end: 16, surface: '気', lemma: '気', reading: 'き', pos: '名詞', hasKanji: true },
      { start: 16, end: 17, surface: 'が', lemma: 'が', reading: 'が', pos: '助詞', hasKanji: false },
      { start: 17, end: 19, surface: '付い', lemma: '付く', reading: 'つい', pos: '動詞', hasKanji: true },
      { start: 19, end: 20, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
    ]

    const vocabIndex = buildVocabIndex([
      makeVocab('もったいない', 'learning', '', { reading: 'もったいない', surfaceForms: ['勿体無い'] }),
      makeVocab('さりげない', 'new', '', { reading: 'さりげない', surfaceForms: ['然り気無い'] }),
      makeVocab('気が付く', 'learning', '', { reading: 'きがつく', surfaceForms: ['気がつく'] }),
    ])

    const spans = resolveMarkedVocabSpans(text, tokens, vocabIndex)
    expect(spans.map((s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`)).toEqual([
      'もったいなかっ:もったいない@0-7',
      'さりげなく:さりげない@10-15',
      '気が付い:気が付く@15-19',
    ])
  })

  it('disambiguates homographs sharing the same lemma by reading without newer entries being overwritten', () => {
    const text = '人気のない店で人気の珈琲を飲んだ。'
    const tokens: JpToken[] = [
      { start: 0, end: 2, surface: '人気', lemma: '人気', reading: 'ひとけ', pos: '名詞', hasKanji: true },
      { start: 7, end: 9, surface: '人気', lemma: '人気', reading: 'にんき', pos: '名詞', hasKanji: true },
    ]

    // Ordered updatedAt DESC (newest first), matching SQLite list_vocab
    const vocabIndex = buildVocabIndex([
      makeVocab('人気', 'learning', 'sign of people', { reading: 'ひとけ', updatedAt: 200 }),
      makeVocab('人気', 'known', 'popularity', { reading: 'にんき', updatedAt: 100 }),
    ])

    const spans = resolveMarkedVocabSpans(text, tokens, vocabIndex)
    // Only ひとけ (learning) is highlighted; にんき (known) is not
    expect(spans.map((s) => `${s.vocab.reading}@${s.start}-${s.end}`)).toEqual(['ひとけ@0-2'])
  })

  it('highlights kanji sub-words inside unmatched compound-noun tokens (e.g. 支度 in 帰り支度) with rendaku and false-positive guards', () => {
    const text = '急いで帰り支度をした。支度も大事だ。'
    const tokens: JpToken[] = [
      { start: 0, end: 3, surface: '急いで', lemma: '急ぐ', reading: 'いそいで', pos: '動詞', hasKanji: true },
      { start: 3, end: 7, surface: '帰り支度', lemma: '帰り支度', reading: 'かえりじたく', pos: '名詞', hasKanji: true },
      { start: 7, end: 8, surface: 'を', lemma: 'を', reading: 'を', pos: '助詞', hasKanji: false },
      { start: 8, end: 9, surface: 'し', lemma: 'する', reading: 'し', pos: '動詞', hasKanji: false },
      { start: 9, end: 10, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
      { start: 11, end: 13, surface: '支度', lemma: '支度', reading: 'したく', pos: '名詞', hasKanji: true },
    ]

    // 1. Only 支度 (new) saved -> underlines 支度 inside 帰り支度 (via rendaku したく -> じたく) and standalone 支度
    const onlyShitaku = buildVocabIndex([
      makeVocab('支度', 'new', '', { reading: 'したく' }),
    ])
    expect(
      resolveMarkedVocabSpans(text, tokens, onlyShitaku).map(
        (s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`
      )
    ).toEqual(['支度:支度@5-7', '支度:支度@11-13'])

    // 2. Both 支度 (new) and 帰り支度 (new) saved -> full compound 帰り支度 takes precedence
    const bothActive = buildVocabIndex([
      makeVocab('支度', 'new', '', { reading: 'したく' }),
      makeVocab('帰り支度', 'new', '', { reading: 'かえりじたく' }),
    ])
    expect(
      resolveMarkedVocabSpans(text, tokens, bothActive).map(
        (s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`
      )
    ).toEqual(['帰り支度:帰り支度@3-7', '支度:支度@11-13'])

    // 3. 帰り支度 marked known -> suppresses 支度 inside 帰り支度, while standalone 支度 still underlines
    const compoundKnown = buildVocabIndex([
      makeVocab('支度', 'new', '', { reading: 'したく' }),
      makeVocab('帰り支度', 'known', '', { reading: 'かえりじたく' }),
    ])
    expect(
      resolveMarkedVocabSpans(text, tokens, compoundKnown).map(
        (s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`
      )
    ).toEqual(['支度:支度@11-13'])

    // 4. Both halves (帰り + 支度) saved -> underlined side-by-side without overlap
    const bothHalves = buildVocabIndex([
      makeVocab('帰り', 'learning', '', { reading: 'かえり' }),
      makeVocab('支度', 'new', '', { reading: 'したく' }),
    ])
    expect(
      resolveMarkedVocabSpans(text, tokens, bothHalves).map(
        (s) => `${s.surface}:${s.vocab.lemma}@${s.start}-${s.end}`
      )
    ).toEqual(['帰り:帰り@3-5', '支度:支度@5-7', '支度:支度@11-13'])
  })

  it('blocks false-positive sub-token matches for non-nouns, kana-only words, and reading/homograph mismatches', () => {
    const text = '大人しい人が一昨日思い出した。人気者だ。あるいは。'
    const tokens: JpToken[] = [
      { start: 0, end: 4, surface: '大人しい', lemma: '大人しい', reading: 'おとなしい', pos: '形容詞', hasKanji: true },
      { start: 4, end: 5, surface: '人', lemma: '人', reading: 'ひと', pos: '名詞', hasKanji: true },
      { start: 5, end: 6, surface: 'が', lemma: 'が', reading: 'が', pos: '助詞', hasKanji: false },
      { start: 6, end: 9, surface: '一昨日', lemma: '一昨日', reading: 'おととい', pos: '名詞', hasKanji: true },
      { start: 9, end: 13, surface: '思い出し', lemma: '思い出す', reading: 'おもいだし', pos: '動詞', hasKanji: true },
      { start: 13, end: 14, surface: 'た', lemma: 'た', reading: 'た', pos: '助動詞', hasKanji: false },
      { start: 15, end: 18, surface: '人気者', lemma: '人気者', reading: 'にんきもの', pos: '名詞', hasKanji: true },
      { start: 20, end: 24, surface: 'あるいは', lemma: 'あるいは', reading: 'あるいは', pos: '接続詞', hasKanji: false },
    ]

    const vocabIndex = buildVocabIndex([
      makeVocab('大人', 'learning', '', { reading: 'おとな' }),
      makeVocab('昨日', 'learning', '', { reading: 'きのう' }),
      makeVocab('思い', 'learning', '', { reading: 'おもい' }),
      makeVocab('人気', 'learning', 'sign of people', { reading: 'ひとけ', updatedAt: 200 }),
      makeVocab('人気', 'new', 'popularity', { reading: 'にんき', updatedAt: 100 }),
      makeVocab('ある', 'learning', '', { reading: 'ある' }),
    ])

    const spans = resolveMarkedVocabSpans(text, tokens, vocabIndex)
    // Only 人気 (にんき) inside 人気者 (にんきもの) should match; all others are blocked
    expect(spans.map((s) => `${s.surface}:${s.vocab.reading}@${s.start}-${s.end}`)).toEqual([
      '人気:にんき@15-17',
    ])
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

  it('exports Markdown with saved passage blockquote and omits surrounding sentence', () => {
    const multilineNote: Note = {
      ...sampleNote,
      highlightText: '一行目の引用。\n二行目の引用。',
    }
    const md = exportNotesToMarkdown([sampleNote, multilineNote])
    expect(md).toContain('# Reading Notes')
    expect(md).toContain('> 木漏れ日')
    expect(md).toContain('> 一行目の引用。\n> 二行目の引用。')
    expect(md).not.toContain('窓からの木漏れ日が柔らかく落ちている。')
    expect(md).toContain('#nature #literary')
  })

  it('exports RFC-4180 escaped CSV with UTF-8 BOM and no surrounding sentence column', () => {
    const csv = exportNotesToCsv([sampleNote])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('Saved Passage,Personal Note,Book,Chapter,Color,Tags,Created At')
    expect(csv).not.toContain('Surrounding Sentence')
    expect(csv).not.toContain('窓からの木漏れ日が柔らかく落ちている。')
    expect(csv).toContain('"Sunlight through leaves, ""poetic"""')
  })

  it('exports Anki TSV with saved passage and personal note only, plus lossless JSON bundle', () => {
    const tsv = exportNotesToAnkiTsv([sampleNote])
    expect(tsv).toBe('木漏れ日\tSunlight through leaves, "poetic"\trinneread nature literary')
    expect(tsv).not.toContain('窓からの木漏れ日が柔らかく落ちている。')
    const json = JSON.parse(exportBundleToJson([sampleNote], []))
    expect(json.notes).toHaveLength(1)
    expect(json.notes[0].highlightText).toBe('木漏れ日')
  })
})
