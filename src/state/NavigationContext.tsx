import { createContext, use, useCallback, useMemo, useReducer, useState, type ReactNode } from 'react'

export type PrimaryTab = 'library' | 'notes' | 'vocab'
export type ActiveWorkspace = PrimaryTab | 'reader' | 'settings'
export type SettingsSection = 'appearance' | 'vocabulary'

export interface NavigationState {
  workspace: ActiveWorkspace
  previousWorkspace: PrimaryTab
  settingsSection: SettingsSection
  activeBookHash: string | null
  pendingJumpCfi: string | null
}

export type NavigationAction =
  | { type: 'set_workspace'; workspace: ActiveWorkspace }
  | { type: 'open_settings'; section?: SettingsSection }
  | { type: 'close_settings' }
  | { type: 'set_settings_section'; section: SettingsSection }
  | { type: 'open_book'; bookHash: string; jumpCfi?: string | null }
  | { type: 'clear_pending_jump' }

export const INITIAL_NAVIGATION_STATE: NavigationState = {
  workspace: 'library',
  previousWorkspace: 'library',
  settingsSection: 'appearance',
  activeBookHash: null,
  pendingJumpCfi: null,
}

export function isPrimaryTab(workspace: ActiveWorkspace): workspace is PrimaryTab {
  return workspace === 'library' || workspace === 'notes' || workspace === 'vocab'
}

export function navigationReducer(
  state: NavigationState,
  action: NavigationAction
): NavigationState {
  switch (action.type) {
    case 'set_workspace': {
      const previousWorkspace = isPrimaryTab(state.workspace)
        ? state.workspace
        : state.previousWorkspace
      return {
        ...state,
        workspace: action.workspace,
        previousWorkspace,
      }
    }
    case 'open_settings': {
      const previousWorkspace = isPrimaryTab(state.workspace)
        ? state.workspace
        : state.previousWorkspace
      return {
        ...state,
        workspace: 'settings',
        previousWorkspace,
        settingsSection: action.section ?? state.settingsSection,
      }
    }
    case 'close_settings':
      return {
        ...state,
        workspace: state.previousWorkspace,
      }
    case 'set_settings_section':
      return {
        ...state,
        settingsSection: action.section,
      }
    case 'open_book': {
      const previousWorkspace = isPrimaryTab(state.workspace)
        ? state.workspace
        : state.previousWorkspace
      return {
        ...state,
        workspace: 'reader',
        previousWorkspace,
        activeBookHash: action.bookHash,
        pendingJumpCfi: action.jumpCfi ?? null,
      }
    }
    case 'clear_pending_jump':
      return {
        ...state,
        pendingJumpCfi: null,
      }
  }
}

export interface NavigationContextValue extends NavigationState {
  setWorkspace: (workspace: ActiveWorkspace) => void
  openSettings: (section?: SettingsSection) => void
  closeSettings: () => void
  setSettingsSection: (section: SettingsSection) => void
  openBook: (bookHash: string, jumpCfi?: string | null) => void
  clearPendingJump: () => void
}

export interface GlobalSearchContextValue {
  globalSearchQuery: string
  setGlobalSearchQuery: (query: string) => void
}

const NavigationContext = createContext<NavigationContextValue | null>(null)
const GlobalSearchContext = createContext<GlobalSearchContextValue | null>(null)

export function NavigationProvider({ children }: { children: ReactNode }) {
  const [nav, dispatch] = useReducer(navigationReducer, INITIAL_NAVIGATION_STATE)
  const [globalSearchQuery, setGlobalSearchQuery] = useState('')

  const setWorkspace = useCallback(
    (workspace: ActiveWorkspace) => {
      if (isPrimaryTab(workspace) && workspace !== nav.workspace) {
        setGlobalSearchQuery('')
      }
      dispatch({ type: 'set_workspace', workspace })
    },
    [nav.workspace]
  )

  const openSettings = useCallback((section?: SettingsSection) => {
    dispatch({ type: 'open_settings', section })
  }, [])

  const closeSettings = useCallback(() => {
    dispatch({ type: 'close_settings' })
  }, [])

  const setSettingsSection = useCallback((section: SettingsSection) => {
    dispatch({ type: 'set_settings_section', section })
  }, [])

  const openBook = useCallback((bookHash: string, jumpCfi?: string | null) => {
    dispatch({ type: 'open_book', bookHash, jumpCfi })
  }, [])

  const clearPendingJump = useCallback(() => {
    dispatch({ type: 'clear_pending_jump' })
  }, [])

  const navValue = useMemo<NavigationContextValue>(
    () => ({
      ...nav,
      setWorkspace,
      openSettings,
      closeSettings,
      setSettingsSection,
      openBook,
      clearPendingJump,
    }),
    [nav, setWorkspace, openSettings, closeSettings, setSettingsSection, openBook, clearPendingJump]
  )

  const searchValue = useMemo<GlobalSearchContextValue>(
    () => ({ globalSearchQuery, setGlobalSearchQuery }),
    [globalSearchQuery]
  )

  return (
    <NavigationContext value={navValue}>
      <GlobalSearchContext value={searchValue}>{children}</GlobalSearchContext>
    </NavigationContext>
  )
}

export function useNavigation(): NavigationContextValue {
  const ctx = use(NavigationContext)
  if (!ctx) {
    throw new Error('useNavigation must be used within NavigationProvider')
  }
  return ctx
}

export function useGlobalSearch(): GlobalSearchContextValue {
  const ctx = use(GlobalSearchContext)
  if (!ctx) {
    throw new Error('useGlobalSearch must be used within NavigationProvider')
  }
  return ctx
}
