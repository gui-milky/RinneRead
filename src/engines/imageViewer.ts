export type ImageRotation = 0 | 90 | 180 | 270

export interface InspectedImage {
  src: string
  alt: string | null
  caption: string | null
  naturalWidth: number
  naturalHeight: number
  mimeHint: string | null
  isObjectUrlOwned: boolean
  suggestedFileName: string
}

export interface ImageTransformState {
  scale: number
  offsetX: number
  offsetY: number
  rotationDeg: ImageRotation
}

export interface InspectableImageOptions {
  /**
   * When `true`, allows classifying images whose `getBoundingClientRect()` is `0 x 0`
   * (e.g. while `foliate-js` chapter iframes are still `display: none` during `onLoad`)
   * using intrinsic `naturalWidth`/`naturalHeight` or SVG `viewBox` dimensions.
   */
  allowHiddenRect?: boolean
}

export const MIN_ZOOM = 1
export const MAX_ZOOM = 5
export const CLICK_TOGGLE_ZOOM = 2
export const ZOOM_STEP = 0.25
export const DRAG_THRESHOLD_PX = 5
export const MIN_RENDERED_SIDE_PX = 48
export const MIN_RENDERED_LONG_EDGE_PX = 80
export const MIN_NATURAL_SIDE_PX = 24
export const MIN_NATURAL_LONG_EDGE_PX = 96

const IGNORED_ANCESTOR_SELECTOR = 'a[href], rt, rp, rtc, noscript, script, style'
const GAIJI_CLASS_REGEX = /\b(gaiji|glyph|emoji|icon)\b/i
const VECTOR_DRAWABLE_SELECTOR =
  'path, circle, ellipse, polygon, polyline, line, text, tspan, foreignObject'
const GENERIC_ALT_REGEX = /^(image|img|illustration|picture|photo|figure|graphic|icon|spacer)$/i
const BARE_FILENAME_REGEX = /^[\w./\\-]+\.(jpe?g|png|gif|webp|svg|avif|bmp)$/i

function isElementLike(node: unknown): node is Element {
  return (
    typeof node === 'object' &&
    node !== null &&
    (node as { nodeType?: number }).nodeType === 1 &&
    typeof (node as { tagName?: unknown }).tagName === 'string'
  )
}

/**
 * Resolves any DOM `EventTarget` (including nodes from a separate EPUB `<iframe>` realm
 * where `target instanceof window.Element` is always `false`) to its `Element`.
 */
export function toCrossRealmElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== 'object') return null
  if (isElementLike(target)) return target
  const parent = (target as { parentElement?: unknown }).parentElement
  return isElementLike(parent) ? parent : null
}

function getTagNameLower(el: Element): string {
  return (el.localName || el.tagName || '').toLowerCase()
}

function cleanCaptionText(raw: string | null | undefined): string | null {
  if (!raw) return null
  const normalized = raw.replace(/\s+/g, ' ').trim()
  if (!normalized) return null
  if (GENERIC_ALT_REGEX.test(normalized) || BARE_FILENAME_REGEX.test(normalized)) {
    return null
  }
  return normalized
}

function getSvgImageHref(imgEl: Element): string {
  return (
    imgEl.getAttribute('href') ||
    imgEl.getAttributeNS?.('http://www.w3.org/1999/xlink', 'href') ||
    imgEl.getAttribute('xlink:href') ||
    ''
  ).trim()
}

