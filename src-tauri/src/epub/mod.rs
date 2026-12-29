use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use quick_xml::events::Event;
use quick_xml::Reader;
use sha2::{Digest, Sha256};
use zip::ZipArchive;

use crate::models::Book;

/// Maximum permitted raw EPUB file size (200 MiB).
const MAX_EPUB_FILE_BYTES: u64 = 200 * 1024 * 1024;
/// Maximum permitted uncompressed XML entry size (`container.xml` / `.opf`, 4 MiB).
const MAX_XML_ENTRY_BYTES: u64 = 4 * 1024 * 1024;
/// Maximum permitted uncompressed cover image size (15 MiB).
const MAX_COVER_ENTRY_BYTES: u64 = 15 * 1024 * 1024;

pub struct ParsedEpubMeta {
    pub title: String,
    pub author: String,
    pub original_dir: String,
    pub cover_data_url: Option<String>,
}

fn validate_book_hash(book_hash: &str) -> Result<(), String> {
    if book_hash.is_empty() || !book_hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Invalid book hash".to_string());
    }
    Ok(())
}

fn read_zip_entry_limited<R: Read>(mut reader: R, max_bytes: u64) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    let mut limited = (&mut reader).take(max_bytes + 1);
    limited
        .read_to_end(&mut buf)
        .map_err(|e| format!("Failed reading archive entry: {e}"))?;
    if buf.len() as u64 > max_bytes {
        return Err(format!(
            "Archive entry exceeds safety limit of {max_bytes} bytes"
        ));
    }
    Ok(buf)
}

fn sanitize_cover_mime(raw: &str) -> Option<&'static str> {
    let base = raw.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    match base.as_str() {
        "image/jpeg" | "image/jpg" => Some("image/jpeg"),
        "image/png" => Some("image/png"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        "image/avif" => Some("image/avif"),
        "image/bmp" => Some("image/bmp"),
        "image/svg+xml" => Some("image/svg+xml"),
        _ => None,
    }
}

