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
  paragraphSpacingEm: number
  marginTopPx: number
  marginBottomPx: number
  marginHorizontalPx: number
  fontFamily: string
  flow: ReaderFlow
  hoverLookupEnabled: boolean
  hydrated: boolean
}

type PreferencesAction =
  | { type: 'hydrate'; prefs: AppPreferences }
  | { type: 'mark_hydrated' }
  | { type: 'patch'; patch: AppPreferencesUpdate }

const INITIAL_PREFERENCES: PreferencesState = {
  theme: DEFAULT_APP_PREFERENCES.theme,
  accentColor: DEFAULT_APP_PREFERENCES.accentColor,
  fontSizePx: DEFAULT_APP_PREFERENCES.fontSizePx,
  lineHeight: DEFAULT_APP_PREFERENCES.lineHeight,
  paragraphSpacingEm: DEFAULT_APP_PREFERENCES.paragraphSpacingEm,
  marginTopPx: DEFAULT_APP_PREFERENCES.marginTopPx,
  marginBottomPx: DEFAULT_APP_PREFERENCES.marginBottomPx,
  marginHorizontalPx: DEFAULT_APP_PREFERENCES.marginHorizontalPx,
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
        paragraphSpacingEm:
          action.prefs.paragraphSpacingEm ?? DEFAULT_APP_PREFERENCES.paragraphSpacingEm,
        marginTopPx: action.prefs.marginTopPx ?? DEFAULT_APP_PREFERENCES.marginTopPx,
        marginBottomPx: action.prefs.marginBottomPx ?? DEFAULT_APP_PREFERENCES.marginBottomPx,
        marginHorizontalPx:
          action.prefs.marginHorizontalPx ?? DEFAULT_APP_PREFERENCES.marginHorizontalPx,
        fontFamily: action.prefs.fontFamily,
        flow: action.prefs.flow,
        hoverLookupEnabled: action.prefs.hoverLookupEnabled,
        hydrated: true,
      }
    case 'mark_hydrated':
      return { ...state, hydrated: true }
    case 'patch': {
      const definedPatch = Object.fromEntries(
        Object.entries(action.patch).filter(([, v]) => v !== undefined)
      ) as Partial<PreferencesState>
      return { ...state, ...definedPatch }
    }
  }
}

export interface PreferencesContextValue extends PreferencesState {
  updatePreferences: (patch: AppPreferencesUpdate) => void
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

  const updatePreferences = useCallback((patch: AppPreferencesUpdate) => {
    dispatch({ type: 'patch', patch })
    backend
      .updateAppPreferences(patch)
      .catch((err) => console.error('Failed to save preferences:', err))
  }, [])

  const value = useMemo<PreferencesContextValue>(
    () => ({
      ...state,
      updatePreferences,
      setTheme: (theme) => updatePreferences({ theme }),
      setAccentColor: (accentColor) => updatePreferences({ accentColor }),
      setFontSizePx: (fontSizePx) => updatePreferences({ fontSizePx }),
      setLineHeight: (lineHeight) => updatePreferences({ lineHeight }),
      setFontFamily: (fontFamily) => updatePreferences({ fontFamily }),
      setFlow: (flow) => updatePreferences({ flow }),
      setHoverLookupEnabled: (hoverLookupEnabled) => updatePreferences({ hoverLookupEnabled }),
    }),
    [state, updatePreferences]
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