function parseSvgNumericAttr(value: string | null): number {
  if (!value) return 0
  const parsed = Number.parseFloat(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function getSvgIntrinsicDimensions(svgEl: Element): { width: number; height: number } {
  const viewBox = svgEl.getAttribute('viewBox')
  if (viewBox) {
    const parts = viewBox
      .trim()
      .split(/[\s,]+/)
      .map((p) => Number.parseFloat(p))
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      return { width: parts[2], height: parts[3] }
    }
  }
  const w = parseSvgNumericAttr(svgEl.getAttribute('width'))
  const h = parseSvgNumericAttr(svgEl.getAttribute('height'))
  if (w > 0 && h > 0) return { width: w, height: h }

  const innerImg = svgEl.querySelector('image')
  if (innerImg) {
    const iw = parseSvgNumericAttr(innerImg.getAttribute('width'))
    const ih = parseSvgNumericAttr(innerImg.getAttribute('height'))
    if (iw > 0 && ih > 0) return { width: iw, height: ih }
  }

  const rect = svgEl.getBoundingClientRect()
  return {
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
  }
}

function isInsideIgnoredContainer(el: Element): boolean {
  return Boolean(el.closest(IGNORED_ANCESTOR_SELECTOR))
}

function getElementClassString(el: Element): string {
  const cls = el.getAttribute('class')
  return typeof cls === 'string' ? cls : ''
}

function getImageSrc(img: HTMLImageElement): string {
  return (img.currentSrc || img.src || img.getAttribute('src') || '').trim()
}

/**
 * Determines whether an `<img>` or `<svg>` element inside an EPUB chapter is a
 * real illustration/diagram rather than an inline Japanese gaiji (外字), icon,
 * thin decorative divider, or hyperlink-wrapped graphic.
 *
 * Uses cross-realm-safe property inspection (never `instanceof Element`).
 */
export function isInspectableImageElement(
  el: Element,
  options: InspectableImageOptions = {}
): boolean {
  const { allowHiddenRect = false } = options
  const tag = getTagNameLower(el)
  if (tag !== 'img' && tag !== 'svg') return false
  if (isInsideIgnoredContainer(el)) return false

  const classStr = getElementClassString(el)
  const hasGaijiClass = GAIJI_CLASS_REGEX.test(classStr)
  const rect = el.getBoundingClientRect()
  const hasVisibleRect = rect.width > 0 && rect.height > 0

  if (hasVisibleRect) {
    if (rect.width < MIN_RENDERED_SIDE_PX || rect.height < MIN_RENDERED_SIDE_PX) {
      return false
    }
    const maxRendered = Math.max(rect.width, rect.height)
    if (maxRendered < MIN_RENDERED_LONG_EDGE_PX) {
      return false
    }
    if (hasGaijiClass && maxRendered < 96) {
      return false
    }
  } else if (!allowHiddenRect) {
    return false
  } else if (hasGaijiClass) {
    return false
  }

  if (tag === 'img') {
    const img = el as HTMLImageElement
    const src = getImageSrc(img)
    if (!src) return false

    const nw = Number(img.naturalWidth) || 0
    const nh = Number(img.naturalHeight) || 0
    if (nw > 0 && nh > 0) {
      if (Math.min(nw, nh) < MIN_NATURAL_SIDE_PX || Math.max(nw, nh) < MIN_NATURAL_LONG_EDGE_PX) {
        return false
      }
      return true
    }

    // If not yet decoded during a hidden onLoad pass, defer marking until its load event or post-layout pass
    return hasVisibleRect
  }

  // <svg>
  const svgImages = el.querySelectorAll('image')
  const hasContent =
    svgImages.length > 0
      ? Boolean(getSvgImageHref(svgImages[0]))
      : Boolean(el.querySelector(`${VECTOR_DRAWABLE_SELECTOR}, rect`))
  if (!hasContent) return false

  if (!hasVisibleRect) {
    const intrinsic = getSvgIntrinsicDimensions(el)
    if (
      intrinsic.width < MIN_RENDERED_SIDE_PX ||
      intrinsic.height < MIN_RENDERED_SIDE_PX ||
      Math.max(intrinsic.width, intrinsic.height) < MIN_RENDERED_LONG_EDGE_PX
    ) {
      return false
    }
  }

  return true
}

/**
 * Marks inspectable illustrations in a loaded EPUB chapter document (HTML or raw SVG spine item)
 * with `data-rinneread-zoomable="1"` (attribute-only, preserving EPUB CFIs) so the reader
 * stylesheet displays `cursor: zoom-in`.
 */
export function markInspectableImages(
  doc: Document,
  options: InspectableImageOptions = {}
): void {
  const root = doc.body ?? doc.documentElement
  if (!root || !isElementLike(root)) return

  const candidates: Element[] = []
  const rootTag = getTagNameLower(root)
  if (rootTag === 'svg' || rootTag === 'img') {
    candidates.push(root)
  } else {
    candidates.push(...Array.from(root.querySelectorAll('img, svg')))
  }

  for (const el of candidates) {
    const tag = getTagNameLower(el)
    if (tag === 'svg' && el.parentElement?.closest('svg')) {
      continue
    }
    const updateMark = () => {
      if (isInspectableImageElement(el, options)) {
        el.setAttribute('data-rinneread-zoomable', '1')
      } else {
        el.removeAttribute('data-rinneread-zoomable')
      }
    }
    updateMark()
    if (tag === 'img') {
      const img = el as HTMLImageElement
      if (!img.complete) {
        img.addEventListener('load', updateMark, { once: true })
      }
    }
  }
}

export function extractImageCaption(el: Element): { caption: string | null; alt: string | null } {
  let figureCaption: string | null = null
  const figure = el.closest('figure')
  const figcaption = figure?.querySelector('figcaption')
  if (figcaption) {
    const clone = figcaption.cloneNode(true) as Element
    clone.querySelectorAll('rt, rp').forEach((node) => node.remove())
    figureCaption = cleanCaptionText(clone.textContent)
  }

  let rawAlt: string | null = null
  if (getTagNameLower(el) === 'img') {
    rawAlt = cleanCaptionText(el.getAttribute('alt'))
  } else {
    rawAlt =
      cleanCaptionText(el.getAttribute('aria-label')) ??
      cleanCaptionText(el.querySelector('title')?.textContent)
  }

  return {
    caption: figureCaption ?? rawAlt,
    alt: rawAlt,
  }
}

export function buildSuggestedImageFileName(bookTitle?: string | null): string {
  const cleaned = (bookTitle ?? '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return cleaned ? `${cleaned}-illustration` : 'rinneread-illustration'
}

function serializeSvgToObjectUrl(svgEl: Element, width: number, height: number): string {
  const clone = svgEl.cloneNode(true) as Element
  if (!clone.getAttribute('xmlns')) {
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  }
  if (!clone.getAttribute('viewBox') && width > 0 && height > 0) {
    clone.setAttribute('viewBox', `0 0 ${width} ${height}`)
  }
  if (!clone.getAttribute('width') && width > 0) {
    clone.setAttribute('width', String(width))
  }
  if (!clone.getAttribute('height') && height > 0) {
    clone.setAttribute('height', String(height))
  }
  const SerializerCtor =
    (svgEl.ownerDocument?.defaultView as (Window & { XMLSerializer?: typeof XMLSerializer }) | null)
      ?.XMLSerializer ?? XMLSerializer
  const serialized = new SerializerCtor().serializeToString(clone)
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' })
  return URL.createObjectURL(blob)
}

function inferMimeHintFromSrc(src: string): string | null {
  const dataMatch = /^data:([^;,]+)/i.exec(src)
  if (dataMatch) return dataMatch[1].toLowerCase()
  const clean = src.split(/[?#]/)[0].toLowerCase()
  if (clean.endsWith('.jpg') || clean.endsWith('.jpeg')) return 'image/jpeg'
  if (clean.endsWith('.png')) return 'image/png'
  if (clean.endsWith('.webp')) return 'image/webp'
  if (clean.endsWith('.gif')) return 'image/gif'
  if (clean.endsWith('.svg')) return 'image/svg+xml'
  if (clean.endsWith('.avif')) return 'image/avif'
  return null
}

/**
 * Resolves a clicked target inside an EPUB chapter `<iframe>` into an `InspectedImage`
 * descriptor, safely handling cross-realm DOM nodes, standard raster `<img>`,
 * Japanese EPUB `<svg><image>` wrappers, and standalone vector `<svg>` diagrams.
 */
export function resolveInspectableImage(
  target: EventTarget | null,
  bookTitle?: string | null
): InspectedImage | null {
  const el = toCrossRealmElement(target)
  if (!el) return null

  if (isInsideIgnoredContainer(el)) return null

  const candidate = el.closest('img, svg')
  if (!candidate) return null

  let resolvedEl: Element = candidate
  if (getTagNameLower(resolvedEl) === 'svg') {
    while (resolvedEl.parentElement?.closest('svg')) {
      resolvedEl = resolvedEl.parentElement.closest('svg')!
    }
  }

  if (!isInspectableImageElement(resolvedEl, { allowHiddenRect: false })) {
    return null
  }

  const { caption, alt } = extractImageCaption(resolvedEl)
  const suggestedFileName = buildSuggestedImageFileName(bookTitle)

  if (getTagNameLower(resolvedEl) === 'img') {
    const img = resolvedEl as HTMLImageElement
    const src = getImageSrc(img)
    if (!src) return null
    const rect = img.getBoundingClientRect()
    return {
      src,
      alt,
      caption,
      naturalWidth: Number(img.naturalWidth) || Math.round(rect.width),
      naturalHeight: Number(img.naturalHeight) || Math.round(rect.height),
      mimeHint: inferMimeHintFromSrc(src),
      isObjectUrlOwned: false,
      suggestedFileName,
    }
  }

  const intrinsic = getSvgIntrinsicDimensions(resolvedEl)
  const svgImages = resolvedEl.querySelectorAll('image')
  const hasVectorDrawables = Boolean(resolvedEl.querySelector(VECTOR_DRAWABLE_SELECTOR))

  // Standard Japanese EPUB pattern: <svg><image xlink:href="blob:..." /></svg>
  if (svgImages.length === 1 && !hasVectorDrawables) {
    const href = getSvgImageHref(svgImages[0])
    if (!href) return null
    return {
      src: href,
      alt,
      caption,
      naturalWidth: intrinsic.width,
      naturalHeight: intrinsic.height,
      mimeHint: inferMimeHintFromSrc(href),
      isObjectUrlOwned: false,
      suggestedFileName,
    }
  }

  const objectUrl = serializeSvgToObjectUrl(resolvedEl, intrinsic.width, intrinsic.height)
  return {
    src: objectUrl,
    alt,
    caption,
    naturalWidth: intrinsic.width,
    naturalHeight: intrinsic.height,
    mimeHint: 'image/svg+xml',
    isObjectUrlOwned: true,
    suggestedFileName,
  }
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) return MIN_ZOOM
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale))
}

export function rotateClockwise(deg: ImageRotation): ImageRotation {
  return ((deg + 90) % 360) as ImageRotation
}

export function rotateCounterClockwise(deg: ImageRotation): ImageRotation {
  return ((deg + 270) % 360) as ImageRotation
}

export function isQuarterTurn(deg: ImageRotation): boolean {
  return deg === 90 || deg === 270
}

/**
 * Computes fitted (unrotated CSS box) dimensions inside the lightbox stage,
 * swapping axes for 90°/270° rotations so sideways double-page spreads expand cleanly.
 */
export function computeFittedDimensions(params: {
  naturalWidth: number
  naturalHeight: number
  maxStageWidth: number
  maxStageHeight: number
  rotationDeg: ImageRotation
  isVector?: boolean
}): { width: number; height: number } {
  const { naturalWidth, naturalHeight, maxStageWidth, maxStageHeight, rotationDeg, isVector } =
    params
  const safeMaxW = Math.max(120, maxStageWidth)
  const safeMaxH = Math.max(120, maxStageHeight)

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: Math.round(safeMaxW * 0.75), height: Math.round(safeMaxH * 0.75) }
  }

  const quarterTurn = isQuarterTurn(rotationDeg)
  const availW = quarterTurn ? safeMaxH : safeMaxW
  const availH = quarterTurn ? safeMaxW : safeMaxH

  const rawRatio = Math.min(availW / naturalWidth, availH / naturalHeight)
  const fitRatio = isVector ? rawRatio : Math.min(rawRatio, 2)

  return {
    width: Math.max(1, Math.round(naturalWidth * fitRatio)),
    height: Math.max(1, Math.round(naturalHeight * fitRatio)),
  }
}

