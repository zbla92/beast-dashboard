use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use crate::index::{hash, passages, spread, Doc};
use crate::transcript::{Chat, Message, Role};

const MAGIC: &[u8; 8] = b"BDRECALL";
const VERSION: u32 = 1;
const HEADER: usize = 28;

fn put(out: &mut Vec<u8>, n: u64) {
    out.extend_from_slice(&n.to_le_bytes());
}

fn put_str(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(&(s.len() as u32).to_le_bytes());
    out.extend_from_slice(s.as_bytes());
}

fn put_opt(out: &mut Vec<u8>, s: Option<&str>) {
    out.push(u8::from(s.is_some()));
    if let Some(s) = s {
        put_str(out, s);
    }
}

struct Reader<'a> {
    b: &'a [u8],
}

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let (head, rest) = (self.b.get(..n)?, self.b.get(n..)?);
        self.b = rest;
        Some(head)
    }

    fn u8(&mut self) -> Option<u8> {
        self.take(1).map(|b| b[0])
    }

    fn u32(&mut self) -> Option<u32> {
        self.take(4)?.try_into().ok().map(u32::from_le_bytes)
    }

    fn u64(&mut self) -> Option<u64> {
        self.take(8)?.try_into().ok().map(u64::from_le_bytes)
    }

    fn str(&mut self) -> Option<&'a str> {
        let n = self.u32()? as usize;
        std::str::from_utf8(self.take(n)?).ok()
    }

    fn opt(&mut self) -> Option<Option<String>> {
        match self.u8()? {
            0 => Some(None),
            _ => self.str().map(|s| Some(s.to_string())),
        }
    }
}

fn encode(docs: &[Doc], built_at: i64) -> Vec<u8> {
    let mut out = Vec::new();
    put(&mut out, built_at as u64);
    put(&mut out, docs.len() as u64);
    for d in docs {
        put_str(&mut out, &d.path);
        put_str(&mut out, &d.account);
        for n in [d.dev, d.ino, d.size, d.mtime as u64, d.offset, d.tail] {
            put(&mut out, n);
        }
        out.push(u8::from(d.skipped));
        put_opt(&mut out, d.chat.title.as_deref());
        put_opt(&mut out, d.chat.cwd.as_deref());
        put(&mut out, d.chat.messages.len() as u64);
        for m in &d.chat.messages {
            out.push(m.role as u8);
            put(&mut out, m.ts as u64);
            put_str(&mut out, &m.uuid);
            put_str(&mut out, &m.text);
        }
    }
    out
}

fn decode(b: &[u8]) -> Option<(Vec<Doc>, i64)> {
    let mut r = Reader { b };
    let built_at = r.u64()? as i64;
    let count = r.u64()?;
    let mut docs = Vec::new();
    for _ in 0..count {
        let mut d = Doc { path: r.str()?.to_string(), account: r.str()?.to_string(), ..Doc::default() };
        d.dev = r.u64()?;
        d.ino = r.u64()?;
        d.size = r.u64()?;
        d.mtime = r.u64()? as i64;
        d.offset = r.u64()?;
        d.tail = r.u64()?;
        d.skipped = r.u8()? != 0;
        d.chat = Chat { title: r.opt()?, cwd: r.opt()?, messages: Vec::new() };
        for _ in 0..r.u64()? {
            let role = Role::from_byte(r.u8()?)?;
            let ts = r.u64()? as i64;
            d.chat.messages.push(Message { role, ts, uuid: r.str()?.into(), text: r.str()?.into() });
        }
        docs.push(d);
    }
    let mut split = spread(docs.len(), |i| (i, passages(&docs[i].chat)));
    for (i, p) in split.drain(..) {
        docs[i].passages = p;
    }
    r.b.is_empty().then_some((docs, built_at))
}

pub fn save(file: &Path, docs: &[Doc], built_at: i64) -> io::Result<()> {
    let body = encode(docs, built_at);
    let tmp = file.with_extension(format!("tmp-{}", std::process::id()));
    let written = (|| {
        let mut f = OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(&tmp)?;
        f.write_all(MAGIC)?;
        f.write_all(&VERSION.to_le_bytes())?;
        f.write_all(&(body.len() as u64).to_le_bytes())?;
        f.write_all(&hash(&body).to_le_bytes())?;
        f.write_all(&body)?;
        f.sync_all()?;
        fs::rename(&tmp, file)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    written
}

pub fn load(file: &Path) -> Option<(Vec<Doc>, i64)> {
    let b = fs::read(file).ok()?;
    let mut r = Reader { b: b.get(..HEADER)? };
    if r.take(8)? != MAGIC || r.u32()? != VERSION {
        return None;
    }
    let (len, sum) = (r.u64()?, r.u64()?);
    let body = &b[HEADER..];
    if body.len() as u64 != len || hash(body) != sum {
        return None;
    }
    decode(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn doc() -> Doc {
        let messages = vec![Message { role: Role::User, uuid: "u1".into(), ts: -5, text: "đubrivo".into() }];
        Doc { path: "/a.jsonl".into(), account: "x".into(), size: 7, offset: 5, tail: 9, chat: Chat { title: Some("t".into()), cwd: None, messages }, ..Doc::default() }
    }

    #[test]
    fn keeps_everything_and_refuses_damage() {
        let file = std::env::temp_dir().join(format!("bd-recall-store-{}.bin", std::process::id()));
        save(&file, &[doc(), doc()], 42).unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let (docs, at) = load(&file).unwrap();
        assert_eq!((docs.len(), at), (2, 42));
        assert_eq!(docs[1].chat, doc().chat);
        assert_eq!((docs[1].size, docs[1].offset, docs[1].tail, docs[1].passages.len()), (7, 5, 9, 1));

        let good = fs::read(&file).unwrap();
        for i in 0..good.len() {
            let mut bad = good.clone();
            bad[i] ^= 0x10;
            fs::write(&file, &bad).unwrap();
            assert!(load(&file).is_none(), "byte {i}");
            fs::write(&file, &good[..i]).unwrap();
            assert!(load(&file).is_none(), "cut at {i}");
        }
        fs::remove_file(&file).unwrap();
        assert!(load(&file).is_none());
    }
}
