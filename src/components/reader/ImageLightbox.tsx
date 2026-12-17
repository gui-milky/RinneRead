import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Download, Minus, Plus, RotateCw, X } from 'lucide-react'
import {
  CLICK_TOGGLE_ZOOM,
  DRAG_THRESHOLD_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  ZOOM_STEP,
  clampPan,
  computeFittedDimensions,
  prepareImageForSave,
  renderImageToPngBlob,
  rotateClockwise,
  rotateCounterClockwise,
  zoomAroundPoint,
  type ImageTransformState,
  type InspectedImage,
} from '@/engines/imageViewer'
import { backend } from '@/services/backend'

interface ImageLightboxProps {
  image: InspectedImage | null
  onClose: () => void
}

const INITIAL_TRANSFORM: ImageTransformState = {
  scale: MIN_ZOOM,
  offsetX: 0,
  offsetY: 0,
  rotationDeg: 0,
}

const KEYBOARD_PAN_STEP_PX = 80

let supportsDisplayTransitionCache: boolean | undefined

function canTransitionDisplay(): boolean {
  if (supportsDisplayTransitionCache !== undefined) return supportsDisplayTransitionCache
  if (
    typeof window === 'undefined' ||
    !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
    !document.body
  ) {
    return false
  }
  const probe = document.createElement('div')
  probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;'
  document.body.appendChild(probe)
  getComputedStyle(probe).display
  probe.style.display = 'none'
  supportsDisplayTransitionCache = getComputedStyle(probe).display === 'block'
  probe.remove()
  return supportsDisplayTransitionCache
}

function supportsTopLayerExit(): boolean {
  return Boolean(
    typeof window !== 'undefined' &&
      window.CSS?.supports?.('overlay', 'auto') &&
      canTransitionDisplay()
  )
}

async function closeTopLayerDialog(dialog: HTMLDialogElement): Promise<void> {
  if (!dialog.open) return
  if (!supportsTopLayerExit()) {
    dialog.setAttribute('data-closing', '')
    const animations = dialog.getAnimations?.({ subtree: true }) ?? []
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => window.setTimeout(r, 350)),
      ])
    }
    if (!dialog.hasAttribute('data-closing')) return
    dialog.removeAttribute('data-closing')
  }
  if (dialog.open) {
    dialog.close()
  }
}

