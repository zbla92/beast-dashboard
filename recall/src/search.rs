use std::collections::{HashMap, HashSet};

use crate::index::{hash, spread, within, Doc, Part};
use crate::text::{fold, fold_into, is_word, unfold};
use crate::transcript::Role;

const K1: f64 = 1.2;
const B: f64 = 0.5;
const WHOLE: f64 = 1.0;
const START: f64 = 0.6;
const INSIDE: f64 = 0.25;
const START_MIN: usize = 3;
const INSIDE_MIN: usize = 4;
const TITLE: f64 = 0.5;
const FRESH: f64 = 0.15;
const FRESH_DAYS: f64 = 90.0;
const PER_CHAT: usize = 3;
const TERMS_MAX: usize = 32;
const FIND_PER_CHAT: usize = 5;
const BEFORE: usize = 80;
const AFTER: usize = 120;
const LEAD: usize = 24;
const OFTEN: f64 = 1.5;

pub struct Term {
    pub text: String,
    pub weight: f64,
}

pub struct Query<'a> {
    pub terms: &'a [Term],
    pub accounts: Option<&'a [String]>,
    pub cwd: Option<&'a str>,
    pub since: i64,
    pub limit: usize,
    pub now: i64,
}

pub struct Ranked {
    pub doc: usize,
    pub passage: usize,
    pub score: f64,
}

pub struct Hit {
    pub doc: usize,
    pub message: usize,
    pub snippet: String,
}

pub struct Found {
    pub doc: usize,
    pub message: Option<usize>,
    pub missing: usize,
    pub score: f64,
    pub snippet: String,
}

struct Matcher {
    terms: Vec<(Vec<u8>, f64)>,
    pairs: Vec<u64>,
}

impl Matcher {
    fn new(terms: &[Term]) -> Matcher {
        let mut list: Vec<(Vec<u8>, f64)> = Vec::new();
        for t in terms {
            let word = fold(t.text.trim());
            if word.len() < 2 || t.weight <= 0.0 || !t.weight.is_finite() {
                continue;
            }
            match list.iter_mut().find(|(w, _)| *w == word) {
                Some(known) => known.1 = known.1.max(t.weight),
                None => list.push((word, t.weight)),
            }
        }
        list.truncate(TERMS_MAX);
        let mut pairs = vec![0u64; 1024];
        for (w, _) in &list {
            let p = usize::from(w[0]) << 8 | usize::from(w[1]);
            pairs[p / 64] |= 1 << (p % 64);
        }
        Matcher { terms: list, pairs }
    }

    fn count(&self, text: &[u8], tf: &mut [f64]) {
        for i in 0..text.len().saturating_sub(1) {
            let p = usize::from(text[i]) << 8 | usize::from(text[i + 1]);
            if self.pairs[p / 64] & (1 << (p % 64)) == 0 {
                continue;
            }
            for (n, (w, _)) in self.terms.iter().enumerate() {
                if !text[i..].starts_with(w) {
                    continue;
                }
                let starts = i == 0 || !is_word(text[i - 1]) || !is_word(w[0]);
                let ends = text.get(i + w.len()).is_none_or(|&c| !is_word(c)) || !is_word(w[w.len() - 1]);
                tf[n] += match (starts, ends) {
                    (true, true) => WHOLE,
                    (true, false) if w.len() >= START_MIN => START,
                    _ if w.len() >= INSIDE_MIN => INSIDE,
                    _ => 0.0,
                };
            }
        }
    }
}

struct Match {
    passage: usize,
    tf: Vec<f64>,
    len: usize,
    same: u64,
}

fn allowed(d: &Doc, accounts: Option<&[String]>) -> bool {
    accounts.is_none_or(|list| list.contains(&d.account))
}

fn last_ts(d: &Doc, parts: &[Part]) -> i64 {
    parts.last().map_or(0, |p| d.chat.messages[p.msg as usize].ts)
}

