use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::thread;

use crate::json;
use crate::text::{cut, piece_end};
use crate::transcript::{read_line, Chat, Role};

const READ: usize = 4 << 20;
const TAIL: u64 = 64;
const PASSAGE_MAX: usize = 6_000;
const PIECE_MAX: usize = 1_800;
const HEAD_MAX: usize = 600;
const MAX_DIRS: usize = 4;

pub struct Part {
    pub msg: u32,
    pub from: u32,
    pub to: u32,
}

pub struct Passage {
    pub parts: Vec<Part>,
}

#[derive(Default)]
pub struct Doc {
    pub path: String,
    pub account: String,
    pub dev: u64,
    pub ino: u64,
    pub size: u64,
    pub mtime: i64,
    pub offset: u64,
    pub tail: u64,
    pub skipped: bool,
    pub chat: Chat,
    pub passages: Vec<Passage>,
}

impl Doc {
    pub fn session(&self) -> &str {
        Path::new(&self.path).file_stem().and_then(|s| s.to_str()).unwrap_or("")
    }

    pub fn text(&self, p: &Part) -> &str {
        &self.chat.messages[p.msg as usize].text[p.from as usize..p.to as usize]
    }
}

pub struct Root {
    pub account: String,
    pub dir: String,
}

pub struct Synced {
    pub changed: usize,
}

struct Found {
    path: String,
    account: String,
    meta: Stat,
}

#[derive(Clone, Copy)]
struct Stat {
    dev: u64,
    ino: u64,
    size: u64,
    mtime: i64,
}

fn stat_of(m: &fs::Metadata) -> Stat {
    Stat { dev: m.dev(), ino: m.ino(), size: m.len(), mtime: m.mtime() * 1000 + m.mtime_nsec() / 1_000_000 }
}

pub fn workers() -> usize {
    thread::available_parallelism().map_or(4, |n| n.get()).min(16)
}

pub fn spread<T: Send>(count: usize, work: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let next = AtomicUsize::new(0);
    let all = Mutex::new(Vec::with_capacity(count));
    thread::scope(|s| {
        for _ in 0..workers().min(count) {
            s.spawn(|| {
                let mut mine = Vec::new();
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= count {
                        break;
                    }
                    mine.push(work(i));
                }
                if let Ok(mut all) = all.lock() {
                    all.append(&mut mine);
                }
            });
        }
    });
    all.into_inner().unwrap_or_default()
}

fn walk(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    let Ok(list) = fs::read_dir(dir) else { return };
    for e in list.flatten() {
        let path = e.path();
        if path.extension().is_some_and(|x| x == "jsonl") {
            out.push(path);
        } else if depth < MAX_DIRS && e.file_name() != "subagents" && e.file_type().is_ok_and(|t| t.is_dir() || t.is_symlink()) && path.is_dir() {
            walk(&path, depth + 1, out);
        }
    }
}

fn find(roots: &[Root]) -> Vec<Found> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for root in roots {
        let mut paths = Vec::new();
        walk(Path::new(&root.dir), 0, &mut paths);
        paths.sort();
        for path in paths {
            let Ok(m) = fs::metadata(&path) else { continue };
            let Some(path) = path.to_str().filter(|_| m.is_file()) else { continue };
            let meta = stat_of(&m);
            if seen.insert((meta.dev, meta.ino)) {
                out.push(Found { path: path.to_string(), account: root.account.clone(), meta });
            }
        }
    }
    out
}

pub fn hash(b: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    let mut words = b.chunks_exact(8);
    for w in &mut words {
        let mut n = [0u8; 8];
        n.copy_from_slice(w);
        h = (h ^ u64::from_le_bytes(n)).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        h ^= h >> 32;
    }
    for &c in words.remainder() {
        h = (h ^ u64::from(c)).wrapping_mul(0x0100_0000_01b3);
    }
    h
}

fn tail_hash(f: &mut File, offset: u64) -> io::Result<u64> {
    let from = offset.saturating_sub(TAIL);
    let mut b = vec![0u8; (offset - from) as usize];
    f.seek(SeekFrom::Start(from))?;
    f.read_exact(&mut b)?;
    Ok(hash(&b))
}

fn read_from(f: &mut File, offset: u64, chat: &mut Chat) -> io::Result<u64> {
    f.seek(SeekFrom::Start(offset))?;
    let mut buf: Vec<u8> = Vec::new();
    let mut done = offset;
    let mut scanned = 0;
    loop {
        let got = f.by_ref().take(READ as u64).read_to_end(&mut buf)?;
        if got == 0 {
            return Ok(done);
        }
        let mut start = 0;
        while let Some(end) = json::find_either(&buf, scanned.max(start), b'\n', b'\n') {
            if end > start {
                read_line(&buf[start..end], chat);
            }
            start = end + 1;
        }
        buf.drain(..start);
        scanned = buf.len();
        done += start as u64;
    }
}

