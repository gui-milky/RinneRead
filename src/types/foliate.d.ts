declare module '@foliate/view.js' {
  export interface FoliateBook {
    dir?: 'ltr' | 'rtl'
    toc?: Array<{ label: string; href: string; subitems?: Array<{ label: string; href: string }> }>
    metadata?: { title?: string; author?: string; language?: string }
    rendition?: { layout?: string }
    sections: Array<{ id: string; linear?: string; cfi?: string }>
  }

  export type FoliateRangeLike = Range | { getClientRects(): DOMRectList | DOMRect[] }

  export interface FoliateOverlayer {
    add(
      key: string,
      range: FoliateRangeLike | ((root: Document | ShadowRoot) => FoliateRangeLike),
      draw: (rects: DOMRectList | DOMRect[], options?: Record<string, unknown>) => SVGElement,
      options?: Record<string, unknown>
    ): void
    remove(key: string): void
    redraw(): void
  }

  export interface FoliateRenderer extends HTMLElement {
    scrolled?: boolean
    isVertical?: boolean
    scrollByDelta?(delta: number): boolean
    setStyles?(css: string): void
    setAttribute(name: string, value: string): void
    getContents(): Array<{ index: number; doc: Document; overlayer?: FoliateOverlayer }>
    goTo(target: unknown): Promise<void>
  }

  export interface ResolvedNavigation {
    index: number
    anchor?: (doc: Document) => Range | Element | null
  }

  export interface FoliateLocation {
    cfi?: string
    fraction?: number
    tocItem?: { label?: string; href?: string }
    index?: number
    range?: Range
  }

  export function makeBook(file: File | Blob | string): Promise<FoliateBook>
  export class View extends HTMLElement {
    book: FoliateBook
    renderer: FoliateRenderer
    isFixedLayout: boolean
    lastLocation: FoliateLocation | null
    open(book: FoliateBook | File | Blob | string): Promise<void>
    close(): void
    init(opts: { lastLocation?: string; showTextStart?: boolean }): Promise<void>
    goTo(target: string | number | { fraction: number }): Promise<ResolvedNavigation | undefined>
    goToFraction(frac: number): Promise<void>
    prev(distance?: number): Promise<void>
    next(distance?: number): Promise<void>
    goLeft(): Promise<void>
    goRight(): Promise<void>
    getCFI(index: number, range?: Range): string
    resolveCFI(cfi: string): ResolvedNavigation | undefined
    addAnnotation(
      annotation: { value: string; color?: string; noteId?: string },
      remove?: boolean
    ): Promise<{ index: number; label: string } | undefined>
    deleteAnnotation(annotation: { value: string }): Promise<unknown>
    deselect(): void
    search(opts: { query: string; index?: number }): AsyncGenerator<
      | {
          progress?: number
          label?: string
          subitems?: Array<{
            cfi: string
            excerpt: { pre: string; match: string; post: string }
            label?: string
          }>
        }
      | 'done'
    >
    clearSearch(): void
  }
}

declare module '@foliate/overlayer.js' {
  export class Overlayer {
    static highlight(rects: DOMRect[], options?: { color?: string }): SVGElement
    static underline(rects: DOMRect[], options?: { color?: string; width?: number }): SVGElement
    static squiggly(rects: DOMRect[], options?: { color?: string }): SVGElement
    static outline(rects: DOMRect[], options?: { color?: string }): SVGElement
  }
}

declare module '@foliate/epubcfi.js' {
  export function parse(cfi: string): unknown
  export function collapse(cfi: string, toEnd?: boolean): string
  export function compare(a: string, b: string): number
  export function fromRange(range: Range, filter?: (node: Node) => number): string
  export function toRange(doc: Document, parts: unknown, filter?: (node: Node) => number): Range | null
  export const defaultFilter: (node: Node) => number
}
