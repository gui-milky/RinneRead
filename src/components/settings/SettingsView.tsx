import {
  ArrowLeft,
  BookOpenText,
  Check,
  Download,
  Palette,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { useNavigation } from '@/state/NavigationContext'
import { usePreferences } from '@/state/PreferencesContext'
import { useDictionaryAdmin } from '@/hooks/useDictionaryAdmin'
import { TypographyControls } from '@/components/ui/TypographyControls'
import { ACCENT_OPTIONS, THEME_LIST } from '@/theme/appearance'

export function SettingsView() {
  const { settingsSection, setSettingsSection, closeSettings } = useNavigation()

  const {
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    fontFamily,
    fontSizePx,
    lineHeight,
    paragraphSpacingEm,
    marginTopPx,
    marginBottomPx,
    marginHorizontalPx,
    updatePreferences,
    hoverLookupEnabled,
    setHoverLookupEnabled,
  } = usePreferences()

  const {
    dictionaries,
    nlpStatus,
    checkingUpdates,
    downloadingPackId,
    removingPackId,
    downloadProgress,
    checkForUpdates,
    downloadOrUpdateDictionary,
    removeDictionary,
  } = useDictionaryAdmin()

  const formatMegabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`

  return (
    <main className="flex-1 overflow-y-auto px-page-x py-page-y">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Clean Header with Back */}
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={closeSettings}
              className="px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 border cursor-pointer hover:opacity-85"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--ink-secondary)',
              }}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <h1 className="font-jp-serif text-2xl font-semibold tracking-tight">Settings</h1>
          </div>

          {/* Section Switcher: Appearance | Vocabulary */}
          <div
            className="flex items-center p-1 rounded-full border"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
            }}
            role="tablist"
            aria-label="Settings sections"
          >
            <button
              type="button"
              role="tab"
              aria-selected={settingsSection === 'appearance'}
              onClick={() => setSettingsSection('appearance')}
              className="px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              style={{
                backgroundColor:
                  settingsSection === 'appearance' ? 'var(--accent-soft)' : 'transparent',
                color:
                  settingsSection === 'appearance'
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <Palette className="w-3.5 h-3.5" />
              <span>Appearance</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={settingsSection === 'vocabulary'}
              onClick={() => setSettingsSection('vocabulary')}
              className="px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              style={{
                backgroundColor:
                  settingsSection === 'vocabulary' ? 'var(--accent-soft)' : 'transparent',
                color:
                  settingsSection === 'vocabulary'
                    ? 'var(--accent-deep)'
                    : 'var(--ink-secondary)',
              }}
            >
              <BookOpenText className="w-3.5 h-3.5" />
              <span>Vocabulary</span>
            </button>
          </div>
        </div>

        {/* APPEARANCE SECTION: Themes + Default Japanese Typography */}
        {settingsSection === 'appearance' && (
          <div className="space-y-6">
            {/* Themes */}
            <section
              className="rounded-ui-card p-card border space-y-section"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold">Theme</h2>
                <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Choose the surface palette across library, notes, and reading canvas.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {THEME_LIST.map((t) => {
                  const selected = theme === t.id
                  const previewAccent = t.pastels[accentColor].base
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className="text-left rounded-ui-card p-panel border-2 transition-all cursor-pointer relative"
                      style={{
                        backgroundColor: t.ui.surface,
                        borderColor: selected ? 'var(--accent-deep)' : t.ui.canvas,
                        color: t.ui.inkPrimary,
                      }}
                    >
                      <div className="flex items-center justify-between mb-3">
                        <span className="text-sm font-semibold">
                          {t.label} · {t.jaLabel}
                        </span>
                        {selected && (
                          <span
                            className="w-5 h-5 rounded-full flex items-center justify-center"
                            style={{
                              backgroundColor: 'var(--accent-soft)',
                              color: 'var(--accent-deep)',
                            }}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                      </div>
                      <div
                        className="rounded-ui-control p-group text-xs border"
                        style={{
                          backgroundColor: t.ui.canvas,
                          borderColor: t.ui.borderSubtle,
                        }}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: previewAccent }}
                          />
                          <span className="font-semibold">春の古書店</span>
                        </div>
                        <div className="opacity-75 text-[11px]">
                          優しい春の風が吹き込んだ。
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              {/* Accent Color Selector */}
              <div
                className="pt-section border-t space-y-group"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold">Accent Color</h3>
                  <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                    Applied consistently to buttons, active controls, and navigation highlights.
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label="Accent Color"
                  className="grid grid-cols-2 sm:grid-cols-5 gap-2.5"
                >
                  {ACCENT_OPTIONS.map((opt) => {
                    const selected = accentColor === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setAccentColor(opt.id)}
                        className="px-3 py-2 rounded-ui-control border text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        style={{
                          backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
                          color: selected ? 'var(--accent-deep)' : 'var(--ink-secondary)',
                        }}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-3.5 h-3.5 rounded-full border shrink-0"
                            style={{
                              backgroundColor: opt.swatch,
                              borderColor: opt.border,
                            }}
                          />
                          <span className="truncate">{opt.label}</span>
                        </span>
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              </div>
            </section>

            {/* Typography */}
            <section
              className="rounded-ui-card p-card border space-y-section"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="space-y-1">
                <h2 className="text-base font-semibold">
                  Typography
                </h2>
                <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Applied when opening books in the reader.
                </p>
              </div>

              <TypographyControls
                idPrefix="settings"
                layout="grid"
                values={{
                  fontFamily,
                  fontSizePx,
                  lineHeight,
                  paragraphSpacingEm,
                  marginTopPx,
                  marginBottomPx,
                  marginHorizontalPx,
                }}
                onChange={updatePreferences}
              />

              <div
                className="rounded-ui-control p-panel border"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  fontFamily,
                  fontSize: `${fontSizePx}px`,
                  lineHeight,
                }}
              >
                <p style={{ margin: 0, marginBottom: `${paragraphSpacingEm}em` }}>
                  四月の静かな午後、古い<ruby>木造<rt>もくぞう</rt></ruby>の古書店の窓を開けると、優しい春の風がそっと吹き込んだ。
                </p>
                <p style={{ margin: 0 }}>
                  紙の匂いに包まれながら、ページをめくる指先だけがゆっくりと時を刻んでいた。
                </p>
              </div>
            </section>
          </div>
        )}

        {/* VOCABULARY SECTION: Managed Offline Dictionary + Study Lookup */}
        {settingsSection === 'vocabulary' && (
          <div className="space-y-6">
            {/* Managed Offline Dictionary */}
            <section
              className="rounded-ui-card p-card border space-y-section"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-2.5">
                  <BookOpenText
                    className="w-5 h-5"
                    style={{ color: 'var(--accent-deep)' }}
                  />
                  <div>
                    <h2 className="text-base font-semibold">
                      Dictionary ({nlpStatus.totalTerms.toLocaleString()} indexed terms)
                    </h2>
                    <p className="text-[11px]" style={{ color: 'var(--ink-tertiary)' }}>
                      Managed Japanese–English definitions from EDRDG (JMdict, CC BY-SA 4.0) via official releases.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={checkingUpdates || downloadingPackId !== null}
                  onClick={checkForUpdates}
                  className={`px-3.5 py-2 rounded-ui-control text-xs font-medium flex items-center gap-1.5 border transition-opacity ${
                    checkingUpdates || downloadingPackId !== null
                      ? 'opacity-50 cursor-wait'
                      : 'cursor-pointer hover:opacity-90'
                  }`}
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                    color: 'var(--ink-secondary)',
                  }}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`}
                  />
                  <span>{checkingUpdates ? 'Checking…' : 'Check for Updates'}</span>
                </button>
              </div>

              <div className="space-y-field">
                {dictionaries.map((d) => {
                  const progress = downloadProgress[d.packId]
                  const isDownloading = downloadingPackId === d.packId
                  const isRemoving = removingPackId === d.packId
                  const busy = downloadingPackId !== null || removingPackId !== null
                  const percent =
                    progress?.stage === 'downloading' &&
                    progress.totalBytes &&
                    progress.totalBytes > 0
                      ? Math.min(
                          100,
                          Math.round((progress.downloadedBytes / progress.totalBytes) * 100)
                        )
                      : null

                  return (
                    <div
                      key={d.packId}
                      className="rounded-ui-control px-panel py-3.5 border space-y-field"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium">{d.name}</span>
                            {d.installed ? (
                              <span
                                className="text-[10px] px-2 py-0.5 rounded-full border font-medium"
                                style={{
                                  backgroundColor: d.updateAvailable
                                    ? 'var(--accent-soft)'
                                    : 'var(--bg-surface)',
                                  borderColor: d.updateAvailable
                                    ? 'var(--accent)'
                                    : 'var(--border-subtle)',
                                  color: d.updateAvailable
                                    ? 'var(--accent-deep)'
                                    : 'var(--ink-secondary)',
                                }}
                              >
                                {d.updateAvailable
                                  ? `Update available (${d.latestReleaseTag})`
                                  : 'Installed'}
                              </span>
                            ) : (
                              <span
                                className="text-[10px] px-2 py-0.5 rounded-full border font-medium"
                                style={{
                                  backgroundColor: 'var(--bg-surface)',
                                  borderColor: 'var(--border-subtle)',
                                  color: 'var(--ink-tertiary)',
                                }}
                              >
                                Not installed
                              </span>
                            )}
                          </div>

                          <p className="text-xs" style={{ color: 'var(--ink-secondary)' }}>
                            {d.description}
                          </p>

                          {d.installed && (
                            <div
                              className="text-[11px]"
                              style={{ color: 'var(--ink-tertiary)' }}
                            >
                              Version {d.releaseTag ?? d.revision ?? 'Latest'} ·{' '}
                              {d.termCount.toLocaleString()} entries
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {(!d.installed || d.updateAvailable) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => downloadOrUpdateDictionary(d.packId)}
                              className={`px-3.5 py-2 rounded-ui-control text-xs font-medium flex items-center gap-1.5 border transition-opacity ${
                                busy
                                  ? 'opacity-50 cursor-wait'
                                  : 'cursor-pointer hover:opacity-90'
                              }`}
                              style={{
                                backgroundColor: 'var(--accent-soft)',
                                borderColor: 'var(--accent)',
                                color: 'var(--accent-deep)',
                              }}
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>
                                {isDownloading
                                  ? 'Installing…'
                                  : d.installed
                                    ? 'Update'
                                    : 'Download'}
                              </span>
                            </button>
                          )}

                          {d.installed && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => removeDictionary(d.packId)}
                              title={isRemoving ? 'Removing dictionary…' : 'Remove dictionary'}
                              aria-label={isRemoving ? 'Removing dictionary' : 'Remove dictionary'}
                              className={`p-2 rounded-ui-control border transition-opacity ${
                                busy
                                  ? 'opacity-30 cursor-wait'
                                  : 'opacity-70 hover:opacity-100 cursor-pointer'
                              }`}
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-subtle)',
                                color: 'var(--ink-tertiary)',
                              }}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {isDownloading && (
                        <div className="space-y-1.5 pt-1">
                          <div
                            className="flex items-center justify-between text-[11px]"
                            style={{ color: 'var(--ink-secondary)' }}
                          >
                            <span>
                              {progress?.stage === 'indexing'
                                ? `Indexing entries… ${progress.indexedTerms.toLocaleString()} terms`
                                : progress?.stage === 'downloading'
                                  ? progress.totalBytes
                                    ? `Downloading… ${formatMegabytes(progress.downloadedBytes)} / ${formatMegabytes(progress.totalBytes)}`
                                    : `Downloading… ${formatMegabytes(progress.downloadedBytes)}`
                                  : 'Connecting to release server…'}
                            </span>
                            {percent !== null && <span>{percent}%</span>}
                          </div>
                          <div
                            className="h-1.5 w-full rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--bg-subtle)' }}
                          >
                            <div
                              className={`h-full rounded-full transition-all ${
                                percent === null ? 'animate-pulse w-2/3' : ''
                              }`}
                              style={{
                                backgroundColor: 'var(--accent)',
                                width:
                                  progress?.stage === 'indexing'
                                    ? '100%'
                                    : percent !== null
                                      ? `${percent}%`
                                      : undefined,
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>

            {/* Lookup Behavior */}
            <section
              className="rounded-ui-card p-card border flex items-center justify-between gap-4"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
              }}
            >
              <div className="space-y-1">
                <h2 className="text-sm font-semibold">
                  Shift + Hover Instant Lookup
                </h2>
                <p className="text-xs" style={{ color: 'var(--ink-tertiary)' }}>
                  Hold Shift and hover over Japanese text in the reader to show the floating Dictionary popup.
                </p>
              </div>
              <input
                type="checkbox"
                aria-label="Enable Shift + Hover instant lookup"
                checked={hoverLookupEnabled}
                onChange={(e) => setHoverLookupEnabled(e.target.checked)}
                className="w-4 h-4 cursor-pointer"
              />
            </section>
          </div>
        )}
      </div>
    </main>
  )
}
