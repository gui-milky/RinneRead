import { describe, expect, it } from 'vitest'
import { createWheelPaginator, normalizeWheelDelta } from '@/engines/wheelPaginator'

describe('normalizeWheelDelta', () => {
  it('converts pixel, line, and page wheel delta modes to pixel units', () => {
    expect(normalizeWheelDelta(100, 0)).toBe(100)
    expect(normalizeWheelDelta(3, 1)).toBe(99)
    expect(normalizeWheelDelta(-2, 2)).toBe(-800)
  })
})

describe('createWheelPaginator', () => {
  it('flips one page per standard mouse wheel notch with snappy cooldown and uniform polarity', () => {
    const paginator = createWheelPaginator()

    // Scroll down -> next
    expect(
      paginator.consume({ deltaX: 0, deltaY: 100, deltaMode: 0, timestamp: 100 })
    ).toBe('next')
    // Within 110ms cooldown: ignored
    expect(
      paginator.consume({ deltaX: 0, deltaY: 100, deltaMode: 0, timestamp: 170 })
    ).toBeNull()
    // After 110ms cooldown: brisk notch flips immediately
    expect(
      paginator.consume({ deltaX: 0, deltaY: 100, deltaMode: 0, timestamp: 220 })
    ).toBe('next')
    // Scroll up -> prev
    expect(
      paginator.consume({ deltaX: 0, deltaY: -100, deltaMode: 0, timestamp: 350 })
    ).toBe('prev')
    // Line-mode mouse wheel (deltaMode === 1): down -> next, up -> prev
    expect(
      paginator.consume({ deltaX: 0, deltaY: 3, deltaMode: 1, timestamp: 500 })
    ).toBe('next')
    expect(
      paginator.consume({ deltaX: 0, deltaY: -3, deltaMode: 1, timestamp: 620 })
    ).toBe('prev')
  })

  it('keeps brisk smooth/high-res mouse wheel ticks responsive without inertia-tail trapping', () => {
    const paginator = createWheelPaginator()

    // 50px notches every 120ms (previously below 80px threshold & 90px impulse)
    expect(
      paginator.consume({ deltaX: 0, deltaY: 50, deltaMode: 0, timestamp: 100 })
    ).toBe('next')
    expect(
      paginator.consume({ deltaX: 0, deltaY: 50, deltaMode: 0, timestamp: 220 })
    ).toBe('next')
    expect(
      paginator.consume({ deltaX: 0, deltaY: 50, deltaMode: 0, timestamp: 340 })
    ).toBe('next')

    // Fast 60ms spin: intermediate tick within 110ms cooldown ignored, next discrete tick at 120ms turns
    expect(
      paginator.consume({ deltaX: 0, deltaY: 50, deltaMode: 0, timestamp: 400 })
    ).toBeNull()
    expect(
      paginator.consume({ deltaX: 0, deltaY: 50, deltaMode: 0, timestamp: 460 })
    ).toBe('next')
  })

  it('turns exactly one page on a precision trackpad flick and suppresses its inertia tail', () => {
    const paginator = createWheelPaginator()
    const turns: Array<'next' | 'prev'> = []

    // Ramp up + 30 continuous decaying momentum events every 16ms (~500ms total)
    const deltas = [
      22, 34, 48, 42, 36, 30, 25, 22, 19, 17, 15, 13, 12, 10, 9, 8, 7, 6, 5, 4, 4, 3, 3, 2, 2, 2, 1,
      1, 1, 1,
    ]
    let t = 100
    for (const d of deltas) {
      const res = paginator.consume({
        deltaX: 0,
        deltaY: d,
        deltaMode: 0,
        timestamp: t,
      })
      if (res) turns.push(res)
      t += 16
    }

    expect(turns).toEqual(['next'])

    // After a >= 100ms pause, a new deliberate swipe flips cleanly
    expect(
      paginator.consume({ deltaX: 0, deltaY: 25, deltaMode: 0, timestamp: t + 120 })
    ).toBeNull()
    expect(
      paginator.consume({ deltaX: 0, deltaY: 25, deltaMode: 0, timestamp: t + 136 })
    ).toBe('next')
  })

  it('suppresses decaying tail even on a hard trackpad flick starting above threshold', () => {
    const paginator = createWheelPaginator()
    const turns: Array<'next' | 'prev'> = []

    const hardFlick = [45, 80, 95, 88, 78, 70, 64, 58, 52, 46, 40, 34, 28, 22, 16, 10, 6, 3]
    let t = 100
    for (const d of hardFlick) {
      const res = paginator.consume({ deltaX: 0, deltaY: d, deltaMode: 0, timestamp: t })
      if (res) turns.push(res)
      t += 16
    }

    expect(turns).toEqual(['next'])
  })

  it('handles horizontal swipes, ignores tiny micro-jitters, and recovers from non-monotonic timestamps', () => {
    const paginator = createWheelPaginator()

    expect(
      paginator.consume({ deltaX: 12, deltaY: 0, deltaMode: 0, timestamp: 100 })
    ).toBeNull()
    expect(
      paginator.consume({ deltaX: 15, deltaY: 0, deltaMode: 0, timestamp: 120 })
    ).toBeNull()

    // Horizontal swipe right (positive deltaX) -> next; swipe left (negative deltaX) -> prev
    expect(
      paginator.consume({ deltaX: 50, deltaY: 0, deltaMode: 0, timestamp: 350 })
    ).toBe('next')
    expect(
      paginator.consume({ deltaX: -50, deltaY: 0, deltaMode: 0, timestamp: 500 })
    ).toBe('prev')

    // Defensively recovers if a lower timestamp arrives
    expect(
      paginator.consume({ deltaX: 0, deltaY: 60, deltaMode: 0, timestamp: 50 })
    ).toBe('next')
  })
})