/**
 * Clamps pan offsets so a zoomed image can reach every edge without sliding off-screen.
 */
export function clampPan(params: {
  offsetX: number
  offsetY: number
  scale: number
  fittedWidth: number
  fittedHeight: number
  viewportWidth: number
  viewportHeight: number
  rotationDeg: ImageRotation
}): { offsetX: number; offsetY: number } {
  const {
    offsetX,
    offsetY,
    scale,
    fittedWidth,
    fittedHeight,
    viewportWidth,
    viewportHeight,
    rotationDeg,
  } = params

  if (scale <= MIN_ZOOM + 0.001) {
    return { offsetX: 0, offsetY: 0 }
  }

  const quarterTurn = isQuarterTurn(rotationDeg)
  const visualW = (quarterTurn ? fittedHeight : fittedWidth) * scale
  const visualH = (quarterTurn ? fittedWidth : fittedHeight) * scale

  const maxX = Math.max(0, (visualW - viewportWidth) / 2)
  const maxY = Math.max(0, (visualH - viewportHeight) / 2)

  return {
    offsetX: Math.min(maxX, Math.max(-maxX, offsetX)),
    offsetY: Math.min(maxY, Math.max(-maxY, offsetY)),
  }
}

/**
 * Zooms toward `nextScale` while keeping `(pointX, pointY)` (relative to stage center)
 * anchored under the pointer.
 */
