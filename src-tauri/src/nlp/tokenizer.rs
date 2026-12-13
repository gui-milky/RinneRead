use std::collections::HashMap;
use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::Mutex;

use vibrato::{Dictionary, Tokenizer};

use crate::db::DictDb;
use crate::models::{JpToken, ReadingOverride};
use crate::nlp::deinflector::{deinflect, has_kanji, is_japanese_char, katakana_to_hiragana};

pub struct TokenizerEngine {
    vibrato: Mutex<Option<Tokenizer>>,
}

impl TokenizerEngine {
    pub fn new_empty() -> Self {
        Self {
            vibrato: Mutex::new(None),
        }
    }

    pub fn from_bundled_path(dict_path: &Path) -> Result<Self, String> {
        let engine = Self::new_empty();
        engine.load_vibrato_dict(dict_path)?;
        Ok(engine)
    }

    pub fn load_vibrato_dict(&self, path: &Path) -> Result<(), String> {
        let file = File::open(path).map_err(|e| format!("Failed to open Vibrato dict: {e}"))?;
        let dict = if path.extension().and_then(|s| s.to_str()) == Some("zst") {
            let decoder =
                zstd::Decoder::new(BufReader::new(file)).map_err(|e| format!("zstd error: {e}"))?;
            Dictionary::read(decoder).map_err(|e| format!("Vibrato read error: {e}"))?
        } else {
            Dictionary::read(BufReader::new(file))
                .map_err(|e| format!("Vibrato read error: {e}"))?
        };
        let tokenizer = Tokenizer::new(dict);
        *self.vibrato.lock().map_err(|e| e.to_string())? = Some(tokenizer);
        Ok(())
    }

    pub fn is_vibrato_loaded(&self) -> bool {
        self.vibrato
            .lock()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }

    /// Tokenize Japanese text returning exact UTF-16 code-unit offsets (matching JS DOM offsets).
    /// Uses Vibrato IPADIC when available, otherwise falls back cleanly to dictionary + deinflector
    /// longest-match tokenization so Global Vocab & Auto-Furigana work out of the box.
    pub fn tokenize(
        &self,
        text: &str,
        overrides: &[ReadingOverride],
        dict_db: &DictDb,
    ) -> Vec<JpToken> {
        let override_map: HashMap<&str, &str> = overrides
            .iter()
            .map(|o| (o.surface.as_str(), o.custom_reading.as_str()))
            .collect();

        if let Ok(guard) = self.vibrato.lock() {
            if let Some(ref tokenizer) = *guard {
                return tokenize_with_vibrato(tokenizer, text, &override_map);
            }
        }

        tokenize_fallback(text, &override_map, dict_db)
    }
}

fn byte_to_utf16_table(text: &str) -> Vec<(usize, usize)> {
    let mut table = Vec::with_capacity(text.chars().count() + 1);
    let mut utf16 = 0usize;
    for (byte_idx, ch) in text.char_indices() {
        table.push((byte_idx, utf16));
        utf16 += ch.len_utf16();
    }
    table.push((text.len(), utf16));
    table
}

fn lookup_utf16(table: &[(usize, usize)], byte_idx: usize) -> usize {
    match table.binary_search_by_key(&byte_idx, |&(b, _)| b) {
        Ok(i) => table[i].1,
        Err(i) => table.get(i).map(|x| x.1).unwrap_or(0),
    }
}

fn tokenize_with_vibrato(
    tokenizer: &Tokenizer,
    text: &str,
    overrides: &HashMap<&str, &str>,
) -> Vec<JpToken> {
    let mut worker = tokenizer.new_worker();
    worker.reset_sentence(text);
    worker.tokenize();

    let utf16_map = byte_to_utf16_table(text);
    let mut tokens = Vec::with_capacity(worker.num_tokens());

    for i in 0..worker.num_tokens() {
        let tok = worker.token(i);
        let surface = tok.surface();
        let start = lookup_utf16(&utf16_map, tok.range_byte().start);
        let end = lookup_utf16(&utf16_map, tok.range_byte().end);

        // IPADIC CSV feature order:
        // 0:POS, 1:sub1, 2:sub2, 3:sub3, 4:conj_type, 5:conj_form, 6:base_form(lemma), 7:reading, 8:pronunciation
        let feats: Vec<&str> = tok.feature().split(',').collect();
        let pos = feats.first().copied().unwrap_or("").to_string();
        let raw_lemma = feats.get(6).copied().unwrap_or(surface);
        let lemma = if raw_lemma == "*" || raw_lemma.is_empty() {
            surface.to_string()
        } else {
            raw_lemma.to_string()
        };

        let reading = if let Some(custom) = overrides.get(surface) {
            (*custom).to_string()
        } else {
            let raw_read = feats.get(7).copied().unwrap_or("");
            if raw_read == "*" || raw_read.is_empty() {
                katakana_to_hiragana(surface)
            } else {
                katakana_to_hiragana(raw_read)
            }
        };

        tokens.push(JpToken {
            start,
            end,
            surface: surface.to_string(),
            lemma,
            reading,
            pos,
            has_kanji: has_kanji(surface),
        });
    }

    merge_override_tokens(tokens, overrides)
}

