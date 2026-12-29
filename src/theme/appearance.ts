/// <reference types="vite/client" />
import type {
  AccentColor,
  AppPreferences,
  NoteColor,
  ReaderTheme,
  VocabStatus,
} from "@/types/models";

export const APPEARANCE_STYLE_ID = "rinneread-appearance-tokens";
export const OVERLAYER_HIGHLIGHT_OPACITY = 0.8;

export const UI_FONTS = {
  sans: "'Inter', 'Yu Gothic UI', 'Meiryo', system-ui, sans-serif",
  title:
    "'Shippori Mincho', 'Noto Serif JP', 'Yu Mincho', 'YuMincho', 'BIZ UDPMincho', serif",
} as const;

export interface ReadingFontOption {
  id: string;
  label: string;
  value: string;
}

export const READING_FONTS: readonly ReadingFontOption[] = [
  {
    id: "shippori-mincho",
    label: "Shippori Mincho",
    value:
      '"Shippori Mincho", "Noto Serif JP", "Yu Mincho", "BIZ UDPMincho", serif',
  },
  {
    id: "noto-serif-jp",
    label: "Noto Serif JP",
    value: '"Noto Serif JP", "Yu Mincho", serif',
  },
  {
    id: "yu-mincho",
    label: "Yu Mincho",
    value: '"Yu Mincho", "YuMincho", serif',
  },
  {
    id: "biz-udpmincho",
    label: "BIZ UDPMincho",
    value: '"BIZ UDPMincho", "Yu Mincho", serif',
  },
  {
    id: "biz-udpgothic",
    label: "BIZ UDPGothic",
    value:
      '"BIZ UDPGothic", "Yu Gothic UI", "Yu Gothic", "Hiragino Kaku Gothic ProN", "Meiryo", sans-serif',
  },
] as const;

const LEGACY_FONT_ALIASES: Record<string, string> = {
  '"Shippori Mincho", "Yu Mincho", serif': READING_FONTS[0].value,
};

/** Normalizes legacy saved font stack strings to a canonical `READING_FONTS` option value. */
export function normalizeReadingFontFamily(fontFamily: string): string {
  if (READING_FONTS.some((f) => f.value === fontFamily)) {
    return fontFamily;
  }
  return LEGACY_FONT_ALIASES[fontFamily] ?? fontFamily;
}

export const TYPOGRAPHY_LIMITS = {
  fontSizePx: { min: 15, max: 30, step: 1 },
  lineHeight: { min: 1.6, max: 2.6, step: 0.1 },
  lineHeightInt: { min: 160, max: 260, step: 10 },
  paragraphSpacingEm: { min: 0, max: 2.0, step: 0.1 },
  paragraphSpacingInt: { min: 0, max: 200, step: 10 },
  marginTopPx: { min: 0, max: 120, step: 4 },
  marginBottomPx: { min: 0, max: 120, step: 4 },
  marginHorizontalPx: { min: 0, max: 240, step: 4 },
} as const;

export const BOOK_APPEARANCE_OVERRIDE_KEYS = [
  "fontFamily",
  "fontSizePx",
  "lineHeight",
  "paragraphSpacingEm",
  "marginTopPx",
  "marginBottomPx",
  "marginHorizontalPx",
  "flow",
] as const;

export const LAYOUT_TOKENS = {
  padPageX: "32px",
  padPageY: "24px",
  padModal: "24px",
  padCard: "20px",
  padPanel: "16px",
  padBarX: "16px",
  spaceSection: "16px",
  spaceGroup: "12px",
  spaceField: "8px",
  spaceTight: "6px",
  radiusCard: "16px",
  radiusControl: "10px",
  radiusPill: "9999px",
} as const;

export const DEFAULT_APP_PREFERENCES: AppPreferences = {
  theme: "sepia",
  accentColor: "sakura",
  fontFamily: READING_FONTS[0].value,
  fontSizePx: 20,
  lineHeight: 2.0,
  paragraphSpacingEm: 0.85,
  marginTopPx: 44,
  marginBottomPx: 44,
  marginHorizontalPx: 44,
  flow: "paginated",
  hoverLookupEnabled: true,
  updatedAt: 0,
};

