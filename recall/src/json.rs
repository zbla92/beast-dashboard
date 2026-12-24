use std::fmt::Write as _;
use std::ops::Range;

const MAX_DEPTH: usize = 64;

#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    Obj(Vec<(String, Json)>),
}

impl Json {
    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(fields) => fields.iter().rev().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn str(&self, key: &str) -> Option<&str> {
        match self.get(key) {
            Some(Json::Str(s)) => Some(s),
            _ => None,
        }
    }

    pub fn num(&self, key: &str) -> Option<f64> {
        match self.get(key) {
            Some(Json::Num(n)) => Some(*n),
            _ => None,
        }
    }

    pub fn arr(&self, key: &str) -> Option<&[Json]> {
        match self.get(key) {
            Some(Json::Arr(a)) => Some(a),
            _ => None,
        }
    }
}

pub fn find_either(b: &[u8], from: usize, x: u8, y: u8) -> Option<usize> {
    let mut i = from;
    while let Some(chunk) = b.get(i..i + 32) {
        let mut hit = false;
        for &c in chunk {
            hit |= (c == x) | (c == y);
        }
        if hit {
            break;
        }
        i += 32;
    }
    b.get(i..)?.iter().position(|&c| c == x || c == y).map(|p| i + p)
}

fn space(b: &[u8], mut i: usize) -> usize {
    while matches!(b.get(i), Some(b' ' | b'\t' | b'\r' | b'\n')) {
        i += 1;
    }
    i
}

fn string_end(b: &[u8], open: usize) -> Option<usize> {
    let mut i = open + 1;
    loop {
        i = find_either(b, i, b'"', b'\\')?;
        if b[i] == b'"' {
            return Some(i + 1);
        }
        i += 2;
    }
}

fn value_end(b: &[u8], start: usize) -> Option<usize> {
    match b.get(start)? {
        b'"' => string_end(b, start),
        b'{' | b'[' => {
            let mut depth = 0usize;
            let mut i = start;
            loop {
                match b.get(i)? {
                    b'"' => {
                        i = string_end(b, i)?;
                        continue;
                    }
                    b'{' | b'[' => depth += 1,
                    b'}' | b']' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some(i + 1);
                        }
                    }
                    _ => {}
                }
                i += 1;
            }
        }
        b',' | b':' | b'}' | b']' => None,
        _ => {
            let rest = &b[start..];
            let len = rest
                .iter()
                .position(|c| matches!(c, b',' | b'}' | b']' | b' ' | b'\t' | b'\r' | b'\n'))
                .unwrap_or(rest.len());
            Some(start + len)
        }
    }
}

pub fn fields<'a>(b: &'a [u8], mut each: impl FnMut(&'a [u8], &'a [u8]) -> bool) -> Option<()> {
    let mut i = space(b, 0);
    if b.get(i) != Some(&b'{') {
        return None;
    }
    i = space(b, i + 1);
    if b.get(i) == Some(&b'}') {
        return Some(());
    }
    loop {
        if b.get(i) != Some(&b'"') {
            return None;
        }
        let key_end = string_end(b, i)?;
        let key = &b[i + 1..key_end - 1];
        i = space(b, key_end);
        if b.get(i) != Some(&b':') {
            return None;
        }
        i = space(b, i + 1);
        let end = value_end(b, i)?;
        if !each(key, &b[i..end]) {
            return Some(());
        }
        i = space(b, end);
        match b.get(i)? {
            b',' => i = space(b, i + 1),
            b'}' => return (space(b, i + 1) == b.len()).then_some(()),
            _ => return None,
        }
    }
}

pub fn items(b: &[u8]) -> Option<Vec<Range<usize>>> {
    let mut out = Vec::new();
    let mut i = space(b, 0);
    if b.get(i) != Some(&b'[') {
        return None;
    }
    i = space(b, i + 1);
    if b.get(i) == Some(&b']') {
        return Some(out);
    }
    loop {
        let end = value_end(b, i)?;
        out.push(i..end);
        i = space(b, end);
        match b.get(i)? {
            b',' => i = space(b, i + 1),
            b']' => return Some(out),
            _ => return None,
        }
    }
}

fn hex4(b: &[u8], at: usize) -> Option<u32> {
    let h = b.get(at..at + 4)?;
    if !h.iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    u32::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()
}

