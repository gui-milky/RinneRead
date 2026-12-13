export type PageTurnDirection = 'next' | 'prev'

export interface WheelSample {
  deltaX: number
  deltaY: number
  deltaMode: number
  timestamp: number
}

export interface WheelPaginatorOptions {
  thresholdPx?: number
  cooldownMs?: number
  gestureResetMs?: number
  inertiaGapMs?: number
  discreteGapMs?: number
}

/**
 * Normalizes WheelEvent deltas across pixel (0), line (1), and page (2) deltaMode values.
 */
export function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 33
  if (deltaMode === 2) return delta * 400
  return delta
}

/**
 * Creates a snappy, mode-independent page-turn controller for paginated EPUB reading.
 * Follows Horizontal direction in all writing modes:
 * - Scroll down (deltaY > 0) or swipe right (deltaX > 0) -> next page
 * - Scroll up (deltaY < 0) or swipe left (deltaX < 0) -> previous page
 *
 * Discrete mouse-wheel notches flip cleanly at up to 1 page per cooldown window, while
 * continuous precision-trackpad momentum streams are suppressed so 1 flick turns 1 page.
 */
export function createWheelPaginator(options: WheelPaginatorOptions = {}) {
  const {
    thresholdPx = 40,
    cooldownMs = 110,
    gestureResetMs = 220,
    inertiaGapMs = 100,
    discreteGapMs = 45,
  } = options

  let accumulated = 0
  let accumulatedDir: PageTurnDirection | null = null
  let lastEventTime: number | null = null
  let lastAbsDelta = 0
  let lastTurnTime: number | null = null
  let lastTurnDir: PageTurnDirection | null = null
  let inInertiaTail = false

  const reset = () => {
    accumulated = 0
    accumulatedDir = null
    lastEventTime = null
    lastAbsDelta = 0
    lastTurnTime = null
    lastTurnDir = null
    inInertiaTail = false
  }

  const consume = (sample: WheelSample): PageTurnDirection | null => {
    const dx = normalizeWheelDelta(sample.deltaX, sample.deltaMode)
    const dy = normalizeWheelDelta(sample.deltaY, sample.deltaMode)
    const signed = Math.abs(dy) >= Math.abs(dx) ? dy : dx
    const absDelta = Math.abs(signed)
    if (absDelta < 0.5) return null

    const dir: PageTurnDirection = signed > 0 ? 'next' : 'prev'

    // Defensively recover if a non-monotonic timestamp is ever supplied
    if (lastEventTime !== null && sample.timestamp < lastEventTime) {
      reset()
    }

    const gap = lastEventTime !== null ? sample.timestamp - lastEventTime : Infinity
    const prevAbsDelta = lastAbsDelta
    lastAbsDelta = absDelta
    lastEventTime = sample.timestamp

    if (inInertiaTail) {
      const paused = gap >= inertiaGapMs
      const reversed = dir !== lastTurnDir
      const pastCooldown = lastTurnTime !== null && sample.timestamp - lastTurnTime >= cooldownMs
      const discreteTick =
        sample.deltaMode !== 0 || (gap >= discreteGapMs && absDelta >= thresholdPx)
      const reaccelerated = absDelta > prevAbsDelta * 1.35

      if (!paused && !reversed && !(pastCooldown && (discreteTick || reaccelerated))) {
        return null
      }
      inInertiaTail = false
      accumulated = 0
      accumulatedDir = null
    }

    if (lastTurnTime !== null && sample.timestamp - lastTurnTime < cooldownMs) {
      if (dir === lastTurnDir) {
        accumulated = 0
        accumulatedDir = null
        return null
      }
    }

    if (gap >= gestureResetMs || accumulatedDir !== dir) {
      accumulated = 0
      accumulatedDir = dir
    }

    accumulated += absDelta

    if (accumulated >= thresholdPx) {
      accumulated = 0
      accumulatedDir = null
      lastTurnTime = sample.timestamp
      lastTurnDir = dir
      inInertiaTail = sample.deltaMode === 0
      return dir
    }

    return null
  }

  return { consume, reset }
}