export function zoomAroundPoint(params: {
  current: ImageTransformState
  nextScale: number
  pointX: number
  pointY: number
  fittedWidth: number
  fittedHeight: number
  viewportWidth: number
  viewportHeight: number
}): ImageTransformState {
  const {
    current,
    nextScale,
    pointX,
    pointY,
    fittedWidth,
    fittedHeight,
    viewportWidth,
    viewportHeight,
  } = params

  const clampedScale = clampScale(nextScale)
  if (clampedScale <= MIN_ZOOM + 0.001) {
    return {
      ...current,
      scale: MIN_ZOOM,
      offsetX: 0,
      offsetY: 0,
    }
  }

  const ratio = clampedScale / current.scale
  const rawOffsetX = pointX - ratio * (pointX - current.offsetX)
  const rawOffsetY = pointY - ratio * (pointY - current.offsetY)

  const clamped = clampPan({
    offsetX: rawOffsetX,
    offsetY: rawOffsetY,
    scale: clampedScale,
    fittedWidth,
    fittedHeight,
    viewportWidth,
    viewportHeight,
    rotationDeg: current.rotationDeg,
  })

  return {
    ...current,
    scale: clampedScale,
    offsetX: clamped.offsetX,
    offsetY: clamped.offsetY,
  }
}