pub fn query(docs: &[Doc], q: &Query) -> Vec<Ranked> {
    let m = Matcher::new(q.terms);
    let n = m.terms.len();
    if n == 0 {
        return Vec::new();
    }
    let per_doc = spread(docs.len(), |i| {
        let d = &docs[i];
        let (mut count, mut bytes, mut found) = (0usize, 0usize, Vec::new());
        let mut title = vec![0.0; n];
        if !allowed(d, q.accounts) || q.cwd.is_some_and(|dir| !within(d.chat.cwd.as_deref(), dir)) {
            return (i, count, bytes, title, found);
        }
        if let Some(t) = &d.chat.title {
            m.count(&fold(t), &mut title);
        }
        let mut text = Vec::new();
        for (at, p) in d.passages.iter().enumerate() {
            if last_ts(d, &p.parts) < q.since {
                continue;
            }
            text.clear();
            for part in &p.parts {
                fold_into(d.text(part), &mut text);
                text.push(b'\n');
            }
            count += 1;
            bytes += text.len();
            let mut tf = vec![0.0; n];
            m.count(&text, &mut tf);
            if tf.iter().any(|&x| x > 0.0) {
                found.push(Match { passage: at, tf, len: text.len(), same: hash(&text) });
            }
        }
        (i, count, bytes, title, found)
    });

    let count: usize = per_doc.iter().map(|d| d.1).sum();
    let bytes: usize = per_doc.iter().map(|d| d.2).sum();
    let avg = (bytes as f64 / count.max(1) as f64).max(1.0);
    let mut df = vec![0.0f64; n];
    for x in per_doc.iter().flat_map(|d| &d.4) {
        for (df, &tf) in df.iter_mut().zip(&x.tf) {
            *df += f64::from(u8::from(tf > 0.0));
        }
    }
    let idf: Vec<f64> = df.iter().map(|df| (1.0 + (count as f64 - df + 0.5) / (df + 0.5)).ln()).collect();
    let total: f64 = m.terms.iter().map(|t| t.1).sum();

    let mut all = Vec::new();
    for (doc, _, _, title, found) in &per_doc {
        for x in found {
            let norm = K1 * (1.0 - B + B * x.len as f64 / avg);
            let (mut score, mut covered) = (0.0, 0.0);
            for t in 0..n {
                let w = m.terms[t].1;
                if x.tf[t] > 0.0 {
                    score += w * idf[t] * x.tf[t] * (K1 + 1.0) / (x.tf[t] + norm);
                    covered += w;
                }
                if title[t] > 0.0 {
                    score += TITLE * w * idf[t];
                }
            }
            let days = (q.now - last_ts(&docs[*doc], &docs[*doc].passages[x.passage].parts)).max(0) as f64 / 86_400_000.0;
            score *= (0.5 + 0.5 * covered / total) * (1.0 + FRESH * (-days / FRESH_DAYS).exp());
            all.push((Ranked { doc: *doc, passage: x.passage, score }, x.same));
        }
    }
    all.sort_by(|(a, _), (b, _)| b.score.total_cmp(&a.score).then(a.doc.cmp(&b.doc)).then(a.passage.cmp(&b.passage)));

    let mut chats: HashMap<usize, usize> = HashMap::new();
    let mut copies = HashSet::new();
    let mut out = Vec::new();
    for (r, same) in all {
        if out.len() >= q.limit {
            break;
        }
        let used = chats.entry(r.doc).or_default();
        if *used < PER_CHAT && copies.insert(same) {
            *used += 1;
            out.push(r);
        }
    }
    out
}

fn position(hay: &[u8], needle: &[u8]) -> Option<usize> {
    let (first, last) = (*needle.first()?, hay.len().checked_sub(needle.len())?);
    let mut at = 0;
    while at <= last {
        at += hay[at..=last].iter().position(|&c| c == first)?;
        if hay[at..].starts_with(needle) {
            return Some(at);
        }
        at += 1;
    }
    None
}

fn snippet(text: &str, at: usize, folded_len: usize, before: usize) -> String {
    let start = unfold(text, at);
    let end = unfold(text, at + folded_len);
    let from = text[..start].char_indices().rev().nth(before - 1).map_or(0, |(i, _)| i);
    let to = text[end..].char_indices().nth(AFTER).map_or(text.len(), |(i, _)| end + i);
    let middle = text[from..to].split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{}{middle}{}", if from > 0 { "…" } else { "" }, if to < text.len() { "…" } else { "" })
}

pub fn find(docs: &[Doc], q: &str, accounts: Option<&[String]>, limit: usize) -> (Vec<Hit>, usize) {
    let needle = fold(q.trim());
    if needle.is_empty() {
        return (Vec::new(), 0);
    }
    let mut per_doc = spread(docs.len(), |i| {
        let d = &docs[i];
        let mut hits = Vec::new();
        if !allowed(d, accounts) {
            return (i, hits);
        }
        let mut text = Vec::new();
        for (at, m) in d.chat.messages.iter().enumerate().rev() {
            text.clear();
            fold_into(&m.text, &mut text);
            if let Some(p) = position(&text, &needle) {
                hits.push(Hit { doc: i, message: at, snippet: snippet(&m.text, p, needle.len(), BEFORE) });
                if hits.len() == FIND_PER_CHAT {
                    break;
                }
            }
        }
        (i, hits)
    });
    per_doc.retain(|(_, h)| !h.is_empty());
    per_doc.sort_by_key(|(i, _)| *i);
    let files = per_doc.len();
    let mut hits: Vec<Hit> = per_doc.into_iter().flat_map(|(_, h)| h).take(limit).collect();
    hits.sort_by_key(|h| std::cmp::Reverse(docs[h.doc].chat.messages[h.message].ts));
    (hits, files)
}