fn under(path: &str, dir: &str) -> bool {
    let dir = dir.trim_end_matches('/');
    !dir.is_empty() && path.strip_prefix(dir).is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

pub fn within(cwd: Option<&str>, dir: &str) -> bool {
    cwd.is_some_and(|c| under(c, dir))
}

fn read_doc(found: &Found, old: Option<Doc>, skip: &[String]) -> Option<Doc> {
    let mut f = File::open(&found.path).ok()?;
    let mut doc = old
        .filter(|d| !d.skipped && d.offset <= found.meta.size && (d.dev, d.ino) == (found.meta.dev, found.meta.ino))
        .filter(|d| tail_hash(&mut f, d.offset).is_ok_and(|h| h == d.tail))
        .unwrap_or_default();
    let had = doc.chat.messages.len();
    doc.offset = read_from(&mut f, doc.offset, &mut doc.chat).ok()?;
    doc.tail = tail_hash(&mut f, doc.offset).ok()?;
    doc.path.clone_from(&found.path);
    doc.account.clone_from(&found.account);
    doc.dev = found.meta.dev;
    doc.ino = found.meta.ino;
    doc.size = found.meta.size;
    doc.mtime = found.meta.mtime;
    apply_skip(&mut doc, skip);
    if doc.chat.messages.len() != had || doc.passages.is_empty() {
        doc.passages = passages(&doc.chat);
    }
    Some(doc)
}

fn is_skipped(chat: &Chat, skip: &[String]) -> bool {
    skip.iter().any(|dir| within(chat.cwd.as_deref(), dir))
}

fn apply_skip(doc: &mut Doc, skip: &[String]) {
    doc.skipped = is_skipped(&doc.chat, skip);
    if doc.skipped {
        doc.chat.messages = Vec::new();
        doc.passages = Vec::new();
    }
}

fn unchanged(d: &Doc, m: &Stat, skip: &[String]) -> bool {
    (d.dev, d.ino, d.size, d.mtime) == (m.dev, m.ino, m.size, m.mtime) && d.skipped == is_skipped(&d.chat, skip)
}

pub fn sync(docs: &mut Vec<Doc>, roots: &[Root], skip: &[String]) -> Synced {
    let mut known: HashMap<String, Doc> = docs.drain(..).map(|d| (d.path.clone(), d)).collect();
    let mut stale = Vec::new();
    for found in find(roots) {
        match known.remove(&found.path) {
            Some(mut d) if unchanged(&d, &found.meta, skip) => {
                d.account = found.account;
                docs.push(d);
            }
            old => stale.push((found, Mutex::new(old))),
        }
    }
    stale.sort_by_key(|(f, _)| std::cmp::Reverse(f.meta.size));
    let changed = stale.len() + known.len();
    let fresh = spread(stale.len(), |i| {
        let (found, old) = &stale[i];
        read_doc(found, old.lock().ok().and_then(|mut o| o.take()), skip)
    });
    docs.extend(fresh.into_iter().flatten());
    docs.sort_by(|a, b| b.mtime.cmp(&a.mtime).then_with(|| a.path.cmp(&b.path)));
    Synced { changed }
}

pub fn passages(chat: &Chat) -> Vec<Passage> {
    let mut out: Vec<Passage> = Vec::new();
    let mut head: Option<Part> = None;
    let mut size = 0;
    for (i, m) in chat.messages.iter().enumerate() {
        if m.role == Role::Event {
            continue;
        }
        let msg = i as u32;
        if m.role == Role::User || out.is_empty() {
            head = (m.role == Role::User).then(|| Part { msg, from: 0, to: cut(&m.text, HEAD_MAX).len() as u32 });
            out.push(Passage { parts: Vec::new() });
            size = 0;
        }
        let mut at = 0;
        while at < m.text.len() {
            let len = piece_end(&m.text[at..], PIECE_MAX);
            if size > 0 && size + len > PASSAGE_MAX {
                let parts: Vec<Part> = head.iter().map(|h| Part { ..*h }).collect();
                size = parts.iter().map(|p| p.to as usize).sum();
                out.push(Passage { parts });
            }
            if let Some(p) = out.last_mut() {
                match p.parts.last_mut() {
                    Some(last) if last.msg == msg && last.to as usize == at => last.to = (at + len) as u32,
                    _ => p.parts.push(Part { msg, from: at as u32, to: (at + len) as u32 }),
                }
            }
            size += len;
            at += len;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transcript::Message;
    use std::io::Write;

    fn message(role: Role, text: &str) -> Message {
        Message { role, uuid: "u".into(), ts: 1, text: text.into() }
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("bd-recall-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("p")).unwrap();
        dir
    }

    fn line(text: &str) -> String {
        format!("{{\"type\":\"user\",\"message\":{{\"content\":\"{text}\"}},\"uuid\":\"u\",\"cwd\":\"/w/a\",\"timestamp\":\"2026-01-01T00:00:00.000Z\"}}\n")
    }

    fn append(path: &Path, text: &str) {
        fs::OpenOptions::new().append(true).create(true).open(path).unwrap().write_all(text.as_bytes()).unwrap();
    }

    fn texts(docs: &[Doc]) -> Vec<String> {
        docs.iter().flat_map(|d| d.chat.messages.iter().map(|m| m.text.to_string())).collect()
    }

    #[test]
    fn follows_a_transcript() {
        let dir = temp("follow");
        let roots = [Root { account: "a".into(), dir: dir.to_str().unwrap().into() }];
        let file = dir.join("p/one.jsonl");
        let mut docs = Vec::new();
        append(&file, &line("first"));
        assert_eq!(sync(&mut docs, &roots, &[]).changed, 1);
        assert_eq!(sync(&mut docs, &roots, &[]).changed, 0);

        let (a, b) = (line("second"), line("third"));
        append(&file, &a);
        append(&file, &b[..40]);
        sync(&mut docs, &roots, &[]);
        assert_eq!(texts(&docs), ["first", "second"]);
        append(&file, &b[40..]);
        sync(&mut docs, &roots, &[]);
        assert_eq!(texts(&docs), ["first", "second", "third"]);

        fs::write(&file, line("rewritten in place, and longer than everything that was in the file before it was changed") + &line("x").repeat(9)).unwrap();
        sync(&mut docs, &roots, &[]);
        assert_eq!(docs[0].chat.messages.len(), 10);
        fs::write(&file, line("short")).unwrap();
        sync(&mut docs, &roots, &[]);
        assert_eq!(texts(&docs), ["short"]);

        assert_eq!(sync(&mut docs, &roots, &["/w".into()]).changed, 1);
        assert!(texts(&docs).is_empty());
        append(&file, &line("while skipped"));
        sync(&mut docs, &roots, &["/w".into()]);
        sync(&mut docs, &roots, &["/w/ab".into()]);
        assert_eq!(texts(&docs), ["short", "while skipped"]);

        fs::remove_file(&file).unwrap();
        assert_eq!(sync(&mut docs, &roots, &[]).changed, 1);
        assert!(docs.is_empty());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn leaves_subagents_out_and_counts_a_shared_file_once() {
        let dir = temp("walk");
        fs::create_dir_all(dir.join("p/one/subagents")).unwrap();
        append(&dir.join("p/one.jsonl"), &line("kept"));
        append(&dir.join("p/one/subagents/agent.jsonl"), &line("not kept"));
        std::os::unix::fs::symlink(&dir, dir.join("loop")).unwrap();
        let d = dir.to_str().unwrap().to_string();
        let roots = [Root { account: "a".into(), dir: d.clone() }, Root { account: "b".into(), dir: d }];
        let mut docs = Vec::new();
        sync(&mut docs, &roots, &[]);
        assert_eq!(texts(&docs), ["kept"]);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_long_answer_is_split_under_its_prompt() {
        let chat = Chat {
            messages: vec![
                message(Role::Assistant, "before any prompt"),
                message(Role::User, "the question"),
                message(Role::Event, "noise"),
                message(Role::Assistant, &"š word ".repeat(2000)),
                message(Role::User, "next"),
            ],
            ..Chat::default()
        };
        let all = passages(&chat);
        assert_eq!(all.len(), 5);
        assert_eq!(all[0].parts.len(), 1);
        for p in &all[1..4] {
            assert_eq!(p.parts[0].msg, 1);
            assert!(p.parts.iter().map(|x| x.to - x.from).sum::<u32>() <= PASSAGE_MAX as u32);
            for x in &p.parts {
                assert!(chat.messages[x.msg as usize].text.get(x.from as usize..x.to as usize).is_some());
            }
        }
        let long: u32 = all[1..4].iter().flat_map(|p| &p.parts).filter(|x| x.msg == 3).map(|x| x.to - x.from).sum();
        assert_eq!(long as usize, chat.messages[3].text.len());
    }
}
