use crate::{Error, ErrorKind, Limits, Span};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TriviaKind {
    Whitespace,
    LineComment,
    BlockComment,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LexemeKind {
    Identifier,
    Keyword,
    Number,
    String,
    Punctuation(char),
    Trivia(TriviaKind),
    Invalid,
    Eof,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Lexeme {
    pub kind: LexemeKind,
    pub span: Span,
    pub raw: String,
    pub cooked: Option<String>,
}

/// Byte-safe lexer retaining all source bytes as token or trivia lexemes.
pub struct Lexer<'a> {
    source: &'a str,
    offset: usize,
    limits: Limits,
    count: usize,
}

pub fn lex(source: &str) -> Result<Vec<Lexeme>, Error> {
    Lexer::new(source, Limits::default()).collect()
}

pub(crate) fn lex_with_limits(source: &str, limits: Limits) -> Result<Vec<Lexeme>, Error> {
    Lexer::new(source, limits).collect()
}

impl<'a> Lexer<'a> {
    pub fn new(source: &'a str, limits: Limits) -> Self {
        Self {
            source,
            offset: 0,
            limits,
            count: 0,
        }
    }
    pub fn collect(mut self) -> Result<Vec<Lexeme>, Error> {
        if self.source.len() > self.limits.max_input_bytes {
            return Err(err(
                ErrorKind::Limit,
                "resource-limit",
                "TLPS7001",
                Span::new(0, self.source.len()),
                "input byte limit exceeded",
            ));
        }
        if self.source.starts_with('\u{feff}') {
            return Err(err(
                ErrorKind::ByteOrderMark,
                "bom",
                "TLPS1002",
                Span::new(0, 3),
                "UTF-8 byte order mark is not permitted",
            ));
        }
        if let Some(i) = self.source.as_bytes().iter().position(|b| *b == 0) {
            return Err(err(
                ErrorKind::NulCharacter,
                "nul-character",
                "TLPS1003",
                Span::new(i, i + 1),
                "NUL character is not permitted",
            ));
        }
        let mut out = Vec::new();
        while self.offset < self.source.len() {
            self.count += 1;
            if self.count > self.limits.max_tokens {
                let mut error = err(
                    ErrorKind::Limit,
                    "resource-limit",
                    "TLPS7003",
                    Span::new(self.offset, self.offset),
                    "token limit exceeded",
                );
                error.phase = Some("syntax");
                return Err(error);
            }
            let start = self.offset;
            let b = self.source.as_bytes()[self.offset];
            let kind = if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
                self.offset += 1;
                while self.offset < self.source.len()
                    && matches!(
                        self.source.as_bytes()[self.offset],
                        b' ' | b'\t' | b'\r' | b'\n'
                    )
                {
                    self.offset += 1;
                }
                LexemeKind::Trivia(TriviaKind::Whitespace)
            } else if self.source[start..].starts_with("//") {
                self.offset += 2;
                while self.offset < self.source.len()
                    && self.source.as_bytes()[self.offset] != b'\n'
                {
                    self.offset += 1;
                }
                LexemeKind::Trivia(TriviaKind::LineComment)
            } else if self.source[start..].starts_with("/*") {
                self.offset += 2;
                if let Some(n) = self.source[self.offset..].find("*/") {
                    self.offset += n + 2;
                    LexemeKind::Trivia(TriviaKind::BlockComment)
                } else {
                    return Err(err(
                        ErrorKind::Lexical,
                        "unterminated-comment",
                        "TLPS1006",
                        Span::new(start, self.source.len()),
                        "unterminated block comment",
                    ));
                }
            } else if b == b'"' {
                self.offset += 1;
                let mut cooked = String::new();
                let mut closed = false;
                while self.offset < self.source.len() {
                    let c = self.source[self.offset..]
                        .chars()
                        .next()
                        .expect("valid UTF-8 boundary");
                    self.offset += c.len_utf8();
                    if c == '"' {
                        closed = true;
                        break;
                    }
                    if c == '\n' && self.offset == self.source.len() {
                        return Err(err(
                            ErrorKind::Lexical,
                            "unterminated-string",
                            "TLPS1005",
                            Span::new(start, self.offset),
                            "unterminated string",
                        ));
                    }
                    if c < ' ' {
                        return Err(err(
                            ErrorKind::Lexical,
                            "unescaped-control",
                            "TLPS1007",
                            Span::new(start, self.offset),
                            "unescaped control character",
                        ));
                    }
                    if c != '\\' {
                        cooked.push(c);
                        continue;
                    }
                    if self.offset >= self.source.len() {
                        break;
                    }
                    let e = self.source.as_bytes()[self.offset] as char;
                    self.offset += 1;
                    match e {
                        '"' => cooked.push('"'),
                        '\\' => cooked.push('\\'),
                        '/' => cooked.push('/'),
                        'b' => cooked.push('\u{8}'),
                        'f' => cooked.push('\u{c}'),
                        'n' => cooked.push('\n'),
                        'r' => cooked.push('\r'),
                        't' => cooked.push('\t'),
                        'x' | 'u' | 'U' => {
                            let n = if e == 'x' {
                                2
                            } else if e == 'u' {
                                4
                            } else {
                                8
                            };
                            if self.offset + n > self.source.len() {
                                return Err(err(
                                    ErrorKind::Lexical,
                                    "truncated-escape",
                                    "TLPS1009",
                                    Span::new(self.offset - 2, self.source.len()),
                                    "truncated numeric escape",
                                ));
                            }
                            let end = self.offset + n;
                            let h = self.source.get(self.offset..end);
                            if !h
                                .is_some_and(|digits| digits.bytes().all(|x| x.is_ascii_hexdigit()))
                            {
                                let mut span_end = end.min(self.source.len());
                                while !self.source.is_char_boundary(span_end) {
                                    span_end += 1;
                                }
                                return Err(err(
                                    ErrorKind::Lexical,
                                    "invalid-numeric-escape",
                                    "TLPS1011",
                                    Span::new(start, span_end),
                                    "invalid numeric escape",
                                ));
                            }
                            let h = h.expect("validated numeric escape slice");
                            self.offset = end;
                            let cp = u32::from_str_radix(h, 16).unwrap_or(0xD800);
                            let ch = char::from_u32(cp).ok_or_else(|| {
                                err(
                                    ErrorKind::Lexical,
                                    "non-scalar-escape",
                                    "TLPS1012",
                                    Span::new(start, self.offset),
                                    "escape is not a Unicode scalar value",
                                )
                            })?;
                            cooked.push(ch);
                        }
                        _ => {
                            return Err(err(
                                ErrorKind::Lexical,
                                "unknown-escape",
                                "TLPS1013",
                                Span::new(start, self.offset),
                                "unknown escape",
                            ))
                        }
                    }
                }
                if !closed {
                    return Err(err(
                        ErrorKind::Lexical,
                        "unterminated-string",
                        "TLPS1005",
                        Span::new(start, self.offset),
                        "unterminated string",
                    ));
                }
                if cooked.len() > self.limits.max_string_bytes {
                    return Err(err(
                        ErrorKind::Limit,
                        "resource-limit",
                        "TLPS7001",
                        Span::new(start, self.offset),
                        "string byte limit exceeded",
                    ));
                }
                out.push(Lexeme {
                    kind: LexemeKind::String,
                    span: Span::new(start, self.offset),
                    raw: self.source[start..self.offset].into(),
                    cooked: Some(cooked),
                });
                continue;
            } else if is_ident_start(b) {
                self.offset += 1;
                while self.offset < self.source.len()
                    && is_ident_continue(self.source.as_bytes()[self.offset])
                {
                    self.offset += 1;
                }
                let raw = &self.source[start..self.offset];
                if matches!(
                    raw,
                    "const" | "struct" | "type" | "enum" | "default" | "true" | "false" | "null"
                ) {
                    LexemeKind::Keyword
                } else {
                    if raw.len() > self.limits.max_identifier_bytes {
                        return Err(err(
                            ErrorKind::Limit,
                            "resource-limit",
                            "TLPS7001",
                            Span::new(start, self.offset),
                            "identifier byte limit exceeded",
                        ));
                    }
                    LexemeKind::Identifier
                }
            } else if b >= 0x80 {
                let c = self.source[start..]
                    .chars()
                    .next()
                    .expect("valid UTF-8 boundary");
                self.offset += c.len_utf8();
                return Err(err(
                    ErrorKind::Lexical,
                    "non-ascii-identifier",
                    "TLPS1004",
                    Span::new(start, self.offset),
                    "non-ASCII identifier character is not permitted",
                ));
            } else if b.is_ascii_digit()
                || b == b'-'
                    && self
                        .source
                        .as_bytes()
                        .get(self.offset + 1)
                        .is_some_and(u8::is_ascii_digit)
                || matches!(b, b'.' | b'+')
                    && self
                        .source
                        .as_bytes()
                        .get(self.offset + 1)
                        .is_some_and(u8::is_ascii_digit)
            {
                self.offset += 1;
                while self.offset < self.source.len()
                    && (self.source.as_bytes()[self.offset].is_ascii_digit()
                        || self.source.as_bytes()[self.offset].is_ascii_alphabetic()
                        || self.source.as_bytes()[self.offset] == b'_'
                        || matches!(
                            self.source.as_bytes()[self.offset],
                            b'.' | b'e' | b'E' | b'+' | b'-'
                        ))
                {
                    self.offset += 1;
                }
                let raw = &self.source[start..self.offset];
                if !valid_number(raw) {
                    return Err(err(
                        ErrorKind::Lexical,
                        "invalid-number",
                        "TLPS1014",
                        Span::new(start, self.offset),
                        "invalid number",
                    ));
                }
                let digits = raw.bytes().filter(u8::is_ascii_digit).count();
                if digits > self.limits.max_number_digits
                    || number_exponent(raw).is_some_and(|n| n > self.limits.max_number_exponent)
                {
                    return Err(err(
                        ErrorKind::Limit,
                        "resource-limit",
                        "TLPS7001",
                        Span::new(start, self.offset),
                        "number budget exceeded",
                    ));
                }
                LexemeKind::Number
            } else if let Some(c) = "=:!|<>,;{}[]?".chars().find(|c| *c as u8 == b) {
                self.offset += 1;
                LexemeKind::Punctuation(c)
            } else {
                self.offset += 1;
                return Err(err(
                    ErrorKind::Lexical,
                    "illegal-character",
                    "TLPS1000",
                    Span::new(start, self.offset),
                    "illegal character",
                ));
            };
            out.push(Lexeme {
                kind,
                span: Span::new(start, self.offset),
                raw: self.source[start..self.offset].into(),
                cooked: None,
            });
        }
        if self.count >= self.limits.max_tokens {
            let mut error = err(
                ErrorKind::Limit,
                "resource-limit",
                "TLPS7003",
                Span::new(self.offset, self.offset),
                "token limit exceeded",
            );
            error.phase = Some("syntax");
            return Err(error);
        }
        out.push(Lexeme {
            kind: LexemeKind::Eof,
            span: Span::new(self.offset, self.offset),
            raw: String::new(),
            cooked: None,
        });
        Ok(out)
    }
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}
fn is_ident_continue(b: u8) -> bool {
    is_ident_start(b) || b.is_ascii_digit()
}
fn valid_number(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = usize::from(b.first() == Some(&b'-'));
    let mut digits = 0;
    while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'_') {
        if b[i] == b'_'
            && (i == 0
                || i + 1 >= b.len()
                || !b[i - 1].is_ascii_digit()
                || !b[i + 1].is_ascii_digit())
        {
            return false;
        }
        if b[i].is_ascii_digit() {
            digits += 1;
        }
        i += 1;
    }
    if digits == 0 {
        return false;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let n = digits;
        while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'_') {
            if b[i] == b'_'
                && (i == 0
                    || i + 1 >= b.len()
                    || !b[i - 1].is_ascii_digit()
                    || !b[i + 1].is_ascii_digit())
            {
                return false;
            }
            if b[i].is_ascii_digit() {
                digits += 1;
            }
            i += 1;
        }
        if digits == n {
            return false;
        }
    }
    if i < b.len() && matches!(b[i], b'e' | b'E') {
        i += 1;
        if i < b.len() && matches!(b[i], b'+' | b'-') {
            i += 1;
        }
        let n = digits;
        while i < b.len() && (b[i].is_ascii_digit() || b[i] == b'_') {
            if b[i] == b'_'
                && (i == 0
                    || i + 1 >= b.len()
                    || !b[i - 1].is_ascii_digit()
                    || !b[i + 1].is_ascii_digit())
            {
                return false;
            }
            if b[i].is_ascii_digit() {
                digits += 1;
            }
            i += 1;
        }
        if digits == n {
            return false;
        }
    }
    i == b.len()
}