fn place(text: &[u8], words: &[&[u8]]) -> (usize, usize) {
    let mut starts = Vec::new();
    for (n, w) in words.iter().enumerate() {
        let mut at = 0;
        while let Some(p) = position(&text[at..], w).map(|p| p + at) {
            let whole = p == 0 || !is_word(text[p - 1]) || !is_word(w[0]);
            starts.push((p, n, whole));
            at = p + 1;
        }
    }
    starts.sort_unstable();
    let mut best = (0, 0, 0, 0);
    for (i, &(p, n, whole)) in starts.iter().enumerate() {
        let (mut near, mut span) = (0u32, 0);
        for &(at, n, _) in starts[i..].iter().take_while(|s| s.0 < p + AFTER) {
            if near & (1 << n) == 0 {
                near |= 1 << n;
                span = at - p;
            }
        }
        let worth = near.count_ones() * 2 + u32::from(whole);
        if worth > best.0 || (worth == best.0 && span < best.1) {
            best = (worth, span, p, words[n].len());
        }
    }
    (best.2, best.3)
}

pub fn chats(docs: &[Doc], words: &[Term], accounts: Option<&[String]>, limit: usize, now: i64) -> (Vec<Found>, usize) {
    let m = Matcher::new(words);
    let n = m.terms.len();
    if n == 0 {
        return (Vec::new(), 0);
    }
    let mut per_doc = spread(docs.len(), |i| {
        let d = &docs[i];
        let (mut head, mut sum, mut best) = (vec![0.0; n], vec![0.0; n], (0, None));
        if !allowed(d, accounts) {
            return (i, head, sum, best);
        }
        for t in [&d.chat.title, &d.chat.cwd].into_iter().flatten() {
            m.count(&fold(t), &mut head);
        }
        let mut text = Vec::new();
        for (at, msg) in d.chat.messages.iter().enumerate() {
            text.clear();
            fold_into(&msg.text, &mut text);
            let mut tf = vec![0.0; n];
            m.count(&text, &mut tf);
            let covered = tf.iter().filter(|&&x| x > 0.0).count();
            if covered > 0 && covered >= best.0 {
                best = (covered, Some(at));
            }
            for (s, x) in sum.iter_mut().zip(&tf) {
                *s += x;
            }
        }
        (i, head, sum, best)
    });
    per_doc.retain(|(_, head, sum, _)| head.iter().chain(sum).any(|&x| x > 0.0));
    let idf: Vec<f64> = (0..n)
        .map(|t| per_doc.iter().filter(|(_, head, sum, _)| head[t] + sum[t] > 0.0).count() as f64)
        .map(|df| (1.0 + (docs.len() as f64 - df + 0.5).max(0.0) / (df + 0.5)).ln())
        .collect();
    let mut all: Vec<Found> = per_doc
        .iter()
        .map(|(doc, head, sum, (covered, message))| {
            let score: f64 = (0..n).map(|t| idf[t] * (sum[t] / (sum[t] + OFTEN) + if head[t] > 0.0 { 1.0 } else { 0.0 })).sum();
            let last = docs[*doc].chat.messages.last().map_or(0, |m| m.ts);
            let days = (now - last).max(0) as f64 / 86_400_000.0;
            Found {
                doc: *doc,
                message: *message,
                missing: (0..n).filter(|&t| head[t] + sum[t] == 0.0).count(),
                score: score * (0.5 + 0.5 * *covered as f64 / n as f64) * (1.0 + FRESH * (-days / FRESH_DAYS).exp()),
                snippet: String::new(),
            }
        })
        .collect();
    if all.iter().any(|f| f.missing == 0) {
        all.retain(|f| f.missing == 0);
    }
    all.sort_by(|a, b| b.score.total_cmp(&a.score).then(a.doc.cmp(&b.doc)));
    let total = all.len();
    all.truncate(limit);
    let words: Vec<&[u8]> = m.terms.iter().map(|(w, _)| w.as_slice()).collect();
    for f in &mut all {
        if let Some(at) = f.message {
            let text = &docs[f.doc].chat.messages[at].text;
            let (from, len) = place(&fold(text), &words);
            f.snippet = snippet(text, from, len, LEAD);
        }
    }
    (all, total)
}

