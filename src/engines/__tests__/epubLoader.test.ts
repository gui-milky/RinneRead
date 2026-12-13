import { beforeAll, describe, expect, it } from 'vitest'
import '@foliate/view.js'
import { makeBook, type View as FoliateViewElement } from '@foliate/view.js'
import * as CFI from '@foliate/epubcfi.js'
import { toEpubFile } from '@/services/backend'
import { buildReaderStylesheet } from '@/engines/jpLtrNormalizer'
import { cleanRangeText } from '@/engines/highlightLayer'

beforeAll(() => {
  if (typeof Blob.prototype.arrayBuffer !== 'function') {
    Blob.prototype.arrayBuffer = function () {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as ArrayBuffer)
        reader.onerror = () => reject(reader.error)
        reader.readAsArrayBuffer(this)
      })
    }
  }
  if (typeof Blob.prototype.text !== 'function') {
    Blob.prototype.text = async function () {
      return new TextDecoder().decode(await this.arrayBuffer())
    }
  }
})

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Builds a valid uncompressed (STORE) ZIP archive in memory so tests can pass
 * real EPUB binaries through foliate-js's ZipReader + EPUB parser without external deps.
 */
function buildStoredZip(files: Array<{ name: string; content: string }>): Uint8Array {
  const enc = new TextEncoder()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const f of files) {
    const nameBytes = enc.encode(f.name)
    const dataBytes = enc.encode(f.content)
    const crc = crc32(dataBytes)

    // Local file header (30 bytes + filename + data)
    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // signature
    lv.setUint16(4, 20, true) // version needed
    lv.setUint16(6, 0x0800, true) // UTF-8 flag
    lv.setUint16(8, 0, true) // method = STORE
    lv.setUint16(10, 0, true) // mod time
    lv.setUint16(12, 0, true) // mod date
    lv.setUint32(14, crc, true)
    lv.setUint32(18, dataBytes.length, true)
    lv.setUint32(22, dataBytes.length, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true) // extra len
    local.set(nameBytes, 30)
    local.set(dataBytes, 30 + nameBytes.length)
    localParts.push(local)

    // Central directory header (46 bytes + filename)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true) // signature
    cv.setUint16(4, 20, true) // version made by
    cv.setUint16(6, 20, true) // version needed
    cv.setUint16(8, 0x0800, true) // UTF-8 flag
    cv.setUint16(10, 0, true) // method = STORE
    cv.setUint16(12, 0, true)
    cv.setUint16(14, 0, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, dataBytes.length, true)
    cv.setUint32(24, dataBytes.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true)
    cv.setUint16(32, 0, true)
    cv.setUint16(34, 0, true)
    cv.setUint16(36, 0, true)
    cv.setUint32(38, 0, true)
    cv.setUint32(42, offset, true) // local header offset
    central.set(nameBytes, 46)
    centralParts.push(central)

    offset += local.length
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const totalLen = offset + centralSize + eocd.length
  const out = new Uint8Array(totalLen)
  let pos = 0
  for (const p of localParts) {
    out.set(p, pos)
    pos += p.length
  }
  for (const p of centralParts) {
    out.set(p, pos)
    pos += p.length
  }
  out.set(eocd, pos)
  return out
}

