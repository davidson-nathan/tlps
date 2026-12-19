use crate::{Error, ErrorKind, Lexeme, LexemeKind, Limits, Span};

#[derive(Clone, Debug, PartialEq)]
pub enum TypeExpr {
    Name(String),
    Array(Box<TypeExpr>),
    Map(Box<TypeExpr>),
    Optional(Box<TypeExpr>),
    Tuple(Vec<TypeExpr>),
    Union(Vec<TypeExpr>),
}

#[derive(Clone, Debug, PartialEq)]
pub enum ParsedValue {
    Null,
    Bool(bool),
    String(String),
    Number(String),
    Reference(String),
    Array(Vec<ParsedValue>),
    Object(Vec<(String, ParsedValue)>),
    Struct {
        name: String,
        forced: bool,
        fields: Vec<(String, ParsedValue)>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub enum Declaration {
    Constant {
        name: String,
        declared_type: Option<TypeExpr>,
        value: ParsedValue,
        name_span: Span,
        value_span: Span,
        span: Span,
    },
    Struct {
        name: String,
        fields: Vec<Field>,
        span: Span,
    },
    Type {
        name: String,
        target: TypeExpr,
        span: Span,
    },
    Enum {
        name: String,
        underlying: String,
        members: Vec<(String, ParsedValue)>,
        span: Span,
    },
    Default {
        name: String,
        name_span: Span,
        span: Span,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Field {
    pub name: String,
    pub ty: Option<TypeExpr>,
    pub default: Option<ParsedValue>,
    pub span: Span,
}

/// Parsed declarations and their owned source. Semantic validation is performed
/// after this syntax model has been built.
#[derive(Clone, Debug)]
pub struct ParsedDocument {
    pub source: String,
    pub declarations: Vec<Declaration>,
    pub tokens: Vec<Lexeme>,
}

pub fn parse(source: &str) -> Result<ParsedDocument, Error> {
    parse_with_limits(source, Limits::default())
}

pub fn parse_with_limits(source: &str, limits: Limits) -> Result<ParsedDocument, Error> {
    let parsed = parse_syntax_with_limits(source, limits.clone())?;
    crate::validate::validate(source, &parsed.declarations, &limits)?;
    Ok(parsed)
}

fn parse_syntax_with_limits(source: &str, limits: Limits) -> Result<ParsedDocument, Error> {
    let cst = crate::cst::CstDocument::build(source, limits.clone());
    if let Some(error) = cst.lexical_error() {
        let mut error = error.clone();
        if error.category == "resource-limit"
            && source
                .as_bytes()
                .get(error.span.start)
                .is_some_and(|byte| byte.is_ascii_digit() || matches!(byte, b'-' | b'+' | b'.'))
        {
            error.path = constant_path(source, error.span.start);
            error.phase = Some("syntax");
        }
        return Err(error);
    }
    if !cst.preserves_source(source) {
        return Err(Error {
            kind: ErrorKind::Syntax,
            code: "TLPS2001",
            category: "syntax-tree-loss".into(),
            message: "syntax tree did not retain every source byte".into(),
            span: Span::new(0, source.len()),
            path: None,
            related: Vec::new(),
            phase: Some("syntax"),
            cause: None,
        });
    }
    let tokens = cst.syntax_tokens();
    let productions = cst
        .declaration_productions(Span::new(source.len(), source.len()))
        .map_err(|token| Error {
            kind: ErrorKind::Syntax,
            code: "TLPS2001",
            category: "invalid-declaration".into(),
            message: "expected declaration".into(),
            span: token.span,
            path: None,
            related: Vec::new(),
            phase: Some("syntax"),
            cause: None,
        })?;
    let mut declarations = Vec::new();
    let mut default_seen = false;
    for production in productions {
        let keyword = production.keyword();
        let mut p = AstBuilder {
            source,
            cursor: production.token_cursor(),
            lookahead: std::collections::VecDeque::new(),
            pos: 0,
            limits: limits.clone(),
            value_nodes: 0,
            type_nodes: 0,
            current_constant: None,
            last_end: 0,
        };
        let start = p.current().span.start;
        let d = match keyword {
            "const" => p.constant(start)?,
            "struct" => p.structure(start)?,
            "type" => p.type_decl(start)?,
            "enum" => p.enum_decl(start)?,
            "default" => {
                if default_seen {
                    return Err(p.error(
                        "default-not-final",
                        "TLPS4004",
                        start,
                        "default selector must be final",
                    ));
                }
                default_seen = true;
                p.default_decl(start)?
            }
            _ => {
                return Err(p.error(
                    "invalid-declaration",
                    "TLPS2001",
                    start,
                    "expected declaration",
                ))
            }
        };
        if !p.eof() {
            let at = p.current().span.start;
            return Err(p.error(
                "invalid-declaration",
                "TLPS2001",
                at,
                "unexpected token after declaration",
            ));
        }
        if default_seen && !matches!(d, Declaration::Default { .. }) {
            return Err(p.error(
                "default-not-final",
                "TLPS4004",
                start,
                "default selector must be final",
            ));
        }
        declarations.push(d);
        if declarations.len() > limits.max_declarations {
            return Err(p.error(
                "resource-limit",
                "TLPS7001",
                start,
                "declaration limit exceeded",
            ));
        }
    }
    Ok(ParsedDocument {
        source: source.into(),
        declarations,
        tokens,
    })
}

fn constant_path(source: &str, offset: usize) -> Option<String> {
    let start = source.get(..offset)?.rfind("const ")? + "const ".len();
    let name = source.get(start..)?.trim_start();
    let name = name
        .split(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_'))
        .next()?;
    (!name.is_empty()).then(|| format!("/values/{name}"))
}

fn type_constructor_span(source: &str, token: Span) -> Option<Span> {
    let lt = source[..token.start].rfind('<')?;
    let prefix = source[..lt].trim_end();
    let start = prefix
        .char_indices()
        .rev()
        .take_while(|(_, ch)| ch.is_ascii_alphanumeric() || *ch == '_')
        .last()
        .map(|(index, _)| index)?;
    let close = source[token.end..].find('>')? + token.end + 1;
    Some(Span::new(start, close))
}

struct AstBuilder<'a> {
    source: &'a str,
    cursor: crate::cst::CstTokenCursor<'a>,
    lookahead: std::collections::VecDeque<Lexeme>,
    pos: usize,
    limits: Limits,
    value_nodes: usize,
    type_nodes: usize,
    current_constant: Option<String>,
    last_end: usize,
}
impl<'a> AstBuilder<'a> {
    fn skip(&mut self) {
        self.fill_lookahead();
        while self
            .lookahead
            .front()
            .is_some_and(|token| matches!(token.kind, LexemeKind::Trivia(_)))
        {
            self.lookahead.pop_front();
            self.pos += 1;
            self.fill_lookahead();
        }
    }
    fn fill_lookahead(&mut self) {
        if self.lookahead.is_empty() {
            if let Some(token) = self.cursor.next() {
                self.lookahead.push_back(token);
            }
        }
    }
    fn current(&mut self) -> &Lexeme {
        self.skip();
        self.lookahead
            .front()
            .expect("CST production cursor emits EOF")
    }
    fn eof(&mut self) -> bool {
        matches!(self.current().kind, LexemeKind::Eof)
    }
    fn take(&mut self) -> Lexeme {
        self.skip();
        let t = self
            .lookahead
            .pop_front()
            .expect("CST production cursor emits EOF");
        if !matches!(t.kind, LexemeKind::Eof | LexemeKind::Trivia(_)) {
            self.last_end = t.span.end;
        }
        self.pos += 1;
        t
    }
    fn at(&mut self, c: char) -> bool {
        matches!(self.current().kind,LexemeKind::Punctuation(x) if x==c)
    }
    fn expect(&mut self, c: char) -> Result<Lexeme, Error> {
        if self.at(c) {
            Ok(self.take())
        } else {
            let at = self.current().span.start;
            Err(self.error("syntax", "TLPS2001", at, &format!("expected '{c}'")))
        }
    }
    fn name(&mut self) -> Result<String, Error> {
        let t = self.current().clone();
        if matches!(t.kind, LexemeKind::Identifier) {
            self.take();
            Ok(t.raw)
        } else {
            Err(self.error("syntax", "TLPS2001", t.span.start, "expected identifier"))
        }
    }
    fn optional_semi(&mut self) {
        if self.at(';') {
            self.take();
        }
    }
    fn constant(&mut self, start: usize) -> Result<Declaration, Error> {
        self.take();
        let name_span = self.current().span;
        let name = self.name()?;
        self.current_constant = Some(name.clone());
        let ty = if self.at(':') {
            self.take();
            let ty = self.ty_expr(0)?;
            if self.at('?') {
                let at = self.current().span.start;
                return Err(self.error(
                    "invalid-declaration",
                    "TLPS2001",
                    at,
                    "nullable suffix is not part of the type grammar",
                ));
            }
            Some(ty)
        } else {
            None
        };
        self.expect('=')?;
        let value_start = self.current().span.start;
        let value = self.value(0)?;
        let value_span = Span::new(value_start, self.prev_end());
        let end = self.prev_end();
        self.optional_semi();
        Ok(Declaration::Constant {
            name,
            declared_type: ty,
            value,
            name_span,
            value_span,
            span: Span::new(start, end),
        })
    }
    fn structure(&mut self, start: usize) -> Result<Declaration, Error> {
        self.take();
        if !matches!(self.current().kind, LexemeKind::Identifier) {
            let at = self.current().span.start;
            return Err(self.error(
                "invalid-declaration",
                "TLPS2001",
                at,
                "expected struct name",
            ));
        }
        let name = self.name()?;
        if !self.at('{') {
            let at = self.current().span.start;
            return Err(self.error(
                "invalid-declaration",
                "TLPS2001",
                at,
                "expected '{' after struct name",
            ));
        }
        self.take();
        let mut fields = Vec::new();
        while !self.at('}') && !self.eof() {
            let fs = self.current().span.start;
            if !matches!(self.current().kind, LexemeKind::Identifier) {
                let at = self.current().span.start;
                return Err(self.error(
                    "invalid-declaration",
                    "TLPS2001",
                    at,
                    "expected struct field name",
                ));
            }
            let fname = self.name()?;
            let (ty, default) = if self.at(':') {
                self.take();
                let t = self.ty_expr(0)?;
                let d = if self.at('=') {
                    self.take();
                    Some(self.value(0)?)
                } else {
                    None
                };
                (Some(t), d)
            } else {
                self.expect('=')?;
                (None, Some(self.value(0)?))
            };
            let fe = self.prev_end();
            fields.push(Field {
                name: fname,
                ty,
                default,
                span: Span::new(fs, fe),
            });
            if fields.len() > self.limits.max_struct_fields {
                return Err(self.error(
                    "resource-limit",
                    "TLPS7001",
                    fs,
                    "struct field limit exceeded",
                ));
            }
            if self.at(';') {
                self.take();
            } else if !self.at('}') && !matches!(self.current().kind, LexemeKind::Trivia(_)) { /* whitespace is skipped; semicolons are optional */
            }
        }
        let end = self.expect('}')?.span.end;
        self.optional_semi();
        Ok(Declaration::Struct {
            name,
            fields,
            span: Span::new(start, end),
        })
    }
    fn type_decl(&mut self, start: usize) -> Result<Declaration, Error> {
        self.take();
        let name = self.name()?;
        self.expect('=')?;
        let target = self.ty_expr(0)?;
        let end = self.prev_end();
        self.optional_semi();
        Ok(Declaration::Type {
            name,
            target,
            span: Span::new(start, end),
        })
    }
    fn enum_decl(&mut self, start: usize) -> Result<Declaration, Error> {
        self.take();
        let name = self.name()?;
        self.expect(':')?;
        let underlying = self.name()?;
        self.expect('{')?;
        let mut members = Vec::new();
        while !self.at('}') && !self.eof() {
            if members.len() >= self.limits.max_enum_members {
                let at = self.current().span.start;
                return Err(self.error(
                    "resource-limit",
                    "TLPS7001",
                    at,
                    "enum member limit exceeded",
                ));
            }
            let n = self.name()?;
            self.expect('=')?;
            let v = self.value(0)?;
            members.push((n, v));
            if self.at(';') {
                self.take();
            } else if self.at(',') {
                let at = self.current().span.start;
                return Err(self.error(
                    "enum-separator",
                    "TLPS2001",
                    at,
                    "enum members require semicolon terminators",
                ));
            }
        }
        let end = self.expect('}')?.span.end;
        self.optional_semi();
        Ok(Declaration::Enum {
            name,
            underlying,
            members,
            span: Span::new(start, end),
        })
    }
    fn default_decl(&mut self, start: usize) -> Result<Declaration, Error> {
        self.take();
        let name_span = self.current().span;
        let name = self.name()?;
        let end = self.prev_end();
        self.optional_semi();
        Ok(Declaration::Default {
            name,
            name_span,
            span: Span::new(start, end),
        })
    }
    fn ty_expr(&mut self, depth: usize) -> Result<TypeExpr, Error> {
        if depth >= self.limits.max_type_depth && (depth > 0 || self.limits.max_type_depth == 0) {
            let at = self.current().span.start;
            return Err(self.error(
                "resource-limit",
                "TLPS7001",
                at,
                "type depth limit exceeded",
            ));
        }
        let mut parts = vec![self.ty_primary(depth)?];
        while self.at('|') {
            self.take();
            let branch_at = self.current().span.start;
            parts.push(self.ty_primary(depth)?);
            if parts.len() > self.limits.max_union_branches {
                return Err(self.error(
                    "resource-limit",
                    "TLPS7001",
                    branch_at,
                    "union branch limit exceeded",
                ));
            }
        }
        Ok(if parts.len() == 1 {
            parts.remove(0)
        } else {
            TypeExpr::Union(parts)
        })
    }
    fn ty_primary(&mut self, depth: usize) -> Result<TypeExpr, Error> {
        let token = self.current().clone();
        self.type_nodes += 1;
        if self.type_nodes > self.limits.max_type_nodes {
            let constructor = type_constructor_span(self.source, token.span);
            let mut error = self.error(
                "resource-limit",
                "TLPS7001",
                constructor.map_or(token.span.start, |span| span.start),
                "type node limit exceeded",
            );
            if let Some(span) = constructor {
                error.span = span;
            }
            error.phase = Some("resolution");
            return Err(error);
        }
        let name = if matches!(token.kind, LexemeKind::Keyword) && token.raw == "null" {
            self.take();
            token.raw
        } else {
            self.name()?
        };
        if self.at('<') && !matches!(name.as_str(), "array" | "map" | "optional" | "tuple") {
            return Err(self.error(
                "unknown-type",
                "TLPS4002",
                token.span.start,
                "unknown type constructor",
            ));
        }
        if matches!(name.as_str(), "array" | "map" | "optional" | "tuple") && self.at('<') {
            self.take();
            let mut args = vec![self.ty_expr(depth + 1)?];
            while self.at(',') {
                self.take();
                if self.at('>') {
                    break;
                }
                args.push(self.ty_expr(depth + 1)?);
            }
            let close_at = self.current().span.start;
            self.expect('>')?;
            if name != "tuple" && args.len() != 1 {
                return Err(self.error(
                    "type-arity",
                    "TLPS4005",
                    close_at,
                    "type constructor requires exactly one argument",
                ));
            }
            return Ok(match name.as_str() {
                "array" => TypeExpr::Array(Box::new(args.remove(0))),
                "map" => TypeExpr::Map(Box::new(args.remove(0))),
                "optional" => TypeExpr::Optional(Box::new(args.remove(0))),
                _ => TypeExpr::Tuple(args),
            });
        }
        Ok(TypeExpr::Name(name))
    }
    fn value(&mut self, depth: usize) -> Result<ParsedValue, Error> {
        self.value_nodes += 1;
        if self.value_nodes > self.limits.max_value_nodes {
            let at = self.current().span.start;
            return Err(self.error(
                "resource-limit",
                "TLPS7001",
                at,
                "value node limit exceeded",
            ));
        }
        if depth >= self.limits.max_depth && (depth > 0 || self.limits.max_depth == 0) {
            let at = self.current().span.start;
            return Err(self.error(
                "resource-limit",
                "TLPS7001",
                at,
                "value depth limit exceeded",
            ));
        }
        let t = self.current().clone();
        match &t.kind {
            LexemeKind::String => {
                self.take();
                Ok(ParsedValue::String(t.cooked.unwrap_or_default()))
            }
            LexemeKind::Number => {
                self.take();
                Ok(ParsedValue::Number(t.raw))
            }
            LexemeKind::Keyword => match t.raw.as_str() {
                "null" => {
                    self.take();
                    Ok(ParsedValue::Null)
                }
                "true" => {
                    self.take();
                    Ok(ParsedValue::Bool(true))
                }
                "false" => {
                    self.take();
                    Ok(ParsedValue::Bool(false))
                }
                _ => Err(self.error(
                    "invalid-value",
                    "TLPS2003",
                    t.span.start,
                    "expected literal value",
                )),
            },
            LexemeKind::Identifier => {
                self.take();
                let name = t.raw;
                if self.at('!') {
                    self.take();
                    self.expect('{')?;
                    return Ok(ParsedValue::Struct {
                        name,
                        forced: true,
                        fields: self.entries('=', depth + 1)?,
                    });
                }
                if self.at('{') {
                    self.take();
                    return Ok(ParsedValue::Struct {
                        name,
                        forced: false,
                        fields: self.entries('=', depth + 1)?,
                    });
                }
                Ok(ParsedValue::Reference(name))
            }
            LexemeKind::Punctuation('[') => {
                self.take();
                let mut v = Vec::new();
                while !self.at(']') && !self.eof() {
                    if v.len() >= self.limits.max_array_entries {
                        let at = self.current().span.start;
                        return Err(self.error(
                            "resource-limit",
                            "TLPS7001",
                            at,
                            "array entry limit exceeded",
                        ));
                    }
                    v.push(self.value(depth + 1)?);
                    if self.at(',') {
                        self.take();
                    } else if !self.at(']') {
                        let at = self.current().span.start;
                        return Err(self.error("syntax", "TLPS2001", at, "expected ',' or ']'"));
                    }
                }
                self.expect(']')?;
                if v.len() > self.limits.max_array_entries {
                    return Err(self.error(
                        "resource-limit",
                        "TLPS7001",
                        t.span.start,
                        "array entry limit exceeded",
                    ));
                }
                Ok(ParsedValue::Array(v))
            }
            LexemeKind::Punctuation('{') => {
                self.take();
                Ok(ParsedValue::Object(self.entries(':', depth + 1)?))
            }
            _ => Err(self.error("invalid-value", "TLPS2003", t.span.start, "expected value")),
        }
    }
    fn entries(&mut self, sep: char, depth: usize) -> Result<Vec<(String, ParsedValue)>, Error> {
        let mut e = Vec::new();
        let mut key_bytes = 0usize;
        while !self.at('}') && !self.eof() {
            let t = self.current().clone();
            let key = match t.kind {
                LexemeKind::Identifier => {
                    self.take();
                    t.raw
                }
                LexemeKind::String => {
                    self.take();
                    t.cooked.unwrap_or_default()
                }
                LexemeKind::Keyword => {
                    return Err(self.error(
                        "reserved-object-key",
                        "TLPS3002",
                        t.span.start,
                        "reserved word cannot be an unquoted object key",
                    ))
                }
                _ => {
                    return Err(self.error("syntax", "TLPS2004", t.span.start, "expected map key"))
                }
            };
            key_bytes = key_bytes.checked_add(key.len()).ok_or_else(|| {
                let mut error = self.error(
                    "resource-limit",
                    "TLPS7001",
                    t.span.start,
                    "map key byte limit exceeded",
                );
                error.kind = ErrorKind::Limit;
                error
            })?;
            if key_bytes > self.limits.max_key_bytes {
                let mut error = self.error(
                    "resource-limit",
                    "TLPS7001",
                    t.span.start,
                    "map key byte limit exceeded",
                );
                error.kind = ErrorKind::Limit;
                if let Some(name) = &self.current_constant {
                    error.path = Some(format!("/values/{name}"));
                }
                error.phase = Some("resolution");
                return Err(error);
            }
            self.expect(sep)?;
            let value_start = self.current().span.start;
            let v = self.value(depth + 1)?;
            e.push((key, v));
            if e.len() > self.limits.max_map_entries {
                return Err(self.error(
                    "resource-limit",
                    "TLPS7001",
                    value_start,
                    "map entry limit exceeded",
                ));
            }
            if self.at(',') {
                self.take();
            } else if !self.at('}') {
                let at = self.current().span.start;
                return Err(self.error("missing-comma", "TLPS2001", at, "expected ',' or '}'"));
            }
        }
        self.expect('}')?;
        if e.len() > self.limits.max_map_entries {
            return Err(self.error("resource-limit", "TLPS7001", 0, "map entry limit exceeded"));
        }
        Ok(e)
    }
    fn prev_end(&self) -> usize {
        self.last_end
    }
    fn error(&self, category: &str, code: &'static str, offset: usize, message: &str) -> Error {
        let (line, col) = line_col(self.source, offset);
        Error {
            kind: if category.starts_with("TLPS7") {
                ErrorKind::Limit
            } else {
                ErrorKind::Syntax
            },
            code,
            category: category.into(),
            message: format!("{message} at {line}:{col}"),
            span: Span::new(offset, offset),
            path: None,
            related: Vec::new(),
            phase: None,
            cause: None,
        }
    }
}

fn line_col(s: &str, off: usize) -> (usize, usize) {
    let prefix = &s[..off.min(s.len())];
    let line = prefix.bytes().filter(|b| *b == b'\n').count() + 1;
    let col = prefix.rsplit('\n').next().unwrap_or("").chars().count() + 1;
    (line, col)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syntax_stage_retains_unresolved_names_and_cooked_values() {
        let source = "type Alias = array<string>; const copy: Alias = future; const future = \"line\\nfeed\";";
        let parsed = parse_syntax_with_limits(source, Limits::default()).unwrap();
        assert!(matches!(
            &parsed.declarations[1],
            Declaration::Constant {
                value: ParsedValue::Reference(name),
                declared_type: Some(TypeExpr::Name(ty)),
                ..
            } if name == "future" && ty == "Alias"
        ));
        assert!(matches!(
            &parsed.declarations[2],
            Declaration::Constant { value: ParsedValue::String(value), .. } if value == "line\nfeed"
        ));
        assert_eq!(parsed.source, source);
    }

    #[test]
    fn syntax_stage_preserves_struct_defaults_and_presence_without_applying_them() {
        let parsed = parse_syntax_with_limits(
            "struct Config { required: string; optional: optional<string>; retries: uint8 = 3 } const value = Config!{required = \"ok\"};",
            Limits::default(),
        )
        .unwrap();
        let Declaration::Struct { fields, .. } = &parsed.declarations[0] else {
            panic!("expected struct declaration")
        };
        assert_eq!(fields.len(), 3);
        assert!(matches!(fields[1].ty, Some(TypeExpr::Optional(_))));
        assert!(fields[2].default.is_some());
        let Declaration::Constant {
            value: ParsedValue::Struct { fields, .. },
            ..
        } = &parsed.declarations[1]
        else {
            panic!("expected struct instantiation")
        };
        assert_eq!(fields.len(), 1);
    }

    #[test]
    fn syntax_builder_consumes_declaration_productions_in_source_order() {
        let source = "\n// lead\nconst first = 1;\nstruct Item { name: string }\nconst last = Item{name = \"x\"}; // tail\n";
        let parsed = parse_syntax_with_limits(source, Limits::default()).unwrap();
        assert!(matches!(
            parsed.declarations.as_slice(),
            [
                Declaration::Constant { name: first, .. },
                Declaration::Struct { name: item, .. },
                Declaration::Constant { name: last, .. }
            ] if first == "first" && item == "Item" && last == "last"
        ));
        assert_eq!(
            parsed
                .tokens
                .iter()
                .map(|token| token.raw.as_str())
                .collect::<String>(),
            source
        );
    }

    #[test]
    fn syntax_builder_rejects_unowned_tokens_between_productions() {
        for source in ["stray const value = 1;", "const value = 1; stray"] {
            let error = parse_syntax_with_limits(source, Limits::default()).unwrap_err();
            assert_eq!(error.category, "invalid-declaration", "{source}");
            assert!(error.span.start < source.len(), "{source}");
        }
    }
}
