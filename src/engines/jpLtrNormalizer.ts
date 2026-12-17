import type { FuriganaMode, ReaderTheme } from '@/types/models'
import {
  THEMES,
  type ThemeReaderTokens,
  type VocabHighlightKind,
  type VocabHighlightStyle,
} from '@/theme/appearance'

/**
 * Maps Unicode Vertical Presentation Forms (U+FE10–FE1F, U+FE30–FE4F) back to
 * standard horizontal Japanese punctuation with 1:1 character length preservation
 * so EPUB CFI character offsets remain completely intact.
 */
const VERTICAL_TO_HORIZONTAL_PUNCT: Record<string, string> = {
  '︵': '（',
  '︶': '）',
  '︷': '｛',
  '︸': '｝',
  '︹': '〔',
  '︺': '〕',
  '︻': '【',
  '︼': '】',
  '︽': '《',
  '︾': '》',
  '︿': '〈',
  '﹀': '〉',
  '﹁': '「',
  '﹂': '」',
  '﹃': '『',
  '﹄': '』',
  '︱': '—',
  '︲': '―',
  '︳': '＿',
  '︴': '﹏',
  '︐': '、',
  '︑': '、',
  '︒': '。',
  '︓': '：',
  '︔': '；',
  '︕': '！',
  '︖': '？',
  '︗': '〖',
  '︘': '〗',
  '︙': '…',
  '︰': '‥',
}

const VERTICAL_PUNCT_REGEX = new RegExp(
  `[${Object.keys(VERTICAL_TO_HORIZONTAL_PUNCT).join('')}]`,
  'g'
)

export function normalizeVerticalPunctuation(text: string): string {
  return text.replace(VERTICAL_PUNCT_REGEX, (ch) => VERTICAL_TO_HORIZONTAL_PUNCT[ch] ?? ch)
}

export interface ReaderStyleOptions {
  theme: ReaderTheme
  forceLtr: boolean
  forceVertical?: boolean
  fontSizePx: number
  lineHeight: number
  fontFamily: string
  furiganaMode: FuriganaMode
  paragraphSpacingEm: number
}

export const THEME_PALETTES: Record<ReaderTheme, ThemeReaderTokens> = {
  sepia: THEMES.sepia.reader,
  paper: THEMES.paper.reader,
  dark: THEMES.dark.reader,
}

function buildVocabHighlightRules(
  vocabHighlights: Record<VocabHighlightKind, VocabHighlightStyle>
): string {
  const entries = Object.entries(vocabHighlights)
  const makeRule = (selectorPrefix: string) =>
    entries
      .map(
        ([kind, style]) => `${selectorPrefix}${kind}) {
  background-color: ${style.bg};
}`
      )
      .join('\n\n')

  const rubyRules = entries
    .map(
      ([kind, style]) => `ruby.rinneread-vocab-${kind} {
  background-color: ${style.bg};
}`
    )
    .join('\n\n')

  return `${makeRule('::highlight(rinneread-vocab-')}\n\n${rubyRules}`
}

/**
 * Generates the stylesheet injected into foliate-js chapter iframes.
 * Handles:
 *  - Forced Japanese Vertical-RTL -> Horizontal-LTR normalization
 *  - Un-squashing tcy (縦中横 text-combine-upright)
 *  - Serif Japanese typography & paper/sepia/dark palette
 *  - Furigana display modes (show / hide / hover / hide_known)
 *  - CSS Custom Highlight API styles for Global Vocabulary List
 */
