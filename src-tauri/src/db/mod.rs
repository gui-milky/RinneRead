pub mod dict_catalog;

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use uuid::Uuid;
use zip::ZipArchive;

use crate::db::dict_catalog::{
    find_managed_spec, ManagedDictionarySpec, MANAGED_DICTIONARIES,
};
use crate::models::{
    AppPreferences, AppPreferencesUpdate, Book, BookSettingsUpdate, Bookmark, CreateBookmarkInput,
    CreateNoteInput, DictEntry, DictLookupResult, GlobalVocab, ManagedDictionaryStatus, Note,
    ReadingOverride, ReadingProgressUpdate, UpdateBookmarkInput, UpdateNoteInput, UpsertVocabInput,
};
use crate::nlp::deinflector::{deinflect, katakana_to_hiragana, rules_match_term_rules};

// Must match READING_FONTS[0].value / DEFAULT_APP_PREFERENCES.fontFamily in src/theme/appearance.ts
const DEFAULT_FONT_FAMILY: &str =
    "\"Shippori Mincho\", \"Noto Serif JP\", \"Yu Mincho\", \"BIZ UDPMincho\", serif";
const DEFAULT_MARGIN_PX: i32 = 44;
const MAX_VERTICAL_MARGIN_PX: i32 = 120;
const MAX_HORIZONTAL_MARGIN_PX: i32 = 240;
const DEFAULT_PARAGRAPH_SPACING_EM: f64 = 0.85;
const MAX_PARAGRAPH_SPACING_EM: f64 = 2.0;

fn clamp_margin(value: Option<i32>, max_px: i32) -> Option<i32> {
    value.map(|v| v.clamp(0, max_px))
}

fn clamp_paragraph_spacing(value: Option<f64>) -> Option<f64> {
    value.and_then(|v| {
        if v.is_finite() {
            Some(v.clamp(0.0, MAX_PARAGRAPH_SPACING_EM))
        } else {
            None
        }
    })
}

fn ensure_columns(conn: &Connection, table: &str, columns: &[(&str, &str)]) -> Result<(), String> {
    let mut existing = HashSet::new();
    {
        let mut stmt = conn
            .prepare(&format!("PRAGMA table_info({table})"))
            .map_err(|e| format!("Failed inspecting {table} columns: {e}"))?;
        let cols = stmt
            .query_map([], |r| r.get::<_, String>(1))
            .map_err(|e| e.to_string())?;
        for col in cols.flatten() {
            existing.insert(col);
        }
    }
    for (col_name, col_def) in columns {
        if !existing.contains(*col_name) {
            conn.execute(
                &format!("ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"),
                [],
            )
            .map_err(|e| format!("Failed adding {table}.{col_name}: {e}"))?;
        }
    }
    Ok(())
}

pub struct UserDb {
    conn: Mutex<Connection>,
}

