export interface ReadingLocation {
  cfi: string
  progress: number
  chapterTitle: string | null
}

export interface ProgressCommit {
  lastCfi: string
  progress: number
  lastChapter: string | null
  readingTimeDeltaMs: number
}

export interface ReadingSessionTrackerOptions {
  saveThresholdMs?: number
  reflowGuardMs?: number
  now?: () => number
}

export interface ReadingSessionTracker {
  beginRestore: (initialSavedCfi: string | null) => void
  finishRestore: (landedCfi?: string | null) => void
  markAppearanceReflow: () => void
  onRelocate: (loc: ReadingLocation) => void
  setVisible: (visible: boolean) => void
  tick: () => ProgressCommit | null
  flush: () => ProgressCommit | null
  getLiveCfi: () => string | null
  getCumulativeDwellMs: () => number
}

/**
 * Pure reading-position state machine that accumulates active visible reading dwell time
 * across page turns before committing `lastCfi`, while guarding against initial CFI restore
 * and typography reflow relocations.
 */
export function createReadingSessionTracker(
  options: ReadingSessionTrackerOptions = {}
): ReadingSessionTracker {
  const {
    saveThresholdMs = 2000,
    reflowGuardMs = 400,
    now = () => Date.now(),
  } = options

  let isRestoring = false
  let reflowUntil = 0
  let visible = true
  let lastSavedCfi: string | null = null
  let liveCfi: string | null = null
  let pendingLocation: ReadingLocation | null = null
  let cumulativeDwellMs = 0
  let lastTickAt: number | null = null

  const accumulateElapsed = (timestamp: number) => {
    if (pendingLocation !== null && visible && lastTickAt !== null) {
      cumulativeDwellMs += Math.max(0, timestamp - lastTickAt)
      lastTickAt = timestamp
    }
  }

  const beginRestore = (initialSavedCfi: string | null) => {
    isRestoring = true
    reflowUntil = 0
    lastSavedCfi = initialSavedCfi
    liveCfi = initialSavedCfi
    pendingLocation = null
    cumulativeDwellMs = 0
    lastTickAt = null
  }

  const finishRestore = (landedCfi?: string | null) => {
    isRestoring = false
    if (landedCfi) {
      liveCfi = landedCfi
      if (lastSavedCfi === null) {
        lastSavedCfi = landedCfi
      }
    }
    pendingLocation = null
    cumulativeDwellMs = 0
    lastTickAt = null
  }

  const markAppearanceReflow = () => {
    reflowUntil = now() + reflowGuardMs
  }

  const onRelocate = (loc: ReadingLocation) => {
    const t = now()
    liveCfi = loc.cfi

    if (isRestoring || t < reflowUntil) {
      return
    }

    if (loc.cfi === lastSavedCfi) {
      pendingLocation = null
      cumulativeDwellMs = 0
      lastTickAt = null
      return
    }

    accumulateElapsed(t)
    pendingLocation = loc
    if (visible && lastTickAt === null) {
      lastTickAt = t
    }
  }

  const setVisible = (nextVisible: boolean) => {
    const t = now()
    if (visible === nextVisible) return
    if (!nextVisible) {
      accumulateElapsed(t)
      lastTickAt = null
      visible = false
    } else {
      visible = true
      if (pendingLocation !== null) {
        lastTickAt = t
      }
    }
  }

  const tick = (): ProgressCommit | null => {
    if (!pendingLocation) return null
    const t = now()
    if (visible) {
      if (lastTickAt !== null) {
        cumulativeDwellMs += Math.max(0, t - lastTickAt)
      }
      lastTickAt = t
    }

    if (cumulativeDwellMs >= saveThresholdMs) {
      const commit: ProgressCommit = {
        lastCfi: pendingLocation.cfi,
        progress: pendingLocation.progress,
        lastChapter: pendingLocation.chapterTitle,
        readingTimeDeltaMs: Math.round(cumulativeDwellMs),
      }
      lastSavedCfi = pendingLocation.cfi
      pendingLocation = null
      cumulativeDwellMs = 0
      lastTickAt = null
      return commit
    }

    return null
  }

  const flush = (): ProgressCommit | null => tick()

  return {
    beginRestore,
    finishRestore,
    markAppearanceReflow,
    onRelocate,
    setVisible,
    tick,
    flush,
    getLiveCfi: () => liveCfi,
    getCumulativeDwellMs: () => cumulativeDwellMs,
  }
}
