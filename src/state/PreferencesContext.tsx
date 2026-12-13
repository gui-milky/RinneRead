import { createContext, use, useCallback, useEffect, useMemo, useReducer, type ReactNode } from 'react'
import { DEFAULT_APP_PREFERENCES } from '@/engines/bookAppearance'
import { backend } from '@/services/backend'
import type {
  AccentColor,
  AppPreferences,
  AppPreferencesUpdate,
  ReaderFlow,
  ReaderTheme,
} from '@/types/models'

export interface PreferencesState {
  theme: ReaderTheme
  accentColor: AccentColor
  fontSizePx: number
  lineHeight: number
  fontFamily: string
  flow: ReaderFlow
  hoverLookupEnabled: boolean
  hydrated: boolean
}

type PreferencesAction =
  | { type: 'hydrate'; prefs: AppPreferences }
  | { type: 'mark_hydrated' }
  | { type: 'set_theme'; theme: ReaderTheme }
  | { type: 'set_accent_color'; accentColor: AccentColor }
  | { type: 'set_font_size'; fontSizePx: number }
  | { type: 'set_line_height'; lineHeight: number }
  | { type: 'set_font_family'; fontFamily: string }
  | { type: 'set_flow'; flow: ReaderFlow }
  | { type: 'set_hover_lookup'; enabled: boolean }

const INITIAL_PREFERENCES: PreferencesState = {
  theme: DEFAULT_APP_PREFERENCES.theme,
  accentColor: DEFAULT_APP_PREFERENCES.accentColor,
  fontSizePx: DEFAULT_APP_PREFERENCES.fontSizePx,
  lineHeight: DEFAULT_APP_PREFERENCES.lineHeight,
  fontFamily: DEFAULT_APP_PREFERENCES.fontFamily,
  flow: DEFAULT_APP_PREFERENCES.flow,
  hoverLookupEnabled: DEFAULT_APP_PREFERENCES.hoverLookupEnabled,
  hydrated: false,
}

function preferencesReducer(state: PreferencesState, action: PreferencesAction): PreferencesState {
  switch (action.type) {
    case 'hydrate':
      return {
        theme: action.prefs.theme,
        accentColor: action.prefs.accentColor ?? DEFAULT_APP_PREFERENCES.accentColor,
        fontSizePx: action.prefs.fontSizePx,
        lineHeight: action.prefs.lineHeight,
        fontFamily: action.prefs.fontFamily,
        flow: action.prefs.flow,
        hoverLookupEnabled: action.prefs.hoverLookupEnabled,
        hydrated: true,
      }
    case 'mark_hydrated':
      return { ...state, hydrated: true }
    case 'set_theme':
      return { ...state, theme: action.theme }
    case 'set_accent_color':
      return { ...state, accentColor: action.accentColor }
    case 'set_font_size':
      return { ...state, fontSizePx: action.fontSizePx }
    case 'set_line_height':
      return { ...state, lineHeight: action.lineHeight }
    case 'set_font_family':
      return { ...state, fontFamily: action.fontFamily }
    case 'set_flow':
      return { ...state, flow: action.flow }
    case 'set_hover_lookup':
      return { ...state, hoverLookupEnabled: action.enabled }
  }
}

export interface PreferencesContextValue extends PreferencesState {
  setTheme: (theme: ReaderTheme) => void
  setAccentColor: (accentColor: AccentColor) => void
  setFontSizePx: (size: number) => void
  setLineHeight: (lineHeight: number) => void
  setFontFamily: (fontFamily: string) => void
  setFlow: (flow: ReaderFlow) => void
  setHoverLookupEnabled: (enabled: boolean) => void
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null)

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(preferencesReducer, INITIAL_PREFERENCES)

  useEffect(() => {
    let cancelled = false
    backend
      .getAppPreferences()
      .then((prefs) => {
        if (!cancelled) dispatch({ type: 'hydrate', prefs })
      })
      .catch((err) => {
        console.error('Failed to load preferences:', err)
        if (!cancelled) dispatch({ type: 'mark_hydrated' })
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', state.theme)
  }, [state.theme])

  useEffect(() => {
    document.documentElement.setAttribute('data-accent', state.accentColor)
  }, [state.accentColor])

  const persist = useCallback((patch: AppPreferencesUpdate) => {
    backend
      .updateAppPreferences(patch)
      .catch((err) => console.error('Failed to save preferences:', err))
  }, [])

  const value = useMemo<PreferencesContextValue>(
    () => ({
      ...state,
      setTheme: (theme) => {
        dispatch({ type: 'set_theme', theme })
        persist({ theme })
      },
      setAccentColor: (accentColor) => {
        dispatch({ type: 'set_accent_color', accentColor })
        persist({ accentColor })
      },
      setFontSizePx: (fontSizePx) => {
        dispatch({ type: 'set_font_size', fontSizePx })
        persist({ fontSizePx })
      },
      setLineHeight: (lineHeight) => {
        dispatch({ type: 'set_line_height', lineHeight })
        persist({ lineHeight })
      },
      setFontFamily: (fontFamily) => {
        dispatch({ type: 'set_font_family', fontFamily })
        persist({ fontFamily })
      },
      setFlow: (flow) => {
        dispatch({ type: 'set_flow', flow })
        persist({ flow })
      },
      setHoverLookupEnabled: (enabled) => {
        dispatch({ type: 'set_hover_lookup', enabled })
        persist({ hoverLookupEnabled: enabled })
      },
    }),
    [state, persist]
  )

  return <PreferencesContext value={value}>{children}</PreferencesContext>
}

export function usePreferences(): PreferencesContextValue {
  const ctx = use(PreferencesContext)
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider')
  }
  return ctx
}
