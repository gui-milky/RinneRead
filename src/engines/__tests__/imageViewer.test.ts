import { describe, expect, it, vi } from 'vitest'
import {
  MAX_ZOOM,
  MIN_ZOOM,
  buildSuggestedImageFileName,
  clampPan,
  clampScale,
  computeFittedDimensions,
  extractImageCaption,
  isInspectableImageElement,
  markInspectableImages,
  mimeTypeToExtension,
  resolveInspectableImage,
  rotateClockwise,
  rotateCounterClockwise,
  toCrossRealmElement,
  uint8ArrayToBase64,
  zoomAroundPoint,
} from '@/engines/imageViewer'

function mockRect(el: Element, width: number, height: number): void {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: height,
        width,
        height,
        toJSON: () => ({}),
      }) as DOMRect,
  })
}

function mockNaturalSize(img: HTMLImageElement, width: number, height: number): void {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width })
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height })
}

describe('imageViewer cross-realm & hidden-iframe regressions', () => {
  it('resolves raster <img> clicks from a separate iframe realm where instanceof Element is false', () => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    try {
      const iframeDoc = iframe.contentDocument!
      iframeDoc.body.innerHTML =
        '<div class="p-image"><img id="raster" src="blob:https://app.local/page-01.jpg" alt="挿絵" /></div>'
      const iframeImg = iframeDoc.getElementById('raster') as HTMLImageElement

      // Verify this genuinely exercises a cross-realm Element
      expect(iframeImg instanceof window.Element).toBe(false)
      expect(toCrossRealmElement(iframeImg)).toBe(iframeImg)

      mockRect(iframeImg, 480, 680)
      mockNaturalSize(iframeImg, 1200, 1700)

      const resolved = resolveInspectableImage(iframeImg, '異世界紀行')
      expect(resolved).not.toBeNull()
      expect(resolved?.src).toBe('blob:https://app.local/page-01.jpg')
      expect(resolved?.naturalWidth).toBe(1200)
      expect(resolved?.naturalHeight).toBe(1700)
      expect(resolved?.caption).toBe('挿絵')
      expect(resolved?.isObjectUrlOwned).toBe(false)
    } finally {
      iframe.remove()
    }
  })

  it('marks illustrations while iframe is hidden (0x0 rect) during onLoad and refines after layout', () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = `
      <p><img id="illus" src="blob:https://app.local/illus.jpg" /></p>
      <p><img id="small-gaiji" src="blob:https://app.local/g1.png" /></p>
      <p><img id="hidpi-gaiji" src="blob:https://app.local/g2.png" /></p>
      <p><img id="class-gaiji" class="gaiji" src="blob:https://app.local/g3.png" /></p>
    `

    const illus = doc.getElementById('illus') as HTMLImageElement
    const smallGaiji = doc.getElementById('small-gaiji') as HTMLImageElement
    const hidpiGaiji = doc.getElementById('hidpi-gaiji') as HTMLImageElement
    const classGaiji = doc.getElementById('class-gaiji') as HTMLImageElement

    // Phase 1: iframe is display:none -> all bounding rects are 0x0, natural sizes are known
    mockRect(illus, 0, 0)
    mockNaturalSize(illus, 1200, 1700)

    mockRect(smallGaiji, 0, 0)
    mockNaturalSize(smallGaiji, 24, 24)

    mockRect(hidpiGaiji, 0, 0)
    mockNaturalSize(hidpiGaiji, 128, 128)

    mockRect(classGaiji, 0, 0)
    mockNaturalSize(classGaiji, 128, 128)

    markInspectableImages(doc, { allowHiddenRect: true })
    expect(illus.getAttribute('data-rinneread-zoomable')).toBe('1')
    expect(smallGaiji.getAttribute('data-rinneread-zoomable')).toBeNull()
    expect(classGaiji.getAttribute('data-rinneread-zoomable')).toBeNull()
    expect(hidpiGaiji.getAttribute('data-rinneread-zoomable')).toBe('1')

    // Phase 2: iframe becomes visible -> high-DPI gaiji rendered at 20x20px is unmarked
    mockRect(illus, 460, 650)
    mockRect(smallGaiji, 20, 20)
    mockRect(hidpiGaiji, 20, 20)
    mockRect(classGaiji, 20, 20)

    markInspectableImages(doc, { allowHiddenRect: false })
    expect(illus.getAttribute('data-rinneread-zoomable')).toBe('1')
    expect(hidpiGaiji.getAttribute('data-rinneread-zoomable')).toBeNull()
    expect(resolveInspectableImage(hidpiGaiji, 'Book')).toBeNull()
    expect(resolveInspectableImage(illus, 'Book')?.src).toBe('blob:https://app.local/illus.jpg')
  })

  it('supports raw SVG-root spine documents where doc.body is null', () => {
    const svgDoc = document.implementation.createDocument('http://www.w3.org/2000/svg', 'svg', null)
    const rootSvg = svgDoc.documentElement
    rootSvg.setAttribute('viewBox', '0 0 1100 1600')
    const imgNode = svgDoc.createElementNS('http://www.w3.org/2000/svg', 'image')
    imgNode.setAttribute('width', '1100')
    imgNode.setAttribute('height', '1600')
    imgNode.setAttribute('href', 'blob:https://app.local/fixed-cover.jpg')
    rootSvg.appendChild(imgNode)

    expect(svgDoc.body).toBeNull()
    mockRect(rootSvg, 0, 0)
    markInspectableImages(svgDoc, { allowHiddenRect: true })
    expect(rootSvg.getAttribute('data-rinneread-zoomable')).toBe('1')

    mockRect(rootSvg, 520, 760)
    const resolved = resolveInspectableImage(imgNode, '画集')
    expect(resolved).not.toBeNull()
    expect(resolved?.src).toBe('blob:https://app.local/fixed-cover.jpg')
    expect(resolved?.naturalWidth).toBe(1100)
    expect(resolved?.naturalHeight).toBe(1600)
  })
})