export interface PastelToken {
  base: string;
  border: string;
  deep: string;
  soft: string;
}

export type PastelScale = Record<NoteColor, PastelToken>;

export interface ThemeUiTokens {
  canvas: string;
  surface: string;
  elevated: string;
  greyLine: string;
  subtle: string;
  borderSubtle: string;
  borderStrong: string;
  inkPrimary: string;
  inkSecondary: string;
  inkTertiary: string;
  scrollbarThumb: string;
  scrollbarTrack: string;
  selectionBg: string;
  dialogShadow: string;
  dialogBackdrop: string;
}

export type VocabHighlightKind = "learning" | "annotated" | "new";

export interface VocabHighlightStyle {
  underlineColor: string;
}

export interface ThemeReaderTokens {
  bg: string;
  text: string;
  muted: string;
  rubyColor: string;
  selectionBg: string;
  noteHighlights: Record<NoteColor, string>;
  vocabHighlights: Record<VocabHighlightKind, VocabHighlightStyle>;
}

export interface ThemeDefinition {
  id: ReaderTheme;
  label: string;
  colorScheme: "light" | "dark";
  previewAccentKey: NoteColor;
  ui: ThemeUiTokens;
  pastels: PastelScale;
  reader: ThemeReaderTokens;
}

const LIGHT_NOTE_HIGHLIGHTS: Record<NoteColor, string> = {
  sakura: "rgba(232, 134, 156, 0.34)",
  matcha: "rgba(122, 192, 120, 0.32)",
  wisteria: "rgba(176, 132, 224, 0.34)",
  honey: "rgba(236, 182, 58, 0.34)",
  sky: "rgba(104, 182, 232, 0.32)",
};

const DARK_NOTE_HIGHLIGHTS: Record<NoteColor, string> = {
  sakura: "rgba(228, 118, 144, 0.36)",
  matcha: "rgba(112, 190, 116, 0.34)",
  wisteria: "rgba(182, 134, 232, 0.36)",
  honey: "rgba(228, 178, 68, 0.34)",
  sky: "rgba(96, 178, 234, 0.34)",
};

const PASTEL_META: Record<
  NoteColor,
  { label: string; base: string; border: string; highlightFill: string }
> = {
  sakura: {
    label: "Sakura",
    base: "#EAB8C0",
    border: "#D9949F",
    highlightFill: LIGHT_NOTE_HIGHLIGHTS.sakura,
  },
  matcha: {
    label: "Matcha",
    base: "#BBD6B8",
    border: "#8EB889",
    highlightFill: LIGHT_NOTE_HIGHLIGHTS.matcha,
  },
  wisteria: {
    label: "Fuji",
    base: "#CEC2E4",
    border: "#A794CC",
    highlightFill: LIGHT_NOTE_HIGHLIGHTS.wisteria,
  },
  honey: {
    label: "Honey",
    base: "#EED69C",
    border: "#D6B15E",
    highlightFill: LIGHT_NOTE_HIGHLIGHTS.honey,
  },
  sky: {
    label: "Sora",
    base: "#B9D6EA",
    border: "#88B4D4",
    highlightFill: LIGHT_NOTE_HIGHLIGHTS.sky,
  },
};

const LIGHT_PASTELS: PastelScale = {
  sakura: {
    base: PASTEL_META.sakura.base,
    border: PASTEL_META.sakura.border,
    deep: "#873B4A",
    soft: "#F9E8EB",
  },
  matcha: {
    base: PASTEL_META.matcha.base,
    border: PASTEL_META.matcha.border,
    deep: "#395C34",
    soft: "#E9F3E7",
  },
  wisteria: {
    base: PASTEL_META.wisteria.base,
    border: PASTEL_META.wisteria.border,
    deep: "#5B4782",
    soft: "#F1ECF9",
  },
  honey: {
    base: PASTEL_META.honey.base,
    border: PASTEL_META.honey.border,
    deep: "#735212",
    soft: "#FAF2DC",
  },
  sky: {
    base: PASTEL_META.sky.base,
    border: PASTEL_META.sky.border,
    deep: "#2E5978",
    soft: "#E8F2F9",
  },
};