export function buildReaderStylesheet(opts: ReaderStyleOptions): string {
  const pal = THEME_PALETTES[opts.theme]
  const hoverBg = pal.vocabHoverBg

  const ltrBlock = opts.forceLtr
    ? `
html, body, section, article, div, p, span, h1, h2, h3, h4, h5, h6, blockquote, li, td, th, dt, dd {
  writing-mode: horizontal-tb !important;
  -webkit-writing-mode: horizontal-tb !important;
  -epub-writing-mode: horizontal-tb !important;
  direction: ltr !important;
  text-orientation: mixed !important;
  -webkit-text-orientation: mixed !important;
  text-combine-upright: none !important;
  -webkit-text-combine: none !important;
}
body {
  width: auto !important;
  height: auto !important;
  max-height: none !important;
}
p {
  margin-left: 0 !important;
  margin-right: 0 !important;
  margin-top: 0 !important;
  text-indent: 1em;
}
`
    : opts.forceVertical
      ? `
html, body {
  writing-mode: vertical-rl !important;
  -webkit-writing-mode: vertical-rl !important;
  -epub-writing-mode: vertical-rl !important;
}
`
      : ''

  let furiganaBlock = `
ruby {
  ruby-position: over;
  ruby-align: center;
}
rt {
  font-size: 0.52em;
  color: ${pal.rubyColor};
  line-height: 1;
  user-select: none;
}
`
  if (opts.furiganaMode === 'hide') {
    furiganaBlock += `
rt {
  opacity: 0 !important;
  transition: opacity 0.15s ease;
}
`
  } else if (opts.furiganaMode === 'hover') {
    furiganaBlock += `
rt {
  opacity: 0 !important;
  transition: opacity 0.15s ease;
}
ruby:hover rt, ruby:focus-within rt {
  opacity: 1 !important;
}
`
  } else if (opts.furiganaMode === 'hide_known') {
    furiganaBlock += `
ruby.rinneread-known rt {
  opacity: 0 !important;
  transition: opacity 0.15s ease;
}
ruby.rinneread-known:hover rt {
  opacity: 0.9 !important;
}
`
  }

  return `
@namespace epub "http://www.idpf.org/2007/ops";

${ltrBlock}

html, body {
  background-color: ${pal.bg} !important;
  color: ${pal.text} !important;
  font-family: ${opts.fontFamily} !important;
  font-size: ${opts.fontSizePx}px !important;
  line-height: ${opts.lineHeight} !important;
  letter-spacing: 0.02em;
  line-break: strict;
  word-break: normal;
  hanging-punctuation: allow-end;
  font-kerning: normal;
  -webkit-font-smoothing: antialiased;
}

h1, h2, h3, h4 {
  color: ${pal.text} !important;
  font-weight: 600;
  line-height: 1.45 !important;
  margin-block-start: 1.2em !important;
  margin-block-end: 0.7em !important;
  text-indent: 0 !important;
}

p {
  margin-block-end: ${opts.paragraphSpacingEm}em !important;
}

img, svg {
  max-width: 100% !important;
  max-height: 85vh !important;
  height: auto !important;
  object-fit: contain;
}

img[data-rinneread-zoomable="1"],
svg[data-rinneread-zoomable="1"] {
  cursor: zoom-in;
}

::selection {
  background: ${pal.selectionBg} !important;
}

${furiganaBlock}

/* Global Vocabulary List — Hybrid CSS Custom Highlight API + <ruby> classes */
${buildVocabHighlightRules(pal.vocabHighlights)}

::highlight(rinneread-vocab-hover) {
  background-color: ${hoverBg};
}

ruby.rinneread-vocab-hover {
  background-color: ${hoverBg};
}

ruby rt {
  background-color: transparent !important;
  text-decoration: none !important;
}
`
}

/**
 * Checks whether a chapter document is predominantly an illustration / cover page
 * so we avoid disrupting image layout with text margin overrides.
 */
export function isIllustrationOnlyDocument(doc: Document): boolean {
  const text = (doc.body?.textContent ?? '').replace(/\s+/g, '')
  const hasMedia = doc.body?.querySelector('img, svg') != null
  return hasMedia && text.length < 12
}

const HANGING_INDENT_SELECTOR = 'p, div, li, dd, dt, blockquote, h1, h2, h3, h4, h5, h6'
const MAX_HANGING_INDENT_EM = 12

