//! Minimal JSON-with-comments support for `settings.json` / `keybindings.json`.
//!
//! Comments (`//`, `/* */`) and trailing commas are blanked out with spaces
//! (newlines kept), so byte offsets and line/column numbers reported by
//! `serde_json` still point at the user's original text.

/// Returns `src` with comments and trailing commas replaced by whitespace.
pub fn strip(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = bytes.to_vec();
    let mut i = 0;
    // Index of the last comma seen outside strings, cleared by any other
    // significant character. Used to drop trailing commas.
    let mut pending_comma: Option<usize> = None;

    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                pending_comma = None;
                i += 1;
                while i < bytes.len() {
                    match bytes[i] {
                        b'\\' => i += 2,
                        b'"' => {
                            i += 1;
                            break;
                        }
                        _ => i += 1,
                    }
                }
                continue;
            }
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                while i < bytes.len() && bytes[i] != b'\n' {
                    out[i] = b' ';
                    i += 1;
                }
                continue;
            }
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                out[i] = b' ';
                out[i + 1] = b' ';
                i += 2;
                while i < bytes.len() {
                    if bytes[i] == b'*' && bytes.get(i + 1) == Some(&b'/') {
                        out[i] = b' ';
                        out[i + 1] = b' ';
                        i += 2;
                        break;
                    }
                    if bytes[i] != b'\n' && bytes[i] != b'\r' {
                        out[i] = b' ';
                    }
                    i += 1;
                }
                continue;
            }
            b',' => pending_comma = Some(i),
            b'}' | b']' => {
                if let Some(c) = pending_comma.take() {
                    out[c] = b' ';
                }
            }
            b' ' | b'\t' | b'\n' | b'\r' => {}
            _ => pending_comma = None,
        }
        i += 1;
    }
    // Only ASCII bytes were replaced with ASCII spaces, so UTF-8 stays valid.
    String::from_utf8(out).expect("strip preserves UTF-8")
}

/// Parse error with a 1-based position in the original text.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ParseError {
    pub message: String,
    pub line: usize,
    pub column: usize,
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "line {}, column {}: {}", self.line, self.column, self.message)
    }
}

/// Parse JSONC into any deserializable type.
pub fn from_str<T: serde::de::DeserializeOwned>(src: &str) -> Result<T, ParseError> {
    serde_json::from_str(&strip(src)).map_err(|e| ParseError {
        // serde_json appends " at line X column Y"; we report those separately.
        message: e.to_string().split(" at line ").next().unwrap_or_default().to_string(),
        line: e.line(),
        column: e.column(),
    })
}

/// Set a top-level key of a JSONC object to `value` (JSON text), keeping
/// every comment and the rest of the formatting. Adds the key at the end when
/// it is missing. Errors when `src` isn't an object.
pub fn set_top_level(src: &str, key: &str, value: &str) -> Result<String, String> {
    let clean = strip(src);
    let b = clean.as_bytes();
    let skip_ws = |mut i: usize| {
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        i
    };
    let string_end = |mut i: usize| {
        // `i` is at the opening quote; returns the index after the closing one.
        i += 1;
        while i < b.len() {
            match b[i] {
                b'\\' => i += 2,
                b'"' => return i + 1,
                _ => i += 1,
            }
        }
        b.len()
    };
    let mut i = skip_ws(0);
    if b.get(i) != Some(&b'{') {
        return Err("settings.json must be a JSON object".into());
    }
    i += 1;
    let mut last_value_end: Option<usize> = None;
    loop {
        i = skip_ws(i);
        match b.get(i) {
            None => return Err("settings.json is not closed".into()),
            Some(b'}') => break,
            Some(b',') => {
                i += 1;
                continue;
            }
            Some(b'"') => {}
            Some(_) => return Err("unexpected text in settings.json".into()),
        }
        let key_end = string_end(i);
        let name = &clean[i + 1..key_end.saturating_sub(1)];
        i = skip_ws(key_end);
        if b.get(i) != Some(&b':') {
            return Err("expected ':' in settings.json".into());
        }
        let start = skip_ws(i + 1);
        let mut j = start;
        let mut depth = 0i32;
        while j < b.len() {
            match b[j] {
                b'"' => {
                    j = string_end(j);
                    continue;
                }
                b'{' | b'[' => depth += 1,
                b'}' | b']' if depth == 0 => break,
                b'}' | b']' => depth -= 1,
                b',' if depth == 0 => break,
                _ => {}
            }
            j += 1;
        }
        let mut end = j;
        while end > start && b[end - 1].is_ascii_whitespace() {
            end -= 1;
        }
        if name == key {
            return Ok(format!("{}{}{}", &src[..start], value, &src[end..]));
        }
        last_value_end = Some(end);
        i = j;
    }
    let entry = format!("\"{key}\": {value}");
    Ok(match last_value_end {
        Some(at) => format!("{},\n  {}{}", &src[..at], entry, &src[at..]),
        None => format!("{}\n  {}\n{}", &src[..i], entry, &src[i..]),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn strips_line_and_block_comments() {
        let v: Value = from_str("{ // hi\n \"a\": 1, /* b \n c */ \"b\": \"//not\" }").unwrap();
        assert_eq!(v, json!({"a": 1, "b": "//not"}));
    }

    #[test]
    fn strips_trailing_commas() {
        let v: Value = from_str("{\"a\": [1, 2,], \"b\": {\"c\": 1,},}").unwrap();
        assert_eq!(v, json!({"a": [1, 2], "b": {"c": 1}}));
    }

    #[test]
    fn keeps_escaped_quotes_in_strings() {
        let v: Value = from_str(r#"{"a": "x\"/*y*/", }"#).unwrap();
        assert_eq!(v, json!({"a": "x\"/*y*/"}));
    }

    #[test]
    fn reports_original_line_numbers() {
        let src = "{\n  // comment\n  \"a\": 1\n  \"b\": 2\n}";
        let err = from_str::<Value>(src).unwrap_err();
        assert_eq!(err.line, 4);
        assert!(err.message.contains("expected"), "{}", err.message);
    }

    #[test]
    fn preserves_utf8() {
        let v: Value = from_str("{\"name\": \"Claude – Backend\" /* ünïcode */}").unwrap();
        assert_eq!(v, json!({"name": "Claude – Backend"}));
    }

    #[test]
    fn sets_keys_keeping_comments() {
        let src = "{\n  // Theme\n  \"theme\": \"minimal-dark\", // default\n  \"a\": [1, /* x */ 2],\n  \"s\": \"}\"\n}\n";
        let out = set_top_level(src, "theme", "\"nord\"").unwrap();
        assert_eq!(out, src.replace("\"minimal-dark\"", "\"nord\""));
        let out = set_top_level(src, "a", "[]").unwrap();
        assert!(out.contains("\"a\": [],"), "{out}");
        let out = set_top_level(src, "new", "true").unwrap();
        assert!(out.contains("\"s\": \"}\",\n  \"new\": true\n}"), "{out}");
        let v: Value = from_str(&out).unwrap();
        assert_eq!(v["new"], json!(true));
        assert_eq!(set_top_level("{}", "k", "1").unwrap(), "{\n  \"k\": 1\n}");
        assert_eq!(set_top_level("{\"a\": 1,}", "b", "2").unwrap(), "{\"a\": 1,\n  \"b\": 2,}");
        assert!(set_top_level("[1]", "k", "1").is_err());
    }
}