const DARK_PASTELS: PastelScale = {
  sakura: {
    base: PASTEL_META.sakura.base,
    border: "#C98A95",
    deep: "#F5CDD4",
    soft: "rgba(234, 184, 192, 0.16)",
  },
  matcha: {
    base: PASTEL_META.matcha.base,
    border: PASTEL_META.matcha.border,
    deep: "#CFE6CC",
    soft: "rgba(187, 214, 184, 0.16)",
  },
  wisteria: {
    base: PASTEL_META.wisteria.base,
    border: PASTEL_META.wisteria.border,
    deep: "#DFD6F2",
    soft: "rgba(206, 194, 228, 0.16)",
  },
  honey: {
    base: PASTEL_META.honey.base,
    border: PASTEL_META.honey.border,
    deep: "#F7E3B5",
    soft: "rgba(238, 214, 156, 0.16)",
  },
  sky: {
    base: PASTEL_META.sky.base,
    border: PASTEL_META.sky.border,
    deep: "#CFE5F5",
    soft: "rgba(185, 214, 234, 0.16)",
  },
};

const LIGHT_VOCAB_HIGHLIGHTS: Record<VocabHighlightKind, VocabHighlightStyle> =
  {
    learning: { underlineColor: "#AE7F24" },
    annotated: { underlineColor: "#927BBB" },
    new: { underlineColor: "#C56D7C" },
  };

const DARK_VOCAB_HIGHLIGHTS: Record<VocabHighlightKind, VocabHighlightStyle> = {
  learning: { underlineColor: "#917A4C" },
  annotated: { underlineColor: "#807198" },
  new: { underlineColor: "#9A6C75" },
};

function createTheme(params: {
  id: ReaderTheme;
  label: string;
  colorScheme: "light" | "dark";
  previewAccentKey: NoteColor;
  ui: ThemeUiTokens;
  pastels: PastelScale;
  readerSelectionBg: string;
  noteHighlights: Record<NoteColor, string>;
  vocabHighlights: Record<VocabHighlightKind, VocabHighlightStyle>;
}): ThemeDefinition {
  return {
    id: params.id,
    label: params.label,
    colorScheme: params.colorScheme,
    previewAccentKey: params.previewAccentKey,
    ui: params.ui,
    pastels: params.pastels,
    // Reader canvas, body text, muted text, and ruby color stay unified with the UI theme palette
    reader: {
      bg: params.ui.canvas,
      text: params.ui.inkPrimary,
      muted: params.ui.inkSecondary,
      rubyColor: params.ui.inkSecondary,
      selectionBg: params.readerSelectionBg,
      noteHighlights: params.noteHighlights,
      vocabHighlights: params.vocabHighlights,
    },
  };
}

