// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { BookCover, isRenderableCoverUrl } from '@/components/library/BookCover'

// Enable React act() environment in Vitest/jsdom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function toBase64SvgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${btoa(svg)}`
}

describe('isRenderableCoverUrl', () => {
  it('accepts valid raster data URLs and self-contained SVG data URLs', () => {
    expect(isRenderableCoverUrl('data:image/jpeg;base64,/9j/4AAQSkZJRg==')).toBe(true)
    expect(isRenderableCoverUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true)
    expect(
      isRenderableCoverUrl(
        toBase64SvgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')
      )
    ).toBe(true)
    expect(
      isRenderableCoverUrl(
        toBase64SvgDataUrl(
          '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>'
        )
      )
    ).toBe(true)
  })

  it('rejects null, empty, invalid schemes, and external-reference SVG cover wrappers', () => {
    expect(isRenderableCoverUrl(null)).toBe(false)
    expect(isRenderableCoverUrl(undefined)).toBe(false)
    expect(isRenderableCoverUrl('   ')).toBe(false)
    expect(isRenderableCoverUrl('javascript:alert(1)')).toBe(false)
    expect(isRenderableCoverUrl('data:text/html;base64,PGh0bWw+PC9odG1sPg==')).toBe(false)
    expect(
      isRenderableCoverUrl(
        toBase64SvgDataUrl(
          '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image xlink:href="images/cover.jpg"/></svg>'
        )
      )
    ).toBe(false)
    expect(isRenderableCoverUrl('data:image/svg+xml;base64,!!!not-base64!!!')).toBe(false)
  })
})

describe('BookCover component', () => {
  let container: HTMLDivElement | null = null
  let root: ReturnType<typeof createRoot> | null = null

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount()
      })
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
  })

  function mount(props: { coverDataUrl: string | null; title: string; variant?: 'card' | 'thumbnail' }) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    act(() => {
      root?.render(createElement(BookCover, props))
    })
    return container
  }

  it('renders the spiral SVG placeholder when coverDataUrl is null', () => {
    const el = mount({ coverDataUrl: null, title: 'Sample Book', variant: 'card' })
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('svg[data-book-cover-placeholder="true"]')).not.toBeNull()
  })

  it('falls back to the spiral SVG placeholder when the cover image fires an error event', () => {
    const el = mount({
      coverDataUrl: 'data:image/jpeg;base64,/9j/corrupt',
      title: 'Broken Cover Book',
      variant: 'thumbnail',
    })

    const img = el.querySelector('img')
    expect(img).not.toBeNull()
    expect(el.querySelector('svg[data-book-cover-placeholder="true"]')).toBeNull()

    act(() => {
      img?.dispatchEvent(new Event('error'))
    })

    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('svg[data-book-cover-placeholder="true"]')).not.toBeNull()
  })

  it('renders the spiral placeholder immediately for unrenderable external-ref SVG covers', () => {
    const badSvgUrl = toBase64SvgDataUrl(
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="cover.jpg"/></svg>'
    )
    const el = mount({ coverDataUrl: badSvgUrl, title: 'Wrapper Cover Book' })
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('svg[data-book-cover-placeholder="true"]')).not.toBeNull()
  })
})
