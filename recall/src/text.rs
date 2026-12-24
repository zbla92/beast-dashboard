pub fn cut(s: &str, max: usize) -> &str {
    if s.len() <= max {
        return s;
    }
    let mut end = max;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

pub fn piece_end(s: &str, max: usize) -> usize {
    let head = cut(s, max);
    if head.len() == s.len() {
        return s.len();
    }
    let half = head.len() / 2;
    match head.rfind('\n').or_else(|| head.rfind(' ')) {
        Some(i) if i > half => i + 1,
        _ => head.len(),
    }
}

fn fold_char(c: char, out: &mut Vec<u8>) {
    let mut buf = [0u8; 4];
    for c in c.to_lowercase() {
        match c {
            'š' => out.push(b's'),
            'č' | 'ć' => out.push(b'c'),
            'ž' => out.push(b'z'),
            'đ' => out.extend_from_slice(b"dj"),
            c => out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes()),
        }
    }
}

pub fn fold_into(s: &str, out: &mut Vec<u8>) {
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        let run = b[i..].iter().position(|c| !c.is_ascii()).unwrap_or(b.len() - i);
        let from = out.len();
        out.extend_from_slice(&b[i..i + run]);
        out[from..].make_ascii_lowercase();
        i += run;
        for c in s[i..].chars().take_while(|c| !c.is_ascii()) {
            fold_char(c, out);
            i += c.len_utf8();
        }
    }
}

pub fn fold(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    fold_into(s, &mut out);
    out
}

pub fn unfold(s: &str, at: usize) -> usize {
    let mut folded = Vec::with_capacity(8);
    let mut seen = 0;
    for (i, c) in s.char_indices() {
        if c.is_ascii() {
            seen += 1;
        } else {
            folded.clear();
            fold_char(c, &mut folded);
            seen += folded.len();
        }
        if seen > at {
            return i;
        }
    }
    s.len()
}

pub fn is_word(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b >= 0x80
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folds_both_ways() {
        let s = "Đak ČUVA Žbun 日本";
        assert_eq!(String::from_utf8(fold(s)).unwrap(), "djak cuva zbun 日本");
        assert_eq!(&s[unfold(s, 5)..][..2], "Č");
        assert_eq!(unfold(s, 1), 0);
        assert_eq!(unfold(s, 1000), s.len());
    }

    #[test]
    fn pieces_never_split_a_letter() {
        let s = "š".repeat(100);
        assert_eq!(piece_end(&s, 33), 32);
        assert_eq!(piece_end("one two three", 9), 8);
        assert_eq!(piece_end("short", 9), 5);
    }
}
