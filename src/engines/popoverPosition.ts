export interface Rect {
  top: number
  left: number
  bottom: number
  right: number
}

export interface Size {
  width: number
  height: number
}

export type PopoverPlacement = 'bottom' | 'top' | 'left' | 'right'

export interface DictionaryLayoutResult {
  popover: {
    top: number
    left: number
    width: number
    maxHeight: number
    placement: PopoverPlacement
  }
  toolbar: {
    top: number
    left: number
    placement: 'top' | 'bottom'
  }
}

const EDGE_PAD = 12
const ANCHOR_GAP = 10
const TOOLBAR_GAP = 8

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min
  return Math.min(Math.max(value, min), max)
}

/**
 * Computes non-overlapping, viewport-clamped coordinates for both the floating
 * DictionaryPopover and the SelectionToolbar around the selected/hovered word.
 */
export function computeDictionaryLayout(params: {
  anchorRect: Rect
  canvasSize: Size
  popoverSize?: Size
  toolbarSize?: Size
  showToolbar?: boolean
  isVertical: boolean
}): DictionaryLayoutResult {
  const {
    anchorRect,
    canvasSize,
    popoverSize = { width: 356, height: 320 },
    toolbarSize = { width: 340, height: 40 },
    showToolbar = true,
    isVertical,
  } = params

  const canvasW = Math.max(320, canvasSize.width)
  const canvasH = Math.max(240, canvasSize.height)

  const basePopoverW = Math.min(popoverSize.width, Math.max(240, canvasW - EDGE_PAD * 2))
  const clampedToolbarW = Math.min(toolbarSize.width, Math.max(200, canvasW - EDGE_PAD * 2))

  if (!isVertical) {
    const spaceBelow = canvasH - anchorRect.bottom - ANCHOR_GAP - EDGE_PAD
    const spaceAbove = anchorRect.top - ANCHOR_GAP - EDGE_PAD

    let popoverTop: number
    let popoverMaxHeight: number
    let popoverPlacement: PopoverPlacement
    let toolbarTop: number
    let toolbarPlacement: 'top' | 'bottom'

    if (spaceBelow >= popoverSize.height || spaceBelow >= spaceAbove) {
      popoverPlacement = 'bottom'
      const canPlaceToolbarAbove =
        !showToolbar || anchorRect.top >= toolbarSize.height + TOOLBAR_GAP + EDGE_PAD
      if (canPlaceToolbarAbove) {
        toolbarPlacement = 'top'
        toolbarTop = Math.max(EDGE_PAD, anchorRect.top - toolbarSize.height - TOOLBAR_GAP)
        popoverMaxHeight = Math.max(140, Math.min(popoverSize.height, spaceBelow))
        popoverTop = anchorRect.bottom + ANCHOR_GAP
      } else {
        toolbarPlacement = 'bottom'
        toolbarTop = anchorRect.bottom + TOOLBAR_GAP
        popoverTop = toolbarTop + toolbarSize.height + ANCHOR_GAP
        const remainingBelow = Math.max(120, canvasH - EDGE_PAD - popoverTop)
        popoverMaxHeight = Math.min(popoverSize.height, remainingBelow)
      }
    } else {
      popoverPlacement = 'top'
      popoverMaxHeight = Math.max(140, Math.min(popoverSize.height, spaceAbove))
      popoverTop = Math.max(EDGE_PAD, anchorRect.top - ANCHOR_GAP - popoverMaxHeight)

      toolbarPlacement = 'bottom'
      toolbarTop = clamp(
        anchorRect.bottom + TOOLBAR_GAP,
        anchorRect.bottom + TOOLBAR_GAP,
        Math.max(anchorRect.bottom + TOOLBAR_GAP, canvasH - EDGE_PAD - toolbarSize.height)
      )
    }

    const popoverLeft = clamp(
      anchorRect.left,
      EDGE_PAD,
      Math.max(EDGE_PAD, canvasW - EDGE_PAD - basePopoverW)
    )
    const toolbarLeft = clamp(
      anchorRect.left,
      EDGE_PAD,
      Math.max(EDGE_PAD, canvasW - EDGE_PAD - clampedToolbarW)
    )

    return {
      popover: {
        top: Math.round(popoverTop),
        left: Math.round(popoverLeft),
        width: Math.round(basePopoverW),
        maxHeight: Math.round(popoverMaxHeight),
        placement: popoverPlacement,
      },
      toolbar: {
        top: Math.round(toolbarTop),
        left: Math.round(toolbarLeft),
        placement: toolbarPlacement,
      },
    }
  }

  // Vertical Right-to-Left mode: place dictionary cleanly to the left or right of the column
  const spaceLeft = anchorRect.left - ANCHOR_GAP - EDGE_PAD
  const spaceRight = canvasW - anchorRect.right - ANCHOR_GAP - EDGE_PAD

  let popoverPlacement: PopoverPlacement
  let popoverWidth: number
  let popoverLeft: number

  if (spaceLeft >= basePopoverW || spaceLeft >= spaceRight) {
    popoverPlacement = 'left'
    popoverWidth = Math.min(basePopoverW, Math.max(200, spaceLeft))
    popoverLeft = Math.max(EDGE_PAD, anchorRect.left - ANCHOR_GAP - popoverWidth)
  } else {
    popoverPlacement = 'right'
    popoverWidth = Math.min(basePopoverW, Math.max(200, spaceRight))
    popoverLeft = Math.min(
      anchorRect.right + ANCHOR_GAP,
      Math.max(EDGE_PAD, canvasW - EDGE_PAD - popoverWidth)
    )
  }

  const minPopoverTop = showToolbar ? EDGE_PAD + toolbarSize.height + TOOLBAR_GAP : EDGE_PAD
  const popoverMaxHeight = Math.min(
    popoverSize.height,
    Math.max(160, canvasH - minPopoverTop - EDGE_PAD)
  )
  const popoverTop = clamp(
    anchorRect.top,
    minPopoverTop,
    Math.max(minPopoverTop, canvasH - EDGE_PAD - popoverMaxHeight)
  )

  const toolbarPlacement: 'top' | 'bottom' = 'top'
  const toolbarTop = popoverTop - toolbarSize.height - TOOLBAR_GAP
  const toolbarLeft = clamp(
    popoverLeft,
    EDGE_PAD,
    Math.max(EDGE_PAD, canvasW - EDGE_PAD - clampedToolbarW)
  )

  return {
    popover: {
      top: Math.round(popoverTop),
      left: Math.round(popoverLeft),
      width: Math.round(popoverWidth),
      maxHeight: Math.round(popoverMaxHeight),
      placement: popoverPlacement,
    },
    toolbar: {
      top: Math.round(toolbarTop),
      left: Math.round(toolbarLeft),
      placement: toolbarPlacement,
    },
  }
}
