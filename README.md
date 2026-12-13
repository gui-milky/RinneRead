# RinneRead

An offline-first desktop Japanese EPUB reader built with **Tauri v2**, **Rust**, **React 19**, **TypeScript**, and **Tailwind CSS v4**.

RinneRead focuses on calm, distraction-free Japanese reading with native Vertical Right-to-Left and Horizontal Left-to-Right modes, bundled offline morphological analysis (Vibrato IPADIC), one-click managed JMdict English definitions, global vocabulary highlighting, and rich note exports.

---

## Features

- **Vertical & Horizontal Japanese Reading**: Full-width, non-reflowing EPUB canvas (`foliate-js`) supporting both **Vertical Right-to-Left** and normalized **Horizontal Left-to-Right** (with 1:1 vertical punctuation normalization that preserves EPUB CFI offsets), in **Paginated** or **Scrolled** flow.
- **Built-in Offline Morphological Analysis**: Bundles **Vibrato IPADIC** (`v0.5.0`) out of the box for dynamic **Auto-Furigana**, 4 furigana display modes (`Show`, `Hide Known`, `Hover`, `Hide`), and per-book **Name Readings** overrides for character names and ateji.
- **Curated Offline Dictionary (JMdict English)**: Download, check for updates, update, or remove the standard **JMdict (English)** dictionary directly from **Settings → Vocabulary**. Floating `DictionaryPopover` opens automatically on short selections (`<= 20` chars), `Shift + Hover`, or plain hover on marked vocabulary words.
- **Global Vocabulary Tracking**: Track words across all books (`New`, `Learning`, `Known`, `Ignored`) with zero-DOM-mutation `CSS.highlights` and ruby-safe underlines.
- **Notes Hub & Offline Export**: Highlight passages in 5 pastel colors, capture the surrounding Japanese sentence automatically, jump straight back to the exact EPUB location, and export to **Markdown (`.md`)**, **CSV (`.csv`)**, **Anki Flashcards (`.tsv`)**, or **JSON Backup (`.json`)**.
- **Unified Themes & Typography**: 3 reading themes (`Sepia`, `Paper`, `Dark`) × 5 global accent colors (`Sakura`, `Matcha`, `Fuji`, `Honey`, `Sora`), with global defaults and optional per-book overrides.

---

## Tech Stack

- **Desktop / Backend**: [Tauri v2](https://v2.tauri.app/), Rust, SQLite (`rusqlite` bundled), [Vibrato](https://github.com/daac-tools/vibrato) (`0.5`), `ureq` (Rustls HTTPS)
- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Vite, Vitest + jsdom, Lucide Icons, vendored [foliate-js](https://github.com/johnfactotum/foliate-js)

See [SPEC.md](./SPEC.md) for the complete technical and functional specification.

---

## Development

### Prerequisites
- **Node.js** 20+ and **pnpm**
- **Rust** toolchain (`rustup`, `cargo`) and Tauri v2 platform prerequisites (WebView2 on Windows, WebKitGTK on Linux, Xcode Command Line Tools on macOS)

### Commands

```bash
# Install frontend dependencies
pnpm install

# Run the desktop application in development mode
pnpm tauri dev

# Run frontend unit tests (Vitest)
pnpm test

# Type-check and build frontend production bundle
pnpm build

# Run Rust backend unit & integration tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build production desktop installer
pnpm tauri build
```

---

## Keyboard Shortcuts (Reader)

Shortcuts behave identically across Horizontal and Vertical reading modes:

| Shortcut | Action |
| :--- | :--- |
| `ArrowRight` / `PageDown` / Scroll Down | Next page |
| `ArrowLeft` / `PageUp` / Scroll Up | Previous page |
| `Ctrl/Cmd + F` | In-book search |
| `B` | Toggle Reader Menu (`Table of Contents`, `Typography`, `Name Readings`) |
| `F` | Cycle Furigana display mode |
| `G` | Open Notes Hub |
| `Shift + Hover` | Instant dictionary lookup |
| `Escape` | Dismiss Dictionary, selection, or Reader Menu |

---

## License & Third-Party Attributions

RinneRead is licensed under the **MIT License** — see [LICENSE](./LICENSE).

Third-party datasets and libraries (including **JMdict / EDRDG** under **CC BY-SA 4.0**, **IPADIC / Vibrato**, and **foliate-js**) are documented in [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).
