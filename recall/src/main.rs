mod index;
mod json;
mod search;
mod store;
mod text;
mod transcript;

use std::fmt::Write as _;
use std::fs;
use std::io::{self, BufRead, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use index::{Doc, Root};
use json::{quote, quote_or_null, Json};
use search::{Query, Term};

const SAVE_EVERY: Duration = Duration::from_secs(600);

struct Recall {
    file: PathBuf,
    docs: Vec<Doc>,
    built_at: i64,
    dirty: bool,
    saved: Option<Instant>,
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn strings(list: &[Json]) -> Vec<String> {
    list.iter().filter_map(|j| if let Json::Str(s) = j { Some(s.clone()) } else { None }).collect()
}

fn limit(req: &Json, usual: usize, max: usize) -> usize {
    req.num("limit").map_or(usual, |n| (n as usize).clamp(1, max))
}

impl Recall {
    fn open(state: PathBuf) -> Recall {
        let file = state.join("index.bin");
        let loaded = store::load(&file);
        let saved = loaded.is_some().then(Instant::now);
        let (docs, built_at) = loaded.unwrap_or_default();
        Recall { file, docs, built_at, dirty: false, saved }
    }

    fn save(&mut self) {
        if !self.dirty {
            return;
        }
        match store::save(&self.file, &self.docs, self.built_at) {
            Ok(()) => self.dirty = false,
            Err(e) => eprintln!("recall: the index was not saved: {e}"),
        }
        self.saved = Some(Instant::now());
    }

    fn sync(&mut self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let roots: Vec<Root> = req
            .arr("roots")
            .ok_or("sync needs roots")?
            .iter()
            .filter_map(|r| Some(Root { account: r.str("account")?.to_string(), dir: r.str("dir")?.to_string() }))
            .collect();
        let changed = index::sync(&mut self.docs, &roots, &strings(req.arr("skip").unwrap_or(&[]))).changed;
        if self.built_at == 0 || changed > 0 {
            self.built_at = now_ms();
            self.dirty = true;
        }
        let messages: usize = self.docs.iter().map(|d| d.chat.messages.len()).sum();
        let _ = write!(out, ",\"files\":{},\"messages\":{messages},\"changed\":{changed}", self.docs.len());
        Ok(())
    }

    fn query(&self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let terms: Vec<Term> = req
            .arr("terms")
            .ok_or("query needs terms")?
            .iter()
            .filter_map(|t| Some(Term { text: t.str("t")?.to_string(), weight: t.num("w").unwrap_or(1.0) }))
            .collect();
        let accounts = req.arr("accounts").map(strings);
        let q = Query {
            terms: &terms,
            accounts: accounts.as_deref(),
            cwd: req.str("cwd"),
            since: req.num("since").unwrap_or(0.0) as i64,
            limit: limit(req, 20, 100),
            now: now_ms(),
        };
        out.push_str(",\"passages\":[");
        for (i, r) in search::query(&self.docs, &q).iter().enumerate() {
            let d = &self.docs[r.doc];
            let parts = &d.passages[r.passage].parts;
            out.push_str(if i > 0 { ",{" } else { "{" });
            about(d, out);
            let ts = parts.last().map_or(0, |p| d.chat.messages[p.msg as usize].ts);
            let _ = write!(out, ",\"ts\":{ts},\"score\":{:.3},\"turns\":[", r.score);
            for (n, p) in parts.iter().enumerate() {
                let m = &d.chat.messages[p.msg as usize];
                turn(n, m.role.name(), &m.uuid, m.ts, d.text(p), out);
            }
            out.push_str("]}");
        }
        out.push(']');
        Ok(())
    }

    fn find(&self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let accounts = req.arr("accounts").map(strings);
        let (hits, files) = search::find(&self.docs, req.str("q").ok_or("find needs q")?, accounts.as_deref(), limit(req, 80, 200));
        out.push_str(",\"hits\":[");
        for (i, h) in hits.iter().enumerate() {
            let d = &self.docs[h.doc];
            let m = &d.chat.messages[h.message];
            out.push_str(if i > 0 { ",{" } else { "{" });
            about(d, out);
            let _ = write!(out, ",\"mtime\":{},\"role\":\"{}\",\"ts\":{},\"snippet\":", d.mtime, search::shown_role(m.role), m.ts);
            quote(out, &h.snippet);
            out.push('}');
        }
        let _ = write!(out, "],\"files\":{files}");
        Ok(())
    }

    fn chats(&self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let words = words(req.str("q").ok_or("chats needs q")?);
        let accounts = req.arr("accounts").map(strings);
        let (found, total) = search::chats(&self.docs, &words, accounts.as_deref(), limit(req, 100, 300), now_ms());
        out.push_str(",\"chats\":[");
        for (i, f) in found.iter().enumerate() {
            let d = &self.docs[f.doc];
            let m = f.message.map(|at| &d.chat.messages[at]);
            out.push_str(if i > 0 { ",{" } else { "{" });
            about(d, out);
            let _ = write!(out, ",\"missing\":{},\"score\":{:.3},\"uuid\":", f.missing, f.score);
            quote_or_null(out, m.map(|m| &*m.uuid));
            out.push_str(",\"snippet\":");
            quote(out, &f.snippet);
            out.push('}');
        }
        let _ = write!(out, "],\"total\":{total}");
        Ok(())
    }

    fn places(&self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let file = req.str("file").ok_or("places needs file")?;
        let words = words(req.str("q").ok_or("places needs q")?);
        let d = self.docs.iter().find(|d| d.path == file).ok_or("no such file")?;
        out.push_str(",\"uuids\":[");
        for (i, at) in search::places(d, &words).into_iter().enumerate() {
            out.push_str(if i > 0 { "," } else { "" });
            quote(out, &d.chat.messages[at].uuid);
        }
        out.push(']');
        Ok(())
    }

    fn stats(&self, out: &mut String) {
        let messages = self.docs.iter().flat_map(|d| &d.chat.messages);
        let (count, bytes) = messages.fold((0, 0), |(n, b), m| (n + 1, b + m.text.len()));
        let _ = write!(out, ",\"files\":{},\"messages\":{count},\"bytes\":{bytes},\"builtAt\":{}", self.docs.len(), self.built_at);
    }

    fn dump(&self, req: &Json, out: &mut String) -> Result<(), &'static str> {
        let file = req.str("file").ok_or("dump needs file")?;
        let d = self.docs.iter().find(|d| d.path == file).ok_or("no such file")?;
        out.push_str(",\"title\":");
        quote_or_null(out, d.chat.title.as_deref());
        out.push_str(",\"cwd\":");
        quote_or_null(out, d.chat.cwd.as_deref());
        out.push_str(",\"messages\":[");
        for (i, m) in d.chat.messages.iter().enumerate() {
            turn(i, m.role.name(), &m.uuid, m.ts, &m.text, out);
        }
        out.push(']');
        Ok(())
    }

    fn answer(&mut self, line: &[u8]) -> String {
        let start = Instant::now();
        let req = json::parse(line);
        let id = req.as_ref().and_then(|r| r.num("id")).unwrap_or(-1.0) as i64;
        let mut out = String::new();
        let done = match &req {
            None => Err("not a JSON object"),
            Some(req) => match req.str("cmd") {
                Some("sync") => self.sync(req, &mut out),
                Some("query") => self.query(req, &mut out),
                Some("find") => self.find(req, &mut out),
                Some("chats") => self.chats(req, &mut out),
                Some("places") => self.places(req, &mut out),
                Some("dump") => self.dump(req, &mut out),
                Some("stats") => {
                    self.stats(&mut out);
                    Ok(())
                }
                _ => Err("unknown command"),
            },
        };
        match done {
            Ok(()) => format!("{{\"id\":{id},\"ok\":true{out},\"ms\":{}}}\n", start.elapsed().as_millis()),
            Err(e) => format!("{{\"id\":{id},\"ok\":false,\"error\":\"{e}\"}}\n"),
        }
    }
}

fn words(q: &str) -> Vec<Term> {
    q.split_whitespace().map(|w| Term { text: w.to_string(), weight: 1.0 }).collect()
}

fn about(d: &Doc, out: &mut String) {
    out.push_str("\"account\":");
    quote(out, &d.account);
    out.push_str(",\"file\":");
    quote(out, &d.path);
    out.push_str(",\"sessionId\":");
    quote(out, d.session());
    out.push_str(",\"cwd\":");
    quote_or_null(out, d.chat.cwd.as_deref());
    out.push_str(",\"title\":");
    quote_or_null(out, d.chat.title.as_deref());
}

fn turn(n: usize, role: &str, uuid: &str, ts: i64, text: &str, out: &mut String) {
    let _ = write!(out, "{}{{\"role\":\"{role}\",\"uuid\":", if n > 0 { "," } else { "" });
    quote(out, uuid);
    let _ = write!(out, ",\"ts\":{ts},\"text\":");
    quote(out, text);
    out.push('}');
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let state = match args.get(1..) {
        Some([flag, dir]) if flag == "--state" => PathBuf::from(dir),
        _ => {
            eprintln!("usage: beast-recall --state <dir>");
            std::process::exit(2);
        }
    };
    if let Err(e) = fs::create_dir_all(&state) {
        eprintln!("recall: {}: {e}", state.display());
        std::process::exit(1);
    }
    let mut recall = Recall::open(state);
    let mut out = io::stdout().lock();
    let mut line = Vec::new();
    let mut input = io::stdin().lock();
    loop {
        line.clear();
        match input.read_until(b'\n', &mut line) {
            Ok(n) if n > 0 => {}
            _ => break,
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let answer = recall.answer(&line);
        if out.write_all(answer.as_bytes()).and_then(|()| out.flush()).is_err() {
            break;
        }
        if recall.saved.is_none_or(|t| t.elapsed() > SAVE_EVERY) {
            recall.save();
        }
    }
    recall.save();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixtures_match_the_dashboard_reader() {
        let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../test/fixtures/memory");
        let expected = json::parse(&fs::read(dir.join("expected.json")).unwrap()).unwrap();
        let Json::Obj(files) = expected else { panic!("expected.json is not an object") };
        let state = std::env::temp_dir().join(format!("bd-recall-main-{}", std::process::id()));
        let mut r = Recall::open(state);
        let root = dir.to_str().unwrap();
        let synced = r.answer(format!("{{\"id\":1,\"cmd\":\"sync\",\"roots\":[{{\"account\":\"a\",\"dir\":\"{root}\"}}]}}").as_bytes());
        assert!(synced.starts_with("{\"id\":1,\"ok\":true"), "{synced}");
        for (name, want) in files {
            let got = r.answer(format!("{{\"id\":2,\"cmd\":\"dump\",\"file\":\"{root}/{name}\"}}").as_bytes());
            let got = json::parse(got.trim().as_bytes()).unwrap();
            for key in ["title", "cwd", "messages"] {
                assert_eq!(got.get(key), want.get(key), "{name} {key}");
            }
        }
    }

    #[test]
    fn bad_requests_get_an_error() {
        let mut r = Recall::open(std::env::temp_dir().join("bd-recall-none"));
        for bad in ["nonsense", "{}", "{\"id\":3,\"cmd\":\"nope\"}", "{\"id\":3,\"cmd\":\"query\"}", "{\"id\":3,\"cmd\":\"find\"}", "{\"id\":3,\"cmd\":\"chats\"}", "{\"id\":3,\"cmd\":\"places\",\"q\":\"x\"}", "[]"] {
            assert!(r.answer(bad.as_bytes()).contains("\"ok\":false"), "{bad}");
        }
    }
}