/// Validates cover image bytes against their declared MIME type and rejects
/// SVG wrappers that link external `<image>` files (which browsers block inside `<img>`).
fn is_valid_cover_payload(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/jpeg" => bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF,
        "image/png" => bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n",
        "image/gif" => bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a"),
        "image/webp" => bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP",
        "image/bmp" => bytes.len() >= 2 && &bytes[..2] == b"BM",
        "image/avif" => bytes.len() >= 12 && &bytes[4..8] == b"ftyp",
        "image/svg+xml" => {
            let Ok(text) = std::str::from_utf8(bytes) else {
                return false;
            };
            let mut reader = Reader::from_str(text);
            let mut buf = Vec::new();
            let mut has_svg_root = false;
            loop {
                match reader.read_event_into(&mut buf) {
                    Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                        let name = String::from_utf8_lossy(e.name().as_ref()).to_ascii_lowercase();
                        if name == "svg" || name.ends_with(":svg") {
                            has_svg_root = true;
                        } else if name == "image" || name.ends_with(":image") {
                            for attr in e.attributes().flatten() {
                                let key = String::from_utf8_lossy(attr.key.as_ref()).to_ascii_lowercase();
                                if key == "href" || key == "xlink:href" {
                                    if let Ok(val) = attr.unescape_value() {
                                        let trimmed = val.trim();
                                        if !trimmed.is_empty()
                                            && !trimmed.to_ascii_lowercase().starts_with("data:")
                                        {
                                            return false;
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Ok(Event::Eof) => break,
                    Err(_) => return false,
                    _ => {}
                }
                buf.clear();
            }
            has_svg_root
        }
        _ => false,
    }
}

pub fn import_epub_file(src_path: &Path, books_dir: &Path) -> Result<Book, String> {
    let meta = fs::metadata(src_path)
        .map_err(|e| format!("Failed inspecting EPUB file: {e}"))?;
    if !meta.is_file() {
        return Err("Selected path is not a regular file".to_string());
    }
    if meta.len() == 0 {
        return Err("Selected EPUB file is empty".to_string());
    }
    if meta.len() > MAX_EPUB_FILE_BYTES {
        return Err(format!(
            "EPUB file exceeds maximum supported size ({} MiB)",
            MAX_EPUB_FILE_BYTES / (1024 * 1024)
        ));
    }

    let bytes = fs::read(src_path).map_err(|e| format!("Failed to read EPUB file: {e}"))?;
    import_epub_bytes(
        &bytes,
        src_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled"),
        books_dir,
    )
}

pub fn import_epub_bytes(
    bytes: &[u8],
    fallback_title: &str,
    books_dir: &Path,
) -> Result<Book, String> {
    if bytes.is_empty() {
        return Err("EPUB data is empty".to_string());
    }
    if bytes.len() as u64 > MAX_EPUB_FILE_BYTES {
        return Err(format!(
            "EPUB exceeds maximum supported size ({} MiB)",
            MAX_EPUB_FILE_BYTES / (1024 * 1024)
        ));
    }

    // Validate EPUB archive & OPF metadata BEFORE writing any file to books_dir
    let meta = parse_epub_metadata_from_bytes(bytes, fallback_title)?;

    fs::create_dir_all(books_dir).map_err(|e| format!("Failed creating books dir: {e}"))?;

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let book_hash = hex::encode(hasher.finalize());

    let dest_path = books_dir.join(format!("{book_hash}.epub"));
    if !dest_path.exists() {
        fs::write(&dest_path, bytes).map_err(|e| format!("Failed saving EPUB copy: {e}"))?;
    }

    let now = Utc::now().timestamp_millis();

    Ok(Book {
        book_hash,
        title: meta.title,
        author: meta.author,
        cover_data_url: meta.cover_data_url,
        file_path: dest_path.to_string_lossy().to_string(),
        original_dir: meta.original_dir,
        force_ltr: false,
        writing_mode: None,
        furigana_mode: "show".to_string(),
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
        added_at: now,
        updated_at: now,
    })
}

fn parse_epub_metadata_from_bytes(
    bytes: &[u8],
    fallback_title: &str,
) -> Result<ParsedEpubMeta, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("Invalid EPUB zip: {e}"))?;

    // 1. Validate & locate OPF path via META-INF/container.xml
    let opf_path = {
        let entry = archive
            .by_name("META-INF/container.xml")
            .map_err(|_| "Invalid EPUB: missing META-INF/container.xml".to_string())?;
        let container_bytes = read_zip_entry_limited(entry, MAX_XML_ENTRY_BYTES)?;
        let container_xml = String::from_utf8_lossy(&container_bytes);
        extract_opf_path(&container_xml)
            .ok_or_else(|| "Invalid EPUB: missing rootfile path in container.xml".to_string())?
    };

    let opf_dir = Path::new(&opf_path)
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();

    let opf_xml = {
        let entry = archive
            .by_name(&opf_path)
            .map_err(|_| format!("Invalid EPUB: missing package document '{opf_path}'"))?;
        let opf_bytes = read_zip_entry_limited(entry, MAX_XML_ENTRY_BYTES)?;
        String::from_utf8_lossy(&opf_bytes).into_owned()
    };

    let mut title = String::new();
    let mut author = String::new();
    let mut original_dir = "ltr".to_string();
    let mut cover_id: Option<String> = None;
    let mut cover_href: Option<String> = None;
    let mut manifest_items: Vec<(String, String, String)> = Vec::new(); // (id, href, media_type)

    let mut reader = Reader::from_str(&opf_xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut current_tag = String::new();

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                current_tag = name.clone();
                if name.ends_with("spine") {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"page-progression-direction" {
                            if let Ok(v) = attr.unescape_value() {
                                original_dir = v.to_string();
                            }
                        }
                    }
                }
            }
            Ok(Event::Empty(ref e)) => {
                let name = String::from_utf8_lossy(e.name().as_ref()).to_string();
                if name.ends_with("meta") {
                    let mut m_name = String::new();
                    let mut m_content = String::new();
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"name" => m_name = attr.unescape_value().unwrap_or_default().to_string(),
                            b"content" => {
                                m_content = attr.unescape_value().unwrap_or_default().to_string()
                            }
                            _ => {}
                        }
                    }
                    if m_name == "cover" && !m_content.is_empty() {
                        cover_id = Some(m_content);
                    }
                } else if name.ends_with("item") {
                    let mut id = String::new();
                    let mut href = String::new();
                    let mut media_type = String::new();
                    let mut props = String::new();
                    for attr in e.attributes().flatten() {
                        match attr.key.as_ref() {
                            b"id" => id = attr.unescape_value().unwrap_or_default().to_string(),
                            b"href" => href = attr.unescape_value().unwrap_or_default().to_string(),
                            b"media-type" => {
                                media_type = attr.unescape_value().unwrap_or_default().to_string()
                            }
                            b"properties" => {
                                props = attr.unescape_value().unwrap_or_default().to_string()
                            }
                            _ => {}
                        }
                    }
                    if props.contains("cover-image") {
                        cover_href = Some(href.clone());
                    }
                    manifest_items.push((id, href, media_type));
                }
            }
            Ok(Event::Text(e)) => {
                let txt = e
                    .unescape()
                    .unwrap_or_default()
                    .replace(['\u{FFFC}', '\u{FEFF}'], "")
                    .trim()
                    .to_string();
                if !txt.is_empty() {
                    if current_tag.ends_with("title") && title.is_empty() {
                        title = txt;
                    } else if current_tag.ends_with("creator") && author.is_empty() {
                        author = txt;
                    }
                }
            }
            Ok(Event::End(_)) => {
                current_tag.clear();
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    if cover_href.is_none() {
        if let Some(cid) = cover_id {
            if let Some((_, href, _)) = manifest_items.iter().find(|(id, _, _)| id == &cid) {
                cover_href = Some(href.clone());
            }
        }
    }

    let mut cover_data_url = None;
    if let Some(href) = cover_href {
        let full_cover_path = if opf_dir.is_empty() {
            href.clone()
        } else {
            format!("{opf_dir}/{href}")
        };
        if let Ok(entry) = archive.by_name(&full_cover_path) {
            if let Ok(img_bytes) = read_zip_entry_limited(entry, MAX_COVER_ENTRY_BYTES) {
                if !img_bytes.is_empty() {
                    let raw_mime = manifest_items
                        .iter()
                        .find(|(_, h, _)| h == &href)
                        .map(|(_, _, m)| m.as_str())
                        .unwrap_or("image/jpeg");
                    if let Some(safe_mime) = sanitize_cover_mime(raw_mime) {
                        if is_valid_cover_payload(safe_mime, &img_bytes) {
                            cover_data_url = Some(format!(
                                "data:{safe_mime};base64,{}",
                                BASE64.encode(&img_bytes)
                            ));
                        }
                    }
                }
            }
        }
    }

    if title.is_empty() {
        title = fallback_title.to_string();
    }

    Ok(ParsedEpubMeta {
        title,
        author,
        original_dir,
        cover_data_url,
    })
}

