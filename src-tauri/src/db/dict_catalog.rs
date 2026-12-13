use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::time::{Duration, Instant};

/// Maximum permitted download size for a curated dictionary archive (150 MiB).
const MAX_ARCHIVE_BYTES: u64 = 150 * 1024 * 1024;
const MAX_REDIRECT_HOPS: usize = 10;
const USER_AGENT: &str = concat!("RinneRead/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Clone, Copy)]
pub struct ManagedDictionarySpec {
    pub pack_id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub repo: &'static str,
    pub asset_name: &'static str,
    pub priority: i64,
}

pub const JMDICT_EN_PACK_ID: &str = "jmdict_en";

pub const MANAGED_DICTIONARIES: &[ManagedDictionarySpec] = &[ManagedDictionarySpec {
    pack_id: JMDICT_EN_PACK_ID,
    name: "JMdict (English)",
    description: "Standard Japanese–English definitions from EDRDG (CC BY-SA 4.0; includes ~10,000 common proper names).",
    repo: "yomidevs/jmdict-yomitan",
    asset_name: "JMdict_english.zip",
    priority: 1,
}];

pub fn find_managed_spec(pack_id: &str) -> Option<&'static ManagedDictionarySpec> {
    MANAGED_DICTIONARIES
        .iter()
        .find(|spec| spec.pack_id == pack_id)
}

/// Extracts and validates a GitHub release tag from a redirect URL such as
/// `https://github.com/yomidevs/jmdict-yomitan/releases/tag/2026-04-01`.
pub fn parse_release_tag_from_location(location: &str) -> Option<String> {
    let without_fragment = location.split('#').next().unwrap_or(location);
    let without_query = without_fragment
        .split('?')
        .next()
        .unwrap_or(without_fragment);
    let trimmed = without_query.trim_end_matches('/');
    let (_, tag) = trimmed.rsplit_once("/releases/tag/")?;
    let clean = tag.trim();
    if clean.is_empty()
        || clean.len() > 128
        || clean.starts_with('.')
        || clean.contains("..")
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return None;
    }
    Some(clean.to_string())
}

/// Validates that a download/redirect URL uses HTTPS and targets a trusted GitHub host.
pub fn is_trusted_github_https_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = authority
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    host == "github.com"
        || host.ends_with(".github.com")
        || host.ends_with(".githubusercontent.com")
}

fn resolve_redirect_url(current_url: &str, location: &str) -> Result<String, String> {
    if location.starts_with("https://") {
        if !is_trusted_github_https_url(location) {
            return Err(format!("Refused redirect to untrusted host: {location}"));
        }
        return Ok(location.to_string());
    }
    if location.starts_with('/') {
        let rest = current_url
            .strip_prefix("https://")
            .ok_or_else(|| "Current URL is not HTTPS".to_string())?;
        let authority = rest
            .split('/')
            .next()
            .filter(|a| !a.is_empty())
            .ok_or_else(|| "Missing host in current URL".to_string())?;
        let resolved = format!("https://{authority}{location}");
        if !is_trusted_github_https_url(&resolved) {
            return Err(format!("Refused relative redirect to untrusted host: {resolved}"));
        }
        return Ok(resolved);
    }
    Err(format!("Refused non-HTTPS redirect location: {location}"))
}

/// Resolves the latest GitHub release tag without using the rate-limited GitHub REST API.
pub fn fetch_latest_release_tag(spec: &ManagedDictionarySpec) -> Result<String, String> {
    let mut url = format!("https://github.com/{}/releases/latest", spec.repo);

    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(20))
        .user_agent(USER_AGENT)
        .build();

    for _ in 0..=MAX_REDIRECT_HOPS {
        if !is_trusted_github_https_url(&url) {
            return Err(format!("Refused untrusted release URL: {url}"));
        }

        let resp = agent
            .head(&url)
            .call()
            .map_err(|e| format!("Failed checking latest release for {}: {e}", spec.name))?;

        if let Some(location) = resp.header("location") {
            if let Some(tag) = parse_release_tag_from_location(location) {
                return Ok(tag);
            }
            url = resolve_redirect_url(&url, location)?;
            continue;
        }

        if let Some(tag) = parse_release_tag_from_location(resp.get_url()) {
            return Ok(tag);
        }
        break;
    }

    Err(format!(
        "Could not resolve latest GitHub release tag for {} (final url: {url})",
        spec.name
    ))
}