impl UserDb {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| format!("Failed to open user.db: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;

             CREATE TABLE IF NOT EXISTS books (
                 book_hash TEXT PRIMARY KEY,
                 title TEXT NOT NULL,
                 author TEXT NOT NULL DEFAULT '',
                 cover_data_url TEXT,
                 file_path TEXT NOT NULL,
                 original_dir TEXT NOT NULL DEFAULT 'rtl',
                 force_ltr INTEGER NOT NULL DEFAULT 0,
                 writing_mode TEXT,
                 furigana_mode TEXT NOT NULL DEFAULT 'show',
                 auto_furigana INTEGER NOT NULL DEFAULT 0,
                 last_cfi TEXT,
                 progress REAL NOT NULL DEFAULT 0.0,
                 last_chapter TEXT,
                 theme TEXT,
                 font_family TEXT,
                 font_size_px INTEGER,
                 line_height REAL,
                 paragraph_spacing_em REAL,
                 margin_top_px INTEGER,
                 margin_bottom_px INTEGER,
                 margin_horizontal_px INTEGER,
                 flow TEXT,
                 reading_time_ms INTEGER NOT NULL DEFAULT 0,
                 added_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 deleted_at INTEGER
             );

             CREATE TABLE IF NOT EXISTS app_preferences (
                 id INTEGER PRIMARY KEY CHECK (id = 1),
                 theme TEXT NOT NULL DEFAULT 'sepia',
                 accent_color TEXT NOT NULL DEFAULT 'sakura',
                 font_family TEXT NOT NULL,
                 font_size_px INTEGER NOT NULL DEFAULT 20,
                 line_height REAL NOT NULL DEFAULT 2.0,
                 paragraph_spacing_em REAL NOT NULL DEFAULT 0.85,
                 margin_top_px INTEGER NOT NULL DEFAULT 44,
                 margin_bottom_px INTEGER NOT NULL DEFAULT 44,
                 margin_horizontal_px INTEGER NOT NULL DEFAULT 44,
                 flow TEXT NOT NULL DEFAULT 'paginated',
                 hover_lookup_enabled INTEGER NOT NULL DEFAULT 1,
                 updated_at INTEGER NOT NULL
             );

             CREATE TABLE IF NOT EXISTS notes (
                 id TEXT PRIMARY KEY,
                 book_hash TEXT NOT NULL REFERENCES books(book_hash),
                 cfi_range TEXT NOT NULL,
                 chapter_title TEXT,
                 highlight_text TEXT NOT NULL,
                 quoted_line TEXT NOT NULL,
                 note_body TEXT NOT NULL DEFAULT '',
                 color TEXT NOT NULL DEFAULT 'sakura',
                 tags_json TEXT NOT NULL DEFAULT '[]',
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 deleted_at INTEGER
             );

             CREATE INDEX IF NOT EXISTS idx_notes_book ON notes(book_hash) WHERE deleted_at IS NULL;

             CREATE TABLE IF NOT EXISTS global_vocab (
                 id TEXT PRIMARY KEY,
                 lemma TEXT NOT NULL,
                 reading TEXT NOT NULL,
                 status TEXT NOT NULL DEFAULT 'learning',
                 custom_note TEXT NOT NULL DEFAULT '',
                 gloss_summary TEXT NOT NULL DEFAULT '',
                 surface_forms_json TEXT NOT NULL DEFAULT '[]',
                 context_sentence TEXT NOT NULL DEFAULT '',
                 context_surface TEXT NOT NULL DEFAULT '',
                 book_hash TEXT,
                 chapter_title TEXT,
                 cfi_range TEXT,
                 encounter_count INTEGER NOT NULL DEFAULT 1,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL,
                 deleted_at INTEGER,
                 UNIQUE(lemma, reading)
             );

             CREATE INDEX IF NOT EXISTS idx_vocab_lemma ON global_vocab(lemma) WHERE deleted_at IS NULL;

             CREATE TABLE IF NOT EXISTS book_reading_overrides (
                 book_hash TEXT NOT NULL REFERENCES books(book_hash),
                 surface TEXT NOT NULL,
                 custom_reading TEXT NOT NULL,
                 updated_at INTEGER NOT NULL,
                 PRIMARY KEY (book_hash, surface)
             );

             CREATE TABLE IF NOT EXISTS bookmarks (
                 id TEXT PRIMARY KEY,
                 book_hash TEXT NOT NULL REFERENCES books(book_hash),
                 cfi TEXT NOT NULL,
                 title TEXT,
                 excerpt TEXT,
                 chapter_title TEXT,
                 progress REAL NOT NULL DEFAULT 0.0,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );

             CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_hash);",
        )
        .map_err(|e| format!("Failed to migrate user.db: {e}"))?;

        let user_version: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap_or(0);
        if user_version < 1 {
            conn.execute_batch(
                "UPDATE books SET force_ltr = 0;
                 PRAGMA user_version = 1;",
            )
            .map_err(|e| format!("Failed to run user.db v1 migration: {e}"))?;
        }

        if user_version < 2 {
            let mut existing_cols = std::collections::HashSet::new();
            {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(books)")
                    .map_err(|e| format!("Failed inspecting books columns: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                for col in cols.flatten() {
                    existing_cols.insert(col);
                }
            }
            for (col_name, col_def) in [
                ("theme", "TEXT"),
                ("font_family", "TEXT"),
                ("font_size_px", "INTEGER"),
                ("line_height", "REAL"),
                ("flow", "TEXT"),
                ("reading_time_ms", "INTEGER NOT NULL DEFAULT 0"),
            ] {
                if !existing_cols.contains(col_name) {
                    conn.execute(
                        &format!("ALTER TABLE books ADD COLUMN {col_name} {col_def}"),
                        [],
                    )
                    .map_err(|e| format!("Failed adding books.{col_name}: {e}"))?;
                }
            }
            conn.execute_batch("PRAGMA user_version = 2;")
                .map_err(|e| format!("Failed to run user.db v2 migration: {e}"))?;
        }

        if user_version < 3 {
            let has_writing_mode = {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(books)")
                    .map_err(|e| format!("Failed inspecting books columns for v3: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                let found = cols.flatten().any(|col| col == "writing_mode");
                found
            };
            if !has_writing_mode {
                conn.execute("ALTER TABLE books ADD COLUMN writing_mode TEXT", [])
                    .map_err(|e| format!("Failed adding books.writing_mode: {e}"))?;
            }
            conn.execute_batch("PRAGMA user_version = 3;")
                .map_err(|e| format!("Failed to run user.db v3 migration: {e}"))?;
        }

        if user_version < 4 {
            let has_accent_color = {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(app_preferences)")
                    .map_err(|e| format!("Failed inspecting app_preferences columns for v4: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                let found = cols.flatten().any(|col| col == "accent_color");
                found
            };
            if !has_accent_color {
                conn.execute(
                    "ALTER TABLE app_preferences ADD COLUMN accent_color TEXT NOT NULL DEFAULT 'sakura'",
                    [],
                )
                .map_err(|e| format!("Failed adding app_preferences.accent_color: {e}"))?;
            }
            conn.execute_batch("PRAGMA user_version = 4;")
                .map_err(|e| format!("Failed to run user.db v4 migration: {e}"))?;
        }

        if user_version < 5 {
            conn.execute_batch(
                "CREATE TABLE IF NOT EXISTS bookmarks (
                     id TEXT PRIMARY KEY,
                     book_hash TEXT NOT NULL REFERENCES books(book_hash),
                     cfi TEXT NOT NULL,
                     title TEXT,
                     chapter_title TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks(book_hash);
                 PRAGMA user_version = 5;",
            )
            .map_err(|e| format!("Failed to run user.db v5 migration: {e}"))?;
        }

        if user_version < 6 {
            conn.execute_batch(
                "UPDATE bookmarks
                    SET chapter_title = NULLIF(TRIM(REPLACE(REPLACE(chapter_title, char(65532), ''), char(65279), '')), '')
                  WHERE chapter_title IS NOT NULL;
                 UPDATE notes
                    SET chapter_title = NULLIF(TRIM(REPLACE(REPLACE(chapter_title, char(65532), ''), char(65279), '')), '')
                  WHERE chapter_title IS NOT NULL;
                 UPDATE books
                    SET last_chapter = NULLIF(TRIM(REPLACE(REPLACE(last_chapter, char(65532), ''), char(65279), '')), '')
                  WHERE last_chapter IS NOT NULL;
                 UPDATE books
                    SET title = TRIM(REPLACE(REPLACE(title, char(65532), ''), char(65279), '')),
                        author = TRIM(REPLACE(REPLACE(author, char(65532), ''), char(65279), ''));
                 PRAGMA user_version = 6;",
            )
            .map_err(|e| format!("Failed to run user.db v6 migration: {e}"))?;
        }

        if user_version < 7 {
            let has_excerpt = {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(bookmarks)")
                    .map_err(|e| format!("Failed inspecting bookmarks columns for v7: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                let found = cols.flatten().any(|col| col == "excerpt");
                found
            };
            if !has_excerpt {
                conn.execute("ALTER TABLE bookmarks ADD COLUMN excerpt TEXT", [])
                    .map_err(|e| format!("Failed adding bookmarks.excerpt: {e}"))?;
            }
            conn.execute_batch("PRAGMA user_version = 7;")
                .map_err(|e| format!("Failed to run user.db v7 migration: {e}"))?;
        }

        if user_version < 8 {
            let has_surface_forms = {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(global_vocab)")
                    .map_err(|e| format!("Failed inspecting global_vocab columns for v8: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                let found = cols.flatten().any(|col| col == "surface_forms_json");
                found
            };
            if !has_surface_forms {
                conn.execute(
                    "ALTER TABLE global_vocab ADD COLUMN surface_forms_json TEXT NOT NULL DEFAULT '[]'",
                    [],
                )
                .map_err(|e| format!("Failed adding global_vocab.surface_forms_json: {e}"))?;
            }
            conn.execute_batch("PRAGMA user_version = 8;")
                .map_err(|e| format!("Failed to run user.db v8 migration: {e}"))?;
        }

        if user_version < 9 {
            ensure_columns(
                &conn,
                "books",
                &[
                    ("margin_top_px", "INTEGER"),
                    ("margin_bottom_px", "INTEGER"),
                    ("margin_horizontal_px", "INTEGER"),
                ],
            )?;
            ensure_columns(
                &conn,
                "app_preferences",
                &[
                    ("margin_top_px", "INTEGER NOT NULL DEFAULT 44"),
                    ("margin_bottom_px", "INTEGER NOT NULL DEFAULT 44"),
                    ("margin_horizontal_px", "INTEGER NOT NULL DEFAULT 44"),
                ],
            )?;
            conn.execute_batch("PRAGMA user_version = 9;")
                .map_err(|e| format!("Failed to run user.db v9 migration: {e}"))?;
        }

        if user_version < 10 {
            ensure_columns(&conn, "books", &[("paragraph_spacing_em", "REAL")])?;
            ensure_columns(
                &conn,
                "app_preferences",
                &[("paragraph_spacing_em", "REAL NOT NULL DEFAULT 0.85")],
            )?;
            conn.execute_batch("PRAGMA user_version = 10;")
                .map_err(|e| format!("Failed to run user.db v10 migration: {e}"))?;
        }

        if user_version < 11 {
            ensure_columns(
                &conn,
                "global_vocab",
                &[
                    ("context_sentence", "TEXT NOT NULL DEFAULT ''"),
                    ("context_surface", "TEXT NOT NULL DEFAULT ''"),
                    ("book_hash", "TEXT"),
                    ("chapter_title", "TEXT"),
                    ("cfi_range", "TEXT"),
                ],
            )?;
            conn.execute_batch("PRAGMA user_version = 11;")
                .map_err(|e| format!("Failed to run user.db v11 migration: {e}"))?;
        }

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn upsert_book(&self, book: &Book) -> Result<Book, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO books (
                book_hash, title, author, cover_data_url, file_path, original_dir,
                force_ltr, furigana_mode, auto_furigana, last_cfi, progress, last_chapter,
                theme, font_family, font_size_px, line_height, flow, reading_time_ms,
                added_at, updated_at, writing_mode,
                margin_top_px, margin_bottom_px, margin_horizontal_px, paragraph_spacing_em, deleted_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, NULL)
             ON CONFLICT(book_hash) DO UPDATE SET
                title = excluded.title,
                author = excluded.author,
                cover_data_url = COALESCE(excluded.cover_data_url, books.cover_data_url),
                file_path = excluded.file_path,
                updated_at = excluded.updated_at,
                deleted_at = NULL",
            params![
                book.book_hash,
                book.title,
                book.author,
                book.cover_data_url,
                book.file_path,
                book.original_dir,
                book.force_ltr as i32,
                book.furigana_mode,
                book.auto_furigana as i32,
                book.last_cfi,
                book.progress,
                book.last_chapter,
                book.theme,
                book.font_family,
                book.font_size_px,
                book.line_height,
                book.flow,
                book.reading_time_ms,
                if book.added_at > 0 { book.added_at } else { now },
                now,
                book.writing_mode,
                clamp_margin(book.margin_top_px, MAX_VERTICAL_MARGIN_PX),
                clamp_margin(book.margin_bottom_px, MAX_VERTICAL_MARGIN_PX),
                clamp_margin(book.margin_horizontal_px, MAX_HORIZONTAL_MARGIN_PX),
                clamp_paragraph_spacing(book.paragraph_spacing_em),
            ],
        )
        .map_err(|e| format!("upsert_book error: {e}"))?;

        drop(conn);
        self.get_book(&book.book_hash)?
            .ok_or_else(|| "Book not found after upsert".to_string())
    }

    pub fn list_books(&self) -> Result<Vec<Book>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT book_hash, title, author, cover_data_url, file_path, original_dir,
                        force_ltr, furigana_mode, auto_furigana, last_cfi, progress, last_chapter,
                        theme, font_family, font_size_px, line_height, flow, reading_time_ms,
                        added_at, updated_at, writing_mode,
                        margin_top_px, margin_bottom_px, margin_horizontal_px, paragraph_spacing_em
                 FROM books
                 WHERE deleted_at IS NULL
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], row_to_book)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn get_book(&self, book_hash: &str) -> Result<Option<Book>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT book_hash, title, author, cover_data_url, file_path, original_dir,
                    force_ltr, furigana_mode, auto_furigana, last_cfi, progress, last_chapter,
                    theme, font_family, font_size_px, line_height, flow, reading_time_ms,
                    added_at, updated_at, writing_mode,
                    margin_top_px, margin_bottom_px, margin_horizontal_px, paragraph_spacing_em
             FROM books
             WHERE book_hash = ?1 AND deleted_at IS NULL",
            params![book_hash],
            row_to_book,
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn update_book_settings(&self, input: &BookSettingsUpdate) -> Result<Book, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        if input.reset_appearance == Some(true) {
            conn.execute(
                "UPDATE books SET
                    force_ltr = COALESCE(?2, force_ltr),
                    writing_mode = COALESCE(?3, writing_mode),
                    furigana_mode = COALESCE(?4, furigana_mode),
                    auto_furigana = COALESCE(?5, auto_furigana),
                    font_family = NULL,
                    font_size_px = NULL,
                    line_height = NULL,
                    paragraph_spacing_em = NULL,
                    margin_top_px = NULL,
                    margin_bottom_px = NULL,
                    margin_horizontal_px = NULL,
                    flow = NULL,
                    updated_at = ?6
                 WHERE book_hash = ?1 AND deleted_at IS NULL",
                params![
                    input.book_hash,
                    input.force_ltr.map(|v| v as i32),
                    input.writing_mode,
                    input.furigana_mode,
                    input.auto_furigana.map(|v| v as i32),
                    now,
                ],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE books SET
                    force_ltr = COALESCE(?2, force_ltr),
                    writing_mode = COALESCE(?3, writing_mode),
                    furigana_mode = COALESCE(?4, furigana_mode),
                    auto_furigana = COALESCE(?5, auto_furigana),
                    theme = COALESCE(?6, theme),
                    font_family = COALESCE(?7, font_family),
                    font_size_px = COALESCE(?8, font_size_px),
                    line_height = COALESCE(?9, line_height),
                    flow = COALESCE(?10, flow),
                    margin_top_px = COALESCE(?11, margin_top_px),
                    margin_bottom_px = COALESCE(?12, margin_bottom_px),
                    margin_horizontal_px = COALESCE(?13, margin_horizontal_px),
                    paragraph_spacing_em = COALESCE(?14, paragraph_spacing_em),
                    updated_at = ?15
                 WHERE book_hash = ?1 AND deleted_at IS NULL",
                params![
                    input.book_hash,
                    input.force_ltr.map(|v| v as i32),
                    input.writing_mode,
                    input.furigana_mode,
                    input.auto_furigana.map(|v| v as i32),
                    input.theme,
                    input.font_family,
                    input.font_size_px,
                    input.line_height,
                    input.flow,
                    clamp_margin(input.margin_top_px, MAX_VERTICAL_MARGIN_PX),
                    clamp_margin(input.margin_bottom_px, MAX_VERTICAL_MARGIN_PX),
                    clamp_margin(input.margin_horizontal_px, MAX_HORIZONTAL_MARGIN_PX),
                    clamp_paragraph_spacing(input.paragraph_spacing_em),
                    now,
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        drop(conn);
        self.get_book(&input.book_hash)?
            .ok_or_else(|| "Book not found".to_string())
    }

    pub fn update_reading_progress(&self, input: &ReadingProgressUpdate) -> Result<Book, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let delta = input.reading_time_delta_ms.unwrap_or(0).max(0);
        let normalized_chapter = normalize_optional_text(input.last_chapter.as_deref());
        conn.execute(
            "UPDATE books SET
                last_cfi = ?2,
                progress = ?3,
                last_chapter = COALESCE(?4, last_chapter),
                reading_time_ms = reading_time_ms + ?5,
                updated_at = ?6
             WHERE book_hash = ?1 AND deleted_at IS NULL",
            params![
                input.book_hash,
                input.last_cfi,
                input.progress,
                normalized_chapter,
                delta,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;
        drop(conn);
        self.get_book(&input.book_hash)?
            .ok_or_else(|| "Book not found".to_string())
    }

    pub fn get_app_preferences(&self) -> Result<AppPreferences, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let existing = conn
            .query_row(
                "SELECT theme, font_family, font_size_px, line_height, flow, hover_lookup_enabled,
                        updated_at, accent_color, margin_top_px, margin_bottom_px,
                        margin_horizontal_px, paragraph_spacing_em
                 FROM app_preferences WHERE id = 1",
                [],
                row_to_app_preferences,
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(prefs) = existing {
            return Ok(prefs);
        }

        let now = Utc::now().timestamp_millis();
        conn.execute(
            "INSERT INTO app_preferences (
                id, theme, accent_color, font_family, font_size_px, line_height,
                paragraph_spacing_em, margin_top_px, margin_bottom_px, margin_horizontal_px,
                flow, hover_lookup_enabled, updated_at
             ) VALUES (1, 'sepia', 'sakura', ?1, 20, 2.0, ?2, ?3, ?3, ?3, 'paginated', 1, ?4)",
            params![
                DEFAULT_FONT_FAMILY,
                DEFAULT_PARAGRAPH_SPACING_EM,
                DEFAULT_MARGIN_PX,
                now
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT theme, font_family, font_size_px, line_height, flow, hover_lookup_enabled,
                    updated_at, accent_color, margin_top_px, margin_bottom_px,
                    margin_horizontal_px, paragraph_spacing_em
             FROM app_preferences WHERE id = 1",
            [],
            row_to_app_preferences,
        )
        .map_err(|e| e.to_string())
    }

    pub fn update_app_preferences(&self, input: &AppPreferencesUpdate) -> Result<AppPreferences, String> {
        let _ = self.get_app_preferences()?;
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE app_preferences SET
                theme = COALESCE(?1, theme),
                font_family = COALESCE(?2, font_family),
                font_size_px = COALESCE(?3, font_size_px),
                line_height = COALESCE(?4, line_height),
                flow = COALESCE(?5, flow),
                hover_lookup_enabled = COALESCE(?6, hover_lookup_enabled),
                accent_color = COALESCE(?7, accent_color),
                margin_top_px = COALESCE(?8, margin_top_px),
                margin_bottom_px = COALESCE(?9, margin_bottom_px),
                margin_horizontal_px = COALESCE(?10, margin_horizontal_px),
                paragraph_spacing_em = COALESCE(?11, paragraph_spacing_em),
                updated_at = ?12
             WHERE id = 1",
            params![
                input.theme,
                input.font_family,
                input.font_size_px,
                input.line_height,
                input.flow,
                input.hover_lookup_enabled.map(|v| v as i32),
                input.accent_color,
                clamp_margin(input.margin_top_px, MAX_VERTICAL_MARGIN_PX),
                clamp_margin(input.margin_bottom_px, MAX_VERTICAL_MARGIN_PX),
                clamp_margin(input.margin_horizontal_px, MAX_HORIZONTAL_MARGIN_PX),
                clamp_paragraph_spacing(input.paragraph_spacing_em),
                now,
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT theme, font_family, font_size_px, line_height, flow, hover_lookup_enabled,
                    updated_at, accent_color, margin_top_px, margin_bottom_px,
                    margin_horizontal_px, paragraph_spacing_em
             FROM app_preferences WHERE id = 1",
            [],
            row_to_app_preferences,
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_book(&self, book_hash: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE books SET deleted_at = ?2, cover_data_url = NULL, updated_at = ?2 WHERE book_hash = ?1",
            params![book_hash, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn create_note(&self, input: &CreateNoteInput) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        let tags_json = serde_json::to_string(&input.tags).unwrap_or_else(|_| "[]".to_string());
        let normalized_chapter = normalize_optional_text(input.chapter_title.as_deref());
        conn.execute(
            "INSERT INTO notes (
                id, book_hash, cfi_range, chapter_title, highlight_text, quoted_line,
                note_body, color, tags_json, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)",
            params![
                id,
                input.book_hash,
                input.cfi_range,
                normalized_chapter,
                input.highlight_text,
                input.quoted_line,
                input.note_body,
                input.color,
                tags_json,
                now,
            ],
        )
        .map_err(|e| format!("create_note error: {e}"))?;

        let book_title: Option<String> = conn
            .query_row(
                "SELECT title FROM books WHERE book_hash = ?1",
                params![input.book_hash],
                |r| r.get(0),
            )
            .optional()
            .unwrap_or(None);

        Ok(Note {
            id,
            book_hash: input.book_hash.clone(),
            book_title,
            cfi_range: input.cfi_range.clone(),
            chapter_title: input.chapter_title.clone(),
            highlight_text: input.highlight_text.clone(),
            quoted_line: input.quoted_line.clone(),
            note_body: input.note_body.clone(),
            color: input.color.clone(),
            tags: input.tags.clone(),
            created_at: now,
            updated_at: now,
        })
    }

    pub fn update_note(&self, input: &UpdateNoteInput) -> Result<Note, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let tags_json = input
            .tags
            .as_ref()
            .map(|t| serde_json::to_string(t).unwrap_or_else(|_| "[]".to_string()));
        conn.execute(
            "UPDATE notes SET
                note_body = COALESCE(?2, note_body),
                color = COALESCE(?3, color),
                tags_json = COALESCE(?4, tags_json),
                updated_at = ?5
             WHERE id = ?1 AND deleted_at IS NULL",
            params![
                input.id,
                input.note_body,
                input.color,
                tags_json,
                now,
            ],
        )
        .map_err(|e| e.to_string())?;

        conn.query_row(
            "SELECT n.id, n.book_hash, b.title, n.cfi_range, n.chapter_title,
                    n.highlight_text, n.quoted_line, n.note_body, n.color,
                    n.tags_json, n.created_at, n.updated_at
             FROM notes n
             LEFT JOIN books b ON b.book_hash = n.book_hash
             WHERE n.id = ?1 AND n.deleted_at IS NULL",
            params![input.id],
            row_to_note,
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_note(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE notes SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_notes(&self, book_hash: Option<&str>) -> Result<Vec<Note>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(hash) = book_hash {
            let mut stmt = conn
                .prepare(
                    "SELECT n.id, n.book_hash, b.title, n.cfi_range, n.chapter_title,
                            n.highlight_text, n.quoted_line, n.note_body, n.color,
                            n.tags_json, n.created_at, n.updated_at
                     FROM notes n
                     LEFT JOIN books b ON b.book_hash = n.book_hash
                     WHERE n.book_hash = ?1 AND n.deleted_at IS NULL
                     ORDER BY n.created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![hash], row_to_note)
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT n.id, n.book_hash, b.title, n.cfi_range, n.chapter_title,
                            n.highlight_text, n.quoted_line, n.note_body, n.color,
                            n.tags_json, n.created_at, n.updated_at
                     FROM notes n
                     LEFT JOIN books b ON b.book_hash = n.book_hash
                     WHERE n.deleted_at IS NULL
                     ORDER BY n.created_at DESC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], row_to_note)
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())
        }
    }

    pub fn upsert_vocab(&self, input: &UpsertVocabInput) -> Result<GlobalVocab, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let id = Uuid::new_v4().to_string();
        let lemma = input.lemma.trim();
        let reading_hira = katakana_to_hiragana(input.reading.trim());

        let existing_row: Option<(
            String,
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        )> = conn
            .query_row(
                "SELECT surface_forms_json, context_sentence, context_surface,
                        book_hash, chapter_title, cfi_range
                 FROM global_vocab
                 WHERE lemma = ?1 AND reading = ?2 AND deleted_at IS NULL",
                params![lemma, reading_hira],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let existing_forms: Vec<String> = existing_row
            .as_ref()
            .and_then(|(json, _, _, _, _, _)| serde_json::from_str::<Vec<String>>(json).ok())
            .unwrap_or_default();

        let merged_forms = merge_surface_forms(lemma, &existing_forms, &input.surface_forms);
        let surface_forms_json =
            serde_json::to_string(&merged_forms).unwrap_or_else(|_| "[]".to_string());

        let incoming_sentence: Option<String> = input
            .context_sentence
            .as_deref()
            .map(|s| s.replace(['\u{FFFC}', '\u{FEFF}'], "").trim().to_string());
        let incoming_surface: Option<String> = input
            .context_surface
            .as_deref()
            .map(|s| s.replace(['\u{FFFC}', '\u{FEFF}'], "").trim().to_string());
        let incoming_book_hash = normalize_optional_text(input.book_hash.as_deref());
        let incoming_chapter = normalize_optional_text(input.chapter_title.as_deref());
        let incoming_cfi = normalize_optional_text(input.cfi_range.as_deref());

        let from_incoming = || match incoming_sentence.as_deref() {
            Some(s) if !s.is_empty() => (
                s.to_string(),
                incoming_surface.clone().unwrap_or_default(),
                incoming_book_hash.clone(),
                incoming_chapter.clone(),
                incoming_cfi.clone(),
            ),
            _ => (String::new(), String::new(), None, None, None),
        };

        let (final_sentence, final_surface, final_book_hash, final_chapter, final_cfi) =
            match existing_row {
                None => from_incoming(),
                Some((_, ex_sentence, ex_surface, ex_book_hash, ex_chapter, ex_cfi)) => {
                    if input.replace_context {
                        from_incoming()
                    } else if ex_sentence.trim().is_empty() {
                        if matches!(incoming_sentence.as_deref(), Some(s) if !s.is_empty()) {
                            from_incoming()
                        } else {
                            (ex_sentence, ex_surface, ex_book_hash, ex_chapter, ex_cfi)
                        }
                    } else {
                        (ex_sentence, ex_surface, ex_book_hash, ex_chapter, ex_cfi)
                    }
                }
            };

        conn.execute(
            "INSERT INTO global_vocab (
                id, lemma, reading, status, custom_note, gloss_summary, surface_forms_json,
                context_sentence, context_surface, book_hash, chapter_title, cfi_range,
                encounter_count, created_at, updated_at, deleted_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 1, ?13, ?13, NULL)
             ON CONFLICT(lemma, reading) DO UPDATE SET
                status = excluded.status,
                custom_note = excluded.custom_note,
                gloss_summary = CASE WHEN excluded.gloss_summary != '' THEN excluded.gloss_summary ELSE global_vocab.gloss_summary END,
                surface_forms_json = excluded.surface_forms_json,
                context_sentence = excluded.context_sentence,
                context_surface = excluded.context_surface,
                book_hash = excluded.book_hash,
                chapter_title = excluded.chapter_title,
                cfi_range = excluded.cfi_range,
                encounter_count = global_vocab.encounter_count + 1,
                updated_at = excluded.updated_at,
                deleted_at = NULL",
            params![
                id,
                lemma,
                reading_hira,
                input.status,
                input.custom_note,
                input.gloss_summary,
                surface_forms_json,
                final_sentence,
                final_surface,
                final_book_hash,
                final_chapter,
                final_cfi,
                now,
            ],
        )
        .map_err(|e| format!("upsert_vocab error: {e}"))?;

        conn.query_row(
            "SELECT v.id, v.lemma, v.reading, v.status, v.custom_note, v.gloss_summary,
                    v.surface_forms_json, v.context_sentence, v.context_surface,
                    v.book_hash, b.title, v.chapter_title, v.cfi_range,
                    v.encounter_count, v.created_at, v.updated_at
             FROM global_vocab v
             LEFT JOIN books b ON b.book_hash = v.book_hash
             WHERE v.lemma = ?1 AND v.reading = ?2 AND v.deleted_at IS NULL",
            params![lemma, reading_hira],
            row_to_vocab,
        )
        .map_err(|e| e.to_string())
    }

    pub fn list_vocab(&self) -> Result<Vec<GlobalVocab>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT v.id, v.lemma, v.reading, v.status, v.custom_note, v.gloss_summary,
                        v.surface_forms_json, v.context_sentence, v.context_surface,
                        v.book_hash, b.title, v.chapter_title, v.cfi_range,
                        v.encounter_count, v.created_at, v.updated_at
                 FROM global_vocab v
                 LEFT JOIN books b ON b.book_hash = v.book_hash
                 WHERE v.deleted_at IS NULL
                 ORDER BY v.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], row_to_vocab)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn find_vocab_by_lemma(&self, lemma: &str) -> Result<Option<GlobalVocab>, String> {
        self.find_vocab_for_terms(&[lemma.to_string()])
    }

    pub fn find_vocab_for_terms(&self, terms: &[String]) -> Result<Option<GlobalVocab>, String> {
        let cleaned: Vec<String> = terms
            .iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        if cleaned.is_empty() {
            return Ok(None);
        }

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT v.id, v.lemma, v.reading, v.status, v.custom_note, v.gloss_summary,
                        v.surface_forms_json, v.context_sentence, v.context_surface,
                        v.book_hash, b.title, v.chapter_title, v.cfi_range,
                        v.encounter_count, v.created_at, v.updated_at
                 FROM global_vocab v
                 LEFT JOIN books b ON b.book_hash = v.book_hash
                 WHERE v.deleted_at IS NULL
                 ORDER BY v.updated_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let all_vocab: Vec<GlobalVocab> = stmt
            .query_map([], row_to_vocab)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        // Priority 1: exact lemma match (respecting caller's term priority order)
        for term in &cleaned {
            if let Some(found) = all_vocab.iter().find(|v| v.lemma == *term) {
                return Ok(Some(found.clone()));
            }
        }
        // Priority 2: explicit saved surface_forms match (exact or katakana->hiragana normalized)
        for term in &cleaned {
            let term_hira = katakana_to_hiragana(term);
            if let Some(found) = all_vocab.iter().find(|v| {
                v.surface_forms
                    .iter()
                    .any(|f| f == term || katakana_to_hiragana(f) == term_hira)
            }) {
                return Ok(Some(found.clone()));
            }
        }
        // Priority 3: reading match
        for term in &cleaned {
            let term_hira = katakana_to_hiragana(term);
            if let Some(found) = all_vocab.iter().find(|v| v.reading == term_hira) {
                return Ok(Some(found.clone()));
            }
        }

        Ok(None)
    }

    pub fn delete_vocab(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        conn.execute(
            "UPDATE global_vocab SET deleted_at = ?2, updated_at = ?2 WHERE id = ?1",
            params![id, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn upsert_reading_override(
        &self,
        book_hash: &str,
        surface: &str,
        custom_reading: &str,
    ) -> Result<ReadingOverride, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let hira = katakana_to_hiragana(custom_reading);
        conn.execute(
            "INSERT INTO book_reading_overrides (book_hash, surface, custom_reading, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(book_hash, surface) DO UPDATE SET
                custom_reading = excluded.custom_reading,
                updated_at = excluded.updated_at",
            params![book_hash, surface, hira, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(ReadingOverride {
            book_hash: book_hash.to_string(),
            surface: surface.to_string(),
            custom_reading: hira,
            updated_at: now,
        })
    }

    pub fn list_reading_overrides(&self, book_hash: &str) -> Result<Vec<ReadingOverride>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT book_hash, surface, custom_reading, updated_at
                 FROM book_reading_overrides
                 WHERE book_hash = ?1
                 ORDER BY surface ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![book_hash], |r| {
                Ok(ReadingOverride {
                    book_hash: r.get(0)?,
                    surface: r.get(1)?,
                    custom_reading: r.get(2)?,
                    updated_at: r.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn delete_reading_override(&self, book_hash: &str, surface: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM book_reading_overrides WHERE book_hash = ?1 AND surface = ?2",
            params![book_hash, surface],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_bookmarks(&self, book_hash: &str) -> Result<Vec<Bookmark>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, book_hash, cfi, title, excerpt, chapter_title, progress, created_at, updated_at
                 FROM bookmarks
                 WHERE book_hash = ?1
                 ORDER BY progress ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![book_hash], row_to_bookmark)
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())
    }

    pub fn create_bookmark(&self, input: &CreateBookmarkInput) -> Result<Bookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().timestamp_millis();
        let normalized_title = normalize_optional_text(input.title.as_deref());
        let normalized_excerpt = normalize_bookmark_excerpt(input.excerpt.as_deref(), 30);
        let normalized_chapter = normalize_optional_text(input.chapter_title.as_deref());
        let progress = input.progress.clamp(0.0, 1.0);
        conn.execute(
            "INSERT INTO bookmarks (id, book_hash, cfi, title, excerpt, chapter_title, progress, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                id,
                input.book_hash,
                input.cfi,
                normalized_title,
                normalized_excerpt,
                normalized_chapter,
                progress,
                now,
                now,
            ],
        )
        .map_err(|e| format!("create_bookmark error: {e}"))?;

        conn.query_row(
            "SELECT id, book_hash, cfi, title, excerpt, chapter_title, progress, created_at, updated_at
             FROM bookmarks
             WHERE id = ?1",
            params![id],
            row_to_bookmark,
        )
        .map_err(|e| e.to_string())
    }

    pub fn update_bookmark(&self, input: &UpdateBookmarkInput) -> Result<Bookmark, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = Utc::now().timestamp_millis();
        let normalized_title = normalize_optional_text(input.title.as_deref());
        let updated = conn
            .execute(
                "UPDATE bookmarks SET title = ?2, updated_at = ?3 WHERE id = ?1",
                params![input.id, normalized_title, now],
            )
            .map_err(|e| format!("update_bookmark error: {e}"))?;
        if updated == 0 {
            return Err("Bookmark not found".to_string());
        }

        conn.query_row(
            "SELECT id, book_hash, cfi, title, excerpt, chapter_title, progress, created_at, updated_at
             FROM bookmarks
             WHERE id = ?1",
            params![input.id],
            row_to_bookmark,
        )
        .map_err(|e| e.to_string())
    }

    pub fn delete_bookmark(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM bookmarks WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn normalize_optional_text(raw: Option<&str>) -> Option<String> {
    raw.map(|s| s.replace(['\u{FFFC}', '\u{FEFF}'], ""))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn normalize_bookmark_excerpt(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let cleaned = raw?
        .replace(['\u{FFFC}', '\u{FEFF}'], "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if cleaned.is_empty() || max_chars == 0 {
        return None;
    }
    let chars: Vec<char> = cleaned.chars().collect();
    if chars.len() <= max_chars {
        return Some(cleaned);
    }
    let keep = max_chars.saturating_sub(1);
    let prefix: String = chars[..keep].iter().collect();
    Some(format!("{}…", prefix.trim_end()))
}

fn row_to_bookmark(r: &rusqlite::Row<'_>) -> rusqlite::Result<Bookmark> {
    Ok(Bookmark {
        id: r.get(0)?,
        book_hash: r.get(1)?,
        cfi: r.get(2)?,
        title: r.get(3)?,
        excerpt: r.get(4)?,
        chapter_title: r.get(5)?,
        progress: r.get(6)?,
        created_at: r.get(7)?,
        updated_at: r.get(8)?,
    })
}

fn row_to_book(r: &rusqlite::Row<'_>) -> rusqlite::Result<Book> {
    Ok(Book {
        book_hash: r.get(0)?,
        title: r.get(1)?,
        author: r.get(2)?,
        cover_data_url: r.get(3)?,
        file_path: r.get(4)?,
        original_dir: r.get(5)?,
        force_ltr: r.get::<_, i32>(6)? != 0,
        furigana_mode: r.get(7)?,
        auto_furigana: r.get::<_, i32>(8)? != 0,
        last_cfi: r.get(9)?,
        progress: r.get(10)?,
        last_chapter: r.get(11)?,
        theme: r.get(12)?,
        font_family: r.get(13)?,
        font_size_px: r.get(14)?,
        line_height: r.get(15)?,
        flow: r.get(16)?,
        reading_time_ms: r.get(17)?,
        added_at: r.get(18)?,
        updated_at: r.get(19)?,
        writing_mode: r.get(20)?,
        margin_top_px: r.get(21)?,
        margin_bottom_px: r.get(22)?,
        margin_horizontal_px: r.get(23)?,
        paragraph_spacing_em: r.get(24)?,
    })
}

fn row_to_app_preferences(r: &rusqlite::Row<'_>) -> rusqlite::Result<AppPreferences> {
    Ok(AppPreferences {
        theme: r.get(0)?,
        font_family: r.get(1)?,
        font_size_px: r.get(2)?,
        line_height: r.get(3)?,
        flow: r.get(4)?,
        hover_lookup_enabled: r.get::<_, i32>(5)? != 0,
        updated_at: r.get(6)?,
        accent_color: r.get(7)?,
        margin_top_px: r.get(8)?,
        margin_bottom_px: r.get(9)?,
        margin_horizontal_px: r.get(10)?,
        paragraph_spacing_em: r.get(11)?,
    })
}

fn row_to_note(r: &rusqlite::Row<'_>) -> rusqlite::Result<Note> {
    let tags_json: String = r.get(9)?;
    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
    Ok(Note {
        id: r.get(0)?,
        book_hash: r.get(1)?,
        book_title: r.get(2)?,
        cfi_range: r.get(3)?,
        chapter_title: r.get(4)?,
        highlight_text: r.get(5)?,
        quoted_line: r.get(6)?,
        note_body: r.get(7)?,
        color: r.get(8)?,
        tags,
        created_at: r.get(10)?,
        updated_at: r.get(11)?,
    })
}

fn merge_surface_forms(lemma: &str, existing: &[String], incoming: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    seen.insert(lemma.to_string());

    for raw in existing.iter().chain(incoming.iter()) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn row_to_vocab(r: &rusqlite::Row<'_>) -> rusqlite::Result<GlobalVocab> {
    let surface_forms_json: String = r.get(6)?;
    let surface_forms: Vec<String> = serde_json::from_str(&surface_forms_json).unwrap_or_default();
    Ok(GlobalVocab {
        id: r.get(0)?,
        lemma: r.get(1)?,
        reading: r.get(2)?,
        status: r.get(3)?,
        custom_note: r.get(4)?,
        gloss_summary: r.get(5)?,
        surface_forms,
        context_sentence: r.get(7)?,
        context_surface: r.get(8)?,
        book_hash: r.get(9)?,
        book_title: r.get(10)?,
        chapter_title: r.get(11)?,
        cfi_range: r.get(12)?,
        encounter_count: r.get(13)?,
        created_at: r.get(14)?,
        updated_at: r.get(15)?,
    })
}

/// Maximum permitted uncompressed size for a Yomitan `index.json` (1 MiB).
const MAX_DICT_INDEX_BYTES: u64 = 1024 * 1024;
/// Maximum permitted uncompressed size for a single `term_bank_*.json` (32 MiB).
const MAX_TERM_BANK_BYTES: u64 = 32 * 1024 * 1024;

fn read_zip_text_limited<R: Read>(mut reader: R, max_bytes: u64, label: &str) -> Result<String, String> {
    let mut buf = Vec::new();
    let mut limited = (&mut reader).take(max_bytes + 1);
    limited
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed reading {label}: {e}"))?;
    if buf.len() as u64 > max_bytes {
        return Err(format!(
            "Dictionary entry {label} exceeds safety limit of {max_bytes} bytes"
        ));
    }
    String::from_utf8(buf).map_err(|e| format!("Invalid UTF-8 in {label}: {e}"))
}

// ============================================================================
// Offline Managed Dictionary Database (Curated JMdict English)
// ============================================================================

pub struct DictDb {
    conn: Mutex<Connection>,
}

impl DictDb {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| format!("Failed to open dict.db: {e}"))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;

             CREATE TABLE IF NOT EXISTS dictionaries (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 pack_id TEXT,
                 title TEXT NOT NULL UNIQUE,
                 revision TEXT NOT NULL DEFAULT '1',
                 release_tag TEXT NOT NULL DEFAULT '',
                 priority INTEGER NOT NULL DEFAULT 1,
                 enabled INTEGER NOT NULL DEFAULT 1,
                 updated_at INTEGER NOT NULL DEFAULT 0
             );

             CREATE TABLE IF NOT EXISTS terms (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 dict_id INTEGER NOT NULL REFERENCES dictionaries(id) ON DELETE CASCADE,
                 expression TEXT NOT NULL,
                 reading TEXT NOT NULL,
                 rules TEXT NOT NULL DEFAULT '',
                 score INTEGER NOT NULL DEFAULT 0,
                 glossary_json TEXT NOT NULL,
                 tags TEXT NOT NULL DEFAULT ''
             );

             CREATE INDEX IF NOT EXISTS idx_terms_expression ON terms(expression);
             CREATE INDEX IF NOT EXISTS idx_terms_reading ON terms(reading);",
        )
        .map_err(|e| format!("Failed to initialize dict.db: {e}"))?;

        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate_to_managed_schema()?;
        Ok(db)
    }

    /// Migrates legacy dict.db files: drops `term_meta` (pitch/frequency), adds managed slot
    /// columns, and purges any previously manually-imported or starter dictionaries.
    fn migrate_to_managed_schema(&self) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let user_version: i32 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap_or(0);

        let mut purged_anything = false;

        if user_version < 1 {
            let mut existing_cols = HashSet::new();
            {
                let mut stmt = conn
                    .prepare("PRAGMA table_info(dictionaries)")
                    .map_err(|e| format!("Failed inspecting dictionaries columns: {e}"))?;
                let cols = stmt
                    .query_map([], |r| r.get::<_, String>(1))
                    .map_err(|e| e.to_string())?;
                for col in cols.flatten() {
                    existing_cols.insert(col);
                }
            }

            for (col_name, col_def) in [
                ("pack_id", "TEXT"),
                ("release_tag", "TEXT NOT NULL DEFAULT ''"),
                ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
            ] {
                if !existing_cols.contains(col_name) {
                    conn.execute(
                        &format!("ALTER TABLE dictionaries ADD COLUMN {col_name} {col_def}"),
                        [],
                    )
                    .map_err(|e| format!("Failed adding dictionaries.{col_name}: {e}"))?;
                }
            }

            let had_term_meta: bool = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'term_meta'",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
                > 0;

            let tx = conn.transaction().map_err(|e| e.to_string())?;
            tx.execute_batch(
                "DROP INDEX IF EXISTS idx_term_meta_expr;
                 DROP TABLE IF EXISTS term_meta;
                 CREATE UNIQUE INDEX IF NOT EXISTS idx_dictionaries_pack_id
                     ON dictionaries(pack_id) WHERE pack_id IS NOT NULL;",
            )
            .map_err(|e| format!("Failed dropping legacy term_meta table: {e}"))?;

            // Purge any dictionaries not bound to a curated managed pack_id.
            let legacy_ids: Vec<i64> = {
                let mut stmt = tx
                    .prepare("SELECT id, pack_id FROM dictionaries")
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([], |r| {
                        Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?))
                    })
                    .map_err(|e| e.to_string())?;
                rows.flatten()
                    .filter(|(_, pack_id)| {
                        pack_id
                            .as_deref()
                            .and_then(find_managed_spec)
                            .is_none()
                    })
                    .map(|(id, _)| id)
                    .collect()
            };

            if had_term_meta || !legacy_ids.is_empty() {
                purged_anything = true;
            }

            for dict_id in legacy_ids {
                tx.execute("DELETE FROM terms WHERE dict_id = ?1", params![dict_id])
                    .map_err(|e| e.to_string())?;
                tx.execute("DELETE FROM dictionaries WHERE id = ?1", params![dict_id])
                    .map_err(|e| e.to_string())?;
            }

            tx.execute_batch("PRAGMA user_version = 1;")
                .map_err(|e| format!("Failed setting dict.db user_version = 1: {e}"))?;
            tx.commit().map_err(|e| e.to_string())?;
        }

        if purged_anything {
            if let Err(e) = conn.execute_batch("VACUUM;") {
                eprintln!("Warning: dict.db VACUUM skipped after legacy purge: {e}");
            }
            if let Err(e) = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
                eprintln!("Warning: dict.db WAL checkpoint skipped after legacy purge: {e}");
            }
        }

        Ok(())
    }

    #[cfg(test)]
    pub(crate) fn seed_test_terms(
        &self,
        pack_id: &str,
        title: &str,
        entries: &[(&str, &str, &str, i64, &str, &[&str])],
    ) -> i64 {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().unwrap();
        let now = Utc::now().timestamp_millis();
        tx.execute(
            "INSERT INTO dictionaries (pack_id, title, revision, release_tag, priority, enabled, updated_at)
             VALUES (?1, ?2, 'test', '2026-01-01', 1, 1, ?3)",
            params![pack_id, title, now],
        )
        .unwrap();
        let dict_id = tx.last_insert_rowid();

        {
            let mut stmt_term = tx
                .prepare(
                    "INSERT INTO terms (dict_id, expression, reading, rules, score, glossary_json, tags)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                )
                .unwrap();

            for (expr, read, rules, score, tags, glosses) in entries {
                let gloss_json = serde_json::to_string(glosses).unwrap();
                stmt_term
                    .execute(params![dict_id, expr, read, rules, score, gloss_json, tags])
                    .unwrap();
            }
        }

        tx.commit().unwrap();
        dict_id
    }

    pub fn list_managed_dictionaries(&self) -> Result<Vec<ManagedDictionaryStatus>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut installed_by_pack: HashMap<String, (String, String, i64, i64)> = HashMap::new();
        {
            let mut stmt = conn
                .prepare(
                    "SELECT d.pack_id, d.revision, d.release_tag, d.updated_at,
                            (SELECT COUNT(*) FROM terms t WHERE t.dict_id = d.id) as term_count
                     FROM dictionaries d
                     WHERE d.pack_id IS NOT NULL",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })
                .map_err(|e| e.to_string())?;
            for (pack_id, revision, release_tag, updated_at, term_count) in rows.flatten() {
                installed_by_pack.insert(pack_id, (revision, release_tag, updated_at, term_count));
            }
        }

        let statuses = MANAGED_DICTIONARIES
            .iter()
            .map(|spec| {
                if let Some((revision, release_tag, updated_at, term_count)) =
                    installed_by_pack.get(spec.pack_id)
                {
                    ManagedDictionaryStatus {
                        pack_id: spec.pack_id.to_string(),
                        name: spec.name.to_string(),
                        description: spec.description.to_string(),
                        installed: true,
                        revision: Some(revision.clone()),
                        release_tag: if release_tag.is_empty() {
                            None
                        } else {
                            Some(release_tag.clone())
                        },
                        latest_release_tag: None,
                        update_available: false,
                        term_count: *term_count,
                        updated_at: if *updated_at > 0 {
                            Some(*updated_at)
                        } else {
                            None
                        },
                    }
                } else {
                    ManagedDictionaryStatus {
                        pack_id: spec.pack_id.to_string(),
                        name: spec.name.to_string(),
                        description: spec.description.to_string(),
                        installed: false,
                        revision: None,
                        release_tag: None,
                        latest_release_tag: None,
                        update_available: false,
                        term_count: 0,
                        updated_at: None,
                    }
                }
            })
            .collect();

        Ok(statuses)
    }

    pub fn installed_dictionary_count(&self) -> i64 {
        let conn = match self.conn.lock() {
            Ok(c) => c,
            Err(_) => return 0,
        };
        conn.query_row(
            "SELECT COUNT(*) FROM dictionaries WHERE pack_id IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0)
    }

    pub fn total_terms(&self) -> i64 {
        let conn = match self.conn.lock() {
            Ok(c) => c,
            Err(_) => return 0,
        };
        conn.query_row("SELECT COUNT(*) FROM terms", [], |r| r.get(0))
            .unwrap_or(0)
    }

    pub fn remove_managed_dictionary(&self, pack_id: &str) -> Result<(), String> {
        if find_managed_spec(pack_id).is_none() {
            return Err(format!("Unknown managed dictionary pack: {pack_id}"));
        }

        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let existing_id: Option<i64> = tx
            .query_row(
                "SELECT id FROM dictionaries WHERE pack_id = ?1",
                params![pack_id],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some(dict_id) = existing_id {
            tx.execute("DELETE FROM terms WHERE dict_id = ?1", params![dict_id])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM dictionaries WHERE id = ?1", params![dict_id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;

        if let Err(e) = conn.execute_batch("VACUUM;") {
            eprintln!("Warning: dict.db VACUUM skipped after dictionary removal: {e}");
        }
        if let Err(e) = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
            eprintln!("Warning: dict.db WAL checkpoint skipped after dictionary removal: {e}");
        }
        Ok(())
    }

    /// Atomically installs or updates a curated dictionary slot from a downloaded Yomitan `.zip`.
    /// Validates the archive before mutating SQLite, and rolls back if zero entries are parsed.
    pub fn install_managed_zip<F>(
        &self,
        spec: &ManagedDictionarySpec,
        release_tag: &str,
        zip_path: &Path,
        mut on_progress: F,
    ) -> Result<ManagedDictionaryStatus, String>
    where
        F: FnMut(i64),
    {
        let file = File::open(zip_path).map_err(|e| format!("Failed to open archive: {e}"))?;
        let mut archive =
            ZipArchive::new(file).map_err(|e| format!("Invalid dictionary zip archive: {e}"))?;

        let index_json: Value = {
            let idx_file = archive
                .by_name("index.json")
                .map_err(|_| "Invalid dictionary archive: missing index.json".to_string())?;
            let s = read_zip_text_limited(idx_file, MAX_DICT_INDEX_BYTES, "index.json")?;
            serde_json::from_str(&s).map_err(|e| format!("Invalid index.json: {e}"))?
        };

        let revision = index_json
            .get("revision")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(release_tag)
            .to_string();

        let now = Utc::now().timestamp_millis();

        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Replace existing row for this curated slot (or matching title) atomically
        let existing_ids: Vec<i64> = {
            let mut stmt = tx
                .prepare("SELECT id FROM dictionaries WHERE pack_id = ?1 OR title = ?2")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![spec.pack_id, spec.name], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string())?;
            rows.flatten().collect()
        };
        let replaced_existing = !existing_ids.is_empty();
        for existing_id in existing_ids {
            tx.execute("DELETE FROM terms WHERE dict_id = ?1", params![existing_id])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM dictionaries WHERE id = ?1", params![existing_id])
                .map_err(|e| e.to_string())?;
        }

        tx.execute(
            "INSERT INTO dictionaries (pack_id, title, revision, release_tag, priority, enabled, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6)",
            params![spec.pack_id, spec.name, &revision, release_tag, spec.priority, now],
        )
        .map_err(|e| e.to_string())?;
        let dict_id = tx.last_insert_rowid();

        let mut term_count: i64 = 0;
        {
            let mut stmt_term = tx
                .prepare(
                    "INSERT INTO terms (dict_id, expression, reading, rules, score, glossary_json, tags)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                )
                .map_err(|e| e.to_string())?;

            for i in 0..archive.len() {
                let entry = archive.by_index(i).map_err(|e| e.to_string())?;
                let name = entry.name().to_string();
                if name.starts_with("term_bank_") && name.ends_with(".json") {
                    let content = read_zip_text_limited(entry, MAX_TERM_BANK_BYTES, &name)?;
                    let rows: Vec<Value> = serde_json::from_str(&content)
                        .map_err(|e| format!("Corrupt term bank {name}: {e}"))?;
                    for row in rows {
                        if let Some(arr) = row.as_array() {
                            if arr.len() < 6 {
                                continue;
                            }
                            let expr = arr[0].as_str().unwrap_or("").to_string();
                            let read = arr[1].as_str().unwrap_or("").to_string();
                            let tags = arr[2].as_str().unwrap_or("").to_string();
                            let rules = arr[3].as_str().unwrap_or("").to_string();
                            let score = arr[4].as_i64().unwrap_or(0);
                            let defs = extract_yomitan_glossary(&arr[5]);
                            if expr.is_empty() || defs.is_empty() {
                                continue;
                            }
                            let defs_json =
                                serde_json::to_string(&defs).unwrap_or_else(|_| "[]".to_string());
                            let final_read = if read.is_empty() { expr.clone() } else { read };
                            stmt_term
                                .execute(params![
                                    dict_id, expr, final_read, rules, score, defs_json, tags
                                ])
                                .map_err(|e| e.to_string())?;
                            term_count += 1;
                            if term_count % 5000 == 0 {
                                on_progress(term_count);
                            }
                        }
                    }
                }
            }
        }

        if term_count == 0 {
            return Err("Downloaded dictionary archive contained no definition entries".to_string());
        }

        on_progress(term_count);
        tx.commit().map_err(|e| e.to_string())?;

        if replaced_existing {
            if let Err(e) = conn.execute_batch("VACUUM;") {
                eprintln!("Warning: dict.db VACUUM skipped after dictionary update: {e}");
            }
            if let Err(e) = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);") {
                eprintln!("Warning: dict.db WAL checkpoint skipped after dictionary update: {e}");
            }
        }

        Ok(ManagedDictionaryStatus {
            pack_id: spec.pack_id.to_string(),
            name: spec.name.to_string(),
            description: spec.description.to_string(),
            installed: true,
            revision: Some(revision),
            release_tag: Some(release_tag.to_string()),
            latest_release_tag: Some(release_tag.to_string()),
            update_available: false,
            term_count,
            updated_at: Some(now),
        })
    }

    /// Longest-prefix scanning + multi-step Japanese deinflection lookup.
    pub fn lookup(&self, raw_query: &str, user_db: &UserDb) -> Result<DictLookupResult, String> {
        let query = raw_query.trim();
        if query.is_empty() {
            return Ok(DictLookupResult {
                query: String::new(),
                matched_length: 0,
                entries: vec![],
                global_vocab: None,
            });
        }

        let chars: Vec<char> = query.chars().take(16).collect();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;

        let mut all_entries: Vec<DictEntry> = Vec::new();
        let mut entry_index: HashMap<(String, String, String), usize> = HashMap::new();
        let mut best_matched_len: usize = 0;

        // Scan prefixes from longest down to 1 character and stop at the longest matching surface
        for len in (1..=chars.len()).rev() {
            let slice: String = chars[..len].iter().collect();
            let hira_slice = katakana_to_hiragana(&slice);
            let mut candidates = deinflect(&slice);
            if hira_slice != slice {
                for c in deinflect(&hira_slice) {
                    if !candidates.iter().any(|x| x.term == c.term) {
                        candidates.push(c);
                    }
                }
            }

            let mut matched_this_len = false;
            for cand in candidates {
                let mut stmt = conn
                    .prepare(
                        "SELECT t.id, d.title, t.expression, t.reading, t.rules, t.score, t.glossary_json, t.tags
                         FROM terms t
                         JOIN dictionaries d ON d.id = t.dict_id
                         WHERE d.enabled = 1 AND (t.expression = ?1 OR t.reading = ?1)
                         ORDER BY d.priority ASC, t.score DESC
                         LIMIT 12",
                    )
                    .map_err(|e| e.to_string())?;

                let found = stmt
                    .query_map(params![cand.term], |r| {
                        let glossary_json: String = r.get(6)?;
                        let definitions: Vec<String> =
                            serde_json::from_str(&glossary_json).unwrap_or_default();
                        let tags_str: String = r.get(7)?;
                        let tags: Vec<String> = tags_str
                            .split_whitespace()
                            .map(|s| s.to_string())
                            .collect();
                        Ok(DictEntry {
                            id: r.get(0)?,
                            dictionary_title: r.get(1)?,
                            expression: r.get(2)?,
                            reading: r.get(3)?,
                            rules: r.get(4)?,
                            score: r.get(5)?,
                            definitions,
                            tags,
                            matched_surface: slice.clone(),
                            matched_term: cand.term.clone(),
                            deinflection_reasons: cand.reasons.clone(),
                        })
                    })
                    .map_err(|e| e.to_string())?;

                for item in found.flatten() {
                    if !cand.reasons.is_empty() && !rules_match_term_rules(cand.rules, &item.rules)
                    {
                        continue;
                    }
                    matched_this_len = true;
                    let key = (
                        item.dictionary_title.clone(),
                        item.expression.clone(),
                        item.reading.clone(),
                    );
                    if let Some(&idx) = entry_index.get(&key) {
                        let existing = &mut all_entries[idx];
                        for def in item.definitions {
                            let norm = def.trim().to_lowercase();
                            if !norm.is_empty()
                                && !existing
                                    .definitions
                                    .iter()
                                    .any(|d| d.trim().to_lowercase() == norm)
                            {
                                existing.definitions.push(def);
                            }
                        }
                        for tag in item.tags {
                            if !existing.tags.contains(&tag) {
                                existing.tags.push(tag);
                            }
                        }
                        if item.score > existing.score {
                            existing.score = item.score;
                        }
                    } else {
                        entry_index.insert(key, all_entries.len());
                        all_entries.push(item);
                    }
                }
            }

            if matched_this_len {
                best_matched_len = len;
                break;
            }
        }

        // Resolve pure JMdict redirect stubs (e.g. `よじ上る` -> `→ よじ登る`) transparently
        // while keeping the author's matched_surface / matched_term / deinflection_reasons.
        let mut all_entries = resolve_redirect_entries(&conn, all_entries)?;

        // Sort: longest matched surface first, then fewer deinflection steps,
        // then exact expression match before reading-only match, then higher score
        all_entries.sort_by(|a, b| {
            let a_exact_expr = a.expression == a.matched_term;
            let b_exact_expr = b.expression == b.matched_term;
            b.matched_surface
                .chars()
                .count()
                .cmp(&a.matched_surface.chars().count())
                .then(a.deinflection_reasons.len().cmp(&b.deinflection_reasons.len()))
                .then(b_exact_expr.cmp(&a_exact_expr))
                .then(b.score.cmp(&a.score))
        });

        // Look up matching Global Vocabulary entry across query, deinflected matched_term,
        // and returned dictionary headwords/readings so saved kana & homophone entries match.
        let mut vocab_terms: Vec<String> = Vec::new();
        let mut push_term = |t: &str| {
            let trimmed = t.trim();
            if !trimmed.is_empty() && !vocab_terms.iter().any(|x| x == trimmed) {
                vocab_terms.push(trimmed.to_string());
            }
        };
        push_term(query);
        for entry in &all_entries {
            push_term(&entry.matched_term);
        }
        for entry in &all_entries {
            push_term(&entry.expression);
        }
        for entry in &all_entries {
            push_term(&entry.reading);
        }
        let global_vocab = user_db.find_vocab_for_terms(&vocab_terms)?;

        Ok(DictLookupResult {
            query: query.to_string(),
            matched_length: best_matched_len,
            entries: all_entries,
            global_vocab,
        })
    }

    /// Fast batch lookup helper used by fallback tokenizer when Vibrato .dic.zst is not yet installed.
    pub fn load_known_terms_map(&self) -> HashMap<String, String> {
        let mut map = HashMap::new();
        let conn = match self.conn.lock() {
            Ok(c) => c,
            Err(_) => return map,
        };
        if let Ok(mut stmt) = conn.prepare(
            "SELECT t.expression, t.reading
             FROM terms t
             JOIN dictionaries d ON d.id = t.dict_id
             WHERE d.enabled = 1
             ORDER BY d.priority ASC, t.score DESC
             LIMIT 60000",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            }) {
                for (expr, read) in rows.flatten() {
                    map.entry(expr).or_insert_with(|| katakana_to_hiragana(&read));
                }
            }
        }
        map
    }
}

const MAX_REDIRECT_DEPTH: usize = 2;

fn is_kana_reading(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }
    trimmed.chars().all(|c| {
        ('\u{3040}'..='\u{309F}').contains(&c)
            || ('\u{30A0}'..='\u{30FF}').contains(&c)
            || matches!(c, 'ー' | '・' | ' ' | '　')
    })
}

/// Parses a Yomitan JMdict redirect definition such as `"⟶ よじ登る"`, `"→ 行く (ゆく)"`,
/// `"⟶ 行き詰まる （ いきづまる ）"`, or `"→ 攀じ登る【よじのぼる】"` into
/// `(target_expr, optional_hiragana_reading)`.
fn parse_redirect_definition(def: &str) -> Option<(String, Option<String>)> {
    let trimmed = def.trim();
    let rest = trimmed
        .strip_prefix(|c| matches!(c, '⟶' | '→' | '⇒' | '➔' | '➜' | '➞'))?
        .trim();
    if rest.is_empty() {
        return None;
    }

    for (open, close) in [('(', ')'), ('（', '）'), ('【', '】')] {
        if let Some(without_close) = rest.strip_suffix(close) {
            if let Some(open_idx) = without_close.rfind(open) {
                let prefix = without_close[..open_idx].trim();
                let inner = without_close[open_idx + open.len_utf8()..].trim();
                if !prefix.is_empty() {
                    let reading = if is_kana_reading(inner) {
                        Some(katakana_to_hiragana(inner))
                    } else {
                        None
                    };
                    return Some((prefix.to_string(), reading));
                }
            }
        }
    }

    Some((rest.to_string(), None))
}

fn is_pure_redirect_entry(entry: &DictEntry) -> bool {
    !entry.definitions.is_empty()
        && entry
            .definitions
            .iter()
            .all(|d| parse_redirect_definition(d).is_some())
}

fn push_merged_entry(
    out: &mut Vec<DictEntry>,
    index: &mut HashMap<(String, String, String), usize>,
    item: DictEntry,
) {
    let key = (
        item.dictionary_title.clone(),
        item.expression.clone(),
        item.reading.clone(),
    );
    if let Some(&idx) = index.get(&key) {
        let existing = &mut out[idx];
        for def in item.definitions {
            let norm = def.trim().to_lowercase();
            if !norm.is_empty()
                && !existing
                    .definitions
                    .iter()
                    .any(|d| d.trim().to_lowercase() == norm)
            {
                existing.definitions.push(def);
            }
        }
        for tag in item.tags {
            if !existing.tags.contains(&tag) {
                existing.tags.push(tag);
            }
        }
        if item.score > existing.score {
            existing.score = item.score;
        }
    } else {
        index.insert(key, out.len());
        out.push(item);
    }
}

fn query_redirect_target(
    conn: &Connection,
    dict_title: &str,
    target_expr: &str,
    target_reading: Option<&str>,
) -> Result<Vec<DictEntry>, String> {
    let run_query = |sql: &str, term: &str| -> Result<Vec<DictEntry>, String> {
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let found = stmt
            .query_map(params![dict_title, term], |r| {
                let glossary_json: String = r.get(6)?;
                let definitions: Vec<String> =
                    serde_json::from_str(&glossary_json).unwrap_or_default();
                let tags_str: String = r.get(7)?;
                let tags: Vec<String> = tags_str
                    .split_whitespace()
                    .map(|s| s.to_string())
                    .collect();
                Ok(DictEntry {
                    id: r.get(0)?,
                    dictionary_title: r.get(1)?,
                    expression: r.get(2)?,
                    reading: r.get(3)?,
                    rules: r.get(4)?,
                    score: r.get(5)?,
                    definitions,
                    tags,
                    matched_surface: String::new(),
                    matched_term: String::new(),
                    deinflection_reasons: vec![],
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(found.flatten().collect())
    };

    const EXPR_SQL: &str =
        "SELECT t.id, d.title, t.expression, t.reading, t.rules, t.score, t.glossary_json, t.tags
         FROM terms t
         JOIN dictionaries d ON d.id = t.dict_id
         WHERE d.enabled = 1 AND d.title = ?1 AND t.expression = ?2
         ORDER BY t.score DESC
         LIMIT 16";

    const READ_SQL: &str =
        "SELECT t.id, d.title, t.expression, t.reading, t.rules, t.score, t.glossary_json, t.tags
         FROM terms t
         JOIN dictionaries d ON d.id = t.dict_id
         WHERE d.enabled = 1 AND d.title = ?1 AND t.reading = ?2
         ORDER BY t.score DESC
         LIMIT 16";

    let mut rows = run_query(EXPR_SQL, target_expr)?;
    if rows.is_empty() {
        let hira = katakana_to_hiragana(target_expr);
        rows = run_query(READ_SQL, &hira)?;
    }
    if rows.is_empty() && (target_expr.contains('・') || target_expr.contains('、')) {
        for part in target_expr.split(['・', '、']) {
            let p = part.trim();
            if p.is_empty() {
                continue;
            }
            let mut part_rows = run_query(EXPR_SQL, p)?;
            if part_rows.is_empty() {
                let hira = katakana_to_hiragana(p);
                part_rows = run_query(READ_SQL, &hira)?;
            }
            rows.extend(part_rows);
        }
    }

    // Exclude JMdict `tags = "forms"` metadata rows whenever real definition rows exist
    let def_rows: Vec<DictEntry> = rows
        .iter()
        .filter(|r| !(r.tags.len() == 1 && r.tags[0] == "forms"))
        .cloned()
        .collect();
    let rows = if !def_rows.is_empty() { def_rows } else { rows };

    if let Some(reading) = target_reading {
        let matching: Vec<DictEntry> = rows
            .iter()
            .filter(|r| katakana_to_hiragana(&r.reading) == reading)
            .cloned()
            .collect();
        if !matching.is_empty() {
            return Ok(matching);
        }
    }

    Ok(rows)
}

fn resolve_stub_recursive(
    conn: &Connection,
    original: &DictEntry,
    current: &DictEntry,
    depth: usize,
    visited: &mut HashSet<(String, String, String)>,
    out: &mut Vec<DictEntry>,
    index: &mut HashMap<(String, String, String), usize>,
) -> Result<usize, String> {
    let mut resolved_count = 0usize;
    for def in &current.definitions {
        let Some((target_expr, target_reading)) = parse_redirect_definition(def) else {
            continue;
        };
        let rows = query_redirect_target(
            conn,
            &current.dictionary_title,
            &target_expr,
            target_reading.as_deref(),
        )?;
        for mut row in rows {
            row.matched_surface = original.matched_surface.clone();
            row.matched_term = original.matched_term.clone();
            row.deinflection_reasons = original.deinflection_reasons.clone();

            if is_pure_redirect_entry(&row) {
                if depth < MAX_REDIRECT_DEPTH {
                    let key = (
                        row.dictionary_title.clone(),
                        row.expression.clone(),
                        row.reading.clone(),
                    );
                    if visited.insert(key) {
                        resolved_count += resolve_stub_recursive(
                            conn,
                            original,
                            &row,
                            depth + 1,
                            visited,
                            out,
                            index,
                        )?;
                    }
                }
            } else {
                resolved_count += 1;
                push_merged_entry(out, index, row);
            }
        }
    }
    Ok(resolved_count)
}

fn resolve_redirect_entries(
    conn: &Connection,
    entries: Vec<DictEntry>,
) -> Result<Vec<DictEntry>, String> {
    let mut out: Vec<DictEntry> = Vec::new();
    let mut index: HashMap<(String, String, String), usize> = HashMap::new();

    for entry in entries {
        if !is_pure_redirect_entry(&entry) {
            push_merged_entry(&mut out, &mut index, entry);
            continue;
        }

        let mut visited: HashSet<(String, String, String)> = HashSet::new();
        visited.insert((
            entry.dictionary_title.clone(),
            entry.expression.clone(),
            entry.reading.clone(),
        ));

        let resolved =
            resolve_stub_recursive(conn, &entry, &entry, 0, &mut visited, &mut out, &mut index)?;
        if resolved == 0 {
            push_merged_entry(&mut out, &mut index, entry);
        }
    }

    Ok(out)
}

fn extract_yomitan_glossary(val: &Value) -> Vec<String> {
    let mut out = Vec::new();
    match val {
        Value::String(s) => {
            let cleaned = normalize_whitespace(s);
            if !cleaned.is_empty() {
                out.push(cleaned);
            }
        }
        Value::Array(arr) => {
            for item in arr {
                out.extend(extract_yomitan_glossary(item));
            }
        }
        Value::Object(map) => {
            if let Some(content) = map.get("content") {
                let text = normalize_whitespace(&flatten_structured_content(content));
                if !text.is_empty() {
                    out.push(text);
                }
            } else if let Some(text) = map.get("text").and_then(|v| v.as_str()) {
                let cleaned = normalize_whitespace(text);
                if !cleaned.is_empty() {
                    out.push(cleaned);
                }
            }
        }
        _ => {}
    }
    out
}

fn flatten_structured_content(val: &Value) -> String {
    match val {
        Value::String(s) => s.clone(),
        Value::Array(arr) => {
            let parts: Vec<String> = arr
                .iter()
                .map(flatten_structured_content)
                .map(|s| normalize_whitespace(&s))
                .filter(|s| !s.is_empty())
                .collect();
            parts.join(" ")
        }
        Value::Object(map) => {
            let tag = map.get("tag").and_then(|v| v.as_str()).unwrap_or("");
            let data_content = map
                .get("data")
                .and_then(|d| d.get("content"))
                .and_then(|v| v.as_str())
                .unwrap_or("");

            // Skip attribution footers, inflection/forms tables, and ruby parentheses
            if matches!(data_content, "attribution" | "formsTable") || tag == "rp" {
                return String::new();
            }

            if tag == "rt" {
                let rt = map
                    .get("content")
                    .map(flatten_structured_content)
                    .map(|s| normalize_whitespace(&s))
                    .unwrap_or_default();
                return if rt.is_empty() {
                    String::new()
                } else {
                    format!("({rt})")
                };
            }

            // Format structured-content lists (JMdict glossary senses, notes, references) cleanly
            if matches!(tag, "ul" | "ol") {
                if let Some(items) = map.get("content") {
                    let list_items = extract_list_items(items);
                    if !list_items.is_empty() {
                        let joined = list_items.join("; ");
                        return if data_content == "notes" {
                            format!("({joined})")
                        } else {
                            joined
                        };
                    }
                }
                return String::new();
            }

            if let Some(content) = map.get("content") {
                flatten_structured_content(content)
            } else {
                String::new()
            }
        }
        _ => String::new(),
    }
}

fn extract_list_items(val: &Value) -> Vec<String> {
    match val {
        Value::Array(arr) => arr
            .iter()
            .map(flatten_structured_content)
            .map(|s| normalize_whitespace(&s))
            .filter(|s| !s.is_empty())
            .collect(),
        other => {
            let text = normalize_whitespace(&flatten_structured_content(other));
            if text.is_empty() {
                vec![]
            } else {
                vec![text]
            }
        }
    }
}

fn normalize_whitespace(input: &str) -> String {
    let collapsed = input.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed
        .replace(" ;", ";")
        .replace(" ,", ",")
        .replace("( ", "(")
        .replace(" )", ")")
        .trim()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn user_db_crud_and_vocab_upsert() {
        let dir = tempdir().unwrap();
        let db = UserDb::open(&dir.path().join("user.db")).unwrap();

        let book = Book {
            book_hash: "abc123".into(),
            title: "春の古書店".into(),
            author: "テスト著者".into(),
            cover_data_url: None,
            file_path: "book.epub".into(),
            original_dir: "rtl".into(),
            force_ltr: false,
            writing_mode: None,
            furigana_mode: "show".into(),
            auto_furigana: false,
            last_cfi: None,
            progress: 0.0,
            last_chapter: None,
            theme: None,
            font_family: None,
            font_size_px: None,
            line_height: None,
            paragraph_spacing_em: None,
            margin_top_px: None,
            margin_bottom_px: None,
            margin_horizontal_px: None,
            flow: None,
            reading_time_ms: 0,
            added_at: 0,
            updated_at: 0,
        };
        db.upsert_book(&book).unwrap();
        assert_eq!(db.list_books().unwrap().len(), 1);

        let note = db
            .create_note(&CreateNoteInput {
                book_hash: "abc123".into(),
                cfi_range: "epubcfi(/6/4!/4/2/1:0,/4/2/1:5)".into(),
                chapter_title: Some("第一章".into()),
                highlight_text: "木漏れ日".into(),
                quoted_line: "窓から優しい木漏れ日が差し込んでいた。".into(),
                note_body: "Sunlight filtering through leaves".into(),
                color: "matcha".into(),
                tags: vec!["nature".into()],
            })
            .unwrap();
        assert_eq!(note.highlight_text, "木漏れ日");
        assert_eq!(db.list_notes(Some("abc123")).unwrap().len(), 1);

        let updated_note = db
            .update_note(&UpdateNoteInput {
                id: note.id.clone(),
                note_body: Some("Filtered sunlight through leaves".into()),
                color: Some("sky".into()),
                tags: Some(vec!["nature".into(), "poetic".into()]),
            })
            .unwrap();
        assert_eq!(updated_note.highlight_text, "木漏れ日");
        assert_eq!(
            updated_note.quoted_line,
            "窓から優しい木漏れ日が差し込んでいた。"
        );
        assert_eq!(updated_note.cfi_range, "epubcfi(/6/4!/4/2/1:0,/4/2/1:5)");
        assert_eq!(updated_note.note_body, "Filtered sunlight through leaves");
        assert_eq!(updated_note.color, "sky");
        assert_eq!(updated_note.tags, vec!["nature", "poetic"]);

        let v1 = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "食べる".into(),
                reading: "タベル".into(),
                status: "learning".into(),
                custom_note: "to eat".into(),
                gloss_summary: "to eat".into(),
                surface_forms: vec!["たべる".into()],
                context_sentence: None,
                context_surface: None,
                book_hash: None,
                chapter_title: None,
                cfi_range: None,
                replace_context: false,
            })
            .unwrap();
        assert_eq!(v1.reading, "たべる");
        assert_eq!(v1.encounter_count, 1);
        assert_eq!(v1.surface_forms, vec!["たべる"]);

        let v2 = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "食べる".into(),
                reading: "たべる".into(),
                status: "known".into(),
                custom_note: "mastered!".into(),
                gloss_summary: "".into(),
                surface_forms: vec!["タベル".into()],
                context_sentence: None,
                context_surface: None,
                book_hash: None,
                chapter_title: None,
                cfi_range: None,
                replace_context: false,
            })
            .unwrap();
        assert_eq!(v2.encounter_count, 2);
        assert_eq!(v2.status, "known");
        assert_eq!(v2.gloss_summary, "to eat");
        assert_eq!(v2.surface_forms, vec!["たべる", "タベル"]);
    }

    #[test]
    fn dict_db_starts_empty_and_migrates_legacy_term_meta_and_manual_dicts() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("dict.db");

        // Simulate a legacy v0 dict.db containing manually imported dicts + term_meta table
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE dictionaries (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     title TEXT NOT NULL UNIQUE,
                     revision TEXT NOT NULL DEFAULT '1',
                     priority INTEGER NOT NULL DEFAULT 100,
                     enabled INTEGER NOT NULL DEFAULT 1
                 );
                 CREATE TABLE terms (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     dict_id INTEGER NOT NULL,
                     expression TEXT NOT NULL,
                     reading TEXT NOT NULL,
                     rules TEXT NOT NULL DEFAULT '',
                     score INTEGER NOT NULL DEFAULT 0,
                     glossary_json TEXT NOT NULL,
                     tags TEXT NOT NULL DEFAULT ''
                 );
                 CREATE TABLE term_meta (
                     id INTEGER PRIMARY KEY AUTOINCREMENT,
                     dict_id INTEGER NOT NULL,
                     expression TEXT NOT NULL,
                     reading TEXT NOT NULL DEFAULT '',
                     mode TEXT NOT NULL,
                     data_json TEXT NOT NULL
                 );
                 INSERT INTO dictionaries (id, title, revision, priority, enabled)
                 VALUES (1, 'Manual Jitendex', '1', 1, 1), (2, 'Kanjium Pitch', '1', 1, 1);
                 INSERT INTO terms (dict_id, expression, reading, glossary_json)
                 VALUES (1, '食べる', 'たべる', '[\"to eat\"]');
                 INSERT INTO term_meta (dict_id, expression, reading, mode, data_json)
                 VALUES (2, '食べる', 'たべる', 'pitch', '{\"pitches\":[{\"position\":2}]}');",
            )
            .unwrap();
        }

        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&db_path).unwrap();

        let statuses = dict_db.list_managed_dictionaries().unwrap();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].pack_id, dict_catalog::JMDICT_EN_PACK_ID);
        assert!(!statuses[0].installed);
        assert_eq!(statuses[0].term_count, 0);
        assert_eq!(dict_db.total_terms(), 0);
        assert_eq!(dict_db.installed_dictionary_count(), 0);

        // Verify legacy term_meta table was dropped
        {
            let conn = dict_db.conn.lock().unwrap();
            let meta_exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'term_meta'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(meta_exists, 0);
        }

        let res = dict_db.lookup("食べる", &user_db).unwrap();
        assert!(res.entries.is_empty());
        assert_eq!(res.matched_length, 0);
    }

    #[test]
    fn dict_db_install_managed_zip_is_atomic_and_extracts_structured_content() {
        use std::io::Write;
        let dir = tempdir().unwrap();
        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        let spec = find_managed_spec(dict_catalog::JMDICT_EN_PACK_ID).unwrap();

        let zip_path = dir.path().join("JMdict_english.zip");
        {
            let file = File::create(&zip_path).unwrap();
            let mut zip = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();

            zip.start_file("index.json", options).unwrap();
            zip.write_all(br#"{"title":"JMdict","revision":"2026-04-01"}"#)
                .unwrap();

            zip.start_file("term_bank_1.json", options).unwrap();
            let term_bank = serde_json::json!([
                [
                    "食べる",
                    "たべる",
                    "v1 vt",
                    "v1",
                    950,
                    [
                        {
                            "type": "structured-content",
                            "content": [
                                {
                                    "tag": "ul",
                                    "data": { "content": "glossary" },
                                    "content": [
                                        { "tag": "li", "content": "to eat" },
                                        { "tag": "li", "content": "to consume" }
                                    ]
                                },
                                {
                                    "tag": "ul",
                                    "data": { "content": "notes" },
                                    "content": [
                                        { "tag": "li", "content": "common verb" }
                                    ]
                                },
                                {
                                    "tag": "div",
                                    "data": { "content": "attribution" },
                                    "content": "EDRDG"
                                }
                            ]
                        }
                    ],
                    1,
                    ""
                ]
            ]);
            zip.write_all(term_bank.to_string().as_bytes()).unwrap();
            zip.finish().unwrap();
        }

        let status = dict_db
            .install_managed_zip(spec, "2026-04-01", &zip_path, |_| {})
            .unwrap();
        assert!(status.installed);
        assert_eq!(status.release_tag.as_deref(), Some("2026-04-01"));
        assert_eq!(status.term_count, 1);

        let res = dict_db.lookup("食べなかった", &user_db).unwrap();
        assert_eq!(res.entries.len(), 1);
        assert_eq!(res.entries[0].expression, "食べる");
        assert_eq!(
            res.entries[0].definitions,
            vec!["to eat; to consume (common verb)"]
        );

        // Corrupt zip must fail without wiping the previously installed dictionary
        let corrupt_zip = dir.path().join("corrupt.zip");
        std::fs::write(&corrupt_zip, b"not a zip").unwrap();
        assert!(dict_db
            .install_managed_zip(spec, "2026-04-02", &corrupt_zip, |_| {})
            .is_err());
        assert_eq!(dict_db.total_terms(), 1);
        let statuses = dict_db.list_managed_dictionaries().unwrap();
        assert!(statuses[0].installed);
        assert_eq!(statuses[0].release_tag.as_deref(), Some("2026-04-01"));
    }

    #[test]
    fn dict_db_remove_reclaims_disk_space_and_truncates_wal() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("dict.db");
        let wal_path = dir.path().join("dict.db-wal");
        let dict_db = DictDb::open(&db_path).unwrap();

        let owned_terms: Vec<(String, String, String)> = (0..2000)
            .map(|i| {
                (
                    format!("語彙{i:04}"),
                    format!("ごい{i:04}"),
                    format!("Detailed dictionary definition gloss entry number {i} with extra text for storage testing"),
                )
            })
            .collect();
        let gloss_slices: Vec<[&str; 1]> = owned_terms.iter().map(|(_, _, g)| [g.as_str()]).collect();
        let entries: Vec<(&str, &str, &str, i64, &str, &[&str])> = owned_terms
            .iter()
            .zip(gloss_slices.iter())
            .map(|((expr, read, _), gloss)| {
                (
                    expr.as_str(),
                    read.as_str(),
                    "n",
                    500,
                    "n",
                    gloss.as_slice(),
                )
            })
            .collect();

        dict_db.seed_test_terms(dict_catalog::JMDICT_EN_PACK_ID, "JMdict (English)", &entries);
        let size_before = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0)
            + std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
        assert!(
            size_before > 200_000,
            "expected populated dict.db + wal > 200 KB, got {size_before}"
        );

        dict_db
            .remove_managed_dictionary(dict_catalog::JMDICT_EN_PACK_ID)
            .unwrap();

        assert_eq!(dict_db.installed_dictionary_count(), 0);
        assert_eq!(dict_db.total_terms(), 0);

        let db_after = std::fs::metadata(&db_path).map(|m| m.len()).unwrap_or(0);
        let wal_after = std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
        assert_eq!(wal_after, 0, "expected dict.db-wal to be truncated to 0 bytes");
        assert!(
            db_after < size_before / 3,
            "expected dict.db to shrink significantly after VACUUM (before={size_before}, after={db_after})"
        );
    }

    #[test]
    fn dict_db_deinflection_lookup_resolves_conjugated_forms() {
        let dir = tempdir().unwrap();
        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            dict_catalog::JMDICT_EN_PACK_ID,
            "JMdict (English)",
            &[("食べる", "たべる", "v1", 950, "v1 vt", &["to eat"])],
        );

        let res = dict_db.lookup("食べられなかったんです", &user_db).unwrap();
        assert!(!res.entries.is_empty());
        assert_eq!(res.entries[0].expression, "食べる");
        assert_eq!(res.entries[0].reading, "たべる");
    }

    #[test]
    fn dict_db_lookup_stops_at_longest_match_without_subword_pollution() {
        let dir = tempdir().unwrap();
        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            dict_catalog::JMDICT_EN_PACK_ID,
            "JMdict (English)",
            &[
                ("古書店", "こしょてん", "n", 810, "n", &["secondhand bookstore"]),
                ("古書", "こしょ", "n", 700, "n", &["old books"]),
                ("古", "ふる", "n", 600, "n", &["old"]),
            ],
        );

        let res = dict_db.lookup("古書店", &user_db).unwrap();
        assert_eq!(res.matched_length, 3);
        assert!(!res.entries.is_empty());
        assert!(res.entries.iter().all(|e| e.matched_surface == "古書店"));
        assert!(!res
            .entries
            .iter()
            .any(|e| e.expression == "古書" || e.expression == "古"));
    }

    #[test]
    fn dict_db_lookup_merges_duplicate_rows_from_same_dictionary() {
        let dir = tempdir().unwrap();
        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            dict_catalog::JMDICT_EN_PACK_ID,
            "JMdict (English)",
            &[
                ("合体", "がったい", "vs", 500, "n", &["union", "combination"]),
                ("合体", "がったい", "vs", 650, "vs", &["combination", "fusion"]),
            ],
        );

        let res = dict_db.lookup("合体", &user_db).unwrap();
        assert_eq!(res.entries.len(), 1);
        let entry = &res.entries[0];
        assert_eq!(entry.score, 650);
        assert_eq!(
            entry.definitions,
            vec!["combination", "fusion", "union"]
        );
        assert_eq!(entry.tags, vec!["vs", "n"]);
    }

    #[test]
    fn user_db_defaults_force_ltr_false_and_migrates_legacy_rows_once() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_user.db");

        // Simulate a pre-fix DB (user_version = 0) with an already-imported book stuck on force_ltr = 1
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE books (
                     book_hash TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     author TEXT NOT NULL DEFAULT '',
                     cover_data_url TEXT,
                     file_path TEXT NOT NULL,
                     original_dir TEXT NOT NULL DEFAULT 'rtl',
                     force_ltr INTEGER NOT NULL DEFAULT 1,
                     furigana_mode TEXT NOT NULL DEFAULT 'show',
                     auto_furigana INTEGER NOT NULL DEFAULT 0,
                     last_cfi TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     last_chapter TEXT,
                     added_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER
                 );
                 INSERT INTO books (book_hash, title, file_path, force_ltr, added_at, updated_at)
                 VALUES ('legacy1', '古い本', 'legacy.epub', 1, 1, 1);",
            )
            .unwrap();
        }

        // First open runs v0 -> v1 migration, resetting legacy force_ltr to false
        {
            let db = UserDb::open(&db_path).unwrap();
            let book = db.get_book("legacy1").unwrap().unwrap();
            assert!(!book.force_ltr, "legacy book should be migrated to force_ltr = false");

            // User explicitly turns Horizontal LTR ON after migration
            let updated = db
                .update_book_settings(&BookSettingsUpdate {
                    book_hash: "legacy1".into(),
                    force_ltr: Some(true),
                    writing_mode: Some("horizontal".into()),
                    furigana_mode: None,
                    auto_furigana: None,
                    theme: None,
                    font_family: None,
                    font_size_px: None,
                    line_height: None,
                    paragraph_spacing_em: None,
                    margin_top_px: None,
                    margin_bottom_px: None,
                    margin_horizontal_px: None,
                    flow: None,
                    reset_appearance: None,
                })
                .unwrap();
            assert!(updated.force_ltr);
        }

        // Re-opening must NOT overwrite the user's explicit choice
        {
            let db = UserDb::open(&db_path).unwrap();
            let book = db.get_book("legacy1").unwrap().unwrap();
            assert!(book.force_ltr, "user toggle after migration must be preserved");
        }
    }

    #[test]
    fn user_db_persists_app_preferences_book_appearance_overrides_and_reading_progress() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("session_user.db");
        let db = UserDb::open(&db_path).unwrap();

        let defaults = db.get_app_preferences().unwrap();
        assert_eq!(defaults.theme, "sepia");
        assert_eq!(defaults.accent_color, "sakura");
        assert_eq!(defaults.font_size_px, 20);
        assert!((defaults.paragraph_spacing_em - 0.85).abs() < 1e-6);
        assert_eq!(defaults.margin_top_px, 44);
        assert_eq!(defaults.margin_bottom_px, 44);
        assert_eq!(defaults.margin_horizontal_px, 44);
        assert_eq!(defaults.flow, "paginated");
        assert!(defaults.hover_lookup_enabled);

        let updated_prefs = db
            .update_app_preferences(&AppPreferencesUpdate {
                theme: Some("dark".into()),
                accent_color: Some("sky".into()),
                font_family: None,
                font_size_px: Some(24),
                line_height: Some(2.2),
                paragraph_spacing_em: Some(1.2),
                margin_top_px: Some(20),
                margin_bottom_px: Some(72),
                margin_horizontal_px: Some(96),
                flow: Some("scrolled".into()),
                hover_lookup_enabled: Some(false),
            })
            .unwrap();
        assert_eq!(updated_prefs.theme, "dark");
        assert_eq!(updated_prefs.accent_color, "sky");
        assert_eq!(updated_prefs.font_size_px, 24);
        assert_eq!(updated_prefs.line_height, 2.2);
        assert!((updated_prefs.paragraph_spacing_em - 1.2).abs() < 1e-6);
        assert_eq!(updated_prefs.margin_top_px, 20);
        assert_eq!(updated_prefs.margin_bottom_px, 72);
        assert_eq!(updated_prefs.margin_horizontal_px, 96);
        assert_eq!(updated_prefs.flow, "scrolled");
        assert!(!updated_prefs.hover_lookup_enabled);

        let book = Book {
            book_hash: "book-sess".into(),
            title: "春の古書店".into(),
            author: "著者".into(),
            cover_data_url: None,
            file_path: "b.epub".into(),
            original_dir: "rtl".into(),
            force_ltr: false,
            writing_mode: None,
            furigana_mode: "show".into(),
            auto_furigana: false,
            last_cfi: None,
            progress: 0.0,
            last_chapter: None,
            theme: None,
            font_family: None,
            font_size_px: None,
            line_height: None,
            paragraph_spacing_em: None,
            margin_top_px: None,
            margin_bottom_px: None,
            margin_horizontal_px: None,
            flow: None,
            reading_time_ms: 0,
            added_at: 0,
            updated_at: 0,
        };
        db.upsert_book(&book).unwrap();

        let overridden = db
            .update_book_settings(&BookSettingsUpdate {
                book_hash: "book-sess".into(),
                force_ltr: Some(true),
                writing_mode: Some("horizontal".into()),
                furigana_mode: None,
                auto_furigana: None,
                theme: Some("paper".into()),
                font_family: Some("\"Noto Serif JP\", serif".into()),
                font_size_px: Some(26),
                line_height: Some(2.4),
                paragraph_spacing_em: Some(1.5),
                margin_top_px: Some(16),
                margin_bottom_px: Some(80),
                margin_horizontal_px: Some(120),
                flow: Some("paginated".into()),
                reset_appearance: None,
            })
            .unwrap();
        assert!(overridden.force_ltr);
        assert_eq!(overridden.writing_mode.as_deref(), Some("horizontal"));
        assert_eq!(overridden.theme.as_deref(), Some("paper"));
        assert_eq!(overridden.font_size_px, Some(26));
        assert_eq!(overridden.paragraph_spacing_em, Some(1.5));
        assert_eq!(overridden.margin_top_px, Some(16));
        assert_eq!(overridden.margin_bottom_px, Some(80));
        assert_eq!(overridden.margin_horizontal_px, Some(120));
        assert_eq!(overridden.flow.as_deref(), Some("paginated"));

        let progressed = db
            .update_reading_progress(&ReadingProgressUpdate {
                book_hash: "book-sess".into(),
                last_cfi: "epubcfi(/6/4!/4/10)".into(),
                progress: 0.42,
                last_chapter: Some("第二章".into()),
                reading_time_delta_ms: Some(2500),
            })
            .unwrap();
        assert_eq!(progressed.last_cfi.as_deref(), Some("epubcfi(/6/4!/4/10)"));
        assert!((progressed.progress - 0.42).abs() < 1e-6);
        assert_eq!(progressed.last_chapter.as_deref(), Some("第二章"));
        assert_eq!(progressed.reading_time_ms, 2500);

        let reset = db
            .update_book_settings(&BookSettingsUpdate {
                book_hash: "book-sess".into(),
                force_ltr: None,
                writing_mode: None,
                furigana_mode: None,
                auto_furigana: None,
                theme: None,
                font_family: None,
                font_size_px: None,
                line_height: None,
                paragraph_spacing_em: None,
                margin_top_px: None,
                margin_bottom_px: None,
                margin_horizontal_px: None,
                flow: None,
                reset_appearance: Some(true),
            })
            .unwrap();
        assert_eq!(reset.theme.as_deref(), Some("paper"));
        assert!(reset.font_family.is_none());
        assert!(reset.font_size_px.is_none());
        assert!(reset.line_height.is_none());
        assert!(reset.paragraph_spacing_em.is_none());
        assert!(reset.margin_top_px.is_none());
        assert!(reset.margin_bottom_px.is_none());
        assert!(reset.margin_horizontal_px.is_none());
        assert!(reset.flow.is_none());
        assert!(reset.force_ltr);
        assert_eq!(reset.writing_mode.as_deref(), Some("horizontal"));
        assert_eq!(reset.last_cfi.as_deref(), Some("epubcfi(/6/4!/4/10)"));

        let switched_vertical = db
            .update_book_settings(&BookSettingsUpdate {
                book_hash: "book-sess".into(),
                force_ltr: Some(false),
                writing_mode: Some("vertical".into()),
                furigana_mode: None,
                auto_furigana: None,
                theme: None,
                font_family: None,
                font_size_px: None,
                line_height: None,
                paragraph_spacing_em: None,
                margin_top_px: None,
                margin_bottom_px: None,
                margin_horizontal_px: None,
                flow: None,
                reset_appearance: None,
            })
            .unwrap();
        assert!(!switched_vertical.force_ltr);
        assert_eq!(switched_vertical.writing_mode.as_deref(), Some("vertical"));
    }

    #[test]
    fn user_db_delete_book_clears_cover_keeps_notes_and_reconnects_on_reimport() {
        let dir = tempdir().unwrap();
        let db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let book = Book {
            book_hash: "deadbeef1234".into(),
            title: "春の古書店".into(),
            author: "著者".into(),
            cover_data_url: Some("data:image/png;base64,AAAA".into()),
            file_path: "deadbeef1234.epub".into(),
            original_dir: "rtl".into(),
            force_ltr: false,
            writing_mode: None,
            furigana_mode: "show".into(),
            auto_furigana: false,
            last_cfi: None,
            progress: 0.25,
            last_chapter: Some("第一章".into()),
            theme: None,
            font_family: None,
            font_size_px: None,
            line_height: None,
            paragraph_spacing_em: None,
            margin_top_px: None,
            margin_bottom_px: None,
            margin_horizontal_px: None,
            flow: None,
            reading_time_ms: 0,
            added_at: 0,
            updated_at: 0,
        };
        db.upsert_book(&book).unwrap();
        db.create_note(&CreateNoteInput {
            book_hash: "deadbeef1234".into(),
            cfi_range: "epubcfi(/6/4!/4/2)".into(),
            chapter_title: Some("第一章".into()),
            highlight_text: "木漏れ日".into(),
            quoted_line: "木漏れ日が差す。".into(),
            note_body: "Sunlight".into(),
            color: "sakura".into(),
            tags: vec![],
        })
        .unwrap();

        db.delete_book("deadbeef1234").unwrap();
        assert!(db.list_books().unwrap().is_empty());

        // Cover cleared on soft-deleted row, notes remain with book title
        {
            let conn = db.conn.lock().unwrap();
            let cover: Option<String> = conn
                .query_row(
                    "SELECT cover_data_url FROM books WHERE book_hash = 'deadbeef1234'",
                    [],
                    |r| r.get(0),
                )
                .unwrap();
            assert!(cover.is_none());
        }
        let notes = db.list_notes(None).unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].book_title.as_deref(), Some("春の古書店"));

        // Re-importing the same EPUB restores the book, cover, and reconnects notes
        let restored = db.upsert_book(&book).unwrap();
        assert_eq!(
            restored.cover_data_url.as_deref(),
            Some("data:image/png;base64,AAAA")
        );
        assert_eq!(db.list_books().unwrap().len(), 1);
        assert_eq!(db.list_notes(Some("deadbeef1234")).unwrap().len(), 1);
    }

    #[test]
    fn user_db_bookmarks_crud_optional_titles_ordering_and_reimport() {
        let dir = tempdir().unwrap();
        let db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let book = Book {
            book_hash: "bmbook001".into(),
            title: "銀河鉄道の夜".into(),
            author: "宮沢賢治".into(),
            cover_data_url: None,
            file_path: "bmbook001.epub".into(),
            original_dir: "rtl".into(),
            force_ltr: false,
            writing_mode: None,
            furigana_mode: "show".into(),
            auto_furigana: false,
            last_cfi: None,
            progress: 0.0,
            last_chapter: None,
            theme: None,
            font_family: None,
            font_size_px: None,
            line_height: None,
            paragraph_spacing_em: None,
            margin_top_px: None,
            margin_bottom_px: None,
            margin_horizontal_px: None,
            flow: None,
            reading_time_ms: 0,
            added_at: 0,
            updated_at: 0,
        };
        db.upsert_book(&book).unwrap();

        // Create untitled bookmark (whitespace-only normalizes to None)
        let later = db
            .create_bookmark(&CreateBookmarkInput {
                book_hash: "bmbook001".into(),
                cfi: "epubcfi(/6/10!/4/2/1:0)".into(),
                title: Some("   ".into()),
                excerpt: Some("あの日、僕たちは銀河鉄道に乗って遠い星空の向こうまで旅を続けたのだった。".into()),
                chapter_title: Some("第三章".into()),
                progress: 0.65,
            })
            .unwrap();
        assert!(later.title.is_none());
        assert_eq!(later.excerpt.as_deref().map(|s| s.chars().count()), Some(30));
        assert!(later.excerpt.as_deref().unwrap().ends_with('…'));
        assert_eq!(later.chapter_title.as_deref(), Some("第三章"));

        // Create titled bookmark earlier in the book
        let earlier = db
            .create_bookmark(&CreateBookmarkInput {
                book_hash: "bmbook001".into(),
                cfi: "epubcfi(/6/4!/4/2/1:12)".into(),
                title: Some("  冒頭の名場面  ".into()),
                excerpt: Some("短い抜粋".into()),
                chapter_title: Some("第一章".into()),
                progress: 0.12,
            })
            .unwrap();
        assert_eq!(earlier.title.as_deref(), Some("冒頭の名場面"));
        assert_eq!(earlier.excerpt.as_deref(), Some("短い抜粋"));

        // Listed in reading progress order
        let list = db.list_bookmarks("bmbook001").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, earlier.id);
        assert_eq!(list[1].id, later.id);

        // Update optional title (set, then clear back to None)
        let renamed = db
            .update_bookmark(&UpdateBookmarkInput {
                id: later.id.clone(),
                title: Some("大切な会話".into()),
            })
            .unwrap();
        assert_eq!(renamed.title.as_deref(), Some("大切な会話"));

        let cleared = db
            .update_bookmark(&UpdateBookmarkInput {
                id: later.id.clone(),
                title: Some("   ".into()),
            })
            .unwrap();
        assert!(cleared.title.is_none());

        // Soft-deleting and re-importing the same EPUB preserves bookmarks
        db.delete_book("bmbook001").unwrap();
        db.upsert_book(&book).unwrap();
        assert_eq!(db.list_bookmarks("bmbook001").unwrap().len(), 2);

        // Delete bookmark
        db.delete_bookmark(&earlier.id).unwrap();
        let remaining = db.list_bookmarks("bmbook001").unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, later.id);
    }

    #[test]
    fn user_db_strips_object_replacement_characters_on_write_and_v6_migration() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("user.db");

        // Seed a v5 database containing U+FFFC (\u{FFFC}) in existing rows
        {
            let db = UserDb::open(&db_path).unwrap();
            let conn = db.conn.lock().unwrap();
            conn.execute(
                "INSERT INTO books (
                    book_hash, title, author, file_path, original_dir, last_chapter,
                    added_at, updated_at
                 ) VALUES ('b1', '\u{FFFC}変な家', '\u{FEFF}雨穴', 'b1.epub', 'rtl', '\u{FFFC} 第一章 変な家', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO bookmarks (id, book_hash, cfi, title, chapter_title, progress, created_at, updated_at)
                 VALUES ('bm1', 'b1', 'epubcfi(/6/4!/4/2)', NULL, '\u{FFFC} 第一章 変な家', 0.03, 1, 1)",
                [],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO notes (id, book_hash, cfi_range, chapter_title, highlight_text, quoted_line, note_body, color, tags_json, created_at, updated_at)
                 VALUES ('n1', 'b1', 'epubcfi(/6/4!/4/2)', '\u{FFFC} 第一章 変な家', '変な家', '変な家だ。', '', 'sakura', '[]', 1, 1)",
                [],
            )
            .unwrap();
            conn.execute_batch("PRAGMA user_version = 5;").unwrap();
        }

        // Re-opening runs v6 migration and cleans pre-existing rows
        let db = UserDb::open(&db_path).unwrap();
        let book = db.get_book("b1").unwrap().unwrap();
        assert_eq!(book.title, "変な家");
        assert_eq!(book.author, "雨穴");
        assert_eq!(book.last_chapter.as_deref(), Some("第一章 変な家"));

        let bms = db.list_bookmarks("b1").unwrap();
        assert_eq!(bms[0].chapter_title.as_deref(), Some("第一章 変な家"));

        let notes = db.list_notes(Some("b1")).unwrap();
        assert_eq!(notes[0].chapter_title.as_deref(), Some("第一章 変な家"));

        // New writes also strip U+FFFC
        let created = db
            .create_bookmark(&CreateBookmarkInput {
                book_hash: "b1".into(),
                cfi: "epubcfi(/6/6!/4/2)".into(),
                title: Some("\u{FFFC} メモ".into()),
                excerpt: Some("\u{FFFC}  奇妙な間取り図だった。".into()),
                chapter_title: Some("\u{FFFC} 第二章".into()),
                progress: 0.2,
            })
            .unwrap();
        assert_eq!(created.title.as_deref(), Some("メモ"));
        assert_eq!(created.excerpt.as_deref(), Some("奇妙な間取り図だった。"));
        assert_eq!(created.chapter_title.as_deref(), Some("第二章"));
    }

    #[test]
    fn user_db_v7_migration_adds_excerpt_column_to_existing_bookmarks_table() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_v6.db");
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE books (
                     book_hash TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     author TEXT NOT NULL DEFAULT '',
                     cover_data_url TEXT,
                     file_path TEXT NOT NULL,
                     original_dir TEXT NOT NULL DEFAULT 'rtl',
                     force_ltr INTEGER NOT NULL DEFAULT 0,
                     writing_mode TEXT,
                     furigana_mode TEXT NOT NULL DEFAULT 'show',
                     auto_furigana INTEGER NOT NULL DEFAULT 0,
                     last_cfi TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     last_chapter TEXT,
                     theme TEXT,
                     font_family TEXT,
                     font_size_px INTEGER,
                     line_height REAL,
                     flow TEXT,
                     reading_time_ms INTEGER NOT NULL DEFAULT 0,
                     added_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER
                 );
                 CREATE TABLE bookmarks (
                     id TEXT PRIMARY KEY,
                     book_hash TEXT NOT NULL REFERENCES books(book_hash),
                     cfi TEXT NOT NULL,
                     title TEXT,
                     chapter_title TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL
                 );
                 INSERT INTO books (book_hash, title, author, file_path, added_at, updated_at)
                     VALUES ('legacy1', '古い本', '著者', 'legacy1.epub', 1, 1);
                 INSERT INTO bookmarks (id, book_hash, cfi, title, chapter_title, progress, created_at, updated_at)
                     VALUES ('bm-old', 'legacy1', 'epubcfi(/6/4!/4/2)', NULL, '第一章', 0.1, 1, 1);
                 PRAGMA user_version = 6;",
            )
            .unwrap();
        }

        let db = UserDb::open(&db_path).unwrap();
        let bms = db.list_bookmarks("legacy1").unwrap();
        assert_eq!(bms.len(), 1);
        assert!(bms[0].excerpt.is_none());

        let newer = db
            .create_bookmark(&CreateBookmarkInput {
                book_hash: "legacy1".into(),
                cfi: "epubcfi(/6/6!/4/2)".into(),
                title: None,
                excerpt: Some("新しい抜粋テキスト".into()),
                chapter_title: Some("第二章".into()),
                progress: 0.3,
            })
            .unwrap();
        assert_eq!(newer.excerpt.as_deref(), Some("新しい抜粋テキスト"));
    }

    #[test]
    fn user_db_v8_migrates_surface_forms_and_dict_lookup_resolves_matched_term_and_rules() {
        let dir = tempdir().unwrap();
        let user_path = dir.path().join("v7_user.db");
        {
            let conn = Connection::open(&user_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE global_vocab (
                     id TEXT PRIMARY KEY,
                     lemma TEXT NOT NULL,
                     reading TEXT NOT NULL,
                     status TEXT NOT NULL DEFAULT 'learning',
                     custom_note TEXT NOT NULL DEFAULT '',
                     gloss_summary TEXT NOT NULL DEFAULT '',
                     encounter_count INTEGER NOT NULL DEFAULT 1,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER,
                     UNIQUE(lemma, reading)
                 );
                 INSERT INTO global_vocab (id, lemma, reading, status, custom_note, gloss_summary, encounter_count, created_at, updated_at)
                     VALUES ('v-old', '古書店', 'こしょてん', 'learning', '', 'used bookstore', 1, 1, 1);
                 PRAGMA user_version = 7;",
            )
            .unwrap();
        }

        let user_db = UserDb::open(&user_path).unwrap();
        let existing = user_db.list_vocab().unwrap();
        assert_eq!(existing.len(), 1);
        assert!(existing[0].surface_forms.is_empty());

        // Save Hiragana word with linked Kanji headword in surface_forms
        let saved = user_db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "うなずく".into(),
                reading: "うなずく".into(),
                status: "learning".into(),
                custom_note: "nod".into(),
                gloss_summary: "to nod".into(),
                surface_forms: vec!["頷く".into()],
                context_sentence: None,
                context_surface: None,
                book_hash: None,
                chapter_title: None,
                cfi_range: None,
                replace_context: false,
            })
            .unwrap();
        assert_eq!(saved.lemma, "うなずく");
        assert_eq!(saved.surface_forms, vec!["頷く"]);

        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            dict_catalog::JMDICT_EN_PACK_ID,
            "JMdict (English)",
            &[
                ("頷く", "うなずく", "v5", 900, "v5k vi", &["to nod"]),
                ("あなる", "あなる", "n", 100, "n", &["dummy noun"]),
            ],
        );

        // Conjugated Hiragana lookup returns matched_term = "うなずく" and finds saved vocab
        let res_hira = dict_db.lookup("うなずいた", &user_db).unwrap();
        assert_eq!(res_hira.matched_length, 5);
        assert_eq!(res_hira.entries.len(), 1);
        assert_eq!(res_hira.entries[0].expression, "頷く");
        assert_eq!(res_hira.entries[0].matched_term, "うなずく");
        assert_eq!(
            res_hira.global_vocab.as_ref().map(|v| v.lemma.as_str()),
            Some("うなずく")
        );

        // Conjugated Kanji lookup also resolves the same saved vocab via surface_forms
        let res_kanji = dict_db.lookup("頷いた", &user_db).unwrap();
        assert_eq!(res_kanji.entries.len(), 1);
        assert_eq!(res_kanji.entries[0].matched_term, "頷く");
        assert_eq!(
            res_kanji.global_vocab.as_ref().map(|v| v.lemma.as_str()),
            Some("うなずく")
        );

        // Deinflection rules filter rejects noun rows ("n") when verb deinflection generated the term
        let res_false_noun = dict_db.lookup("あなた", &user_db).unwrap();
        assert!(
            !res_false_noun.entries.iter().any(|e| e.expression == "あなる"),
            "noun should not falsely match verb past deinflection"
        );
    }

    #[test]
    fn user_db_v9_migration_adds_margin_columns_and_clamps_bounds() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_v8.db");

        // Seed a v8 database lacking margin columns
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE books (
                     book_hash TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     author TEXT NOT NULL DEFAULT '',
                     cover_data_url TEXT,
                     file_path TEXT NOT NULL,
                     original_dir TEXT NOT NULL DEFAULT 'rtl',
                     force_ltr INTEGER NOT NULL DEFAULT 0,
                     writing_mode TEXT,
                     furigana_mode TEXT NOT NULL DEFAULT 'show',
                     auto_furigana INTEGER NOT NULL DEFAULT 0,
                     last_cfi TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     last_chapter TEXT,
                     theme TEXT,
                     font_family TEXT,
                     font_size_px INTEGER,
                     line_height REAL,
                     flow TEXT,
                     reading_time_ms INTEGER NOT NULL DEFAULT 0,
                     added_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER
                 );
                 CREATE TABLE app_preferences (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     theme TEXT NOT NULL DEFAULT 'sepia',
                     accent_color TEXT NOT NULL DEFAULT 'sakura',
                     font_family TEXT NOT NULL,
                     font_size_px INTEGER NOT NULL DEFAULT 20,
                     line_height REAL NOT NULL DEFAULT 2.0,
                     flow TEXT NOT NULL DEFAULT 'paginated',
                     hover_lookup_enabled INTEGER NOT NULL DEFAULT 1,
                     updated_at INTEGER NOT NULL
                 );
                 INSERT INTO app_preferences (id, theme, accent_color, font_family, font_size_px, line_height, flow, hover_lookup_enabled, updated_at)
                 VALUES (1, 'paper', 'matcha', 'serif', 22, 1.9, 'paginated', 1, 100);
                 INSERT INTO books (book_hash, title, author, file_path, added_at, updated_at)
                 VALUES ('v8book', '旧本', '著者', 'v8.epub', 100, 100);
                 PRAGMA user_version = 8;",
            )
            .unwrap();
        }

        let db = UserDb::open(&db_path).unwrap();
        let prefs = db.get_app_preferences().unwrap();
        assert_eq!(prefs.margin_top_px, 44);
        assert_eq!(prefs.margin_bottom_px, 44);
        assert_eq!(prefs.margin_horizontal_px, 44);

        let clamped = db
            .update_app_preferences(&AppPreferencesUpdate {
                theme: None,
                accent_color: None,
                font_family: None,
                font_size_px: None,
                line_height: None,
                paragraph_spacing_em: Some(5.0),
                margin_top_px: Some(-10),
                margin_bottom_px: Some(500),
                margin_horizontal_px: Some(999),
                flow: None,
                hover_lookup_enabled: None,
            })
            .unwrap();
        assert_eq!(clamped.margin_top_px, 0);
        assert_eq!(clamped.margin_bottom_px, 120);
        assert_eq!(clamped.margin_horizontal_px, 240);
        assert!((clamped.paragraph_spacing_em - 2.0).abs() < 1e-6);

        let book = db.get_book("v8book").unwrap().unwrap();
        assert!(book.margin_top_px.is_none());
        assert!(book.margin_bottom_px.is_none());
        assert!(book.margin_horizontal_px.is_none());
        assert!(book.paragraph_spacing_em.is_none());
    }

    #[test]
    fn user_db_v10_migration_adds_paragraph_spacing_and_clamps_bounds() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_v9.db");

        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE books (
                     book_hash TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     author TEXT NOT NULL DEFAULT '',
                     cover_data_url TEXT,
                     file_path TEXT NOT NULL,
                     original_dir TEXT NOT NULL DEFAULT 'rtl',
                     force_ltr INTEGER NOT NULL DEFAULT 0,
                     writing_mode TEXT,
                     furigana_mode TEXT NOT NULL DEFAULT 'show',
                     auto_furigana INTEGER NOT NULL DEFAULT 0,
                     last_cfi TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     last_chapter TEXT,
                     theme TEXT,
                     font_family TEXT,
                     font_size_px INTEGER,
                     line_height REAL,
                     margin_top_px INTEGER,
                     margin_bottom_px INTEGER,
                     margin_horizontal_px INTEGER,
                     flow TEXT,
                     reading_time_ms INTEGER NOT NULL DEFAULT 0,
                     added_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER
                 );
                 CREATE TABLE app_preferences (
                     id INTEGER PRIMARY KEY CHECK (id = 1),
                     theme TEXT NOT NULL DEFAULT 'sepia',
                     accent_color TEXT NOT NULL DEFAULT 'sakura',
                     font_family TEXT NOT NULL,
                     font_size_px INTEGER NOT NULL DEFAULT 20,
                     line_height REAL NOT NULL DEFAULT 2.0,
                     margin_top_px INTEGER NOT NULL DEFAULT 44,
                     margin_bottom_px INTEGER NOT NULL DEFAULT 44,
                     margin_horizontal_px INTEGER NOT NULL DEFAULT 44,
                     flow TEXT NOT NULL DEFAULT 'paginated',
                     hover_lookup_enabled INTEGER NOT NULL DEFAULT 1,
                     updated_at INTEGER NOT NULL
                 );
                 INSERT INTO app_preferences (id, theme, accent_color, font_family, font_size_px, line_height, margin_top_px, margin_bottom_px, margin_horizontal_px, flow, hover_lookup_enabled, updated_at)
                 VALUES (1, 'sepia', 'sakura', 'serif', 20, 2.0, 44, 44, 44, 'paginated', 1, 100);
                 INSERT INTO books (book_hash, title, author, file_path, added_at, updated_at)
                 VALUES ('v9book', '九巻', '著者', 'v9.epub', 100, 100);
                 PRAGMA user_version = 9;",
            )
            .unwrap();
        }

        let db = UserDb::open(&db_path).unwrap();
        let prefs = db.get_app_preferences().unwrap();
        assert!((prefs.paragraph_spacing_em - 0.85).abs() < 1e-6);

        let neg = db
            .update_app_preferences(&AppPreferencesUpdate {
                theme: None,
                accent_color: None,
                font_family: None,
                font_size_px: None,
                line_height: None,
                paragraph_spacing_em: Some(-0.5),
                margin_top_px: None,
                margin_bottom_px: None,
                margin_horizontal_px: None,
                flow: None,
                hover_lookup_enabled: None,
            })
            .unwrap();
        assert!((neg.paragraph_spacing_em - 0.0).abs() < 1e-6);

        let book = db.get_book("v9book").unwrap().unwrap();
        assert!(book.paragraph_spacing_em.is_none());
    }

    #[test]
    fn user_db_v11_migration_and_vocab_context_sentence_semantics() {
        let dir = tempdir().unwrap();
        let db_path = dir.path().join("legacy_v10.db");

        // Seed a v10 database lacking global_vocab context columns
        {
            let conn = Connection::open(&db_path).unwrap();
            conn.execute_batch(
                "CREATE TABLE books (
                     book_hash TEXT PRIMARY KEY,
                     title TEXT NOT NULL,
                     author TEXT NOT NULL DEFAULT '',
                     cover_data_url TEXT,
                     file_path TEXT NOT NULL,
                     original_dir TEXT NOT NULL DEFAULT 'rtl',
                     force_ltr INTEGER NOT NULL DEFAULT 0,
                     writing_mode TEXT,
                     furigana_mode TEXT NOT NULL DEFAULT 'show',
                     auto_furigana INTEGER NOT NULL DEFAULT 0,
                     last_cfi TEXT,
                     progress REAL NOT NULL DEFAULT 0.0,
                     last_chapter TEXT,
                     theme TEXT,
                     font_family TEXT,
                     font_size_px INTEGER,
                     line_height REAL,
                     paragraph_spacing_em REAL,
                     margin_top_px INTEGER,
                     margin_bottom_px INTEGER,
                     margin_horizontal_px INTEGER,
                     flow TEXT,
                     reading_time_ms INTEGER NOT NULL DEFAULT 0,
                     added_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER
                 );
                 CREATE TABLE global_vocab (
                     id TEXT PRIMARY KEY,
                     lemma TEXT NOT NULL,
                     reading TEXT NOT NULL,
                     status TEXT NOT NULL DEFAULT 'learning',
                     custom_note TEXT NOT NULL DEFAULT '',
                     gloss_summary TEXT NOT NULL DEFAULT '',
                     surface_forms_json TEXT NOT NULL DEFAULT '[]',
                     encounter_count INTEGER NOT NULL DEFAULT 1,
                     created_at INTEGER NOT NULL,
                     updated_at INTEGER NOT NULL,
                     deleted_at INTEGER,
                     UNIQUE(lemma, reading)
                 );
                 INSERT INTO books (book_hash, title, author, file_path, added_at, updated_at)
                 VALUES ('book-1', '春の古書店', '著者', 'book1.epub', 100, 100);
                 INSERT INTO books (book_hash, title, author, file_path, added_at, updated_at)
                 VALUES ('book-2', '夏の図書館', '著者二', 'book2.epub', 100, 100);
                 INSERT INTO global_vocab (id, lemma, reading, status, custom_note, gloss_summary, surface_forms_json, encounter_count, created_at, updated_at)
                 VALUES ('v-empty', '傾斜', 'けいしゃ', 'new', '', 'inclination', '[]', 1, 100, 100);
                 PRAGMA user_version = 10;",
            )
            .unwrap();
        }

        let db = UserDb::open(&db_path).unwrap();

        // Pre-existing v10 row defaults to empty context / None metadata
        let list = db.list_vocab().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].context_sentence, "");
        assert_eq!(list[0].context_surface, "");
        assert!(list[0].book_hash.is_none());
        assert!(list[0].book_title.is_none());
        assert!(list[0].chapter_title.is_none());
        assert!(list[0].cfi_range.is_none());

        // Auto-fill empty existing entry even when replace_context is false
        let filled = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "傾斜".into(),
                reading: "けいしゃ".into(),
                status: "new".into(),
                custom_note: "".into(),
                gloss_summary: "inclination".into(),
                surface_forms: vec![],
                context_sentence: Some(" \u{FFFC}屋根の傾斜が急だった。\u{FEFF} ".into()),
                context_surface: Some("傾斜".into()),
                book_hash: Some("book-1".into()),
                chapter_title: Some("\u{FFFC} 第一章 ".into()),
                cfi_range: Some("epubcfi(/6/4!/4/2)".into()),
                replace_context: false,
            })
            .unwrap();
        assert_eq!(filled.context_sentence, "屋根の傾斜が急だった。");
        assert_eq!(filled.context_surface, "傾斜");
        assert_eq!(filled.book_hash.as_deref(), Some("book-1"));
        assert_eq!(filled.book_title.as_deref(), Some("春の古書店"));
        assert_eq!(filled.chapter_title.as_deref(), Some("第一章"));
        assert_eq!(filled.cfi_range.as_deref(), Some("epubcfi(/6/4!/4/2)"));

        // Updating status with replace_context = false preserves original sentence & location
        let status_only = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "傾斜".into(),
                reading: "けいしゃ".into(),
                status: "learning".into(),
                custom_note: "slope".into(),
                gloss_summary: "".into(),
                surface_forms: vec![],
                context_sentence: Some("別の文だった。".into()),
                context_surface: Some("傾斜".into()),
                book_hash: Some("book-2".into()),
                chapter_title: Some("第二章".into()),
                cfi_range: Some("epubcfi(/6/8!/4/4)".into()),
                replace_context: false,
            })
            .unwrap();
        assert_eq!(status_only.status, "learning");
        assert_eq!(status_only.context_sentence, "屋根の傾斜が急だった。");
        assert_eq!(status_only.book_hash.as_deref(), Some("book-1"));
        assert_eq!(status_only.book_title.as_deref(), Some("春の古書店"));
        assert_eq!(status_only.chapter_title.as_deref(), Some("第一章"));
        assert_eq!(status_only.cfi_range.as_deref(), Some("epubcfi(/6/4!/4/2)"));

        // replace_context = true overwrites sentence & location
        let replaced = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "傾斜".into(),
                reading: "けいしゃ".into(),
                status: "learning".into(),
                custom_note: "slope".into(),
                gloss_summary: "".into(),
                surface_forms: vec![],
                context_sentence: Some("道がゆるやかに傾斜していた。".into()),
                context_surface: Some("傾斜".into()),
                book_hash: Some("book-2".into()),
                chapter_title: Some("第二章".into()),
                cfi_range: Some("epubcfi(/6/8!/4/4)".into()),
                replace_context: true,
            })
            .unwrap();
        assert_eq!(replaced.context_sentence, "道がゆるやかに傾斜していた。");
        assert_eq!(replaced.book_hash.as_deref(), Some("book-2"));
        assert_eq!(replaced.book_title.as_deref(), Some("夏の図書館"));
        assert_eq!(replaced.chapter_title.as_deref(), Some("第二章"));
        assert_eq!(replaced.cfi_range.as_deref(), Some("epubcfi(/6/8!/4/4)"));

        // Soft-deleting the book still retains book_title via LEFT JOIN books
        db.delete_book("book-2").unwrap();
        let after_book_del = db.list_vocab().unwrap();
        assert_eq!(after_book_del[0].book_title.as_deref(), Some("夏の図書館"));

        // Clearing sentence with replace_context = true clears surface & location metadata
        let cleared = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "傾斜".into(),
                reading: "けいしゃ".into(),
                status: "learning".into(),
                custom_note: "slope".into(),
                gloss_summary: "".into(),
                surface_forms: vec![],
                context_sentence: Some("   ".into()),
                context_surface: Some("傾斜".into()),
                book_hash: Some("book-2".into()),
                chapter_title: Some("第二章".into()),
                cfi_range: Some("epubcfi(/6/8!/4/4)".into()),
                replace_context: true,
            })
            .unwrap();
        assert_eq!(cleared.context_sentence, "");
        assert_eq!(cleared.context_surface, "");
        assert!(cleared.book_hash.is_none());
        assert!(cleared.book_title.is_none());
        assert!(cleared.chapter_title.is_none());
        assert!(cleared.cfi_range.is_none());

        // Soft-deleting vocab and re-creating starts fresh without resurrecting old sentence
        let initial = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "木漏れ日".into(),
                reading: "こもれび".into(),
                status: "new".into(),
                custom_note: "".into(),
                gloss_summary: "sunlight through leaves".into(),
                surface_forms: vec![],
                context_sentence: Some("古い文。".into()),
                context_surface: Some("木漏れ日".into()),
                book_hash: Some("book-1".into()),
                chapter_title: Some("第一章".into()),
                cfi_range: Some("epubcfi(/6/4!/4/8)".into()),
                replace_context: false,
            })
            .unwrap();
        db.delete_vocab(&initial.id).unwrap();
        let recreated = db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "木漏れ日".into(),
                reading: "こもれび".into(),
                status: "new".into(),
                custom_note: "".into(),
                gloss_summary: "sunlight through leaves".into(),
                surface_forms: vec![],
                context_sentence: None,
                context_surface: None,
                book_hash: None,
                chapter_title: None,
                cfi_range: None,
                replace_context: false,
            })
            .unwrap();
        assert_eq!(recreated.context_sentence, "");
        assert_eq!(recreated.context_surface, "");
        assert!(recreated.book_hash.is_none());
        assert!(recreated.cfi_range.is_none());
    }

    #[test]
    fn dict_db_resolves_jmdict_redirect_stubs_and_preserves_author_matched_term() {
        let dir = tempdir().unwrap();
        let user_db = UserDb::open(&dir.path().join("user.db")).unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();

        dict_db.seed_test_terms(
            dict_catalog::JMDICT_EN_PACK_ID,
            "JMdict (English)",
            &[
                ("よじ上る", "よじ上る", "v5", -5030000, "", &["⟶ よじ登る"]),
                (
                    "よじ登る",
                    "よじのぼる",
                    "v5",
                    -200,
                    "v5r vi",
                    &["to climb up", "to clamber up"],
                ),
                (
                    "よじ登る",
                    "よじのぼる",
                    "v5",
                    -201,
                    "forms",
                    &["よじ登る", "攀じ登る（🅁）", "攀じ上る（🅁）"],
                ),
                (
                    "よじ登る",
                    "よじのぼる",
                    "v5",
                    -202,
                    "v5r",
                    &["to scramble up"],
                ),
                ("往く", "往く", "v5", 400, "", &["→ 行く (ゆく)"]),
                ("行く", "いく", "v5", 950, "v5k", &["to go (iku)"]),
                ("行く", "ゆく", "v5", 850, "v5k", &["to go (yuku)"]),
                // Fullwidth-paren reading-qualified long-arrow redirect matching real JMdict rows
                (
                    "行詰る",
                    "行詰る",
                    "v5",
                    -500,
                    "",
                    &["⟶ 行き詰まる （ いきづまる ）"],
                ),
                (
                    "行き詰まる",
                    "いきづまる",
                    "v5",
                    900,
                    "v5r vi",
                    &["to reach a deadlock"],
                ),
                (
                    "行き詰まる",
                    "ゆきづまる",
                    "v5",
                    800,
                    "v5r vi",
                    &["to reach a deadlock (yukizumaru)"],
                ),
                // Multi-hop cycle (must terminate safely and fall back to stub)
                ("輪甲", "りんこう", "n", 100, "", &["→ 輪乙"]),
                ("輪乙", "りんおつ", "n", 100, "", &["→ 輪甲"]),
                // Unresolvable target (must fall back to keeping stub)
                ("幻語", "げんご", "n", 100, "", &["→ 存在しない語"]),
            ],
        );

        // Conjugated long-arrow redirect stub resolves to canonical entry with merged definitions
        // & tags, skips `forms` metadata rows, and preserves author's matched_surface / matched_term
        let res = dict_db.lookup("よじ上って", &user_db).unwrap();
        assert_eq!(res.entries.len(), 1);
        let e = &res.entries[0];
        assert_eq!(e.expression, "よじ登る");
        assert_eq!(e.reading, "よじのぼる");
        assert_eq!(e.matched_surface, "よじ上って");
        assert_eq!(e.matched_term, "よじ上る");
        assert_eq!(e.deinflection_reasons, vec!["-te"]);
        assert_eq!(
            e.definitions,
            vec!["to climb up", "to clamber up", "to scramble up"]
        );
        assert_eq!(e.tags, vec!["v5r", "vi"]);

        // Fullwidth-paren reading-qualified long-arrow redirect filters to the matching reading
        let res_fw = dict_db.lookup("行詰る", &user_db).unwrap();
        assert_eq!(res_fw.entries.len(), 1);
        assert_eq!(res_fw.entries[0].expression, "行き詰まる");
        assert_eq!(res_fw.entries[0].reading, "いきづまる");
        assert_eq!(res_fw.entries[0].definitions, vec!["to reach a deadlock"]);

        // Reading-qualified redirect filters to the matching reading
        let res_reading = dict_db.lookup("往く", &user_db).unwrap();
        assert_eq!(res_reading.entries.len(), 1);
        assert_eq!(res_reading.entries[0].expression, "行く");
        assert_eq!(res_reading.entries[0].reading, "ゆく");
        assert_eq!(res_reading.entries[0].definitions, vec!["to go (yuku)"]);

        // Cycle protection terminates cleanly and keeps the original stub
        let res_cycle = dict_db.lookup("輪甲", &user_db).unwrap();
        assert_eq!(res_cycle.entries.len(), 1);
        assert_eq!(res_cycle.entries[0].expression, "輪甲");
        assert_eq!(res_cycle.entries[0].definitions, vec!["→ 輪乙"]);

        // Unresolvable redirect falls back cleanly to original stub
        let res_missing = dict_db.lookup("幻語", &user_db).unwrap();
        assert_eq!(res_missing.entries.len(), 1);
        assert_eq!(res_missing.entries[0].definitions, vec!["→ 存在しない語"]);

        // Global vocab lookup matches whether saved under author's spelling (`よじ上る`)
        // or canonical spelling (`よじ登る`)
        user_db
            .upsert_vocab(&UpsertVocabInput {
                lemma: "よじ上る".into(),
                reading: "よじのぼる".into(),
                status: "learning".into(),
                custom_note: "".into(),
                gloss_summary: "to climb up".into(),
                surface_forms: vec!["よじ登る".into()],
                context_sentence: None,
                context_surface: None,
                book_hash: None,
                chapter_title: None,
                cfi_range: None,
                replace_context: false,
            })
            .unwrap();
        let res_author = dict_db.lookup("よじ上って", &user_db).unwrap();
        assert_eq!(
            res_author.global_vocab.as_ref().map(|v| v.lemma.as_str()),
            Some("よじ上る")
        );
        let res_canonical = dict_db.lookup("よじ登った", &user_db).unwrap();
        assert_eq!(
            res_canonical
                .global_vocab
                .as_ref()
                .map(|v| v.lemma.as_str()),
            Some("よじ上る")
        );
    }
}
