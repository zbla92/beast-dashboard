use crate::json;
use crate::text::cut;

pub const SHELL_MAX: usize = 4_000;
pub const TEXT_MAX: usize = 64_000;
pub const TITLE_MAX: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
    Shell,
    Event,
}

impl Role {
    pub fn name(self) -> &'static str {
        match self {
            Role::User => "user",
            Role::Assistant => "assistant",
            Role::Shell => "shell",
            Role::Event => "event",
        }
    }

    pub fn from_byte(b: u8) -> Option<Role> {
        [Role::User, Role::Assistant, Role::Shell, Role::Event].into_iter().find(|r| *r as u8 == b)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Message {
    pub role: Role,
    pub uuid: Box<str>,
    pub ts: i64,
    pub text: Box<str>,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Chat {
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub messages: Vec<Message>,
}

enum Content {
    Text(String),
    Blocks(Vec<Option<String>>),
}

impl Content {
    fn read(raw: &[u8]) -> Option<Content> {
        if raw.first() == Some(&b'"') {
            return json::string(raw).map(Content::Text);
        }
        let blocks = json::items(raw)?
            .into_iter()
            .map(|r| {
                let (mut is_text, mut text) = (false, None);
                json::fields(&raw[r], |k, v| {
                    match k {
                        b"type" => is_text = v == b"\"text\"",
                        b"text" => text = Some(v),
                        _ => {}
                    }
                    true
                });
                text.filter(|_| is_text).and_then(json::string)
            })
            .collect();
        Some(Content::Blocks(blocks))
    }

    fn text(self) -> String {
        match self {
            Content::Text(s) => s,
            Content::Blocks(b) => join(&b),
        }
    }
}

fn join(blocks: &[Option<String>]) -> String {
    let texts: Vec<&str> = blocks.iter().flatten().filter(|t| !t.is_empty()).map(String::as_str).collect();
    texts.join("\n")
}

fn tag<'a>(t: &'a str, name: &str) -> &'a str {
    let open = format!("<{name}>");
    let Some(start) = t.find(&open).map(|i| i + open.len()) else { return "" };
    t[start..].find(&format!("</{name}>")).map_or("", |end| t[start..start + end].trim())
}

