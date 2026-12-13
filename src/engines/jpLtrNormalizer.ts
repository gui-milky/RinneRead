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
  vocabHighlights: Record<VocabHighlightKind, VocabHighlightStyle>,
  underlinePos: 'under' | 'left'
): string {
  const entries = Object.entries(vocabHighlights)
  const makeRule = (selectorPrefix: string) =>
    entries
      .map(
        ([kind, style]) => `${selectorPrefix}${kind}) {
  background-color: ${style.bg};
  text-decoration: underline ${style.underline};
  text-underline-offset: 3px;
  text-underline-position: ${underlinePos};
}`
      )
      .join('\n\n')

  const rubyRules = entries
    .map(
      ([kind, style]) => `ruby.rinneread-vocab-${kind} {
  background-color: ${style.bg};
  text-decoration: underline ${style.underline};
  text-underline-offset: 3px;
  text-underline-position: ${underlinePos};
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
  const underlinePos = opts.forceLtr ? 'under' : 'left'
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
  margin-bottom: ${opts.paragraphSpacingEm}em !important;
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

img, svg {
  max-width: 100% !important;
  max-height: 85vh !important;
  height: auto !important;
  object-fit: contain;
}

::selection {
  background: ${pal.selectionBg} !important;
}

${furiganaBlock}

/* Global Vocabulary List — Hybrid CSS Custom Highlight API + <ruby> classes */
${buildVocabHighlightRules(pal.vocabHighlights, underlinePos)}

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

/**
 * Normalizes a loaded EPUB chapter DOM for clean horizontal LTR reading:
 * 1. Normalizes vertical Unicode presentation forms (e.g. ︵︶︱︙ -> （）—…)
 *    in-place with 1:1 length preservation so EPUB CFIs stay valid.
 * 2. Strips inline `writing-mode: vertical-rl` & conflicting physical vertical margins.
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
}
