# RinneRead — Project Guidelines

## Tech Stack & Commands
- **Stack**: Tauri v2 (Rust backend in `src-tauri/`) + React 19 + TypeScript + Tailwind CSS v4 + React 19 Contexts & Hooks (`src/state/`, `src/hooks/`) + Foliate.js (`src/vendor/foliate-js`).
- **Frontend tests**: `pnpm test` (Vitest + jsdom).
- **Frontend build**: `pnpm build` (`tsc && vite build`).
- **Rust tests**: `cargo test --manifest-path src-tauri/Cargo.toml`.
- **Desktop dev**: `pnpm tauri dev`.

## UI & UX Conventions
- **Avoid abbreviations in UI labels**: Use full, clear wording (e.g., `Table of Contents`, `Typography`, `Search`, `Name Readings`, `Dictionary`, `Previous`, `Horizontal Left-to-Right`, `Vertical Right-to-Left`, `Import EPUB`).
- **No Japanese kanji in UI labels**: Keep UI chrome labels, buttons, selectors, and tooltips in plain English without decorative Japanese kanji (e.g., `Sepia`, `Paper`, `Dark` — not `Sepia 生成り`). Reserve Japanese text strictly for book content, typography previews, and Japanese input examples.
- **UI typography (sans-serif default)**: Use sans-serif (the default `html`/`body` font stack) for all UI chrome, inputs, buttons, cards, popovers, drawers, modals, toasts, and section headings. Reserve serif (`.font-jp-serif`) strictly for top-level workspace page titles (`Library`, `Notes`, `Vocabulary`, `Settings`). Book reading content inside `<foliate-view>` (and its live typography preview in Settings) uses the user's configured reading font separately.
- **Unified Appearance source of truth**: Define all themes, UI & EPUB reader colors, pastel note colors, vocabulary status badges, UI/title/reading font stacks, typography slider bounds, `LAYOUT_TOKENS`, and `DEFAULT_APP_PREFERENCES` in `src/theme/appearance.ts` (which generates runtime `:root` / `:root[data-theme="..."]` / `:root[data-accent="..."]` CSS variables and pairs with Tailwind v4 `@theme inline` tokens in `src/index.css`). Keep `DEFAULT_FONT_FAMILY` in `src-tauri/src/db/mod.rs` aligned with `READING_FONTS[0].value`.
  - **Global Accent Color**: All non-semantic UI buttons, active tabs/toggles, checkboxes, progress bars, and selection rings MUST use `--accent` / `--accent-soft` / `--accent-deep` / `--accent-border` (controlled by Settings → Themes → Accent Color via `<html data-accent="...">`). Reserve `--pastel-*` strictly for semantic data colors (5 Note highlight colors, Vocabulary status badges/underlines, search `<mark>`).
  - **Highlight for Notes, Underline for Vocabulary**: Reserve pastel background highlights strictly for **Notes** (EPUB `Overlayer.highlight` and `NotesGridHub` sentence previews) and active text selections (`::selection`). Style **Vocabulary** words strictly with solid status-colored **underlines** (`New` / `Learning` / `Annotated`) offset slightly away from the word with **no hover decoration** (keeping hover-to-open-Dictionary active without visual text flicker). In the EPUB reader, draw Vocabulary underlines on Foliate's SVG `Overlayer` (below horizontal text; on the left side of `vertical-rl` text opposite `<rt>` furigana so underlines work reliably in vertical mode without colliding with furigana); in `VocabManagerView`, render matched words in context sentences with solid status-colored underlines.
  - **Consistent Layout Tokens**: All views MUST use the standard `LAYOUT_TOKENS` padding, vertical rhythm, and radius tokens from `src/theme/appearance.ts` / `@theme inline` (`px-page-x`, `py-page-y`, `p-card`, `p-panel`, `p-modal`, `px-bar-x`, `space-y-section`, `space-y-group`, `space-y-field`, `space-y-tight`, `rounded-ui-card`, `rounded-ui-control`).
- **Never resize the reading canvas**: `<foliate-view>` must stay full-width and never reflow when opening menus or dictionary lookups.
  - Reader menu (`Table of Contents`, `Typography`, `Search`, `Name Readings`) lives on the **right** as a non-reflowing overlay drawer (closed by default), toggled from the top-right `Menu` button (`B` hotkey).
  - Top-left of the Reader bar contains **only** the `Library` back button.
- **Floating Dictionary Popover**:
  - Show a single unified floating dialogue box (`DictionaryPopover`) anchored beside the selected or `Shift + Hover` word without covering the word (left/right in vertical text, below/above in horizontal text via `computeDictionaryLayout`).
  - Auto-open on text selections `<= 20` characters; longer sentence selections show only `SelectionToolbar` with a `Dictionary` button for on-demand lookup.
  - `Note` composer and `DictionaryPopover` are strictly mutually exclusive (only one open at a time, with matching active highlight state); in vertical mode, `SelectionToolbar` sits directly above `DictionaryPopover`, aligned to the inner edge facing the selected word (right-aligned when placed to the left of the word, left-aligned when placed to the right).
  - Wire `Escape` dismissal on both `window` and inside each loaded EPUB iframe `doc`.

## Dictionary & Backend Rules
- **Curated Managed Dictionary (JMdict English only)**:
  - Do not expose manual Yomitan `.zip` sideloading, pitch accent graphs, or word frequency badges.
  - Manage a single curated offline dictionary slot (`jmdict_en`, standard `JMdict_english.zip` from `github.com/yomidevs/jmdict-yomitan`) via Download / Check for Updates / Update / Remove in `Settings → Vocabulary`.
  - Use `ureq` (Rustls HTTPS) strictly for curated dictionary release downloads/update checks from GitHub.
- **Single-box dictionary results**:
  - `DictDb::lookup` (`src-tauri/src/db/mod.rs`) must stop prefix scanning at the longest matching surface length (`best_matched_len`) so shorter sub-words do not pollute results.
  - Merge duplicate `(dictionary_title, expression, reading)` sense rows in Rust, and group by `(expression, reading)` on the frontend (`groupDictEntries`) so all definitions appear in one box (with inline pills for distinct homophones).
- **Bundled Vibrato IPADIC Morphological Analyzer**:
  - `src-tauri/resources/nlp/system.dic.zst` (pinned `daac-tools/vibrato` `v0.5.0` `ipadic-mecab-2_7_0`, with upstream `COPYING` and `NOTICE`) is bundled via `tauri.conf.json` `bundle.resources` and loaded automatically on a background thread at app startup. Do not expose a manual `system.dic.zst` picker or Vibrato configuration card in Settings.
- **Book deletion & Notes**: `delete_book` soft-deletes the `books` row (`deleted_at`, clearing `cover_data_url`) and deletes the copied `.epub` file from AppData `books/`; notes remain in `notes` and reconnect automatically if the same EPUB (`book_hash`) is re-imported.
- **Vendored `foliate-js` patches**: `src/vendor/foliate-js/` includes local fixes in `epubcfi.js` (`defaultFilter` skipping `ruby[data-rinneread-auto="1"]` and safe `toRange` clamping) plus `lastLocation`/anchor fallbacks, `50ms`/`100ms` settle locks, `oldValue === value` `attributeChangedCallback` guard, scrolled-mode `expand()` layout-unchanged guard, and `isVertical`/`scrollByDelta` scrolled-mode wheel helpers in `paginator.js` and `view.js` (with unused `pdf.js` / `vendor/pdfjs` pruned) — preserve these if upgrading `foliate-js`.