function parseCssLengthPx(
  raw: string | null | undefined,
  fontSizePx: number,
  rootFontSizePx: number
): number {
  if (!raw) return 0
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || trimmed === 'normal' || trimmed === 'auto' || trimmed === 'none') {
    return 0
  }
  const match = /^(-?\d*\.?\d+)(px|em|rem|pt|pc|in|cm|mm)?$/.exec(trimmed)
  if (!match) return 0
  const value = Number.parseFloat(match[1])
  if (!Number.isFinite(value)) return 0
  switch (match[2] ?? 'px') {
    case 'px':
      return value
    case 'em':
      return value * fontSizePx
    case 'rem':
      return value * rootFontSizePx
    case 'pt':
      return value * (96 / 72)
    case 'pc':
      return value * 16
    case 'in':
      return value * 96
    case 'cm':
      return value * (96 / 2.54)
    case 'mm':
      return value * (96 / 25.4)
    default:
      return 0
  }
}

function hasTransparentBackground(bg: string | null | undefined): boolean {
  if (!bg) return true
  const s = bg.trim().toLowerCase().replace(/\s+/g, '')
  return s === '' || s === 'transparent' || s === 'rgba(0,0,0,0)'
}

function saveAndSetInlineProp(
  el: HTMLElement,
  prop: 'padding-left' | 'padding-top' | 'margin-top',
  value: string,
  flagAttr: string,
  origValAttr: string,
  origPrioAttr: string
): void {
  if (!el.hasAttribute(flagAttr)) {
    el.setAttribute(origValAttr, el.style.getPropertyValue(prop))
    el.setAttribute(origPrioAttr, el.style.getPropertyPriority(prop))
    el.setAttribute(flagAttr, '1')
  }
  el.style.setProperty(prop, value, 'important')
}

function restoreSavedInlineProp(
  el: HTMLElement,
  prop: 'padding-left' | 'padding-top' | 'margin-top',
  flagAttr: string,
  origValAttr: string,
  origPrioAttr: string
): void {
  const origVal = el.getAttribute(origValAttr) ?? ''
  const origPrio = el.getAttribute(origPrioAttr) ?? ''
  if (origVal) {
    el.style.setProperty(prop, origVal, origPrio)
  } else {
    el.style.removeProperty(prop)
  }
  el.removeAttribute(flagAttr)
  el.removeAttribute(origValAttr)
  el.removeAttribute(origPrioAttr)
}

function resetHangingIndentOverrides(doc: Document): void {
  if (!doc.body) return
  for (const el of doc.body.querySelectorAll<HTMLElement>('[data-rinneread-hanging-indent="1"]')) {
    restoreSavedInlineProp(
      el,
      'padding-left',
      'data-rinneread-hanging-indent',
      'data-rinneread-orig-pl',
      'data-rinneread-orig-pl-prio'
    )
  }
  for (const el of doc.body.querySelectorAll<HTMLElement>('[data-rinneread-cleared-pt="1"]')) {
    restoreSavedInlineProp(
      el,
      'padding-top',
      'data-rinneread-cleared-pt',
      'data-rinneread-orig-pt',
      'data-rinneread-orig-pt-prio'
    )
  }
  for (const el of doc.body.querySelectorAll<HTMLElement>('[data-rinneread-cleared-mt="1"]')) {
    restoreSavedInlineProp(
      el,
      'margin-top',
      'data-rinneread-cleared-mt',
      'data-rinneread-orig-mt',
      'data-rinneread-orig-mt-prio'
    )
  }
}

function formatEm(value: number): string {
  return `${Number(value.toFixed(4))}em`
}

/**
 * Ensures negative `text-indent` (hanging indents such as bold speaker names in
 * Japanese dialogue EPUBs) have sufficient `padding-left` clearance in Horizontal LTR
 * mode so the first line never bleeds past the column edge or into adjacent columns.
 *
 * Also clears matching remnant vertical-rl `padding-top` / `margin-top` on hanging
 * blocks. Completely idempotent and preserves DOM structure / EPUB CFIs.
 */
