# Third-Party Notices

RinneRead bundles or downloads the following third-party open-source software and linguistic datasets.

---

## 1. JMdict (Downloaded on Demand via `yomidevs/jmdict-yomitan`)
- **Dataset**: JMdict Japanese–English Dictionary
- **Copyright**: Electronic Dictionary Research and Development Group (EDRDG)
- **License**: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)
- **Source**: https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project
- **Yomitan Packaging**: https://github.com/yomidevs/jmdict-yomitan

JMdict is not bundled in this repository; users optionally download the latest standard `JMdict_english.zip` release from within RinneRead (**Settings → Vocabulary**).

---

## 2. Vibrato & Precompiled IPADIC Model (`src-tauri/resources/nlp/`)
- **Engine**: [Vibrato](https://github.com/daac-tools/vibrato) — dual-licensed under MIT / Apache-2.0.
- **Bundled Model**: `ipadic-mecab-2_7_0` (`system.dic.zst`, `COPYING`, `NOTICE` from `daac-tools/vibrato` release `v0.5.0`).
- **Upstream Attributions** (full license text included in [src-tauri/resources/nlp/COPYING](./src-tauri/resources/nlp/COPYING) and [src-tauri/resources/nlp/NOTICE](./src-tauri/resources/nlp/NOTICE)):
  - Copyright 2000, 2001, 2002, 2003 Nara Institute of Science and Technology (NAIST)
  - Copyright 2023 LegalOn Technologies, Inc.
  - Based on ICOT Free Software (provided on an "AS IS" basis without warranty)
  - Connection IDs assigned using `unidic-cwj-3.1.1` / Balanced Corpus of Contemporary Written Japanese (NINJAL).

---

## 3. Vendored `foliate-js` (`src/vendor/foliate-js/`)
- **Project**: [foliate-js](https://github.com/johnfactotum/foliate-js) by John Factotum
- **License**: MIT License (full license in [src/vendor/foliate-js/LICENSE](./src/vendor/foliate-js/LICENSE))
- **Local Modifications**: Custom patches in `epubcfi.js` (auto-furigana `defaultFilter` & safe `toRange` clamping), `paginator.js` (`anchor` fallback & settle lock), and `view.js` (`lastLocation` fallback, search token guard, TOC labels, unused `pdf.js` removed).

---

## 4. Notable Rust & JavaScript Dependencies
- **Tauri v2**, **React**, **Tailwind CSS**, **Lucide**, **rusqlite** (SQLite — Public Domain), **ureq**, **zip**, **quick-xml**, **zstd**: Permissive licenses (MIT / Apache-2.0 / BSD / ISC).
- **ring** (transitive via `ureq` Rustls TLS): ISC / OpenSSL / MIT (Copyright Brian Smith and OpenSSL contributors).
- **webpki-roots** (transitive via `ureq` Rustls TLS): Mozilla Public License 2.0 (MPL-2.0).
