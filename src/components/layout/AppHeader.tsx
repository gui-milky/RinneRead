import { Search, Settings, X } from 'lucide-react'
import { useGlobalSearch, useNavigation } from '@/state/NavigationContext'

export function AppHeader() {
  const { workspace, setWorkspace, openSettings, closeSettings } = useNavigation()
  const { globalSearchQuery, setGlobalSearchQuery } = useGlobalSearch()

  const searchPlaceholder =
    workspace === 'notes'
      ? 'Search notes…'
      : workspace === 'vocab'
        ? 'Search vocabulary…'
        : 'Search library…'

  const isSettingsActive = workspace === 'settings'

  return (
    <header
      className="h-14 shrink-0 px-bar-x flex items-center justify-between gap-4 border-b select-none"
      style={{
        backgroundColor: 'var(--bg-surface)',
        borderColor: 'var(--border-subtle)',
      }}
    >
      {/* Left Brand (aligned with 224px SideNav) */}
      <div className="w-52 shrink-0 flex items-center">
        <button
          type="button"
          onClick={() => setWorkspace('library')}
          className="flex items-center px-2 py-1 rounded-xl hover:opacity-85 transition-opacity cursor-pointer"
        >
          <span className="font-semibold text-base tracking-tight">
            RinneRead
          </span>
        </button>
      </div>

      {/* Center-Left Google Play Books Pill Search Bar */}
      <div className="flex-1 flex items-center">
        {!isSettingsActive && (
          <div className="relative w-full max-w-lg">
            <Search
              className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--ink-tertiary)' }}
            />
            <input
              type="search"
              aria-label={searchPlaceholder}
              value={globalSearchQuery}
              onChange={(e) => setGlobalSearchQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="search-input-custom-clear w-full h-9 pl-10 pr-8 rounded-full text-xs border outline-none transition-colors"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                borderColor: 'transparent',
                color: 'var(--ink-primary)',
              }}
            />
            {globalSearchQuery && (
              <button
                type="button"
                onClick={() => setGlobalSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full hover:opacity-80 cursor-pointer"
                style={{ color: 'var(--ink-tertiary)' }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Right: Clean Settings Gear Icon */}
      <div className="flex items-center justify-end shrink-0">
        <button
          type="button"
          onClick={() => (isSettingsActive ? closeSettings() : openSettings())}
          aria-label="Settings"
          title="Settings"
          className="w-9 h-9 rounded-full flex items-center justify-center border transition-colors cursor-pointer"
          style={{
            backgroundColor: isSettingsActive ? 'var(--accent-soft)' : 'transparent',
            borderColor: isSettingsActive ? 'var(--accent)' : 'transparent',
            color: isSettingsActive ? 'var(--accent-deep)' : 'var(--ink-secondary)',
          }}
        >
          <Settings className="w-4.5 h-4.5" />
        </button>
      </div>
    </header>
  )
}