function buildSampleJpEpubBytes(): Uint8Array {
  return buildStoredZip([
    { name: 'mimetype', content: 'application/epub+zip' },
    {
      name: 'META-INF/container.xml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`,
    },
    {
      name: 'OEBPS/style.css',
      content: `html { writing-mode: vertical-rl; } body { font-family: serif; }`,
    },
    {
      name: 'OEBPS/nav.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ja">
<head><title>目次</title></head>
<body>
  <nav epub:type="toc">
    <ol><li><a href="ch1.xhtml">第一章　木漏れ日の古書店</a></li></ol>
  </nav>
</body>
</html>`,
    },
    {
      name: 'OEBPS/ch1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ja">
<head>
  <title>第一章　木漏れ日の古書店</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h1>第一章　木漏れ日の古書店</h1>
  <p>四月の静かな午後、古い<ruby>木造<rt>もくぞう</rt></ruby>の古書店の窓を開けた。</p>
</body>
</html>`,
    },
    {
      name: 'OEBPS/content.opf',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="uid" xml:lang="ja">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:test-jp-epub-001</dc:identifier>
    <dc:title>春の古書店</dc:title>
    <dc:creator>栞ライブラリ</dc:creator>
    <dc:language>ja</dc:language>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="css" href="style.css" media-type="text/css"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine page-progression-direction="rtl">
    <itemref idref="ch1"/>
  </spine>
</package>`,
    },
  ])
}

describe('EPUB loading & foliate-view safety', () => {
  it('toEpubFile produces a named File even from an offset Uint8Array slice and parses JP EPUB via makeBook', async () => {
    const epubBytes = buildSampleJpEpubBytes()
    // Wrap inside a larger ArrayBuffer with a non-zero byteOffset to verify safe slicing
    const padded = new Uint8Array(epubBytes.byteLength + 16)
    padded.set(epubBytes, 8)
    const sliceView = padded.subarray(8, 8 + epubBytes.byteLength)

    const file = toEpubFile(sliceView, 'sample-hash.epub')
    expect(file).toBeInstanceOf(File)
    expect(file.name).toBe('sample-hash.epub')
    expect(file.type).toBe('application/epub+zip')
    expect(file.size).toBe(epubBytes.byteLength)

    const book = await makeBook(file)
    expect(book.dir).toBe('rtl')
    expect(book.sections).toHaveLength(1)
    expect(book.toc?.[0]?.label).toContain('木漏れ日の古書店')

    const chapterDoc = await (
      book.sections[0] as unknown as { createDocument: () => Promise<Document> }
    ).createDocument()
    expect(chapterDoc.body.textContent).toContain('四月の静かな午後')
  })

  it('makeBook also handles a bare Blob without .name (defensive guard in foliate-js)', async () => {
    const epubBytes = buildSampleJpEpubBytes()
    const copy = new ArrayBuffer(epubBytes.byteLength)
    new Uint8Array(copy).set(epubBytes)
    const bareBlob = new Blob([copy], { type: 'application/epub+zip' })

    const book = await makeBook(bareBlob)
    expect(book.dir).toBe('rtl')
    expect(book.sections).toHaveLength(1)
  })

  it('foliate-view close() is idempotent and does not throw on repeated calls', () => {
    const view = document.createElement('foliate-view') as FoliateViewElement
    expect(() => view.close()).not.toThrow()
    expect(() => view.close()).not.toThrow()
  })

  it('buildReaderStylesheet preserves vertical-rl when forceLtr is false and scopes auto height/width to body when true', () => {
    const verticalCss = buildReaderStylesheet({
      theme: 'sepia',
      forceLtr: false,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'show',
      paragraphSpacingEm: 0.85,
    })
    expect(verticalCss).not.toContain('writing-mode: horizontal-tb')
    expect(verticalCss).toContain('margin-block-start: 1.2em !important')

    const ltrCss = buildReaderStylesheet({
      theme: 'sepia',
      forceLtr: true,
      fontSizePx: 20,
      lineHeight: 2.0,
      fontFamily: '"Shippori Mincho", serif',
      furiganaMode: 'show',
      paragraphSpacingEm: 0.85,
    })
    expect(ltrCss).toContain('writing-mode: horizontal-tb !important')
    expect(ltrCss).not.toMatch(/html,\s*body\s*\{[^}]*height:\s*auto\s*!important/)
  })

  it('CFI.toRange handles out-of-bounds end index and null virtual text slots without throwing Range.setEnd TypeError', () => {
    const parser = new DOMParser()
    const doc = parser.parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml">
        <body>
          <p>First paragraph</p><p>Second paragraph</p>
        </body>
      </html>`,
      'application/xhtml+xml'
    )

    // Out-of-bounds end element step (/4/99) where start (/4/2/1:0) resolves
    const oobRange = CFI.toRange(doc, CFI.parse('/4,/2/1:0,/99/1:0'))
    expect(oobRange).not.toBeNull()
    expect(oobRange?.startContainer).toBeTruthy()
    expect(oobRange?.endContainer).toBeTruthy()

    // Odd virtual text slot (/4/3) between adjacent <p> elements (indexChildNodes places null there)
    const nullSlotRange = CFI.toRange(doc, CFI.parse('/4,/2/1:0,/3:0'))
    expect(nullSlotRange).not.toBeNull()
    expect(nullSlotRange?.startContainer).toBeTruthy()
    expect(nullSlotRange?.endContainer).toBeTruthy()
  })

  it('CFI.toRange clamps oversized offsets on split text chunks and ignores auto-furigana nodes', () => {
    const parser = new DOMParser()
    const pristineDoc = parser.parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>古い古書店の窓</p></body></html>`,
      'application/xhtml+xml'
    )
    const pPristine = pristineDoc.querySelector('p')!
    const pristineRange = pristineDoc.createRange()
    pristineRange.setStart(pPristine.firstChild!, 2)
    pristineRange.setEnd(pPristine.firstChild!, 5)
    const expectedCfi = CFI.fromRange(pristineRange)

    // Same paragraph after Dynamic Auto-Furigana wraps 古書店 in <ruby data-rinneread-auto="1">
    const rubyDoc = parser.parseFromString(
      `<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>古い<ruby data-rinneread-auto="1">古書店<rt>こしょてん</rt></ruby>の窓</p></body></html>`,
      'application/xhtml+xml'
    )
    const rubyBaseText = rubyDoc.querySelector('ruby')!.firstChild!
    const rubyRange = rubyDoc.createRange()
    rubyRange.setStart(rubyBaseText, 0)
    rubyRange.setEnd(rubyBaseText, 3)

    expect(CFI.fromRange(rubyRange)).toBe(expectedCfi)

    // Resolving oversized text offset clamps cleanly to end of text chunk instead of returning undefined
    const oversized = CFI.toRange(rubyDoc, CFI.parse('/4/2,/1:0,/1:999'))
    expect(oversized).not.toBeNull()
    expect(cleanRangeText(oversized!)).toBe('古い古書店の窓')
  })
})
