# RinneRead — Technical & Functional Specification

Concise specification of the RinneRead desktop Japanese EPUB reader (`v0.1.0`).

---

## SPEC-01 · Product & Runtime Architecture
- **Target**: Offline-first desktop Japanese EPUB reader (**RinneRead**, bundle ID `com.rinneread.app`, window `1380×880`, minimum `960×640`).
- **Stack**: Tauri v2 (Rust 2021, bundled SQLite via `rusqlite`, `vibrato` 0.5, `ureq` Rustls HTTPS) + React 19 + TypeScript + Tailwind CSS v4 + vendored `foliate-js` (EPUB-only; unused `pdfjs` pruned).
- **Frontend state**: Decoupled React 19 Contexts (`Toast`, `Preferences`, `Navigation` / `GlobalSearch`, `Library`, `Notes`, `Vocab`) and view-local hooks (`useBookReaderSession`, `useDictionaryAdmin`, `useDictionaryLookup`, `useReadingOverrides`).
- **Network posture**: Local-first (`user.db`, `dict.db`, managed EPUB copies, bundled Vibrato IPADIC). Only two outbound connections exist:
  1. User-initiated curated JMdict release checks/downloads over HTTPS (`github.com/yomidevs/jmdict-yomitan`).
  2. Optional Google Fonts stylesheet in `index.html` (gracefully falls back to local system CJK fonts offline).

## SPEC-02 · Storage & SQLite Schemas
- **AppData (`app_local_data_dir`)**: `user.db`, `dict.db`, `books/<sha256>.epub`, `tmp/<pack_id>-<uuid>.zip` (orphaned `.zip` files swept on startup). Bundled NLP assets live at `<ResourceDir>/resources/nlp/{system.dic.zst,COPYING,NOTICE}`.
- **`user.db` (`WAL`, `foreign_keys = ON`, `user_version = 4`)**:
  - `books` (`book_hash` PK): metadata, `original_dir`, nullable per-book overrides (`writing_mode`, `theme`, `font_family`, `font_size_px`, `line_height`, `flow`), `furigana_mode`, `auto_furigana`, `last_cfi`, `progress`, `last_chapter`, `reading_time_ms`, soft-delete `deleted_at`.
  - `app_preferences` (`id = 1`): global defaults (`sepia`, `sakura`, `Shippori Mincho`, `20px`, `2.0`, `paginated`, `hover_lookup_enabled = 1`).
  - `notes` (`id` UUID PK, FK `book_hash`): `cfi_range`, `chapter_title`, `highlight_text`, `quoted_line`, `note_body`, `color`, `tags_json`, soft-delete `deleted_at`.
  - `global_vocab` (`id` UUID PK, `UNIQUE(lemma, reading)` normalized to hiragana): `status`, `custom_note`, `gloss_summary`, `encounter_count`, soft-delete `deleted_at`.
  - `book_reading_overrides` (`(book_hash, surface)` PK, FK `book_hash`): `custom_reading` (hiragana), hard-deleted.
- **`dict.db` (`WAL`, `user_version = 1`)**:
  - `dictionaries`: `pack_id` (unique when non-null), `title` (`UNIQUE`), `revision`, `release_tag`, `priority`, `enabled`, `updated_at`.
  - `terms`: `dict_id`, `expression`, `reading`, `rules`, `score`, `glossary_json`, `tags`; indexed on `expression` and `reading`.

## SPEC-03 · Library & EPUB Lifecycle
- **Import**: Native `.epub` picker → validates file size (`<= 200 MiB`), ZIP structure, `META-INF/container.xml`, and OPF package (`<= 4 MiB` XML cap) **before** saving a SHA-256 deduplicated copy to `books/<hash>.epub`. Extracts title, author, `<spine page-progression-direction>`, and allowlisted cover image (`<= 15 MiB`, base64 data URL).
- **Managed reads**: `read_book_binary` validates hex `book_hash` and reads strictly from `books/<hash>.epub`.
- **Library views**: Grid (`2/3` cover cards, progress bar, overflow menu with writing-mode toggle & Remove) and List (thumbnails, `%` read, note count, Remove); progress filter (`All` / `In Progress` / `Not Started`), sort (`Recent` / `Title` / `Progress`), live title/author search.
- **Delete & Re-import**: `delete_book` soft-deletes the `books` row (`cover_data_url = NULL`) and removes `books/<hash>.epub`; `notes` remain intact and reconnect automatically if the same EPUB hash is re-imported.