fn merge_override_tokens(tokens: Vec<JpToken>, overrides: &HashMap<&str, &str>) -> Vec<JpToken> {
    if overrides.is_empty() || tokens.is_empty() {
        return tokens;
    }

    let mut out = Vec::with_capacity(tokens.len());
    let mut i = 0;
    while i < tokens.len() {
        let max_span = (tokens.len() - i).min(6);
        let mut merged: Option<(usize, JpToken)> = None;

        for span_len in (1..=max_span).rev() {
            let mut contiguous = true;
            for k in i..(i + span_len - 1) {
                if tokens[k].end != tokens[k + 1].start {
                    contiguous = false;
                    break;
                }
            }
            if !contiguous {
                continue;
            }

            let joined: String = tokens[i..i + span_len]
                .iter()
                .map(|t| t.surface.as_str())
                .collect();
            if let Some(&custom_read) = overrides.get(joined.as_str()) {
                let first = &tokens[i];
                let last = &tokens[i + span_len - 1];
                let lemma = if span_len == 1 {
                    first.lemma.clone()
                } else {
                    joined.clone()
                };
                let hk = has_kanji(&joined);
                merged = Some((
                    span_len,
                    JpToken {
                        start: first.start,
                        end: last.end,
                        surface: joined,
                        lemma,
                        reading: custom_read.to_string(),
                        pos: first.pos.clone(),
                        has_kanji: hk,
                    },
                ));
                break;
            }
        }

        if let Some((span_len, tok)) = merged {
            out.push(tok);
            i += span_len;
        } else {
            out.push(tokens[i].clone());
            i += 1;
        }
    }

    out
}