fn squeeze(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn without_reminders(t: &str) -> String {
    const OPEN: &str = "<system-reminder>";
    const CLOSE: &str = "</system-reminder>";
    let mut out = String::with_capacity(t.len());
    let mut rest = t;
    while let Some(a) = rest.find(OPEN) {
        let Some(b) = rest[a..].find(CLOSE) else { break };
        out.push_str(&rest[..a]);
        rest = &rest[a + b + CLOSE.len()..];
    }
    out.push_str(rest);
    out
}

fn without_paste_tags(t: &str) -> String {
    let mut out = String::with_capacity(t.len());
    let mut rest = t;
    while let Some(a) = rest.find('<') {
        let after = &rest[a + 1..];
        let name = after.strip_prefix('/').unwrap_or(after);
        match name.starts_with("pasted_content").then(|| after.find('>')).flatten() {
            Some(end) => {
                out.push_str(&rest[..a]);
                rest = &after[end + 1..];
            }
            None => {
                out.push_str(&rest[..a + 1]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn shell_output(t: &str) -> String {
    format!("{}\n{}", tag(t, "bash-stdout"), tag(t, "bash-stderr")).trim().to_string()
}

fn is_output(t: &str) -> bool {
    t.starts_with("<bash-stdout>") || t.starts_with("<bash-stderr>")
}

fn classify(raw: &str, origin: Option<&str>) -> Option<(Role, String)> {
    let clean = without_reminders(raw);
    let t = clean.trim();
    if origin == Some("task-notification") || t.starts_with("<task-notification>") {
        let summary = [tag(t, "summary"), tag(t, "description"), "background task finished"].into_iter().find(|s| !s.is_empty())?;
        return Some((Role::Event, squeeze(summary)));
    }
    if t.starts_with("[Request interrupted by user") {
        return None;
    }
    if t.starts_with("<bash-input>") {
        return Some((Role::Shell, format!("$ {}", tag(t, "bash-input"))));
    }
    if is_output(t) {
        return Some((Role::Shell, shell_output(t))).filter(|(_, s)| !s.is_empty());
    }
    if t.starts_with("<local-command-caveat>") || t.starts_with("<local-command-stdout>") {
        return None;
    }
    if t.starts_with("<command-name>") || (t.starts_with("<command-message>") && t.contains("<command-name>")) {
        let name = tag(t, "command-name");
        return (!name.is_empty()).then(|| (Role::User, format!("{name} {}", tag(t, "command-args")).trim().to_string()));
    }
    let plain = without_paste_tags(t);
    let t = plain.trim();
    if t.is_empty() {
        return None;
    }
    match origin {
        Some(o) if o != "human" => Some((Role::Event, squeeze(t).chars().take(300).collect())),
        None if t.starts_with('<') => None,
        _ => Some((Role::User, t.to_string())),
    }
}

fn user_messages(content: Content, origin: Option<&str>) -> Vec<(Role, String)> {
    let mut out = Vec::new();
    let text = match content {
        Content::Text(s) => s,
        Content::Blocks(blocks) => {
            let at = |i: usize| blocks.get(i).and_then(Option::as_deref).unwrap_or("");
            let mut i = 0;
            while at(i).starts_with("<bash-input>") && is_output(at(i + 1)) {
                let run = format!("$ {}\n{}", tag(at(i), "bash-input"), shell_output(at(i + 1)));
                out.push((Role::Shell, run.trim().to_string()));
                i += 2;
            }
            join(&blocks[i..])
        }
    };
    out.extend(classify(&text, origin));
    out
}

pub fn time_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' || b[b.len() - 1] != b'Z' {
        return None;
    }
    let num = |from: usize, to: usize| -> Option<i64> {
        b[from..to].iter().try_fold(0i64, |n, c| c.is_ascii_digit().then(|| n * 10 + i64::from(c - b'0')))
    };
    let (y, m, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let ms = if b[19] == b'.' && b.len() >= 24 { num(20, 23)? } else { 0 };
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + (153 * m + 2) / 5 + d - 1;
    let days = era * 146_097 + doe - 719_468;
    Some((((days * 24 + num(11, 13)?) * 60 + num(14, 16)?) * 60 + num(17, 19)?) * 1000 + ms)
}

fn origin_of(raw: &[u8]) -> Option<String> {
    json::parse(raw)?.str("kind").map(str::to_string)
}

pub fn read_line(line: &[u8], chat: &mut Chat) {
    let mut kind: &[u8] = b"";
    let (mut message, mut attachment, mut origin, mut uuid, mut ts, mut cwd, mut title) = (None, None, None, None, None, None, None);
    let mut hidden = false;
    let whole = json::fields(line, |k, v| {
        match k {
            b"type" => {
                kind = v;
                return matches!(v, b"\"user\"" | b"\"assistant\"" | b"\"attachment\"" | b"\"ai-title\"" | b"\"system\"");
            }
            b"message" => message = Some(v),
            b"attachment" => attachment = Some(v),
            b"origin" => origin = Some(v),
            b"uuid" => uuid = Some(v),
            b"timestamp" => ts = Some(v),
            b"cwd" => cwd = Some(v),
            b"aiTitle" => title = Some(v),
            b"isSidechain" | b"isMeta" | b"isCompactSummary" => hidden |= v == b"true",
            _ => {}
        }
        true
    });
    if whole.is_none() {
        return;
    }
    if kind == b"\"ai-title\"" {
        if let Some(t) = title.and_then(json::string) {
            chat.title = Some(cut(&t, TITLE_MAX).to_string());
        }
        return;
    }
    if chat.cwd.is_none() {
        chat.cwd = cwd.and_then(json::string).filter(|c| !c.is_empty());
    }
    if hidden {
        return;
    }
    let content = || {
        let mut raw = None;
        json::fields(message?, |k, v| {
            if k == b"content" {
                raw = Some(v);
            }
            true
        });
        Content::read(raw?)
    };
    let found = match kind {
        b"\"assistant\"" => {
            let text = content().map(Content::text).unwrap_or_default();
            if text.trim().is_empty() {
                return;
            }
            vec![(Role::Assistant, text)]
        }
        b"\"user\"" => {
            let Some(c) = content() else { return };
            let kind = origin.and_then(origin_of);
            user_messages(c, kind.as_deref())
        }
        b"\"attachment\"" => queued(attachment),
        _ => return,
    };
    if found.is_empty() {
        return;
    }
    let uuid = uuid.and_then(json::string).unwrap_or_default();
    let ts = ts.and_then(json::string).and_then(|t| time_ms(&t)).unwrap_or(0);
    for (role, text) in found {
        let max = if role == Role::Shell { SHELL_MAX } else { TEXT_MAX };
        chat.messages.push(Message { role, uuid: uuid.as_str().into(), ts, text: cut(&text, max).into() });
    }
}

fn queued(attachment: Option<&[u8]>) -> Vec<(Role, String)> {
    let Some(raw) = attachment else { return Vec::new() };
    let (mut command, mut typed, mut from, mut prompt) = (false, false, None, None);
    json::fields(raw, |k, v| {
        match k {
            b"type" => command = v == b"\"queued_command\"",
            b"commandMode" => typed = v == b"\"prompt\"",
            b"origin" => from = Some(v),
            b"prompt" => prompt = Some(v),
            _ => {}
        }
        true
    });
    let human = match from {
        Some(o) => origin_of(o).as_deref() == Some("human"),
        None => typed,
    };
    if !command || !human {
        return Vec::new();
    }
    prompt.and_then(Content::read).map(|c| user_messages(c, Some("human"))).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times() {
        assert_eq!(time_ms("2026-01-02T03:05:01.250Z"), Some(1_767_323_101_250));
        assert_eq!(time_ms("2024-02-29T00:00:00Z"), Some(1_709_164_800_000));
        assert_eq!(time_ms("yesterday"), None);
        assert_eq!(time_ms("2026-01-02T03:05:01.2š0Z"), None);
    }

    #[test]
    fn paste_tags_go_and_other_tags_stay() {
        assert_eq!(without_paste_tags("<pasted_content id=\"a\">x < y</pasted_content id=\"a\"> <b>"), "x < y <b>");
        assert_eq!(without_paste_tags("a <pasted_content never closed"), "a <pasted_content never closed");
    }
}