pub fn places(d: &Doc, words: &[Term]) -> Vec<usize> {
    let m = Matcher::new(words);
    let (mut most, mut out, mut text) = (1, Vec::new(), Vec::new());
    for (at, msg) in d.chat.messages.iter().enumerate() {
        text.clear();
        fold_into(&msg.text, &mut text);
        let mut tf = vec![0.0; m.terms.len()];
        m.count(&text, &mut tf);
        let covered = tf.iter().filter(|&&x| x > 0.0).count();
        if covered > most {
            most = covered;
            out.clear();
        }
        if covered == most {
            out.push(at);
        }
    }
    out
}

pub fn shown_role(r: Role) -> &'static str {
    if r == Role::Shell { "event" } else { r.name() }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::passages;
    use crate::transcript::{Chat, Message};

    fn doc(name: &str, title: Option<&str>, turns: &[(&str, &str)]) -> Doc {
        let messages = turns
            .iter()
            .enumerate()
            .flat_map(|(i, (q, a))| [(Role::User, q, i * 2), (Role::Assistant, a, i * 2 + 1)])
            .map(|(role, text, i)| Message { role, uuid: format!("{name}{i}").into(), ts: 1000 + i as i64, text: (*text).into() })
            .collect();
        let chat = Chat { title: title.map(str::to_string), cwd: Some(format!("/w/{name}")), messages };
        let passages = passages(&chat);
        Doc { path: format!("/{name}.jsonl"), account: name[..1].into(), chat, passages, ..Doc::default() }
    }

    fn ask(docs: &[Doc], words: &[&str]) -> Vec<(usize, usize)> {
        let terms: Vec<Term> = words.iter().map(|w| Term { text: w.to_string(), weight: 1.0 }).collect();
        run(docs, &terms, None, None, 0)
    }

    fn run(docs: &[Doc], terms: &[Term], accounts: Option<&[String]>, cwd: Option<&str>, since: i64) -> Vec<(usize, usize)> {
        let q = Query { terms, accounts, cwd, since, limit: 10, now: 2000 };
        query(docs, &q).iter().map(|r| (r.doc, r.passage)).collect()
    }

    fn garden() -> Vec<Doc> {
        vec![
            doc("apple", None, &[("How is the weather?", "Sunny, a word about watering."), ("Zašto čuvamo đubrivo?", "Za proljeće.")]),
            doc("berry", Some("Pump trouble"), &[("The pump is loud", "Tighten apnsKey in lib/push.js, the pump hums.")]),
            doc("cedar", None, &[("Nothing", "The pumpkin is ripe.")]),
        ]
    }

    #[test]
    fn whole_words_beat_word_starts() {
        assert_eq!(ask(&garden(), &["pump"]), [(1, 0), (2, 0)]);
        assert_eq!(ask(&garden(), &["lib/push.js"]), [(1, 0)]);
        assert_eq!(ask(&garden(), &["nskey"]), [(1, 0)]);
        assert_eq!(ask(&garden(), &["um"]), []);
        assert_eq!(ask(&garden(), &["", "x", "  "]), []);
    }

    #[test]
    fn letters_with_and_without_marks_are_the_same() {
        assert_eq!(ask(&garden(), &["DJUBRIVO"]), [(0, 1)]);
        assert_eq!(ask(&garden(), &["čuvam"]), [(0, 1)]);
    }

    #[test]
    fn filters() {
        let pump = [Term { text: "pump".into(), weight: 1.0 }];
        assert_eq!(run(&garden(), &pump, Some(&["c".into()]), None, 0), [(2, 0)]);
        assert_eq!(run(&garden(), &pump, Some(&[]), None, 0), []);
        assert_eq!(run(&garden(), &pump, None, Some("/w/berry/"), 0), [(1, 0)]);
        assert_eq!(run(&garden(), &pump, None, Some("/w/ber"), 0), []);
        assert_eq!(run(&garden(), &pump, None, None, 5000), []);
    }

    #[test]
    fn one_chat_cannot_fill_the_answer_and_copies_count_once() {
        let turns: Vec<(String, String)> = (0..9).map(|i| (format!("pump {i}"), "loud".into())).collect();
        let turns: Vec<(&str, &str)> = turns.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        assert_eq!(ask(&[doc("big", None, &turns)], &["pump"]).len(), PER_CHAT);
        let same = [("the pump", "hums")];
        assert_eq!(ask(&[doc("one", None, &same), doc("fork", None, &same)], &["pump"]).len(), 1);
    }

    #[test]
    fn finds_exact_text_with_its_surroundings() {
        let docs = garden();
        let (hits, files) = find(&docs, "ČUVAMO dj", None, 10);
        assert_eq!((hits.len(), files), (1, 1));
        assert_eq!(hits[0].snippet, "Zašto čuvamo đubrivo?");
        let long = "š".repeat(200) + " needle " + &"č".repeat(200);
        let (hits, _) = find(&[doc("a", None, &[(&long, "x")])], "needle", None, 10);
        assert_eq!(hits[0].snippet, format!("…{} needle {}…", "š".repeat(79), "č".repeat(119)));
        assert_eq!(find(&docs, "not there", None, 10).1, 0);
        assert_eq!(find(&docs, "", None, 10).1, 0);
    }

    fn list(docs: &[Doc], words: &[&str], accounts: Option<&[String]>) -> Vec<(usize, Option<usize>, usize)> {
        let terms: Vec<Term> = words.iter().map(|w| Term { text: w.to_string(), weight: 1.0 }).collect();
        chats(docs, &terms, accounts, 10, 2000).0.iter().map(|f| (f.doc, f.message, f.missing)).collect()
    }

    #[test]
    fn lists_each_chat_once_and_only_those_with_every_word() {
        let docs = garden();
        assert_eq!(list(&docs, &["pump"], None), [(1, Some(1), 0), (2, Some(1), 0)]);
        assert_eq!(list(&docs, &["pump", "apnskey"], None), [(1, Some(1), 0)]);
        assert_eq!(list(&docs, &["cuvamo", "weather"], None), [(0, Some(2), 0)]);
        assert_eq!(list(&docs, &["trouble"], None), [(1, None, 0)]);
        assert_eq!(list(&docs, &["cedar", "ripe"], None), [(2, Some(1), 0)]);
        assert_eq!(list(&docs, &["pump"], Some(&["c".into()])), [(2, Some(1), 0)]);
        assert_eq!(list(&docs, &["", "x"], None), []);
        assert_eq!(list(&docs, &["walrus"], None), []);
    }

    #[test]
    fn without_a_chat_that_has_every_word_the_closest_come_first() {
        assert_eq!(list(&garden(), &["pump", "trouble", "walrus"], None), [(1, Some(1), 1), (2, Some(1), 2)]);
    }

    #[test]
    fn the_places_in_a_chat_are_the_messages_with_the_most_words() {
        let d = doc("a", None, &[("pump", "valve"), ("the pump and the valve", "ok"), ("a pump valve", "pump")]);
        let at = |words: &[&str]| places(&d, &words.iter().map(|w| Term { text: w.to_string(), weight: 1.0 }).collect::<Vec<_>>());
        assert_eq!(at(&["pump"]), [0, 2, 4, 5]);
        assert_eq!(at(&["pump", "valve"]), [2, 4]);
        assert_eq!(at(&["pump", "walrus"]), [0, 2, 4, 5]);
        assert!(at(&["walrus"]).is_empty());
        assert!(at(&[]).is_empty());
        assert_eq!(list(&[d], &["pump", "valve"], None), [(0, Some(4), 0)]);
    }

    #[test]
    fn a_found_line_starts_shortly_before_the_place_where_the_words_are_closest() {
        let text = format!("{} pump then a longer way to the valve, and pump valve last", "word ".repeat(30));
        let terms = ["pump", "valve"].map(|w| Term { text: w.into(), weight: 1.0 });
        let (found, _) = chats(&[doc("a", None, &[(&text, "ok")])], &terms, None, 10, 2000);
        assert_eq!(found[0].snippet, "…r way to the valve, and pump valve last");
    }

    #[test]
    fn the_shown_place_is_where_the_words_are_together() {
        let text = format!("pump {} the đubrivo pump here", "x ".repeat(200));
        let docs = [doc("a", None, &[(&text, "ok")])];
        let terms = ["pump", "djubrivo"].map(|w| Term { text: w.into(), weight: 1.0 });
        let (found, total) = chats(&docs, &terms, None, 10, 2000);
        assert_eq!(total, 1);
        assert!(found[0].snippet.ends_with("the đubrivo pump here"), "{}", found[0].snippet);
    }
}