export const THEMES: Record<ReaderTheme, ThemeDefinition> = {
  sepia: createTheme({
    id: "sepia",
    label: "Sepia",
    colorScheme: "light",
    previewAccentKey: "sakura",
    pastels: LIGHT_PASTELS,
    ui: {
      canvas: "#F3EBDC",
      surface: "#FAF5EB",
      elevated: "#FFFDF8",
      greyLine: "#ECE4D7",
      subtle: "#EDE4D4",
      borderSubtle: "#E2D6C3",
      borderStrong: "#CEBEA6",
      inkPrimary: "#2E251F",
      inkSecondary: "#5A4D41",
      inkTertiary: "#766658",
      scrollbarThumb: "#B6A48D",
      scrollbarTrack: "#EDE4D4",
      selectionBg: "rgba(234, 184, 192, 0.48)",
      dialogShadow: "0 24px 60px rgba(36, 26, 18, 0.22)",
      dialogBackdrop: "rgba(34, 27, 21, 0.42)",
    },
    readerSelectionBg: "rgba(234, 184, 192, 0.55)",
    noteHighlights: LIGHT_NOTE_HIGHLIGHTS,
    vocabHighlights: LIGHT_VOCAB_HIGHLIGHTS,
  }),
  paper: createTheme({
    id: "paper",
    label: "Paper",
    colorScheme: "light",
    previewAccentKey: "sky",
    pastels: LIGHT_PASTELS,
    ui: {
      canvas: "#F8F5EE",
      surface: "#FCF9F2",
      elevated: "#FFFFFF",
      greyLine: "#EFECE6",
      subtle: "#F2EEE6",
      borderSubtle: "#E5DFD5",
      borderStrong: "#CFC7BA",
      inkPrimary: "#25201C",
      inkSecondary: "#564E47",
      inkTertiary: "#756C63",
      scrollbarThumb: "#B8B0A4",
      scrollbarTrack: "#F2EEE6",
      selectionBg: "rgba(234, 184, 192, 0.48)",
      dialogShadow: "0 24px 60px rgba(36, 26, 18, 0.22)",
      dialogBackdrop: "rgba(34, 27, 21, 0.42)",
    },
    readerSelectionBg: "rgba(185, 214, 234, 0.52)",
    noteHighlights: LIGHT_NOTE_HIGHLIGHTS,
    vocabHighlights: LIGHT_VOCAB_HIGHLIGHTS,
  }),
  dark: createTheme({
    id: "dark",
    label: "Dark",
    colorScheme: "dark",
    previewAccentKey: "wisteria",
    pastels: DARK_PASTELS,
    ui: {
      canvas: "#1B1815",
      surface: "#221E1B",
      elevated: "#2B2622",
      greyLine: "#342F2A",
      subtle: "#2F2A25",
      borderSubtle: "#3D362F",
      borderStrong: "#534940",
      inkPrimary: "#EDE5DA",
      inkSecondary: "#BDB0A2",
      inkTertiary: "#9D9082",
      scrollbarThumb: "#6E6256",
      scrollbarTrack: "#26221E",
      selectionBg: "rgba(206, 194, 228, 0.35)",
      dialogShadow: "0 24px 60px rgba(0, 0, 0, 0.45)",
      dialogBackdrop: "rgba(10, 8, 6, 0.58)",
    },
    readerSelectionBg: "rgba(206, 194, 228, 0.35)",
    noteHighlights: DARK_NOTE_HIGHLIGHTS,
    vocabHighlights: DARK_VOCAB_HIGHLIGHTS,
  }),
};

export const THEME_LIST: readonly ThemeDefinition[] = [
  THEMES.sepia,
  THEMES.paper,
  THEMES.dark,
] as const;

export const NOTE_COLOR_ORDER: readonly NoteColor[] = [
  "sakura",
  "matcha",
  "wisteria",
  "honey",
  "sky",
] as const;

export interface NoteColorStyle {
  label: string;
  swatch: string;
  border: string;
  badgeBg: string;
  badgeText: string;
  highlightFill: string;
}

export const NOTE_COLORS: Record<NoteColor, NoteColorStyle> = {
  sakura: {
    label: PASTEL_META.sakura.label,
    swatch: "var(--pastel-sakura)",
    border: "var(--pastel-sakura-border)",
    badgeBg: "var(--pastel-sakura-soft)",
    badgeText: "var(--pastel-sakura-deep)",
    highlightFill: PASTEL_META.sakura.highlightFill,
  },
  matcha: {
    label: PASTEL_META.matcha.label,
    swatch: "var(--pastel-matcha)",
    border: "var(--pastel-matcha-border)",
    badgeBg: "var(--pastel-matcha-soft)",
    badgeText: "var(--pastel-matcha-deep)",
    highlightFill: PASTEL_META.matcha.highlightFill,
  },
  wisteria: {
    label: PASTEL_META.wisteria.label,
    swatch: "var(--pastel-wisteria)",
    border: "var(--pastel-wisteria-border)",
    badgeBg: "var(--pastel-wisteria-soft)",
    badgeText: "var(--pastel-wisteria-deep)",
    highlightFill: PASTEL_META.wisteria.highlightFill,
  },
  honey: {
    label: PASTEL_META.honey.label,
    swatch: "var(--pastel-honey)",
    border: "var(--pastel-honey-border)",
    badgeBg: "var(--pastel-honey-soft)",
    badgeText: "var(--pastel-honey-deep)",
    highlightFill: PASTEL_META.honey.highlightFill,
  },
  sky: {
    label: PASTEL_META.sky.label,
    swatch: "var(--pastel-sky)",
    border: "var(--pastel-sky-border)",
    badgeBg: "var(--pastel-sky-soft)",
    badgeText: "var(--pastel-sky-deep)",
    highlightFill: PASTEL_META.sky.highlightFill,
  },
};