## SPEC-04 · Reader Canvas, Modes & Session Persistence
- **Non-reflowing canvas**: `<foliate-view>` stays full-width (`position: absolute; inset: 0`). Top bar contains `Library` on the left; chapter/title centered; `%`, `Search`, and `Menu` on the right. Right overlay drawer (`312px`, closed by default) hosts `Table of Contents`, `Typography`, `Name Readings`, or `Search`. Footer provides `Previous`, progress scrubber, and `Next`.
- **Writing modes & flow**: `Horizontal Left-to-Right` (`jpLtrNormalizer` maps 31 Unicode Vertical Presentation Forms 1:1 to preserve CFIs, skipping illustration-only documents) and `Vertical Right-to-Left`; `Paginated` (`max-inline-size: 780px`, `gap: 6%`, `margin: 44px`) and `Scrolled`.
- **Per-book overrides**: Nullable appearance overrides inherit `Settings → Appearance` defaults and support one-click `Reset to Global Defaults`; `<html data-theme>` syncs to the active book theme while reading.
- **Session persistence**: `readingSessionTracker` guards initial CFI restore and `400ms` appearance reflows, committing `{ lastCfi, progress, lastChapter, readingTimeDeltaMs }` after `2000ms` cumulative visible dwell and flushing on hide/unmount.
- **Vendored `foliate-js` patches**:
  - `epubcfi.js`: `defaultFilter` skips `ruby[data-rinneread-auto="1"]` and `<rt>`/`<rp>` children; safe `toRange` clamping.
  - `view.js`: `lastLocation` fallback to `goToTextStart()`, async search token cancellation, TOC labels on search matches, unused `pdf.js` branch removed.
  - `paginator.js`: safe `anchor` fallback, `50ms` intra-section / `100ms` cross-section settle lock.

## SPEC-05 · Navigation, Shortcuts & In-Book Search
- **Unified shortcuts** (`window` + EPUB iframes, identical in Horizontal and Vertical modes):
  - `ArrowRight` / `PageDown` → Next page; `ArrowLeft` / `PageUp` → Previous page.
  - `Ctrl/Cmd + F` → Search; `B` → Reader Menu; `F` → cycle Furigana mode; `G` → Notes Hub; `Escape` → layered dismiss (Dictionary → Selection → Drawer).
- **Wheel pagination (`wheelPaginator.ts`)**: Paginated mode only, horizontal polarity in all modes (`Scroll Down` / `Swipe Right` → Next; `Scroll Up` / `Swipe Left` → Previous). Defaults: `thresholdPx = 40`, `cooldownMs = 110`, `gestureResetMs = 220`, `inertiaGapMs = 100`, `discreteGapMs = 45`, unified parent `performance.now()` clock. Discrete mouse-wheel ticks bypass trackpad momentum suppression while continuous trackpad flicks turn exactly 1 page.
- **In-book search**: Streams `view.search({ query })` with cancellation, groups hits by chapter section, circular Prev/Next navigation, floating bottom search bar.

## SPEC-06 · Japanese NLP, Furigana & Name Readings
- **Bundled Vibrato IPADIC**: Pinned `daac-tools/vibrato` `v0.5.0` `ipadic-mecab-2_7_0` (`system.dic.zst`, ~7.7 MB + `COPYING` / `NOTICE`) bundled via Tauri `bundle.resources` and loaded automatically on a background thread at startup. Falls back to a 60k-term JMdict greedy scanner if not yet loaded. Outputs exact UTF-16 offsets matching DOM `Range`.
- **Deinflector**: 147 static conjugation rules across 6 POS bitflags, BFS capped at 128 states / depth 5.
- **Furigana**: 4 modes (`show`, `hide_known`, `hover`, `hide`) toggled via `<rt>` opacity (zero layout shift). Optional `Dynamic Auto-Furigana` wraps bare kanji outside author `<ruby>` in `<ruby data-rinneread-auto="1">` without disturbing EPUB CFIs.
- **Name Readings**: Per-book `(surface → hiragana)` overrides applied in Rust with up to 6-morpheme token merging (`merge_override_tokens`), re-tokenizing open chapters live.