fn number_exponent(s: &str) -> Option<usize> {
    let exponent = s.split_once(['e', 'E'])?.1;
    let digits = exponent
        .trim_start_matches(['+', '-'])
        .bytes()
        .filter(u8::is_ascii_digit)
        .collect::<Vec<_>>();
    let text = std::str::from_utf8(&digits).ok()?;
    Some(text.parse::<usize>().unwrap_or(usize::MAX))
}
fn err(kind: ErrorKind, cat: &str, code: &'static str, span: Span, message: &str) -> Error {
    Error {
        kind,
        code,
        category: cat.into(),
        message: message.into(),
        span,
        path: None,
        related: Vec::new(),
        phase: None,
        cause: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn raw_tokens_and_trivia_reconstruct_source_exactly() {
        for source in [
            "// comment\r\nconst x = [1, 2,]; /* tail */\n",
            "const text = \"snowman ☃\";\n",
            "type T = tuple<string, number,>;\n",
        ] {
            let lexemes = lex(source).expect("valid input lexes");
            let reconstructed = lexemes
                .iter()
                .filter(|lexeme| lexeme.kind != LexemeKind::Eof)
                .map(|lexeme| lexeme.raw.as_str())
                .collect::<String>();
            assert_eq!(reconstructed, source);
            assert!(lexemes
                .windows(2)
                .all(|pair| pair[0].span.end <= pair[1].span.start));
        }
    }

    #[test]
    fn invalid_lexemes_return_bounded_diagnostics() {
        for source in ["\"unterminated", "\"\\q\"", "0x10", "\u{feff}"] {
            assert!(lex(source).is_err(), "{source:?}");
        }
    }

    #[test]
    fn malformed_numeric_escape_at_utf8_boundary_returns_error() {
        for source in ["\"\\x€\"", "\"\\u00€\""] {
            let result = std::panic::catch_unwind(|| lex(source));
            assert!(result.is_ok(), "{source:?} panicked");
            let error = result
                .unwrap()
                .expect_err("malformed escape must be rejected");
            assert!(
                source.get(error.span.start..error.span.end).is_some(),
                "{source:?} returned a span that is not safe for UTF-8 slicing: {:?}",
                error.span
            );
        }
    }
}
