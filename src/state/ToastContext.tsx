import { createContext, use, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

type ShowToast = (message: string) => void

const ToastActionContext = createContext<ShowToast | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null)
  const timerRef = useRef<number | undefined>(undefined)

  const showToast = useCallback((nextMessage: string) => {
    window.clearTimeout(timerRef.current)
    setMessage(nextMessage)
    timerRef.current = window.setTimeout(() => setMessage(null), 3200)
  }, [])

  useEffect(() => {
    return () => window.clearTimeout(timerRef.current)
  }, [])

  return (
    <ToastActionContext value={showToast}>
      {children}
      {message && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-ui-control border shadow-lg text-xs font-medium"
          style={{
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--accent)',
            color: 'var(--ink-primary)',
          }}
        >
          {message}
        </div>
      )}
    </ToastActionContext>
  )
}

export function useToast(): ShowToast {
  const showToast = use(ToastActionContext)
  if (!showToast) {
    throw new Error('useToast must be used within ToastProvider')
  }
  return showToast
}
