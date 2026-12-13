use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeinflectionCandidate {
    pub term: String,
    pub rules: u32,
    pub reasons: Vec<String>,
}

// Rule bitflags compatible with Yomitan Japanese deinflection categories
pub const RULE_V1: u32 = 1 << 0; // Ichidan verb
pub const RULE_V5: u32 = 1 << 1; // Godan verb
pub const RULE_VS: u32 = 1 << 2; // Suru verb
pub const RULE_VK: u32 = 1 << 3; // Kuru verb
pub const RULE_ADJI: u32 = 1 << 4; // i-adjective
pub const RULE_IRU: u32 = 1 << 5; // intermediate -iru/-eru form
pub const RULE_ALL: u32 = RULE_V1 | RULE_V5 | RULE_VS | RULE_VK | RULE_ADJI | RULE_IRU;

struct TransformRule {
    kana_in: &'static str,
    kana_out: &'static str,
    rules_in: u32,
    rules_out: u32,
    reason: &'static str,
}

const RULES: &[TransformRule] = &[
    // Polite forms (-ます)
    TransformRule { kana_in: "ませんでした", kana_out: "", rules_in: 0, rules_out: RULE_V1 | RULE_V5 | RULE_VS | RULE_VK, reason: "polite past negative" },
    TransformRule { kana_in: "ませんでした", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "polite past negative" },
    TransformRule { kana_in: "ません", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "polite negative" },
    TransformRule { kana_in: "ました", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "polite past" },
    TransformRule { kana_in: "ます", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "polite" },
    TransformRule { kana_in: "ましょう", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "polite volitional" },
    // Godan polite stems
    TransformRule { kana_in: "いました", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "います", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "いません", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "polite negative" },
    TransformRule { kana_in: "きました", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "きます", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "きません", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "polite negative" },
    TransformRule { kana_in: "ぎました", kana_out: "ぐ", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "ぎます", kana_out: "ぐ", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "しました", kana_out: "す", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "します", kana_out: "す", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "しました", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "polite past" },
    TransformRule { kana_in: "します", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "polite" },
    TransformRule { kana_in: "しません", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "polite negative" },
    TransformRule { kana_in: "ちました", kana_out: "つ", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "ちます", kana_out: "つ", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "にました", kana_out: "ぬ", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "にます", kana_out: "ぬ", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "びました", kana_out: "ぶ", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "びます", kana_out: "ぶ", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "みました", kana_out: "む", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "みます", kana_out: "む", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "りました", kana_out: "る", rules_in: 0, rules_out: RULE_V5, reason: "polite past" },
    TransformRule { kana_in: "ります", kana_out: "る", rules_in: 0, rules_out: RULE_V5, reason: "polite" },
    TransformRule { kana_in: "りません", kana_out: "る", rules_in: 0, rules_out: RULE_V5, reason: "polite negative" },

    // Negative (-ない) & Past negative (-なかった) & -ず
    TransformRule { kana_in: "なかった", kana_out: "ない", rules_in: 0, rules_out: RULE_ADJI, reason: "past" },
    TransformRule { kana_in: "なくて", kana_out: "ない", rules_in: 0, rules_out: RULE_ADJI, reason: "-te" },
    TransformRule { kana_in: "なければ", kana_out: "ない", rules_in: 0, rules_out: RULE_ADJI, reason: "conditional" },
    TransformRule { kana_in: "ない", kana_out: "る", rules_in: RULE_ADJI, rules_out: RULE_V1, reason: "negative" },
    TransformRule { kana_in: "わない", kana_out: "う", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "かない", kana_out: "く", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "がない", kana_out: "ぐ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "さない", kana_out: "す", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "たない", kana_out: "つ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "なない", kana_out: "ぬ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "ばない", kana_out: "ぶ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "まない", kana_out: "む", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "らない", kana_out: "る", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "negative" },
    TransformRule { kana_in: "しない", kana_out: "する", rules_in: RULE_ADJI, rules_out: RULE_VS, reason: "negative" },
    TransformRule { kana_in: "こない", kana_out: "くる", rules_in: RULE_ADJI, rules_out: RULE_VK, reason: "negative" },
    TransformRule { kana_in: "来ない", kana_out: "来る", rules_in: RULE_ADJI, rules_out: RULE_VK, reason: "negative" },
    TransformRule { kana_in: "ずに", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "without doing" },
    TransformRule { kana_in: "ず", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "negative (archaic)" },

    // i-adjective forms
    TransformRule { kana_in: "くなかった", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "past negative" },
    TransformRule { kana_in: "くない", kana_out: "い", rules_in: RULE_ADJI, rules_out: RULE_ADJI, reason: "negative" },
    TransformRule { kana_in: "かった", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "past" },
    TransformRule { kana_in: "くて", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "-te" },
    TransformRule { kana_in: "ければ", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "conditional" },
    TransformRule { kana_in: "く", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "adverbial" },
    TransformRule { kana_in: "さ", kana_out: "い", rules_in: 0, rules_out: RULE_ADJI, reason: "noun form" },
    TransformRule { kana_in: "すぎる", kana_out: "い", rules_in: RULE_V1, rules_out: RULE_ADJI, reason: "too much" },

    // Progressive / Shimau / Tai / Sugiru
    TransformRule { kana_in: "ている", kana_out: "て", rules_in: RULE_V1, rules_out: RULE_IRU, reason: "-te iru" },
    TransformRule { kana_in: "でいる", kana_out: "で", rules_in: RULE_V1, rules_out: RULE_IRU, reason: "-de iru" },
    TransformRule { kana_in: "てる", kana_out: "て", rules_in: RULE_V1, rules_out: RULE_IRU, reason: "-te iru (casual)" },
    TransformRule { kana_in: "でる", kana_out: "で", rules_in: RULE_V1, rules_out: RULE_IRU, reason: "-de iru (casual)" },
    TransformRule { kana_in: "てしまう", kana_out: "て", rules_in: RULE_V5, rules_out: RULE_IRU, reason: "-te shimau" },
    TransformRule { kana_in: "でしまう", kana_out: "で", rules_in: RULE_V5, rules_out: RULE_IRU, reason: "-de shimau" },
    TransformRule { kana_in: "ちゃう", kana_out: "て", rules_in: RULE_V5, rules_out: RULE_IRU, reason: "-te shimau (casual)" },
    TransformRule { kana_in: "じゃう", kana_out: "で", rules_in: RULE_V5, rules_out: RULE_IRU, reason: "-de shimau (casual)" },
    TransformRule { kana_in: "ておく", kana_out: "て", rules_in: RULE_V5, rules_out: RULE_IRU, reason: "-te oku" },
    TransformRule { kana_in: "てみる", kana_out: "て", rules_in: RULE_V1, rules_out: RULE_IRU, reason: "-te miru" },
    TransformRule { kana_in: "たい", kana_out: "る", rules_in: RULE_ADJI, rules_out: RULE_V1, reason: "want to" },
    TransformRule { kana_in: "いたい", kana_out: "う", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "きたい", kana_out: "く", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "ぎたい", kana_out: "ぐ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "したい", kana_out: "す", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "したい", kana_out: "する", rules_in: RULE_ADJI, rules_out: RULE_VS, reason: "want to" },
    TransformRule { kana_in: "ちたい", kana_out: "つ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "びたい", kana_out: "ぶ", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "みたい", kana_out: "む", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },
    TransformRule { kana_in: "りたい", kana_out: "る", rules_in: RULE_ADJI, rules_out: RULE_V5, reason: "want to" },

    // Past (-た / -だ) & -te (-て / -で)
    TransformRule { kana_in: "た", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "past" },
    TransformRule { kana_in: "て", kana_out: "る", rules_in: RULE_IRU, rules_out: RULE_V1, reason: "-te" },
    TransformRule { kana_in: "った", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "った", kana_out: "つ", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "った", kana_out: "る", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "った", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "past (iku)" },
    TransformRule { kana_in: "って", kana_out: "う", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "って", kana_out: "つ", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "って", kana_out: "る", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "って", kana_out: "く", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te (iku)" },
    TransformRule { kana_in: "いた", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "いて", kana_out: "く", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "いだ", kana_out: "ぐ", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "いで", kana_out: "ぐ", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "した", kana_out: "す", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "して", kana_out: "す", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "した", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "past" },
    TransformRule { kana_in: "して", kana_out: "する", rules_in: RULE_IRU, rules_out: RULE_VS, reason: "-te" },
    TransformRule { kana_in: "んだ", kana_out: "ぬ", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "んだ", kana_out: "ぶ", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "んだ", kana_out: "む", rules_in: 0, rules_out: RULE_V5, reason: "past" },
    TransformRule { kana_in: "んで", kana_out: "ぬ", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "んで", kana_out: "ぶ", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "んで", kana_out: "む", rules_in: RULE_IRU, rules_out: RULE_V5, reason: "-te" },
    TransformRule { kana_in: "きた", kana_out: "くる", rules_in: 0, rules_out: RULE_VK, reason: "past" },
    TransformRule { kana_in: "きて", kana_out: "くる", rules_in: RULE_IRU, rules_out: RULE_VK, reason: "-te" },
    TransformRule { kana_in: "来た", kana_out: "来る", rules_in: 0, rules_out: RULE_VK, reason: "past" },
    TransformRule { kana_in: "来て", kana_out: "来る", rules_in: RULE_IRU, rules_out: RULE_VK, reason: "-te" },

    // Passive / Potential / Causative
    TransformRule { kana_in: "られる", kana_out: "る", rules_in: RULE_V1, rules_out: RULE_V1, reason: "passive/potential" },
    TransformRule { kana_in: "れる", kana_out: "る", rules_in: RULE_V1, rules_out: RULE_V1, reason: "potential (ra-nuki)" },
    TransformRule { kana_in: "させる", kana_out: "る", rules_in: RULE_V1, rules_out: RULE_V1, reason: "causative" },
    TransformRule { kana_in: "される", kana_out: "する", rules_in: RULE_V1, rules_out: RULE_VS, reason: "passive" },
    TransformRule { kana_in: "させる", kana_out: "する", rules_in: RULE_V1, rules_out: RULE_VS, reason: "causative" },
    TransformRule { kana_in: "われ", kana_out: "う", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "われる", kana_out: "う", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "かれる", kana_out: "く", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "がれる", kana_out: "ぐ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "される", kana_out: "す", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "たれる", kana_out: "つ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "ばれる", kana_out: "ぶ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "まれる", kana_out: "む", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    TransformRule { kana_in: "られる", kana_out: "る", rules_in: RULE_V1, rules_out: RULE_V5, reason: "passive" },
    // Godan potential
    TransformRule { kana_in: "える", kana_out: "う", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "ける", kana_out: "く", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "げる", kana_out: "ぐ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "せる", kana_out: "す", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "てる", kana_out: "つ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "べる", kana_out: "ぶ", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "める", kana_out: "む", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },
    TransformRule { kana_in: "れる", kana_out: "る", rules_in: RULE_V1, rules_out: RULE_V5, reason: "potential" },

    // Conditional (-ば / -たら) & Volitional (-よう / -おう)
    TransformRule { kana_in: "れば", kana_out: "る", rules_in: 0, rules_out: RULE_V1 | RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "えば", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "けば", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "げば", kana_out: "ぐ", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "せば", kana_out: "す", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "てば", kana_out: "つ", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "べば", kana_out: "ぶ", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "めば", kana_out: "む", rules_in: 0, rules_out: RULE_V5, reason: "conditional" },
    TransformRule { kana_in: "すれば", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "conditional" },
    TransformRule { kana_in: "たら", kana_out: "た", rules_in: 0, rules_out: RULE_V1 | RULE_V5 | RULE_VS | RULE_VK | RULE_ADJI, reason: "conditional (-tara)" },
    TransformRule { kana_in: "だら", kana_out: "だ", rules_in: 0, rules_out: RULE_V5, reason: "conditional (-dara)" },
    TransformRule { kana_in: "よう", kana_out: "る", rules_in: 0, rules_out: RULE_V1, reason: "volitional" },
    TransformRule { kana_in: "おう", kana_out: "う", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "こう", kana_out: "く", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "ごう", kana_out: "ぐ", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "そう", kana_out: "す", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "とう", kana_out: "つ", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "ぼう", kana_out: "ぶ", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "もう", kana_out: "む", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "ろう", kana_out: "る", rules_in: 0, rules_out: RULE_V5, reason: "volitional" },
    TransformRule { kana_in: "しよう", kana_out: "する", rules_in: 0, rules_out: RULE_VS, reason: "volitional" },
];

pub fn deinflect(source: &str) -> Vec<DeinflectionCandidate> {
    let mut results = vec![DeinflectionCandidate {
        term: source.to_string(),
        rules: RULE_ALL,
        reasons: vec![],
    }];

    let mut seen: HashSet<(String, u32)> = HashSet::new();
    seen.insert((source.to_string(), RULE_ALL));

    let mut i = 0;
    while i < results.len() && results.len() < 128 {
        let current = results[i].clone();
        i += 1;

        if current.reasons.len() >= 5 {
            continue;
        }

        for rule in RULES {
            if rule.rules_in != 0 && (current.rules & rule.rules_in) == 0 && !current.reasons.is_empty() {
                continue;
            }
            if !current.term.ends_with(rule.kana_in) {
                continue;
            }
            let prefix_len = current.term.len() - rule.kana_in.len();
            if prefix_len == 0 {
                continue;
            }
            let next_term = format!("{}{}", &current.term[..prefix_len], rule.kana_out);
            if next_term.chars().count() < 1 {
                continue;
            }
            let key = (next_term.clone(), rule.rules_out);
            if seen.contains(&key) {
                continue;
            }
            seen.insert(key);
            let mut next_reasons = current.reasons.clone();
            next_reasons.push(rule.reason.to_string());
            results.push(DeinflectionCandidate {
                term: next_term,
                rules: rule.rules_out,
                reasons: next_reasons,
            });
        }
    }

    // Deduplicate by term keeping the shortest reason chain
    let mut best: HashMap<String, DeinflectionCandidate> = HashMap::new();
    let mut ordered = Vec::new();
    for cand in results {
        match best.get(&cand.term) {
            Some(existing) if existing.reasons.len() <= cand.reasons.len() => {}
            _ => {
                best.insert(cand.term.clone(), cand);
            }
        }
    }
    for (_, cand) in best {
        ordered.push(cand);
    }
    ordered.sort_by_key(|c| c.reasons.len());
    ordered
}

pub fn katakana_to_hiragana(input: &str) -> String {
    input
        .chars()
        .map(|c| {
            let code = c as u32;
            if (0x30A1..=0x30F6).contains(&code) {
                char::from_u32(code - 0x60).unwrap_or(c)
            } else {
                c
            }
        })
        .collect()
}

pub fn has_kanji(input: &str) -> bool {
    input.chars().any(|c| {
        let code = c as u32;
        (0x4E00..=0x9FFF).contains(&code)
            || (0x3400..=0x4DBF).contains(&code)
            || c == '々'
    })
}

pub fn is_japanese_char(c: char) -> bool {
    let code = c as u32;
    (0x3040..=0x309F).contains(&code) // Hiragana
        || (0x30A0..=0x30FF).contains(&code) // Katakana
        || (0x4E00..=0x9FFF).contains(&code) // CJK Unified
        || (0x3400..=0x4DBF).contains(&code) // CJK Ext A
        || c == '々'
        || c == 'ー'
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deinflects_multi_step_ichidan() {
        let cands = deinflect("食べられなかった");
        assert!(
            cands.iter().any(|c| c.term == "食べる"),
            "expected 食べる in {:?}",
            cands
        );
    }

    #[test]
    fn deinflects_i_adjective_past_negative() {
        let cands = deinflect("美しくなかった");
        assert!(
            cands.iter().any(|c| c.term == "美しい"),
            "expected 美しい in {:?}",
            cands
        );
    }

    #[test]
    fn deinflects_godan_te_shimau() {
        let cands = deinflect("飲んでしまった");
        assert!(
            cands.iter().any(|c| c.term == "飲む"),
            "expected 飲む in {:?}",
            cands
        );
    }

    #[test]
    fn deinflects_suru_causative_passive() {
        let cands = deinflect("勉強させられた");
        assert!(
            cands.iter().any(|c| c.term == "勉強する"),
            "expected 勉強する in {:?}",
            cands
        );
    }

    #[test]
    fn converts_katakana_to_hiragana() {
        assert_eq!(katakana_to_hiragana("タベル"), "たべる");
        assert_eq!(katakana_to_hiragana("コーヒー"), "こーひー");
    }
}
