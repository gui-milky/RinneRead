use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferences {
    pub theme: String,
    pub accent_color: String,
    pub font_family: String,
    pub font_size_px: i32,
    pub line_height: f64,
    pub paragraph_spacing_em: f64,
    pub margin_top_px: i32,
    pub margin_bottom_px: i32,
    pub margin_horizontal_px: i32,
    pub flow: String,
    pub hover_lookup_enabled: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPreferencesUpdate {
    pub theme: Option<String>,
    pub accent_color: Option<String>,
    pub font_family: Option<String>,
    pub font_size_px: Option<i32>,
    pub line_height: Option<f64>,
    pub paragraph_spacing_em: Option<f64>,
    pub margin_top_px: Option<i32>,
    pub margin_bottom_px: Option<i32>,
    pub margin_horizontal_px: Option<i32>,
    pub flow: Option<String>,
    pub hover_lookup_enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub book_hash: String,
    pub title: String,
    pub author: String,
    pub cover_data_url: Option<String>,
    pub file_path: String,
    pub original_dir: String,
    pub force_ltr: bool,
    pub writing_mode: Option<String>,
    pub furigana_mode: String, // "show" | "hide" | "hover" | "hide_known"
    pub auto_furigana: bool,
    pub last_cfi: Option<String>,
    pub progress: f64,
    pub last_chapter: Option<String>,
    pub theme: Option<String>,
    pub font_family: Option<String>,
    pub font_size_px: Option<i32>,
    pub line_height: Option<f64>,
    pub paragraph_spacing_em: Option<f64>,
    pub margin_top_px: Option<i32>,
    pub margin_bottom_px: Option<i32>,
    pub margin_horizontal_px: Option<i32>,
    pub flow: Option<String>,
    pub reading_time_ms: i64,
    pub added_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookSettingsUpdate {
    pub book_hash: String,
    pub force_ltr: Option<bool>,
    pub writing_mode: Option<String>,
    pub furigana_mode: Option<String>,
    pub auto_furigana: Option<bool>,
    pub theme: Option<String>,
    pub font_family: Option<String>,
    pub font_size_px: Option<i32>,
    pub line_height: Option<f64>,
    pub paragraph_spacing_em: Option<f64>,
    pub margin_top_px: Option<i32>,
    pub margin_bottom_px: Option<i32>,
    pub margin_horizontal_px: Option<i32>,
    pub flow: Option<String>,
    pub reset_appearance: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingProgressUpdate {
    pub book_hash: String,
    pub last_cfi: String,
    pub progress: f64,
    pub last_chapter: Option<String>,
    pub reading_time_delta_ms: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub book_hash: String,
    pub book_title: Option<String>,
    pub cfi_range: String,
    pub chapter_title: Option<String>,
    /// Exact selected text — shown as the Card Title (and ONLY thing shown in grid preview).
    pub highlight_text: String,
    /// Surrounding Japanese sentence — saved underneath Title in the grey line.
    pub quoted_line: String,
    /// User's personal note / grammar explanation.
    pub note_body: String,
    /// Pastel highlight palette: "sakura" | "matcha" | "wisteria" | "honey" | "sky"
    pub color: String,
    pub tags: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateNoteInput {
    pub book_hash: String,
    pub cfi_range: String,
    pub chapter_title: Option<String>,
    pub highlight_text: String,
    pub quoted_line: String,
    pub note_body: String,
    pub color: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateNoteInput {
    pub id: String,
    pub highlight_text: Option<String>,
    pub quoted_line: Option<String>,
    pub note_body: Option<String>,
    pub color: Option<String>,
    pub tags: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalVocab {
    pub id: String,
    pub lemma: String,
    pub reading: String,
    /// "new" | "learning" | "known" | "ignored"
    pub status: String,
    pub custom_note: String,
    pub gloss_summary: String,
    #[serde(default)]
    pub surface_forms: Vec<String>,
    #[serde(default)]
    pub context_sentence: String,
    #[serde(default)]
    pub context_surface: String,
    pub book_hash: Option<String>,
    pub book_title: Option<String>,
    pub chapter_title: Option<String>,
    pub cfi_range: Option<String>,
    pub encounter_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertVocabInput {
    pub lemma: String,
    pub reading: String,
    pub status: String,
    pub custom_note: String,
    pub gloss_summary: String,
    #[serde(default)]
    pub surface_forms: Vec<String>,
    #[serde(default)]
    pub context_sentence: Option<String>,
    #[serde(default)]
    pub context_surface: Option<String>,
    #[serde(default)]
    pub book_hash: Option<String>,
    #[serde(default)]
    pub chapter_title: Option<String>,
    #[serde(default)]
    pub cfi_range: Option<String>,
    #[serde(default)]
    pub replace_context: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadingOverride {
    pub book_hash: String,
    pub surface: String,
    pub custom_reading: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub id: String,
    pub book_hash: String,
    pub cfi: String,
    pub title: Option<String>,
    pub excerpt: Option<String>,
    pub chapter_title: Option<String>,
    pub progress: f64,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateBookmarkInput {
    pub book_hash: String,
    pub cfi: String,
    pub title: Option<String>,
    pub excerpt: Option<String>,
    pub chapter_title: Option<String>,
    pub progress: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateBookmarkInput {
    pub id: String,
    pub title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JpToken {
    /// UTF-16 code unit offset (matches JavaScript string indices & DOM Range offsets)
    pub start: usize,
    /// UTF-16 code unit end offset
    pub end: usize,
    pub surface: String,
    pub lemma: String,
    pub reading: String,
    pub pos: String,
    pub has_kanji: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedDictionaryStatus {
    pub pack_id: String,
    pub name: String,
    pub description: String,
    pub installed: bool,
    pub revision: Option<String>,
    pub release_tag: Option<String>,
    pub latest_release_tag: Option<String>,
    pub update_available: bool,
    pub term_count: i64,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictDownloadProgress {
    pub pack_id: String,
    /// "downloading" | "indexing" | "done" | "error"
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub indexed_terms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictEntry {
    pub id: i64,
    pub dictionary_title: String,
    pub expression: String,
    pub reading: String,
    pub rules: String,
    pub score: i64,
    pub definitions: Vec<String>,
    pub tags: Vec<String>,
    pub matched_surface: String,
    pub matched_term: String,
    pub deinflection_reasons: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictLookupResult {
    pub query: String,
    pub matched_length: usize,
    pub entries: Vec<DictEntry>,
    pub global_vocab: Option<GlobalVocab>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NlpStatus {
    pub vibrato_loaded: bool,
    pub dictionary_count: i64,
    pub total_terms: i64,
}