export function mimeTypeToExtension(mimeType: string | null | undefined): string {
  const normalized = (mimeType ?? '').split(';')[0].trim().toLowerCase()
  switch (normalized) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'image/svg+xml':
      return 'svg'
    case 'image/avif':
      return 'avif'
    default:
      return 'png'
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Failed to decode image'))
    img.src = src
  })
}

/**
 * Renders an image source onto an offscreen canvas with the active rotation applied
 * and returns a PNG Blob suitable for `ClipboardItem` or rotated file export.
 */
export async function renderImageToPngBlob(
  src: string,
  rotationDeg: ImageRotation
): Promise<Blob> {
  const img = await loadHtmlImage(src)
  const w = img.naturalWidth || img.width
  const h = img.naturalHeight || img.height
  if (w <= 0 || h <= 0) {
    throw new Error('Image has empty dimensions')
  }

  const quarterTurn = isQuarterTurn(rotationDeg)
  const canvas = document.createElement('canvas')
  canvas.width = quarterTurn ? h : w
  canvas.height = quarterTurn ? w : h

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable')
  }

  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((rotationDeg * Math.PI) / 180)
  ctx.drawImage(img, -w / 2, -h / 2, w, h)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed encoding image to PNG'))
    }, 'image/png')
  })
}

/**
 * Prepares image bytes for Save Image export:
 * - Unrotated (`0°`) or SVG: preserves original lossless bytes directly from `src`.
 * - Rotated raster (`90°`/`180°`/`270°`): exports a rotated PNG reflecting viewer orientation.
 */
export async function prepareImageForSave(
  src: string,
  rotationDeg: ImageRotation,
  mimeHint: string | null
): Promise<{ bytes: Uint8Array; extension: string; mimeType: string }> {
  const isSvg = mimeHint === 'image/svg+xml'
  if (rotationDeg === 0 || isSvg) {
    const res = await fetch(src)
    if (!res.ok) {
      throw new Error(`Failed reading image data (${res.status})`)
    }
    const blob = await res.blob()
    const mimeType = blob.type || mimeHint || 'image/png'
    const buf = await blob.arrayBuffer()
    return {
      bytes: new Uint8Array(buf),
      extension: mimeTypeToExtension(mimeType),
      mimeType,
    }
  }

  const pngBlob = await renderImageToPngBlob(src, rotationDeg)
  const buf = await pngBlob.arrayBuffer()
  return {
    bytes: new Uint8Array(buf),
    extension: 'png',
    mimeType: 'image/png',
  }
}