export function ImageLightbox({ image, onClose }: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  const [transform, setTransform] = useState<ImageTransformState>(INITIAL_TRANSFORM)
  const [isDragging, setIsDragging] = useState(false)
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }))
  const [decodedSize, setDecodedSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  })
  const [copyState, setCopyState] = useState<'idle' | 'copying' | 'copied'>('idle')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const feedbackTimerRef = useRef<number | undefined>(undefined)
  const pointerStateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    startOffsetX: number
    startOffsetY: number
    moved: boolean
    targetKind: 'backdrop' | 'image'
  } | null>(null)

  const isOpen = image !== null
  const naturalWidth = decodedSize.width || image?.naturalWidth || 0
  const naturalHeight = decodedSize.height || image?.naturalHeight || 0
  const isVector = image?.mimeHint === 'image/svg+xml'

  const hudVerticalReserve = image?.caption ? 168 : 136
  const fitted = computeFittedDimensions({
    naturalWidth,
    naturalHeight,
    maxStageWidth: stageSize.width - 96,
    maxStageHeight: stageSize.height - hudVerticalReserve,
    rotationDeg: transform.rotationDeg,
    isVector,
  })

  const showEphemeralStatus = useCallback((msg: string) => {
    window.clearTimeout(feedbackTimerRef.current)
    setStatusMessage(msg)
    feedbackTimerRef.current = window.setTimeout(() => setStatusMessage(null), 2600)
  }, [])

  // Reset transform and feedback whenever a new image opens
  useEffect(() => {
    setTransform(INITIAL_TRANSFORM)
    setIsDragging(false)
    setDecodedSize({
      width: image?.naturalWidth ?? 0,
      height: image?.naturalHeight ?? 0,
    })
    setCopyState('idle')
    setSaveState('idle')
    setStatusMessage(null)
    pointerStateRef.current = null
  }, [image])

  useEffect(() => {
    return () => window.clearTimeout(feedbackTimerRef.current)
  }, [])

  // Synchronize native <dialog> modal open/close state
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (image) {
      dialog.removeAttribute('data-closing')
      if (!dialog.open) {
        dialog.showModal()
      }
    } else if (dialog.open) {
      dialog.removeAttribute('data-closing')
      dialog.close()
    }
  }, [image])

  // Track viewport size for responsive fit-to-screen & pan clamping
  useEffect(() => {
    if (!isOpen) return
    const updateSize = () => {
      const stage = stageRef.current
      setStageSize({
        width: stage?.clientWidth || window.innerWidth,
        height: stage?.clientHeight || window.innerHeight,
      })
    }
    updateSize()
    window.addEventListener('resize', updateSize)
    return () => window.removeEventListener('resize', updateSize)
  }, [isOpen])

  // Re-clamp pan offsets if viewport resizes while zoomed
  useEffect(() => {
    if (!isOpen) return
    setTransform((prev) => {
      const clamped = clampPan({
        offsetX: prev.offsetX,
        offsetY: prev.offsetY,
        scale: prev.scale,
        fittedWidth: fitted.width,
        fittedHeight: fitted.height,
        viewportWidth: stageSize.width,
        viewportHeight: stageSize.height,
        rotationDeg: prev.rotationDeg,
      })
      if (clamped.offsetX === prev.offsetX && clamped.offsetY === prev.offsetY) {
        return prev
      }
      return { ...prev, offsetX: clamped.offsetX, offsetY: clamped.offsetY }
    })
  }, [isOpen, fitted.width, fitted.height, stageSize.width, stageSize.height])

  const requestClose = useCallback(() => {
    const dialog = dialogRef.current
    if (!dialog || !dialog.open) {
      onClose()
      return
    }
    void closeTopLayerDialog(dialog)
  }, [onClose])

  // Animate native Esc close on engines without CSS top-layer exit transitions
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const onCancel = (e: Event) => {
      if (!supportsTopLayerExit()) {
        e.preventDefault()
        void closeTopLayerDialog(dialog)
      }
    }
    dialog.addEventListener('cancel', onCancel)
    return () => dialog.removeEventListener('cancel', onCancel)
  }, [])

  const applyZoom = useCallback(
    (nextScale: number, pointX = 0, pointY = 0) => {
      setTransform((prev) =>
        zoomAroundPoint({
          current: prev,
          nextScale,
          pointX,
          pointY,
          fittedWidth: fitted.width,
          fittedHeight: fitted.height,
          viewportWidth: stageSize.width,
          viewportHeight: stageSize.height,
        })
      )
    },
    [fitted.width, fitted.height, stageSize.width, stageSize.height]
  )

  const handleZoomIn = useCallback(() => {
    applyZoom(transform.scale + ZOOM_STEP)
  }, [applyZoom, transform.scale])

  const handleZoomOut = useCallback(() => {
    applyZoom(transform.scale - ZOOM_STEP)
  }, [applyZoom, transform.scale])

  const handleReset = useCallback(() => {
    setTransform(INITIAL_TRANSFORM)
  }, [])

  const handleRotate = useCallback((counterClockwise = false) => {
    setTransform((prev) => ({
      scale: MIN_ZOOM,
      offsetX: 0,
      offsetY: 0,
      rotationDeg: counterClockwise
        ? rotateCounterClockwise(prev.rotationDeg)
        : rotateClockwise(prev.rotationDeg),
    }))
  }, [])

  // Cursor-anchored mouse-wheel zoom + scroll isolation from Reader underneath
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || !isOpen) return

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()

      const deltaY =
        e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
      if (Math.abs(deltaY) < 0.5) return

      const stage = stageRef.current
      const rect = stage?.getBoundingClientRect()
      const pointX = rect ? e.clientX - (rect.left + rect.width / 2) : 0
      const pointY = rect ? e.clientY - (rect.top + rect.height / 2) : 0

      const factor = Math.min(1.35, Math.max(0.75, Math.exp(-deltaY * 0.0022)))

      setTransform((prev) =>
        zoomAroundPoint({
          current: prev,
          nextScale: prev.scale * factor,
          pointX,
          pointY,
          fittedWidth: fitted.width,
          fittedHeight: fitted.height,
          viewportWidth: stageSize.width,
          viewportHeight: stageSize.height,
        })
      )
    }

    dialog.addEventListener('wheel', onWheel, { passive: false })
    return () => dialog.removeEventListener('wheel', onWheel)
  }, [isOpen, fitted.width, fitted.height, stageSize.width, stageSize.height])

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDialogElement>) => {
    if (e.key === 'Escape') {
      return
    }

    if (e.key === '+' || e.key === '=') {
      e.preventDefault()
      e.stopPropagation()
      handleZoomIn()
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault()
      e.stopPropagation()
      handleZoomOut()
    } else if (e.key === '0') {
      e.preventDefault()
      e.stopPropagation()
      handleReset()
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault()
      e.stopPropagation()
      handleRotate(e.shiftKey)
    } else if (
      e.key === 'ArrowLeft' ||
      e.key === 'ArrowRight' ||
      e.key === 'ArrowUp' ||
      e.key === 'ArrowDown'
    ) {
      e.preventDefault()
      e.stopPropagation()
      if (transform.scale <= MIN_ZOOM + 0.001) return
      const dx =
        e.key === 'ArrowLeft'
          ? KEYBOARD_PAN_STEP_PX
          : e.key === 'ArrowRight'
            ? -KEYBOARD_PAN_STEP_PX
            : 0
      const dy =
        e.key === 'ArrowUp'
          ? KEYBOARD_PAN_STEP_PX
          : e.key === 'ArrowDown'
            ? -KEYBOARD_PAN_STEP_PX
            : 0
      setTransform((prev) => {
        const clamped = clampPan({
          offsetX: prev.offsetX + dx,
          offsetY: prev.offsetY + dy,
          scale: prev.scale,
          fittedWidth: fitted.width,
          fittedHeight: fitted.height,
          viewportWidth: stageSize.width,
          viewportHeight: stageSize.height,
          rotationDeg: prev.rotationDeg,
        })
        return { ...prev, offsetX: clamped.offsetX, offsetY: clamped.offsetY }
      })
    }
  }

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const targetEl = e.target as HTMLElement | null
    if (targetEl?.closest('[data-lightbox-hud="true"]')) return

    const clickedImage = Boolean(
      imgRef.current &&
        (e.target === imgRef.current || targetEl?.closest('[data-lightbox-image="true"]'))
    )

    pointerStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: transform.offsetX,
      startOffsetY: transform.offsetY,
      moved: false,
      targetKind: clickedImage ? 'image' : 'backdrop',
    }

    if (clickedImage && transform.scale > MIN_ZOOM + 0.001) {
      setIsDragging(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Ignore capture errors in synthetic test environments
      }
    }
  }

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current
    if (!state || state.pointerId !== e.pointerId) return

    const dx = e.clientX - state.startX
    const dy = e.clientY - state.startY
    if (!state.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      state.moved = true
    }

    if (state.targetKind === 'image' && transform.scale > MIN_ZOOM + 0.001 && state.moved) {
      setTransform((prev) => {
        const clamped = clampPan({
          offsetX: state.startOffsetX + dx,
          offsetY: state.startOffsetY + dy,
          scale: prev.scale,
          fittedWidth: fitted.width,
          fittedHeight: fitted.height,
          viewportWidth: stageSize.width,
          viewportHeight: stageSize.height,
          rotationDeg: prev.rotationDeg,
        })
        return { ...prev, offsetX: clamped.offsetX, offsetY: clamped.offsetY }
      })
    }
  }

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointerStateRef.current
    if (!state || state.pointerId !== e.pointerId) return
    pointerStateRef.current = null
    setIsDragging(false)

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Ignore release errors
    }

    if (state.moved) return

    if (state.targetKind === 'backdrop') {
      requestClose()
      return
    }

    // Clean click on image toggles Fit (1x) <-> 2x zoom centered on the clicked spot
    const rect = stageRef.current?.getBoundingClientRect()
    const pointX = rect ? e.clientX - (rect.left + rect.width / 2) : 0
    const pointY = rect ? e.clientY - (rect.top + rect.height / 2) : 0
    const nextScale = transform.scale > MIN_ZOOM + 0.05 ? MIN_ZOOM : CLICK_TOGGLE_ZOOM
    applyZoom(nextScale, pointX, pointY)
  }

  const handleStagePointerCancel = () => {
    pointerStateRef.current = null
    setIsDragging(false)
  }

  const handleCopyImage = async () => {
    if (!image || copyState === 'copying') return
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.write ||
      typeof ClipboardItem === 'undefined'
    ) {
      showEphemeralStatus('Image clipboard copy is not supported in this environment.')
      return
    }
    setCopyState('copying')
    try {
      const pngBlob = await renderImageToPngBlob(image.src, transform.rotationDeg)
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
      setCopyState('copied')
      window.setTimeout(() => setCopyState('idle'), 1600)
    } catch (err) {
      console.error('Failed to copy image:', err)
      setCopyState('idle')
      showEphemeralStatus('Could not copy image to clipboard.')
    }
  }

  const handleSaveImage = async () => {
    if (!image || saveState === 'saving') return
    setSaveState('saving')
    try {
      const { bytes, extension, mimeType } = await prepareImageForSave(
        image.src,
        transform.rotationDeg,
        image.mimeHint
      )
      const saved = await backend.saveBinaryFile(
        `${image.suggestedFileName}.${extension}`,
        extension,
        bytes,
        mimeType
      )
      if (saved) {
        setSaveState('saved')
        window.setTimeout(() => setSaveState('idle'), 1600)
      } else {
        setSaveState('idle')
      }
    } catch (err) {
      console.error('Failed to save image:', err)
      setSaveState('idle')
      showEphemeralStatus('Could not save image.')
    }
  }

  const zoomPercent = Math.round(transform.scale * 100)
  const isZoomed = transform.scale > MIN_ZOOM + 0.001
  const isModified = isZoomed || transform.rotationDeg !== 0

  return (
    <dialog
      ref={dialogRef}
      aria-label="Image viewer"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onKeyDown={handleKeyDown}
      className="image-lightbox-dialog select-none"
    >
      {image && (
        <div
          ref={stageRef}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerCancel}
          className="relative flex-1 w-full h-full flex items-center justify-center overflow-hidden"
          style={{
            cursor: isDragging ? 'grabbing' : 'default',
            touchAction: 'none',
          }}
        >
          {/* Top-right Close Button */}
          <button
            type="button"
            autoFocus
            data-lightbox-hud="true"
            onClick={requestClose}
            aria-label="Close image viewer"
            title="Close (Escape)"
            className="absolute top-4 right-4 z-20 h-9 w-9 rounded-full border shadow-lg flex items-center justify-center cursor-pointer transition-opacity hover:opacity-90"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderColor: 'var(--border-strong)',
              color: 'var(--ink-primary)',
            }}
          >
            <X className="w-4 h-4" />
          </button>

          {/* Transformed Image Frame */}
          <div
            data-lightbox-image="true"
            className="relative flex items-center justify-center rounded-md shadow-2xl"
            style={{
              width: `${fitted.width}px`,
              height: `${fitted.height}px`,
              transform: `translate3d(${transform.offsetX}px, ${transform.offsetY}px, 0) scale(${transform.scale}) rotate(${transform.rotationDeg}deg)`,
              transformOrigin: 'center center',
              transition: isDragging ? 'none' : 'transform 140ms ease-out',
              cursor: isDragging ? 'grabbing' : isZoomed ? 'grab' : 'zoom-in',
              backgroundColor: isVector ? 'var(--bg-surface)' : 'transparent',
            }}
          >
            <img
              ref={imgRef}
              src={image.src}
              alt={image.alt ?? image.caption ?? 'Book illustration'}
              draggable={false}
              onLoad={(e) => {
                const nw = e.currentTarget.naturalWidth
                const nh = e.currentTarget.naturalHeight
                if (nw > 0 && nh > 0) {
                  setDecodedSize({ width: nw, height: nh })
                }
              }}
              className="w-full h-full object-contain block pointer-events-auto rounded-md"
            />
          </div>

          {/* Ephemeral Inline Status (inside top-layer dialog so never hidden behind backdrop) */}
          {statusMessage && (
            <div
              role="status"
              aria-live="polite"
              data-lightbox-hud="true"
              className="absolute top-4 left-1/2 -translate-x-1/2 z-20 px-3.5 py-2 rounded-ui-control border shadow-lg text-xs font-medium"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--accent)',
                color: 'var(--ink-primary)',
              }}
            >
              {statusMessage}
            </div>
          )}

          {/* Bottom Floating Caption + Controls Pill */}
          <div
            data-lightbox-hud="true"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 max-w-[calc(100vw-32px)]"
          >
            {image.caption && (
              <div
                className="px-3.5 py-1.5 rounded-ui-control border shadow-md text-xs text-center max-w-xl leading-relaxed"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--ink-primary)',
                }}
              >
                {image.caption}
              </div>
            )}

            <div
              className="flex items-center gap-1 px-2 py-1.5 rounded-ui-control border shadow-xl text-xs"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                borderColor: 'var(--border-strong)',
                color: 'var(--ink-primary)',
              }}
            >
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={transform.scale <= MIN_ZOOM + 0.001}
                aria-label="Zoom out"
                title="Zoom Out (-)"
                className="p-1.5 rounded-lg cursor-pointer hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed"
                style={{ color: 'var(--ink-primary)' }}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handleReset}
                disabled={!isModified}
                aria-label="Reset zoom and rotation"
                title="Reset View (0)"
                className="px-2 py-1 rounded-lg tabular-nums font-medium min-w-[52px] text-center cursor-pointer hover:opacity-85 disabled:opacity-70 disabled:cursor-default"
                style={{
                  backgroundColor: isModified ? 'var(--accent-soft)' : 'transparent',
                  color: isModified ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                }}
              >
                {zoomPercent}%
              </button>

              <button
                type="button"
                onClick={handleZoomIn}
                disabled={transform.scale >= MAX_ZOOM - 0.001}
                aria-label="Zoom in"
                title="Zoom In (+)"
                className="p-1.5 rounded-lg cursor-pointer hover:opacity-80 disabled:opacity-35 disabled:cursor-not-allowed"
                style={{ color: 'var(--ink-primary)' }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>

              <span
                aria-hidden="true"
                className="w-px h-4 mx-1"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              />

              <button
                type="button"
                onClick={() => handleRotate(false)}
                aria-label="Rotate image 90 degrees clockwise"
                title="Rotate 90° (R)"
                className="px-2 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer hover:opacity-80"
                style={{ color: 'var(--ink-primary)' }}
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Rotate</span>
              </button>

              <span
                aria-hidden="true"
                className="w-px h-4 mx-1"
                style={{ backgroundColor: 'var(--border-subtle)' }}
              />

              <button
                type="button"
                onClick={() => void handleCopyImage()}
                disabled={copyState === 'copying'}
                aria-label="Copy image to clipboard"
                title="Copy Image"
                className="px-2 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer hover:opacity-80 disabled:opacity-50"
                style={{
                  backgroundColor: copyState === 'copied' ? 'var(--accent-soft)' : 'transparent',
                  color: copyState === 'copied' ? 'var(--accent-deep)' : 'var(--ink-primary)',
                }}
              >
                {copyState === 'copied' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Image</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleSaveImage()}
                disabled={saveState === 'saving'}
                aria-label="Save image to file"
                title="Save Image"
                className="px-2 py-1 rounded-lg flex items-center gap-1.5 cursor-pointer hover:opacity-80 disabled:opacity-50"
                style={{
                  backgroundColor: saveState === 'saved' ? 'var(--accent-soft)' : 'transparent',
                  color: saveState === 'saved' ? 'var(--accent-deep)' : 'var(--ink-primary)',
                }}
              >
                {saveState === 'saved' ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Saved</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5" />
                    <span>Save Image</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </dialog>
  )
}