fn tokenize_fallback(
    text: &str,
    overrides: &HashMap<&str, &str>,
    dict_db: &DictDb,
) -> Vec<JpToken> {
    let known = dict_db.load_known_terms_map();
    let chars: Vec<(usize, char)> = {
        let mut out = Vec::new();
        let mut u16_pos = 0usize;
        for ch in text.chars() {
            out.push((u16_pos, ch));
            u16_pos += ch.len_utf16();
        }
        out
    };

    let mut tokens = Vec::new();
    let mut i = 0;

    while i < chars.len() {
        let (start_u16, ch) = chars[i];
        if !is_japanese_char(ch) {
            i += 1;
            continue;
        }

        // First check per-book overrides (longest match up to 10 chars)
        let max_len = (chars.len() - i).min(12);
        let mut matched: Option<(usize, String, String, String)> = None;

        for len in (1..=max_len).rev() {
            let slice: String = chars[i..i + len].iter().map(|(_, c)| *c).collect();
            if let Some(custom_read) = overrides.get(slice.as_str()) {
                let lemma = if known.contains_key(&slice) {
                    slice.clone()
                } else if len >= 2 {
                    deinflect(&slice)
                        .into_iter()
                        .skip(1)
                        .find(|cand| known.contains_key(&cand.term))
                        .map(|cand| cand.term)
                        .unwrap_or_else(|| slice.clone())
                } else {
                    slice.clone()
                };
                matched = Some((len, slice, lemma, (*custom_read).to_string()));
                break;
            }
        }

        // Next check dictionary exact & deinflected matches (longest match first)
        if matched.is_none() {
            for len in (1..=max_len).rev() {
                let slice: String = chars[i..i + len].iter().map(|(_, c)| *c).collect();
                if let Some(read) = known.get(&slice) {
                    matched = Some((len, slice.clone(), slice, read.clone()));
                    break;
                }
                if len >= 2 {
                    for cand in deinflect(&slice).into_iter().skip(1) {
                        if let Some(read) = known.get(&cand.term) {
                            matched = Some((len, slice.clone(), cand.term, read.clone()));
                            break;
                        }
                    }
                    if matched.is_some() {
                        break;
                    }
                }
            }
        }

        if let Some((len, surface, lemma, reading)) = matched {
            let end_u16 = chars[i + len - 1].0 + chars[i + len - 1].1.len_utf16();
            let hk = has_kanji(&surface);
            tokens.push(JpToken {
                start: start_u16,
                end: end_u16,
                surface,
                lemma,
                reading,
                pos: "dict".to_string(),
                has_kanji: hk,
            });
            i += len;
        } else {
            i += 1;
        }
    }

    tokens
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn fallback_tokenizer_matches_conjugated_words_with_utf16_offsets() {
        let dir = tempdir().unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            "jmdict_en",
            "JMdict (English)",
            &[
                ("桜", "さくら", "n", 880, "n", &["cherry blossom"]),
                ("珈琲", "コーヒー", "n", 860, "n", &["coffee"]),
                ("飲む", "のむ", "v5", 920, "v5m vt", &["to drink"]),
            ],
        );
        let engine = TokenizerEngine::new_empty();

        let text = "桜を見ながら珈琲を飲んでしまった。";
        let tokens = engine.tokenize(text, &[], &dict_db);

        assert!(tokens.iter().any(|t| t.surface == "桜" && t.reading == "さくら"));
        assert!(tokens.iter().any(|t| t.surface == "珈琲" && t.reading == "こーひー"));
        assert!(
            tokens
                .iter()
                .any(|t| t.surface == "飲んでしまった" && t.lemma == "飲む"),
            "expected conjugated 飲む in {:?}",
            tokens
        );
    }

    #[test]
    fn reading_overrides_take_precedence() {
        let dir = tempdir().unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        dict_db.seed_test_terms(
            "jmdict_en",
            "JMdict (English)",
            &[
                ("飲む", "のむ", "v5", 920, "v5m vt", &["to drink"]),
                ("窓", "まど", "n", 880, "n", &["window"]),
            ],
        );
        let engine = TokenizerEngine::new_empty();

        let overrides = vec![ReadingOverride {
            book_hash: "b1".into(),
            surface: "小鳥遊".into(),
            custom_reading: "たかなし".into(),
            updated_at: 0,
        }];
        let tokens = engine.tokenize("小鳥遊は窓を開けた。", &overrides, &dict_db);
        assert!(tokens
            .iter()
            .any(|t| t.surface == "小鳥遊" && t.reading == "たかなし"));

        // Override on a known/conjugated word preserves dictionary lemma
        let word_overrides = vec![ReadingOverride {
            book_hash: "b1".into(),
            surface: "飲んで".into(),
            custom_reading: "のんで".into(),
            updated_at: 0,
        }];
        let word_tokens = engine.tokenize("珈琲を飲んで。", &word_overrides, &dict_db);
        assert!(word_tokens
            .iter()
            .any(|t| t.surface == "飲んで" && t.lemma == "飲む" && t.reading == "のんで"));
    }

    #[test]
    fn merge_override_tokens_combines_split_morphemes() {
        let tokens = vec![
            JpToken {
                start: 0,
                end: 2,
                surface: "小鳥".into(),
                lemma: "小鳥".into(),
                reading: "ことり".into(),
                pos: "名詞".into(),
                has_kanji: true,
            },
            JpToken {
                start: 2,
                end: 3,
                surface: "遊".into(),
                lemma: "遊".into(),
                reading: "ゆう".into(),
                pos: "名詞".into(),
                has_kanji: true,
            },
            JpToken {
                start: 3,
                end: 4,
                surface: "は".into(),
                lemma: "は".into(),
                reading: "は".into(),
                pos: "助詞".into(),
                has_kanji: false,
            },
        ];
        let mut overrides = HashMap::new();
        overrides.insert("小鳥遊", "たかなし");

        let merged = merge_override_tokens(tokens, &overrides);
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].surface, "小鳥遊");
        assert_eq!(merged[0].lemma, "小鳥遊");
        assert_eq!(merged[0].reading, "たかなし");
        assert_eq!(merged[0].start, 0);
        assert_eq!(merged[0].end, 3);
        assert_eq!(merged[1].surface, "は");
    }

    #[test]
    fn bundled_vibrato_ipadic_loads_and_tokenizes_japanese_sentence() {
        let dir = tempdir().unwrap();
        let dict_db = DictDb::open(&dir.path().join("dict.db")).unwrap();
        let bundled = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources/nlp/system.dic.zst");
        assert!(
            bundled.exists(),
            "expected bundled Vibrato IPADIC dictionary at {}",
            bundled.display()
        );

        let engine = TokenizerEngine::from_bundled_path(&bundled).unwrap();
        assert!(engine.is_vibrato_loaded());

        let sentence = "四月の静かな午後、古い木造の窓を開けると、優しい春の風が吹き込んだ。";
        let tokens = engine.tokenize(sentence, &[], &dict_db);
        assert!(tokens.len() >= 10, "expected rich morphological tokens, got {tokens:?}");
        assert!(tokens.iter().any(|t| t.surface == "午後" && t.reading == "ごご"));
        assert!(tokens.iter().any(|t| t.surface == "窓" && t.reading == "まど"));
        assert!(tokens.iter().any(|t| t.surface == "風" && t.reading == "かぜ"));
        assert!(tokens.iter().any(|t| t.surface == "開ける" && t.lemma == "開ける" && t.reading == "あける"));
        // Verify UTF-16 offsets slice back to exact surface text
        let utf16: Vec<u16> = sentence.encode_utf16().collect();
        for tok in &tokens {
            let sliced = String::from_utf16(&utf16[tok.start..tok.end]).unwrap();
            assert_eq!(sliced, tok.surface);
        }
    }
}