export const VOCAB_STATUS_ORDER: readonly VocabStatus[] = [
  "new",
  "learning",
  "known",
  "ignored",
] as const;

export interface VocabStatusStyle {
  id: VocabStatus;
  label: string;
  shortLabel: string;
  bg: string;
  border: string;
  text: string;
}

export const VOCAB_STATUS_STYLES: Record<VocabStatus, VocabStatusStyle> = {
  new: {
    id: "new",
    label: "New",
    shortLabel: "New",
    bg: "var(--pastel-sakura-soft)",
    border: "var(--pastel-sakura)",
    text: "var(--pastel-sakura-deep)",
  },
  learning: {
    id: "learning",
    label: "Learning",
    shortLabel: "Learning",
    bg: "var(--pastel-honey-soft)",
    border: "var(--pastel-honey)",
    text: "var(--pastel-honey-deep)",
  },
  known: {
    id: "known",
    label: "Known",
    shortLabel: "Known",
    bg: "var(--pastel-matcha-soft)",
    border: "var(--pastel-matcha)",
    text: "var(--pastel-matcha-deep)",
  },
  ignored: {
    id: "ignored",
    label: "Ignored",
    shortLabel: "Ignore",
    bg: "var(--bg-subtle)",
    border: "var(--border-strong)",
    text: "var(--ink-secondary)",
  },
};

export const VOCAB_HIGHLIGHT_STYLES = LIGHT_VOCAB_HIGHLIGHTS;

export const ACCENT_COLOR_ORDER: readonly AccentColor[] = NOTE_COLOR_ORDER;

export interface AccentOption {
  id: AccentColor;
  label: string;
  swatch: string;
  border: string;
  soft: string;
  deep: string;
}

export const ACCENT_OPTIONS: readonly AccentOption[] = ACCENT_COLOR_ORDER.map(
  (id) => ({
    id,
    label: NOTE_COLORS[id].label,
    swatch: NOTE_COLORS[id].swatch,
    border: NOTE_COLORS[id].border,
    soft: NOTE_COLORS[id].badgeBg,
    deep: NOTE_COLORS[id].badgeText,
  }),
);

function serializeAccentVars(accent: AccentColor): string {
  return [
    `  --accent: var(--pastel-${accent});`,
    `  --accent-border: var(--pastel-${accent}-border);`,
    `  --accent-soft: var(--pastel-${accent}-soft);`,
    `  --accent-deep: var(--pastel-${accent}-deep);`,
  ].join("\n");
}

function serializeLayoutTokens(): string {
  return [
    `  --pad-page-x: ${LAYOUT_TOKENS.padPageX};`,
    `  --pad-page-y: ${LAYOUT_TOKENS.padPageY};`,
    `  --pad-modal: ${LAYOUT_TOKENS.padModal};`,
    `  --pad-card: ${LAYOUT_TOKENS.padCard};`,
    `  --pad-panel: ${LAYOUT_TOKENS.padPanel};`,
    `  --pad-bar-x: ${LAYOUT_TOKENS.padBarX};`,
    `  --space-section: ${LAYOUT_TOKENS.spaceSection};`,
    `  --space-group: ${LAYOUT_TOKENS.spaceGroup};`,
    `  --space-field: ${LAYOUT_TOKENS.spaceField};`,
    `  --space-tight: ${LAYOUT_TOKENS.spaceTight};`,
    `  --radius-card: ${LAYOUT_TOKENS.radiusCard};`,
    `  --radius-control: ${LAYOUT_TOKENS.radiusControl};`,
    `  --radius-pill: ${LAYOUT_TOKENS.radiusPill};`,
  ].join("\n");
}