fn extract_opf_path(container_xml: &str) -> Option<String> {
    let mut reader = Reader::from_str(container_xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Empty(ref e)) | Ok(Event::Start(ref e)) => {
                if e.name().as_ref().ends_with(b"rootfile") {
                    for attr in e.attributes().flatten() {
                        if attr.key.as_ref() == b"full-path" {
                            if let Ok(v) = attr.unescape_value() {
                                let trimmed = v.trim();
                                if !trimmed.is_empty() {
                                    return Some(trimmed.to_string());
                                }
                            }
                        }
                    }
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    None
}

pub fn read_managed_epub_bytes(book_hash: &str, books_dir: &Path) -> Result<Vec<u8>, String> {
    validate_book_hash(book_hash)?;
    let path: PathBuf = books_dir.join(format!("{book_hash}.epub"));
    fs::read(&path).map_err(|e| format!("Failed reading EPUB at {}: {e}", path.display()))
}

pub fn delete_managed_epub_file(book_hash: &str, books_dir: &Path) -> Result<(), String> {
    validate_book_hash(book_hash)?;
    let path = books_dir.join(format!("{book_hash}.epub"));
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Failed removing EPUB file at {}: {e}", path.display())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    fn build_test_vertical_jp_epub_bytes() -> Vec<u8> {
        let mut cursor = std::io::Cursor::new(Vec::<u8>::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            let deflated =
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

            zip.start_file("mimetype", stored).unwrap();
            zip.write_all(b"application/epub+zip").unwrap();

            zip.start_file("META-INF/container.xml", deflated).unwrap();
            zip.write_all(
                br#"<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"#,
            )
            .unwrap();

            zip.start_file("OEBPS/cover.svg", deflated).unwrap();
            zip.write_all(br##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#F5EDE0"/></svg>"##)
                .unwrap();

            zip.start_file("OEBPS/ch1.xhtml", deflated).unwrap();
            zip.write_all(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ja">
<head><title>第一章</title></head>
<body><p>静かな午後だった。</p></body>
</html>"#
                    .as_bytes(),
            )
            .unwrap();

            zip.start_file("OEBPS/content.opf", deflated).unwrap();
            zip.write_all(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/opf" version="3.0" unique-identifier="uid" xml:lang="ja">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:test-jp-epub-001</dc:identifier>
    <dc:title>春の古書店</dc:title>
    <dc:creator>テスト著者</dc:creator>
    <dc:language>ja</dc:language>
  </metadata>
  <manifest>
    <item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine page-progression-direction="rtl">
    <itemref idref="ch1"/>
  </spine>
</package>"#
                    .as_bytes(),
            )
            .unwrap();

            zip.finish().unwrap();
        }
        cursor.into_inner()
    }

    #[test]
    fn imports_and_parses_vertical_jp_epub() {
        let dir = tempdir().unwrap();
        let bytes = build_test_vertical_jp_epub_bytes();
        let book = import_epub_bytes(&bytes, "Fallback Title", dir.path()).unwrap();
        assert_eq!(book.title, "春の古書店");
        assert_eq!(book.author, "テスト著者");
        assert_eq!(book.original_dir, "rtl");
        assert!(!book.force_ltr);
        assert!(book.cover_data_url.is_some());
        assert!(Path::new(&book.file_path).exists());

        let read_back = read_managed_epub_bytes(&book.book_hash, dir.path()).unwrap();
        assert_eq!(read_back, bytes);
    }

    #[test]
    fn rejects_non_epub_zip_without_leaving_orphan_files() {
        let dir = tempdir().unwrap();
        let mut cursor = std::io::Cursor::new(Vec::<u8>::new());
        {
            let mut zip = ZipWriter::new(&mut cursor);
            let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
            zip.start_file("hello.txt", opts).unwrap();
            zip.write_all(b"not an epub").unwrap();
            zip.finish().unwrap();
        }

        assert!(import_epub_bytes(&cursor.into_inner(), "Bad", dir.path()).is_err());
        let files: Vec<_> = fs::read_dir(dir.path()).unwrap().flatten().collect();
        assert!(files.is_empty(), "non-EPUB import must not leave orphan files");
    }

    #[test]
    fn cover_mime_allowlist_rejects_non_image_types() {
        assert_eq!(sanitize_cover_mime("image/jpeg"), Some("image/jpeg"));
        assert_eq!(sanitize_cover_mime("IMAGE/PNG; charset=utf-8"), Some("image/png"));
        assert_eq!(sanitize_cover_mime("image/svg+xml"), Some("image/svg+xml"));
        assert_eq!(sanitize_cover_mime("text/html"), None);
        assert_eq!(sanitize_cover_mime("application/javascript"), None);
    }

    #[test]
    fn cover_payload_validation_rejects_corrupt_raster_and_external_svg_refs() {
        assert!(is_valid_cover_payload("image/jpeg", &[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(!is_valid_cover_payload("image/jpeg", b"<html>not an image</html>"));
        assert!(is_valid_cover_payload("image/png", b"\x89PNG\r\n\x1a\nrest"));
        assert!(!is_valid_cover_payload("image/png", b"corrupt"));

        let inline_svg = br##"<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" fill="#fff"/></svg>"##;
        assert!(is_valid_cover_payload("image/svg+xml", inline_svg));

        let external_ref_svg = br##"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image width="600" height="900" xlink:href="images/cover.jpg"/></svg>"##;
        assert!(!is_valid_cover_payload("image/svg+xml", external_ref_svg));

        let embedded_data_svg = br##"<svg xmlns="http://www.w3.org/2000/svg"><image width="10" height="10" href="data:image/png;base64,iVBORw0KGgo="/></svg>"##;
        assert!(is_valid_cover_payload("image/svg+xml", embedded_data_svg));
    }

    #[test]
    fn managed_epub_read_and_delete_reject_traversal() {
        let dir = tempdir().unwrap();
        let bytes = build_test_vertical_jp_epub_bytes();
        let book = import_epub_bytes(&bytes, "Fallback Title", dir.path()).unwrap();
        assert!(Path::new(&book.file_path).exists());

        delete_managed_epub_file(&book.book_hash, dir.path()).unwrap();
        assert!(!Path::new(&book.file_path).exists());

        // Idempotent when already removed
        delete_managed_epub_file(&book.book_hash, dir.path()).unwrap();

        // Rejects path traversal / non-hex input on both read and delete
        assert!(read_managed_epub_bytes("../secret", dir.path()).is_err());
        assert!(delete_managed_epub_file("../secret", dir.path()).is_err());
        assert!(delete_managed_epub_file("", dir.path()).is_err());
    }
}
