import { useEffect, useRef } from 'react'
import { Palette, X } from 'lucide-react'
import { THEME_LIST } from '@/theme/appearance'
import type { ReaderTheme } from '@/types/models'

interface ThemePopoverProps {
  activeTheme: ReaderTheme
  onSelectTheme: (theme: ReaderTheme) => void
  onClose: () => void
}

export function ThemePopover({ activeTheme, onSelectTheme, onClose }: ThemePopoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (!target) return
      if (containerRef.current?.contains(target)) return
      if (target.closest('[data-theme-trigger="true"]')) return
      onClose()
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [onClose])

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Theme"
      data-reader-overlay="true"
      onMouseDown={(e) => e.stopPropagation()}
      className="absolute top-2 right-4 z-40 w-[280px] max-w-[calc(100%-24px)] rounded-ui-card border p-panel space-y-group shadow-xl"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-strong)',
        boxShadow: 'var(--dialog-shadow)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <Palette className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent-deep)' }} />
          <span>Theme</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close theme popover"
          title="Close (Escape)"
          className="p-1 rounded-md hover:opacity-80 cursor-pointer shrink-0"
          style={{ color: 'var(--ink-tertiary)' }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1.5">
        {THEME_LIST.map((t) => {
          const active = activeTheme === t.id
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onSelectTheme(t.id)}
              className="py-1.5 px-2 rounded-ui-control border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              style={{
                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                color: active ? 'var(--accent-deep)' : 'var(--ink-secondary)',
              }}
            >
              <span
                aria-hidden="true"
                className="w-3 h-3 rounded-full border shrink-0"
                style={{
                  backgroundColor: t.ui.canvas,
                  borderColor: t.ui.inkPrimary,
                }}
              />
              <span>{t.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