describe('imageViewer detection and filtering', () => {
  it('accepts full illustrations and skips inline gaiji, thin dividers, and links', () => {
    const doc = document.implementation.createHTMLDocument('chapter')
    doc.body.innerHTML = `
      <figure>
        <img id="illus" src="blob:https://app.local/illus-1" alt="王都の地図" />
        <figcaption><ruby>王都<rt>おうと</rt></ruby>の全体図</figcaption>
      </figure>
      <p>本文の<img id="gaiji" class="gaiji" src="blob:https://app.local/g1" alt="" />文字</p>
      <img id="divider" src="blob:https://app.local/hr" alt="" />
      <a href="#ch2"><img id="linked" src="blob:https://app.local/link-img" alt="次へ" /></a>
      <img id="tiny-natural" src="blob:https://app.local/tiny" alt="" />
    `

    const illus = doc.getElementById('illus') as HTMLImageElement
    mockRect(illus, 420, 600)
    mockNaturalSize(illus, 1200, 1700)

    const gaiji = doc.getElementById('gaiji') as HTMLImageElement
    mockRect(gaiji, 22, 22)
    mockNaturalSize(gaiji, 64, 64)

    const divider = doc.getElementById('divider') as HTMLImageElement
    mockRect(divider, 320, 12)
    mockNaturalSize(divider, 640, 24)

    const linked = doc.getElementById('linked') as HTMLImageElement
    mockRect(linked, 300, 200)
    mockNaturalSize(linked, 600, 400)

    const tinyNatural = doc.getElementById('tiny-natural') as HTMLImageElement
    mockRect(tinyNatural, 90, 90)
    mockNaturalSize(tinyNatural, 48, 48)

    expect(isInspectableImageElement(illus)).toBe(true)
    expect(isInspectableImageElement(gaiji)).toBe(false)
    expect(isInspectableImageElement(divider)).toBe(false)
    expect(isInspectableImageElement(linked)).toBe(false)
    expect(isInspectableImageElement(tinyNatural)).toBe(false)

    markInspectableImages(doc)
    expect(illus.getAttribute('data-rinneread-zoomable')).toBe('1')
    expect(gaiji.getAttribute('data-rinneread-zoomable')).toBeNull()
    expect(divider.getAttribute('data-rinneread-zoomable')).toBeNull()
    expect(linked.getAttribute('data-rinneread-zoomable')).toBeNull()

    const resolved = resolveInspectableImage(illus, '異世界紀行')
    expect(resolved).not.toBeNull()
    expect(resolved?.src).toBe('blob:https://app.local/illus-1')
    expect(resolved?.caption).toBe('王都の全体図')
    expect(resolved?.alt).toBe('王都の地図')
    expect(resolved?.naturalWidth).toBe(1200)
    expect(resolved?.naturalHeight).toBe(1700)
    expect(resolved?.isObjectUrlOwned).toBe(false)
    expect(resolved?.suggestedFileName).toBe('異世界紀行-illustration')

    expect(resolveInspectableImage(linked, '異世界紀行')).toBeNull()
    expect(resolveInspectableImage(gaiji, '異世界紀行')).toBeNull()
  })

  it('extracts href directly from Japanese EPUB <svg><image> wrappers', () => {
    const doc = document.implementation.createHTMLDocument('cover')
    doc.body.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 1100 1600">
        <image width="1100" height="1600" xlink:href="blob:https://app.local/cover-jpg" />
      </svg>
    `
    const svg = doc.querySelector('svg')!
    const svgImage = doc.querySelector('image')!
    mockRect(svg, 500, 720)

    expect(isInspectableImageElement(svg)).toBe(true)

    const resolved = resolveInspectableImage(svgImage, '銀河鉄道の夜')
    expect(resolved).not.toBeNull()
    expect(resolved?.src).toBe('blob:https://app.local/cover-jpg')
    expect(resolved?.naturalWidth).toBe(1100)
    expect(resolved?.naturalHeight).toBe(1600)
    expect(resolved?.isObjectUrlOwned).toBe(false)
  })

  it('serializes standalone vector <svg> diagrams to owned object URLs', () => {
    const doc = document.implementation.createHTMLDocument('diagram')
    doc.body.innerHTML = `
      <svg id="chart" viewBox="0 0 400 300" aria-label="相関図">
        <circle cx="100" cy="100" r="40" />
        <line x1="140" y1="100" x2="260" y2="100" />
      </svg>
    `
    const svg = doc.getElementById('chart')!
    mockRect(svg, 400, 300)

    const origCreateObjectURL = URL.createObjectURL
    const createMock = vi.fn().mockReturnValue('blob:https://app.local/serialized-svg')
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createMock,
    })

    try {
      const resolved = resolveInspectableImage(svg.querySelector('circle'), 'Sample')
      expect(resolved).not.toBeNull()
      expect(resolved?.src).toBe('blob:https://app.local/serialized-svg')
      expect(resolved?.mimeHint).toBe('image/svg+xml')
      expect(resolved?.isObjectUrlOwned).toBe(true)
      expect(resolved?.caption).toBe('相関図')
      expect(createMock).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        writable: true,
        value: origCreateObjectURL,
      })
    }
  })

  it('ignores generic placeholder and bare-filename alt text', () => {
    const doc = document.implementation.createHTMLDocument('captions')
    doc.body.innerHTML = `
      <img id="bare" src="blob:1" alt="p001.jpg" />
      <img id="generic" src="blob:2" alt="Image" />
      <img id="real" src="blob:3" alt="城下町の風景" />
    `
    expect(extractImageCaption(doc.getElementById('bare')!)).toEqual({ caption: null, alt: null })
    expect(extractImageCaption(doc.getElementById('generic')!)).toEqual({
      caption: null,
      alt: null,
    })
    expect(extractImageCaption(doc.getElementById('real')!)).toEqual({
      caption: '城下町の風景',
      alt: '城下町の風景',
    })
  })
})

describe('imageViewer transform math & export utilities', () => {
  it('computes fitted dimensions and swaps available axes for 90°/270° rotation', () => {
    const upright = computeFittedDimensions({
      naturalWidth: 1600,
      naturalHeight: 800,
      maxStageWidth: 800,
      maxStageHeight: 600,
      rotationDeg: 0,
    })
    expect(upright).toEqual({ width: 800, height: 400 })

    const rotated = computeFittedDimensions({
      naturalWidth: 1600,
      naturalHeight: 800,
      maxStageWidth: 800,
      maxStageHeight: 600,
      rotationDeg: 90,
    })
    expect(rotated).toEqual({ width: 600, height: 300 })
  })

  it('clamps scale, rotation, and pan offsets accurately', () => {
    expect(clampScale(0.2)).toBe(MIN_ZOOM)
    expect(clampScale(12)).toBe(MAX_ZOOM)
    expect(rotateClockwise(270)).toBe(0)
    expect(rotateCounterClockwise(0)).toBe(270)

    expect(
      clampPan({
        offsetX: 120,
        offsetY: -80,
        scale: 1,
        fittedWidth: 600,
        fittedHeight: 400,
        viewportWidth: 1000,
        viewportHeight: 700,
        rotationDeg: 0,
      })
    ).toEqual({ offsetX: 0, offsetY: 0 })

    expect(
      clampPan({
        offsetX: 250,
        offsetY: -120,
        scale: 2,
        fittedWidth: 600,
        fittedHeight: 400,
        viewportWidth: 1000,
        viewportHeight: 700,
        rotationDeg: 0,
      })
    ).toEqual({ offsetX: 100, offsetY: -50 })
  })

  it('keeps the pointer coordinate anchored when zooming in and snaps back at 1x', () => {
    const zoomed = zoomAroundPoint({
      current: { scale: 1, offsetX: 0, offsetY: 0, rotationDeg: 0 },
      nextScale: 2,
      pointX: 100,
      pointY: -50,
      fittedWidth: 800,
      fittedHeight: 600,
      viewportWidth: 1000,
      viewportHeight: 700,
    })
    expect(zoomed.scale).toBe(2)
    expect(zoomed.offsetX).toBe(-100)
    expect(zoomed.offsetY).toBe(50)

    const reset = zoomAroundPoint({
      current: zoomed,
      nextScale: 1,
      pointX: 100,
      pointY: -50,
      fittedWidth: 800,
      fittedHeight: 600,
      viewportWidth: 1000,
      viewportHeight: 700,
    })
    expect(reset).toEqual({ scale: 1, offsetX: 0, offsetY: 0, rotationDeg: 0 })
  })

  it('maps MIME types, sanitizes filenames, and encodes base64 cleanly', () => {
    expect(mimeTypeToExtension('image/jpeg')).toBe('jpg')
    expect(mimeTypeToExtension('image/png; charset=binary')).toBe('png')
    expect(mimeTypeToExtension('image/webp')).toBe('webp')
    expect(mimeTypeToExtension('image/svg+xml')).toBe('svg')
    expect(mimeTypeToExtension(null)).toBe('png')

    expect(buildSuggestedImageFileName('本:タイトル/第1巻')).toBe('本 タイトル 第1巻-illustration')
    expect(buildSuggestedImageFileName('')).toBe('rinneread-illustration')

    expect(uint8ArrayToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe('iVBORw==')
  })
})
