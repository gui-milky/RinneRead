pub mod db;
pub mod epub;
pub mod models;
pub mod nlp;

use base64::Engine as _;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{ipc::Response, path::BaseDirectory, AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::db::dict_catalog::{
    download_release_asset, fetch_latest_release_tag, find_managed_spec,
};
use crate::db::{DictDb, UserDb};
use crate::epub::{delete_managed_epub_file, import_epub_file, read_managed_epub_bytes};
use crate::models::{
    AppPreferences, AppPreferencesUpdate, Book, BookSettingsUpdate, Bookmark, CreateBookmarkInput,
    CreateNoteInput, DictDownloadProgress, DictLookupResult, GlobalVocab, JpToken,
    ManagedDictionaryStatus, NlpStatus, Note, ReadingOverride, ReadingProgressUpdate,
    UpdateBookmarkInput, UpdateNoteInput, UpsertVocabInput,
};
use crate::nlp::tokenizer::TokenizerEngine;

pub struct AppState {
    pub user_db: UserDb,
    pub dict_db: Arc<DictDb>,
    pub tokenizer: Arc<TokenizerEngine>,
    pub books_dir: PathBuf,
    pub temp_dir: PathBuf,
    pub active_dict_downloads: Arc<Mutex<HashSet<String>>>,
}

struct DownloadSlotGuard {
    pack_id: String,
    active: Arc<Mutex<HashSet<String>>>,
}

impl Drop for DownloadSlotGuard {
    fn drop(&mut self) {
        if let Ok(mut set) = self.active.lock() {
            set.remove(&self.pack_id);
        }
    }
}

// ============================================================================
// Book & Library Commands
// ============================================================================

#[tauri::command]
fn list_books(state: State<'_, AppState>) -> Result<Vec<Book>, String> {
    state.user_db.list_books()
}

#[tauri::command]
fn import_book(path: String, state: State<'_, AppState>) -> Result<Book, String> {
    let parsed = import_epub_file(PathBuf::from(&path).as_path(), &state.books_dir)?;
    state.user_db.upsert_book(&parsed)
}

#[tauri::command]
fn read_book_binary(book_hash: String, state: State<'_, AppState>) -> Result<Response, String> {
    let book = state
        .user_db
        .get_book(&book_hash)?
        .ok_or_else(|| "Book not found".to_string())?;
    let bytes = read_managed_epub_bytes(&book.book_hash, &state.books_dir)?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn update_book_settings(
    input: BookSettingsUpdate,
    state: State<'_, AppState>,
) -> Result<Book, String> {
    state.user_db.update_book_settings(&input)
}

#[tauri::command]
fn update_reading_progress(
    input: ReadingProgressUpdate,
    state: State<'_, AppState>,
) -> Result<Book, String> {
    state.user_db.update_reading_progress(&input)
}

#[tauri::command]
fn get_app_preferences(state: State<'_, AppState>) -> Result<AppPreferences, String> {
    state.user_db.get_app_preferences()
}

#[tauri::command]
fn update_app_preferences(
    input: AppPreferencesUpdate,
    state: State<'_, AppState>,
) -> Result<AppPreferences, String> {
    state.user_db.update_app_preferences(&input)
}

#[tauri::command]
fn delete_book(book_hash: String, state: State<'_, AppState>) -> Result<(), String> {
    state.user_db.delete_book(&book_hash)?;
    delete_managed_epub_file(&book_hash, &state.books_dir)
}

// ============================================================================
// Notes Commands (Title = Selected Text, Grey Line = Surrounding Sentence)
// ============================================================================

#[tauri::command]
fn list_notes(book_hash: Option<String>, state: State<'_, AppState>) -> Result<Vec<Note>, String> {
    state.user_db.list_notes(book_hash.as_deref())
}

#[tauri::command]
fn create_note(input: CreateNoteInput, state: State<'_, AppState>) -> Result<Note, String> {
    state.user_db.create_note(&input)
}

#[tauri::command]
fn update_note(input: UpdateNoteInput, state: State<'_, AppState>) -> Result<Note, String> {
    state.user_db.update_note(&input)
}

#[tauri::command]
fn delete_note(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.user_db.delete_note(&id)
}

// ============================================================================
// Global Vocabulary List Commands
// ============================================================================

#[tauri::command]
fn list_vocab(state: State<'_, AppState>) -> Result<Vec<GlobalVocab>, String> {
    state.user_db.list_vocab()
}

#[tauri::command]
fn upsert_vocab(
    input: UpsertVocabInput,
    state: State<'_, AppState>,
) -> Result<GlobalVocab, String> {
    state.user_db.upsert_vocab(&input)
}

#[tauri::command]
fn delete_vocab(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.user_db.delete_vocab(&id)
}

// ============================================================================
// Per-Book Reading Overrides (Character Names / Ateji)
// ============================================================================

#[tauri::command]
fn list_reading_overrides(
    book_hash: String,
    state: State<'_, AppState>,
) -> Result<Vec<ReadingOverride>, String> {
    state.user_db.list_reading_overrides(&book_hash)
}

#[tauri::command]
fn upsert_reading_override(
    book_hash: String,
    surface: String,
    custom_reading: String,
    state: State<'_, AppState>,
) -> Result<ReadingOverride, String> {
    state
        .user_db
        .upsert_reading_override(&book_hash, &surface, &custom_reading)
}

#[tauri::command]
fn delete_reading_override(
    book_hash: String,
    surface: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.user_db.delete_reading_override(&book_hash, &surface)
}

// ============================================================================
// Per-Book Bookmark Commands
// ============================================================================

#[tauri::command]
fn list_bookmarks(book_hash: String, state: State<'_, AppState>) -> Result<Vec<Bookmark>, String> {
    state.user_db.list_bookmarks(&book_hash)
}

#[tauri::command]
fn create_bookmark(
    input: CreateBookmarkInput,
    state: State<'_, AppState>,
) -> Result<Bookmark, String> {
    state.user_db.create_bookmark(&input)
}

#[tauri::command]
fn update_bookmark(
    input: UpdateBookmarkInput,
    state: State<'_, AppState>,
) -> Result<Bookmark, String> {
    state.user_db.update_bookmark(&input)
}

#[tauri::command]
fn delete_bookmark(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.user_db.delete_bookmark(&id)
}

// ============================================================================
// Japanese NLP & Offline Dictionary Commands
// ============================================================================

#[tauri::command]
fn tokenize_text(
    book_hash: Option<String>,
    text: String,
    state: State<'_, AppState>,
) -> Result<Vec<JpToken>, String> {
    let overrides = match book_hash {
        Some(ref h) => state.user_db.list_reading_overrides(h).unwrap_or_default(),
        None => vec![],
    };
    Ok(state.tokenizer.tokenize(&text, &overrides, &state.dict_db))
}

#[tauri::command]
fn lookup_dictionary(
    query: String,
    state: State<'_, AppState>,
) -> Result<DictLookupResult, String> {
    state.dict_db.lookup(&query, &state.user_db)
}

#[tauri::command]
fn list_managed_dictionaries(
    state: State<'_, AppState>,
) -> Result<Vec<ManagedDictionaryStatus>, String> {
    state.dict_db.list_managed_dictionaries()
}

#[tauri::command]
async fn check_dictionary_updates(
    state: State<'_, AppState>,
) -> Result<Vec<ManagedDictionaryStatus>, String> {
    let dict_db = Arc::clone(&state.dict_db);
    tauri::async_runtime::spawn_blocking(move || {
        let mut statuses = dict_db.list_managed_dictionaries()?;
        for status in &mut statuses {
            if let Some(spec) = find_managed_spec(&status.pack_id) {
                let latest = fetch_latest_release_tag(spec)?;
                status.update_available = match status.release_tag.as_deref() {
                    Some(current) if status.installed => current != latest,
                    _ => false,
                };
                status.latest_release_tag = Some(latest);
            }
        }
        Ok::<Vec<ManagedDictionaryStatus>, String>(statuses)
    })
    .await
    .map_err(|e| format!("Update check task failed: {e}"))?
}

#[tauri::command]
async fn download_managed_dictionary(
    pack_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<ManagedDictionaryStatus, String> {
    let spec = find_managed_spec(&pack_id)
        .ok_or_else(|| format!("Unknown managed dictionary pack: {pack_id}"))?;

    {
        let mut active = state
            .active_dict_downloads
            .lock()
            .map_err(|e| e.to_string())?;
        if active.contains(&pack_id) {
            return Err(format!("{} is already downloading", spec.name));
        }
        active.insert(pack_id.clone());
    }

    let guard = DownloadSlotGuard {
        pack_id: pack_id.clone(),
        active: Arc::clone(&state.active_dict_downloads),
    };
    let dict_db = Arc::clone(&state.dict_db);
    let temp_dir = state.temp_dir.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let emit = |stage: &str, downloaded: u64, total: Option<u64>, indexed: i64| {
            let _ = app.emit(
                "dictionary-download-progress",
                DictDownloadProgress {
                    pack_id: spec.pack_id.to_string(),
                    stage: stage.to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes: total,
                    indexed_terms: indexed,
                },
            );
        };

        let release_tag = match fetch_latest_release_tag(spec) {
            Ok(tag) => tag,
            Err(err) => {
                emit("error", 0, None, 0);
                return Err(err);
            }
        };

        let temp_zip = temp_dir.join(format!("{}-{}.zip", spec.pack_id, uuid::Uuid::new_v4()));
        let download_res =
            download_release_asset(spec, &release_tag, &temp_zip, |downloaded, total| {
                emit("downloading", downloaded, total, 0);
            });

        let downloaded_bytes = match download_res {
            Ok(bytes) => bytes,
            Err(err) => {
                let _ = fs::remove_file(&temp_zip);
                emit("error", 0, None, 0);
                return Err(err);
            }
        };

        emit(
            "indexing",
            downloaded_bytes,
            Some(downloaded_bytes),
            0,
        );

        let install_res =
            dict_db.install_managed_zip(spec, &release_tag, &temp_zip, |indexed_terms| {
                emit(
                    "indexing",
                    downloaded_bytes,
                    Some(downloaded_bytes),
                    indexed_terms,
                );
            });

        let _ = fs::remove_file(&temp_zip);

        match install_res {
            Ok(status) => {
                emit(
                    "done",
                    downloaded_bytes,
                    Some(downloaded_bytes),
                    status.term_count,
                );
                Ok(status)
            }
            Err(err) => {
                emit("error", downloaded_bytes, Some(downloaded_bytes), 0);
                Err(err)
            }
        }
    })
    .await
    .map_err(|e| format!("Dictionary download task failed: {e}"))?;

    result
}

#[tauri::command]
async fn remove_managed_dictionary(
    pack_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if find_managed_spec(&pack_id).is_none() {
        return Err(format!("Unknown managed dictionary pack: {pack_id}"));
    }
    {
        let active = state
            .active_dict_downloads
            .lock()
            .map_err(|e| e.to_string())?;
        if active.contains(&pack_id) {
            return Err("Cannot remove dictionary while a download is in progress".to_string());
        }
    }
    let dict_db = Arc::clone(&state.dict_db);
    tauri::async_runtime::spawn_blocking(move || dict_db.remove_managed_dictionary(&pack_id))
        .await
        .map_err(|e| format!("Dictionary removal task failed: {e}"))?
}

#[tauri::command]
fn get_nlp_status(state: State<'_, AppState>) -> Result<NlpStatus, String> {
    Ok(NlpStatus {
        vibrato_loaded: state.tokenizer.is_vibrato_loaded(),
        dictionary_count: state.dict_db.installed_dictionary_count(),
        total_terms: state.dict_db.total_terms(),
    })
}

#[tauri::command]
async fn export_text_file(
    default_name: String,
    extension: String,
    content: String,
    app: AppHandle,
) -> Result<bool, String> {
    let ext = extension.trim().to_ascii_lowercase();
    if !matches!(ext.as_str(), "md" | "csv" | "tsv" | "json") {
        return Err(format!("Unsupported export format: {extension}"));
    }

    let safe_name = PathBuf::from(&default_name)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("rinneread-export.{ext}"));

    tauri::async_runtime::spawn_blocking(move || {
        let filter_name = ext.to_ascii_uppercase();
        let chosen = app
            .dialog()
            .file()
            .set_file_name(&safe_name)
            .add_filter(&filter_name, &[ext.as_str()])
            .blocking_save_file();

        let Some(file_path) = chosen else {
            return Ok(false);
        };

        let target = match file_path {
            FilePath::Path(p) => p,
            FilePath::Url(url) => url
                .to_file_path()
                .map_err(|_| "Selected export target is not a local file path".to_string())?,
        };

        fs::write(&target, content)
            .map_err(|e| format!("Failed writing export file: {e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("Export task failed: {e}"))?
}

fn decode_export_binary(extension: &str, data_base64: &str) -> Result<(String, Vec<u8>), String> {
    let ext = extension.trim().to_ascii_lowercase();
    if !matches!(
        ext.as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "avif"
    ) {
        return Err(format!("Unsupported image export format: {extension}"));
    }

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64)
        .map_err(|e| format!("Invalid image export payload: {e}"))?;
    Ok((ext, bytes))
}

#[tauri::command]
async fn export_binary_file(
    default_name: String,
    extension: String,
    data_base64: String,
    app: AppHandle,
) -> Result<bool, String> {
    let (ext, bytes) = decode_export_binary(&extension, &data_base64)?;

    let safe_name = PathBuf::from(&default_name)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| format!("rinneread-illustration.{ext}"));

    tauri::async_runtime::spawn_blocking(move || {
        let filter_name = ext.to_ascii_uppercase();
        let chosen = app
            .dialog()
            .file()
            .set_file_name(&safe_name)
            .add_filter(&filter_name, &[ext.as_str()])
            .blocking_save_file();

        let Some(file_path) = chosen else {
            return Ok(false);
        };

        let target = match file_path {
            FilePath::Path(p) => p,
            FilePath::Url(url) => url
                .to_file_path()
                .map_err(|_| "Selected export target is not a local file path".to_string())?,
        };

        fs::write(&target, bytes)
            .map_err(|e| format!("Failed writing image export file: {e}"))?;
        Ok(true)
    })
    .await
    .map_err(|e| format!("Image export task failed: {e}"))?
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("Cannot resolve app data dir: {e}"))?;
            fs::create_dir_all(&app_dir)?;
            let books_dir = app_dir.join("books");
            let temp_dir = app_dir.join("tmp");
            fs::create_dir_all(&books_dir)?;
            fs::create_dir_all(&temp_dir)?;

            // Sweep any orphaned temporary dictionary archives left by interrupted downloads
            if let Ok(entries) = fs::read_dir(&temp_dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|e| e.to_str()) == Some("zip") {
                        let _ = fs::remove_file(path);
                    }
                }
            }

            // Clean up any legacy user-imported Vibrato copy now that IPADIC is bundled
            let legacy_nlp_dir = app_dir.join("nlp");
            let legacy_vibrato = legacy_nlp_dir.join("system.dic.zst");
            if legacy_vibrato.exists() {
                let _ = fs::remove_file(&legacy_vibrato);
                let _ = fs::remove_dir(&legacy_nlp_dir);
            }

            let user_db = UserDb::open(&app_dir.join("user.db"))
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let dict_db = Arc::new(
                DictDb::open(&app_dir.join("dict.db"))
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?,
            );

            let tokenizer = Arc::new(TokenizerEngine::new_empty());
            let bundled_vibrato = app
                .path()
                .resolve("resources/nlp/system.dic.zst", BaseDirectory::Resource)
                .ok()
                .filter(|p| p.exists())
                .or_else(|| {
                    let dev_path =
                        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/nlp/system.dic.zst");
                    dev_path.exists().then_some(dev_path)
                });

            if let Some(dict_path) = bundled_vibrato {
                let tokenizer_bg = Arc::clone(&tokenizer);
                let app_handle = app.handle().clone();
                std::thread::spawn(move || {
                    match tokenizer_bg.load_vibrato_dict(&dict_path) {
                        Ok(()) => {
                            let _ = app_handle.emit("nlp-ready", ());
                        }
                        Err(err) => {
                            eprintln!("Warning: failed loading bundled Vibrato IPADIC dictionary: {err}");
                        }
                    }
                });
            } else {
                eprintln!("Warning: bundled Vibrato IPADIC dictionary (resources/nlp/system.dic.zst) not found");
            }

            app.manage(AppState {
                user_db,
                dict_db,
                tokenizer,
                books_dir,
                temp_dir,
                active_dict_downloads: Arc::new(Mutex::new(HashSet::new())),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_books,
            import_book,
            read_book_binary,
            update_book_settings,
            update_reading_progress,
            get_app_preferences,
            update_app_preferences,
            delete_book,
            list_notes,
            create_note,
            update_note,
            delete_note,
            list_vocab,
            upsert_vocab,
            delete_vocab,
            list_reading_overrides,
            upsert_reading_override,
            delete_reading_override,
            list_bookmarks,
            create_bookmark,
            update_bookmark,
            delete_bookmark,
            tokenize_text,
            lookup_dictionary,
            list_managed_dictionaries,
            check_dictionary_updates,
            download_managed_dictionary,
            remove_managed_dictionary,
            get_nlp_status,
            export_text_file,
            export_binary_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RinneRead");
}

#[cfg(test)]
mod tests {
    use super::decode_export_binary;

    #[test]
    fn decode_export_binary_accepts_supported_image_extensions() {
        let (ext, bytes) = decode_export_binary(" PNG ", "iVBORw0K").expect("valid png");
        assert_eq!(ext, "png");
        assert_eq!(bytes, b"\x89PNG\r\n");

        let (jpg_ext, _) = decode_export_binary("jpeg", "AAAA").expect("valid jpeg");
        assert_eq!(jpg_ext, "jpeg");
    }

    #[test]
    fn decode_export_binary_rejects_unsupported_extensions_and_bad_base64() {
        assert!(decode_export_binary("exe", "AAAA").is_err());
        assert!(decode_export_binary("png", "not-valid-base64!!!").is_err());
    }
}