/// Streams a release `.zip` archive from GitHub Releases to `dest_path`, verifying HTTPS and
/// trusted GitHub hosts on every redirect hop.
pub fn download_release_asset<F>(
    spec: &ManagedDictionarySpec,
    release_tag: &str,
    dest_path: &Path,
    mut on_progress: F,
) -> Result<u64, String>
where
    F: FnMut(u64, Option<u64>),
{
    if release_tag.is_empty()
        || release_tag.contains("..")
        || !release_tag
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err(format!("Invalid release tag: {release_tag}"));
    }

    let mut url = format!(
        "https://github.com/{}/releases/download/{}/{}",
        spec.repo, release_tag, spec.asset_name
    );

    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .user_agent(USER_AGENT)
        .build();

    let mut final_resp = None;
    for _ in 0..=MAX_REDIRECT_HOPS {
        if !is_trusted_github_https_url(&url) {
            return Err(format!("Refused untrusted download URL: {url}"));
        }
        let resp = agent
            .get(&url)
            .call()
            .map_err(|e| format!("Failed downloading {}: {e}", spec.name))?;
        let status = resp.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let location = resp
                .header("location")
                .ok_or_else(|| format!("Redirect ({status}) missing Location header"))?;
            url = resolve_redirect_url(&url, location)?;
            continue;
        }
        final_resp = Some(resp);
        break;
    }

    let resp = final_resp.ok_or_else(|| {
        format!(
            "Too many redirects while downloading {} (max {MAX_REDIRECT_HOPS})",
            spec.name
        )
    })?;

    let total_bytes = resp
        .header("content-length")
        .and_then(|v| v.parse::<u64>().ok());

    if let Some(total) = total_bytes {
        if total > MAX_ARCHIVE_BYTES {
            return Err(format!(
                "Refusing to download {}: archive size ({total} bytes) exceeds safety limit",
                spec.name
            ));
        }
    }

    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating temporary download directory: {e}"))?;
    }

    let mut file = File::create(dest_path)
        .map_err(|e| format!("Failed creating temporary file for {}: {e}", spec.name))?;
    let mut reader = resp.into_reader();
    let mut buf = [0u8; 64 * 1024];
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();

    on_progress(0, total_bytes);

    let result: Result<u64, String> = (|| {
        loop {
            let n = reader
                .read(&mut buf)
                .map_err(|e| format!("Download interrupted for {}: {e}", spec.name))?;
            if n == 0 {
                break;
            }
            downloaded += n as u64;
            if downloaded > MAX_ARCHIVE_BYTES {
                return Err(format!(
                    "Aborted download of {}: exceeded maximum allowed archive size",
                    spec.name
                ));
            }
            file.write_all(&buf[..n])
                .map_err(|e| format!("Failed writing temporary dictionary file: {e}"))?;

            if last_emit.elapsed() >= Duration::from_millis(120) {
                on_progress(downloaded, total_bytes);
                last_emit = Instant::now();
            }
        }
        file.flush()
            .map_err(|e| format!("Failed flushing temporary dictionary file: {e}"))?;
        on_progress(downloaded, total_bytes.or(Some(downloaded)));
        Ok(downloaded)
    })();

    if result.is_err() {
        let _ = fs::remove_file(dest_path);
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_validates_github_release_tags_from_redirect_locations() {
        assert_eq!(
            parse_release_tag_from_location(
                "https://github.com/yomidevs/jmdict-yomitan/releases/tag/2026-04-01"
            ),
            Some("2026-04-01".to_string())
        );
        assert_eq!(
            parse_release_tag_from_location(
                "/yomidevs/jmdict-yomitan/releases/tag/v2026.04.01/?foo=bar#top"
            ),
            Some("v2026.04.01".to_string())
        );
        assert_eq!(
            parse_release_tag_from_location("https://github.com/yomidevs/jmdict-yomitan/releases"),
            None
        );
        assert_eq!(
            parse_release_tag_from_location(
                "https://github.com/yomidevs/jmdict-yomitan/releases/tag/..%2fbad"
            ),
            None
        );
        assert_eq!(
            parse_release_tag_from_location(
                "https://github.com/yomidevs/jmdict-yomitan/releases/tag/bad tag"
            ),
            None
        );
    }

    #[test]
    fn enforces_https_and_trusted_github_hosts() {
        assert!(is_trusted_github_https_url(
            "https://github.com/yomidevs/jmdict-yomitan/releases/latest"
        ));
        assert!(is_trusted_github_https_url(
            "https://objects.githubusercontent.com/github-production-release-asset/foo.zip"
        ));
        assert!(is_trusted_github_https_url(
            "https://release-assets.githubusercontent.com/foo.zip"
        ));
        assert!(!is_trusted_github_https_url(
            "http://github.com/yomidevs/jmdict-yomitan/releases/latest"
        ));
        assert!(!is_trusted_github_https_url(
            "https://evil-github.com/payload.zip"
        ));
        assert!(!is_trusted_github_https_url(
            "https://github.com@evil.example/payload.zip"
        ));
    }

    #[test]
    fn catalog_contains_only_curated_jmdict_english_slot() {
        assert_eq!(MANAGED_DICTIONARIES.len(), 1);
        let spec = find_managed_spec(JMDICT_EN_PACK_ID).expect("jmdict_en spec must exist");
        assert_eq!(spec.repo, "yomidevs/jmdict-yomitan");
        assert_eq!(spec.asset_name, "JMdict_english.zip");
        assert!(find_managed_spec("jmnedict").is_none());
    }
}