function serializeThemeVars(
  theme: ThemeDefinition,
  includeSharedRoot: boolean,
): string {
  const { ui, pastels } = theme;
  const lines: string[] = [];

  if (includeSharedRoot) {
    lines.push(`  --rinneread-font-ui: ${UI_FONTS.sans};`);
    lines.push(`  --rinneread-font-title: ${UI_FONTS.title};`);
    lines.push(serializeLayoutTokens());
  }

  lines.push(
    `  --bg-canvas: ${ui.canvas};`,
    `  --bg-surface: ${ui.surface};`,
    `  --bg-elevated: ${ui.elevated};`,
    `  --bg-grey-line: ${ui.greyLine};`,
    `  --bg-subtle: ${ui.subtle};`,
    `  --border-subtle: ${ui.borderSubtle};`,
    `  --border-strong: ${ui.borderStrong};`,
    `  --ink-primary: ${ui.inkPrimary};`,
    `  --ink-secondary: ${ui.inkSecondary};`,
    `  --ink-tertiary: ${ui.inkTertiary};`,
  );

  for (const key of NOTE_COLOR_ORDER) {
    const p = pastels[key];
    lines.push(
      `  --pastel-${key}: ${p.base};`,
      `  --pastel-${key}-border: ${p.border};`,
      `  --pastel-${key}-deep: ${p.deep};`,
      `  --pastel-${key}-soft: ${p.soft};`,
    );
  }

  if (includeSharedRoot) {
    lines.push(
      `  --overlayer-highlight-opacity: ${OVERLAYER_HIGHLIGHT_OPACITY};`,
      `  --overlayer-highlight-blend-mode: normal;`,
    );
  }

  for (const key of NOTE_COLOR_ORDER) {
    lines.push(
      `  --note-highlight-${key}: ${theme.reader.noteHighlights[key]};`,
    );
  }

  lines.push(
    `  --vocab-underline-new: ${theme.reader.vocabHighlights.new.underlineColor};`,
    `  --vocab-underline-learning: ${theme.reader.vocabHighlights.learning.underlineColor};`,
    `  --vocab-underline-annotated: ${theme.reader.vocabHighlights.annotated.underlineColor};`,
  );

  if (includeSharedRoot) {
    lines.push(serializeAccentVars(DEFAULT_APP_PREFERENCES.accentColor));
    lines.push(`  --accent-primary: var(--accent-deep);`);
  }

  lines.push(
    `  --scrollbar-thumb: ${ui.scrollbarThumb};`,
    `  --scrollbar-track: ${ui.scrollbarTrack};`,
    `  --selection-bg: ${ui.selectionBg};`,
    `  --dialog-shadow: ${ui.dialogShadow};`,
    `  --dialog-backdrop: ${ui.dialogBackdrop};`,
    `  color-scheme: ${theme.colorScheme};`,
  );

  if (includeSharedRoot) {
    lines.push(
      `  accent-color: var(--accent-primary);`,
      `  scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track);`,
    );
  }

  return lines.join("\n");
}

/** Generates the full CSS custom-property stylesheet for `:root`, `[data-theme]`, and `[data-accent]`. */
export function buildAppearanceCss(): string {
  const rootBlock = `:root {\n${serializeThemeVars(THEMES.sepia, true)}\n}`;
  const themeBlocks = THEME_LIST.filter((t) => t.id !== "sepia").map(
    (t) => `:root[data-theme="${t.id}"] {\n${serializeThemeVars(t, false)}\n}`,
  );
  const accentBlocks = ACCENT_COLOR_ORDER.filter(
    (id) => id !== DEFAULT_APP_PREFERENCES.accentColor,
  ).map((id) => `:root[data-accent="${id}"] {\n${serializeAccentVars(id)}\n}`);
  return [rootBlock, ...themeBlocks, ...accentBlocks].join("\n\n");
}

/** Mounts or updates the runtime appearance stylesheet inside `<head>`. */
export function injectAppearanceStylesheet(
  doc: Document = document,
): HTMLStyleElement {
  let styleEl = doc.getElementById(
    APPEARANCE_STYLE_ID,
  ) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = doc.createElement("style");
    styleEl.id = APPEARANCE_STYLE_ID;
    doc.head.appendChild(styleEl);
  }
  styleEl.textContent = buildAppearanceCss();
  return styleEl;
}

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    injectAppearanceStylesheet();
  });
}