export function normalizeHangingIndents(doc: Document, forceLtr: boolean): void {
  if (!doc.body) return
  resetHangingIndentOverrides(doc)
  if (!forceLtr || isIllustrationOnlyDocument(doc)) return

  const win = doc.defaultView
  if (!win?.getComputedStyle) return

  const rootStyle = win.getComputedStyle(doc.documentElement)
  const bodyStyle = win.getComputedStyle(doc.body)
  const rootFontSizePx =
    parseCssLengthPx(rootStyle.fontSize, 16, 16) ||
    parseCssLengthPx(bodyStyle.fontSize, 16, 16) ||
    16

  const hangingElements = new Map<HTMLElement, number>()
  const candidates = doc.body.querySelectorAll<HTMLElement>(HANGING_INDENT_SELECTOR)

  for (const el of candidates) {
    const style = win.getComputedStyle(el)
    const fontSizePx =
      parseCssLengthPx(style.fontSize, rootFontSizePx, rootFontSizePx) || rootFontSizePx
    const textIndentPx = parseCssLengthPx(style.textIndent, fontSizePx, rootFontSizePx)
    if (textIndentPx >= -0.5) continue

    const hangPx = -textIndentPx
    const hangEm = hangPx / fontSizePx
    if (!Number.isFinite(hangEm) || hangEm <= 0 || hangEm > MAX_HANGING_INDENT_EM) {
      continue
    }

    hangingElements.set(el, hangPx)

    const ownPaddingLeft = Math.max(
      0,
      parseCssLengthPx(style.paddingLeft, fontSizePx, rootFontSizePx)
    )
    const ownMarginLeft = Math.max(
      0,
      parseCssLengthPx(style.marginLeft, fontSizePx, rootFontSizePx)
    )
    const ownBorderLeft = parseCssLengthPx(style.borderLeftWidth, fontSizePx, rootFontSizePx)
    const ownStopsClearance = ownBorderLeft >= 0.5 || !hasTransparentBackground(style.backgroundColor)

    let existingLeftClearance = ownPaddingLeft
    if (!ownStopsClearance) {
      existingLeftClearance += ownMarginLeft
      let curr = el.parentElement
      while (curr && curr !== doc.body && curr !== doc.documentElement) {
        const currStyle = win.getComputedStyle(curr)
        const currFontPx =
          parseCssLengthPx(currStyle.fontSize, rootFontSizePx, rootFontSizePx) || rootFontSizePx
        const currPaddingLeft = Math.max(
          0,
          parseCssLengthPx(currStyle.paddingLeft, currFontPx, rootFontSizePx)
        )
        existingLeftClearance += currPaddingLeft

        const currBorderLeft = parseCssLengthPx(
          currStyle.borderLeftWidth,
          currFontPx,
          rootFontSizePx
        )
        const currOverflowX = (currStyle.overflowX || '').trim().toLowerCase()
        const currClips = currOverflowX !== '' && currOverflowX !== 'visible'
        if (
          currBorderLeft >= 0.5 ||
          !hasTransparentBackground(currStyle.backgroundColor) ||
          currClips
        ) {
          break
        }

        const currMarginLeft = Math.max(
          0,
          parseCssLengthPx(currStyle.marginLeft, currFontPx, rootFontSizePx)
        )
        existingLeftClearance += currMarginLeft
        curr = curr.parentElement
      }
    }

    const deficitPx = hangPx - existingLeftClearance
    if (deficitPx > 0.5) {
      const targetPaddingPx = ownPaddingLeft + deficitPx
      const targetPaddingEm = targetPaddingPx / fontSizePx
      saveAndSetInlineProp(
        el,
        'padding-left',
        formatEm(targetPaddingEm),
        'data-rinneread-hanging-indent',
        'data-rinneread-orig-pl',
        'data-rinneread-orig-pl-prio'
      )
    }

    // Clear remnant vertical-rl inline-start padding-top (and margin-top on non-<p>) matching hangPx
    const paddingTopPx = parseCssLengthPx(style.paddingTop, fontSizePx, rootFontSizePx)
    if (paddingTopPx >= hangPx * 0.75 && paddingTopPx <= hangPx * 1.5) {
      saveAndSetInlineProp(
        el,
        'padding-top',
        '0px',
        'data-rinneread-cleared-pt',
        'data-rinneread-orig-pt',
        'data-rinneread-orig-pt-prio'
      )
    }

    if ((el.localName || el.tagName).toLowerCase() !== 'p') {
      const marginTopPx = parseCssLengthPx(style.marginTop, fontSizePx, rootFontSizePx)
      if (marginTopPx >= hangPx * 0.75 && marginTopPx <= hangPx * 1.5) {
        saveAndSetInlineProp(
          el,
          'margin-top',
          '0px',
          'data-rinneread-cleared-mt',
          'data-rinneread-orig-mt',
          'data-rinneread-orig-mt-prio'
        )
      }
    }
  }

  // Also clear remnant vertical-rl top spacing on dedicated wrapper <div>/<section>
  // whose non-empty child elements are all hanging-indent blocks
  const checkedParents = new Set<HTMLElement>()
  for (const [el, hangPx] of hangingElements) {
    const parent = el.parentElement
    if (!parent || parent === doc.body || parent === doc.documentElement || checkedParents.has(parent)) {
      continue
    }
    checkedParents.add(parent)
    const parentTag = (parent.localName || parent.tagName).toLowerCase()
    if (parentTag !== 'div' && parentTag !== 'section') continue

    const nonEmptyChildren = Array.from(parent.children).filter(
      (child) => (child.textContent ?? '').trim().length > 0
    )
    if (nonEmptyChildren.length === 0) continue
    const allHanging = nonEmptyChildren.every((child) => hangingElements.has(child as HTMLElement))
    if (!allHanging) continue

    const pStyle = win.getComputedStyle(parent)
    const pFontPx =
      parseCssLengthPx(pStyle.fontSize, rootFontSizePx, rootFontSizePx) || rootFontSizePx
    const pPaddingTop = parseCssLengthPx(pStyle.paddingTop, pFontPx, rootFontSizePx)
    if (pPaddingTop >= hangPx * 0.75 && pPaddingTop <= hangPx * 1.5) {
      saveAndSetInlineProp(
        parent,
        'padding-top',
        '0px',
        'data-rinneread-cleared-pt',
        'data-rinneread-orig-pt',
        'data-rinneread-orig-pt-prio'
      )
    }
    const pMarginTop = parseCssLengthPx(pStyle.marginTop, pFontPx, rootFontSizePx)
    if (pMarginTop >= hangPx * 0.75 && pMarginTop <= hangPx * 1.5) {
      saveAndSetInlineProp(
        parent,
        'margin-top',
        '0px',
        'data-rinneread-cleared-mt',
        'data-rinneread-orig-mt',
        'data-rinneread-orig-mt-prio'
      )
    }
  }
}