pub fn string(raw: &[u8]) -> Option<String> {
    if raw.len() < 2 || raw[0] != b'"' || raw[raw.len() - 1] != b'"' {
        return None;
    }
    let b = &raw[1..raw.len() - 1];
    let mut out = String::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let next = find_either(b, i, b'\\', b'\\').unwrap_or(b.len());
        out.push_str(&String::from_utf8_lossy(&b[i..next]));
        if next == b.len() {
            break;
        }
        i = next + 2;
        match b.get(next + 1)? {
            b'"' => out.push('"'),
            b'\\' => out.push('\\'),
            b'/' => out.push('/'),
            b'b' => out.push('\u{8}'),
            b'f' => out.push('\u{c}'),
            b'n' => out.push('\n'),
            b'r' => out.push('\r'),
            b't' => out.push('\t'),
            b'u' => {
                let hi = hex4(b, i)?;
                i += 4;
                let mut code = hi;
                if (0xD800..0xDC00).contains(&hi) && b.get(i..i + 2) == Some(b"\\u") {
                    if let Some(lo) = hex4(b, i + 2).filter(|lo| (0xDC00..0xE000).contains(lo)) {
                        code = 0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00);
                        i += 6;
                    }
                }
                out.push(char::from_u32(code).unwrap_or('\u{FFFD}'));
            }
            _ => return None,
        }
    }
    Some(out)
}

pub fn parse(b: &[u8]) -> Option<Json> {
    let start = space(b, 0);
    let end = value_end(b, start)?;
    if space(b, end) != b.len() {
        return None;
    }
    value(&b[start..end], 0)
}

fn value(b: &[u8], depth: usize) -> Option<Json> {
    if depth > MAX_DEPTH {
        return None;
    }
    match b.first()? {
        b'"' => string(b).map(Json::Str),
        b'{' => {
            let mut out = Vec::new();
            let mut ok = true;
            fields(b, |k, v| {
                let key = string_of_key(k);
                match (key, value(v, depth + 1)) {
                    (Some(k), Some(v)) => out.push((k, v)),
                    _ => ok = false,
                }
                ok
            })?;
            ok.then_some(Json::Obj(out))
        }
        b'[' => items(b)?
            .into_iter()
            .map(|r| value(&b[r], depth + 1))
            .collect::<Option<Vec<_>>>()
            .map(Json::Arr),
        b't' => (b == b"true").then_some(Json::Bool(true)),
        b'f' => (b == b"false").then_some(Json::Bool(false)),
        b'n' => (b == b"null").then_some(Json::Null),
        _ => std::str::from_utf8(b).ok()?.parse().ok().map(Json::Num),
    }
}

fn string_of_key(k: &[u8]) -> Option<String> {
    let mut quoted = Vec::with_capacity(k.len() + 2);
    quoted.push(b'"');
    quoted.extend_from_slice(k);
    quoted.push(b'"');
    string(&quoted)
}

pub fn quote(out: &mut String, s: &str) {
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

pub fn quote_or_null(out: &mut String, s: Option<&str>) {
    match s {
        Some(s) => quote(out, s),
        None => out.push_str("null"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_values() {
        let j = parse(br#" {"a":[1,-2.5e1,true,null],"b":{"c":"x\ny \u0161 \ud83d\ude00 \ud83d"},"b2":""} "#).unwrap();
        assert_eq!(j.arr("a").unwrap()[1], Json::Num(-25.0));
        assert_eq!(j.get("b").unwrap().str("c"), Some("x\ny š 😀 \u{FFFD}"));
        assert_eq!(j.str("b2"), Some(""));
    }

    #[test]
    fn refuses_broken_input_without_a_panic() {
        let whole = r#"{"a":[1,{"b":"c\"\\\u0041"}],"d":"š"}"#.as_bytes();
        for n in 0..whole.len() {
            assert_eq!(parse(&whole[..n]), None, "cut at {n}");
        }
        for bad in ["{", "[1,]", "{\"a\"}", "{\"a\":}", "\"\\", "\"\\u12", "\"\\uZZZZ\"", "\"\\x\"", "{}x", "", "}", "nul", "{\"a\":1,}"] {
            assert_eq!(parse(bad.as_bytes()), None, "{bad}");
        }
    }

    #[test]
    fn deep_nesting_is_refused_not_a_stack_overflow() {
        let deep = "[".repeat(200_000) + &"]".repeat(200_000);
        assert_eq!(parse(deep.as_bytes()), None);
    }

    #[test]
    fn broken_utf8_is_replaced() {
        assert_eq!(string(b"\"a\xffb\"").unwrap(), "a\u{FFFD}b");
    }

    #[test]
    fn writes_what_it_reads() {
        let s = "a\"b\\c\n\t\u{1} š 😀";
        let mut out = String::new();
        quote(&mut out, s);
        assert_eq!(parse(out.as_bytes()), Some(Json::Str(s.into())));
    }
}