## SPEC-07 · Curated Offline Dictionary & Floating Popover
- **Single curated slot**: `jmdict_en` → standard `JMdict_english.zip` from `github.com/yomidevs/jmdict-yomitan` (EDRDG, CC BY-SA 4.0) via `ureq` Rustls HTTPS. No manual `.zip` sideloading, pitch accent graphs, or frequency badges.
- **Updates & atomic install**: Rate-limit-free `HEAD /releases/latest` tag resolution; every redirect hop enforces `https://` on trusted GitHub hosts (`github.com`, `*.github.com`, `*.githubusercontent.com`); 150 MiB archive cap + per-entry ZIP caps (`1 MiB` `index.json`, `32 MiB` `term_bank_*.json`); emits `dictionary-download-progress`; atomic SQLite slot swap with `VACUUM` + `wal_checkpoint(TRUNCATE)` on update/remove; guards removal against active downloads.
- **Lookup & UI**: Prefix scan up to 16 chars stopping at `best_matched_len` (no sub-word pollution); merges duplicate senses in Rust and groups by `(expression, reading)` inside one floating `DictionaryPopover` (homophone pills, inline search, global vocab footer).
- **Triggers & placement**: Auto-opens on selections `<= 20` chars (`> 20` shows only `SelectionToolbar` with on-demand `Dictionary`); `Shift + Hover` lookup; plain hover on marked vocab (`150ms` open / `120ms` close, `6px` transit bridge); mutually exclusive with Note Composer; `computeDictionaryLayout` avoids covering the anchored word.

## SPEC-08 · Notes Hub & Offline Export
- **Highlights & Notes**: 5 pastel colors (`sakura`, `matcha`, `wisteria`, `honey`, `sky`) rendered via `foliate-js` `Overlayer`. Captures `highlightText` (card title), `quotedLine` (surrounding sentence), `noteBody`, `color`, `tags`, `cfiRange`.
- **Hub UX**: Filter by active book, pastel color, and global search; grid cards preview only spine + title; native `<dialog>` editor updates title/note/color/tags, jumps to book CFI (guards soft-deleted books), and deletes notes.
- **Safe Export**: Rust-driven native OS save dialog (`export_text_file`, allowlisted extensions `md` / `csv` / `tsv` / `json`, no arbitrary IPC write path) exports filtered notes to **Markdown (`.md`)**, **CSV (`.csv`, UTF-8 BOM)**, **Anki TSV (`.tsv`)**, and **JSON Backup (`.json`, includes `globalVocab`)**.

## SPEC-09 · Global Vocabulary Tracking
- **Statuses**: `new` (sakura), `learning` (honey), `known` (matcha), `ignored` (neutral), keyed globally by `(lemma, reading)`.
- **In-reader highlighting (`highlightLayer.ts`)**: Two-pass span resolver paints `new`/`learning` words via `CSS.highlights` (zero DOM mutation) and `<ruby>` classes (`rinneread-vocab-*`) while keeping `<rt>` unstyled.
- **Manager**: Status filter pills with counts, global search, inline Quick Add form, status dropdown, and delete.

## SPEC-10 · Unified Appearance & Security
- **Appearance (`src/theme/appearance.ts` + `src/index.css`)**: Single source of truth generating runtime `:root` / `[data-theme]` / `[data-accent]` tokens bridged to Tailwind v4 `@theme inline`. 3 themes (`sepia`, `paper`, `dark`) × 5 global accents (`sakura`, `matcha`, `wisteria`, `honey`, `sky`); sans-serif UI chrome, `.font-jp-serif` strictly for top-level workspace titles, 4 Japanese reading serif fonts (`15–30px`, `1.6–2.6` line height), shared `LAYOUT_TOKENS`.
- **Desktop security**: Strict WebView CSP in `tauri.conf.json` (`script-src 'self'`, `object-src 'none'`, `frame-src`/`img-src` scoped to `'self' blob:`/`data:`), minimal Tauri capabilities (`core:default`, `dialog:default`), hex-validated EPUB paths, and Rust-enforced export dialogs.

## SPEC-11 · Backend IPC Contract & Verification
- **IPC**: 26 Tauri commands (`src-tauri/src/lib.rs`) + 1 progress event (`dictionary-download-progress`).
- **Verification commands**:
  - `cargo test --manifest-path src-tauri/Cargo.toml`
  - `pnpm test`
  - `pnpm build`