/**
 * Normalizes a loaded EPUB chapter DOM for clean horizontal LTR reading:
 * 1. Normalizes vertical Unicode presentation forms (e.g. ︵︶︱︙ -> （）—…)
 *    in-place with 1:1 length preservation so EPUB CFIs stay valid.
 * 2. Strips inline `writing-mode: vertical-rl` & conflicting physical vertical margins.
 * 3. Preserves negative `text-indent` hanging indents (e.g. dialogue speaker names)
 *    with matching left clearance so text never bleeds across columns.
 */
export function normalizeChapterDocument(doc: Document, forceLtr: boolean): void {
  if (!forceLtr || !doc.body) return

  doc.documentElement.setAttribute('dir', 'ltr')
  doc.body.setAttribute('dir', 'ltr')

  if (isIllustrationOnlyDocument(doc)) return

  // Normalize vertical-only Unicode punctuation in text nodes
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  let node: Node | null = walker.nextNode()
  while (node) {
    const val = node.nodeValue
    if (val && VERTICAL_PUNCT_REGEX.test(val)) {
      VERTICAL_PUNCT_REGEX.lastIndex = 0
      node.nodeValue = normalizeVerticalPunctuation(val)
    }
    node = walker.nextNode()
  }

  // Remap inline vertical styles if an author hardcoded them directly on elements
  const styledEls = doc.body.querySelectorAll<HTMLElement>('[style]')
  for (const el of styledEls) {
    const style = el.style
    if (style.writingMode && style.writingMode.includes('vertical')) {
      style.writingMode = 'horizontal-tb'
    }
    if (style.textCombineUpright) {
      style.textCombineUpright = 'none'
    }
  }

  normalizeHangingIndents(doc, true)
}
