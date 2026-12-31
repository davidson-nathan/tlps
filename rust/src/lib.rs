#![forbid(unsafe_code)]

//! A standard-library-only Rust implementation of TLPS.
//!
//! The implementation owns source text and exposes values and schemas through
//! document-borrowed views. Syntax-stage details remain private.

use std::io::Read;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

mod cst;
mod lexer;
mod parser;
mod validate;

pub use lexer::{lex, Lexeme, LexemeKind, Lexer, TriviaKind};
pub use parser::{
    parse, parse_with_limits, Declaration, Field, ParsedDocument, ParsedValue, TypeExpr,
};

/// Byte range in the original source, represented as a half-open interval.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

impl Span {
    pub const fn new(start: usize, end: usize) -> Self {
        Self { start, end }
    }
}

/// Stable diagnostic category used by callers and fixture runners.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ErrorKind {
    InvalidUtf8,
    ByteOrderMark,
    NulCharacter,
    Lexical,
    Syntax,
    Semantic,
    Limit,
    Io,
}

/// A structured TLPS failure with a stable kind and source location.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Error {
    pub kind: ErrorKind,
    pub code: &'static str,
    pub category: String,
    pub message: String,
    pub span: Span,
    pub path: Option<String>,
    pub related: Vec<RelatedLocation>,
    pub phase: Option<&'static str>,
    pub cause: Option<&'static str>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RelatedLocation {
    pub span: Span,
    pub label: String,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{} at bytes {}..{}: {}",
            self.category, self.span.start, self.span.end, self.message
        )
    }
}

impl std::error::Error for Error {}

/// Resource budgets used by parsing, validation, conversion, and encoding.
#[derive(Clone, Debug)]
pub struct Limits {
    pub max_input_bytes: usize,
    pub max_output_bytes: usize,
    pub max_tokens: usize,
    pub max_depth: usize,
    pub max_type_depth: usize,
    pub max_declarations: usize,
    pub max_struct_fields: usize,
    pub max_enum_members: usize,
    pub max_type_nodes: usize,
    pub max_value_nodes: usize,
    pub max_union_branches: usize,
    pub max_identifier_bytes: usize,
    pub max_key_bytes: usize,
    pub max_reference_work: usize,
    pub max_array_entries: usize,
    pub max_map_entries: usize,
    pub max_string_bytes: usize,
    pub max_number_digits: usize,
    pub max_number_exponent: usize,
    pub max_diagnostics: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_input_bytes: 10 << 20,
            max_output_bytes: 10 << 20,
            max_tokens: 2_000_000,
            max_depth: 128,
            max_type_depth: 128,
            max_declarations: 10_000,
            max_struct_fields: 10_000,
            max_enum_members: 10_000,
            max_type_nodes: 1_000_000,
            max_value_nodes: 1_000_000,
            max_union_branches: 10_000,
            max_identifier_bytes: 1024,
            max_key_bytes: 10 << 20,
            max_reference_work: 1_000_000,
            max_array_entries: 100_000,
            max_map_entries: 100_000,
            max_string_bytes: 1 << 20,
            max_number_digits: 1_000_000,
            max_number_exponent: 1_000_000,
            max_diagnostics: 128,
        }
    }
}

/// An immutable parsed TLPS document.
#[derive(Clone, Debug)]
pub struct Document {
    parsed: ParsedDocument,
}

impl Document {
    pub fn parse_bytes(bytes: &[u8]) -> Result<Self, Error> {
        Self::parse_bytes_with_options(bytes, ParseOptions::default())
    }
    pub fn parse_bytes_with_options(bytes: &[u8], options: ParseOptions) -> Result<Self, Error> {
        let source = std::str::from_utf8(bytes).map_err(|e| Error {
            kind: ErrorKind::InvalidUtf8,
            code: "TLPS1001",
            category: "invalid-utf8".into(),
            message: "source is not valid UTF-8".into(),
            span: Span::new(e.valid_up_to(), e.valid_up_to() + 1),
            path: None,
            related: Vec::new(),
            phase: None,
            cause: None,
        })?;
        Self::parse_with_limits(source, options.limits)
    }
    pub fn parse(source: &str) -> Result<Self, Error> {
        Self::parse_with_limits(source, Limits::default())
    }
    pub fn parse_with_limits(source: &str, limits: Limits) -> Result<Self, Error> {
        Ok(Self {
            parsed: parse_with_limits(source, limits)?,
        })
    }
    pub fn parse_with_options(source: &str, options: ParseOptions) -> Result<Self, Error> {
        Self::parse_with_limits(source, options.limits)
    }
    pub fn parse_reader<R: std::io::Read>(reader: R, limits: Limits) -> Result<Self, Error> {
        let cap = limits.max_input_bytes;
        let mut bytes = Vec::new();
        reader
            .take(cap.saturating_add(1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|e| Error {
                kind: ErrorKind::Io,
                code: "TLPS8001",
                category: "io".into(),
                message: e.to_string(),
                span: Span::default(),
                path: None,
                related: Vec::new(),
                phase: None,
                cause: None,
            })?;
        if bytes.len() > cap {
            return Err(Error {
                kind: ErrorKind::Limit,
                code: "TLPS7001",
                category: "input-bytes".into(),
                message: "input byte limit exceeded".into(),
                span: Span::new(cap, bytes.len()),
                path: None,
                related: Vec::new(),
                phase: None,
                cause: None,
            });
        }
        Self::parse_bytes_with_options(&bytes, ParseOptions { limits })
    }
    pub fn source(&self) -> &str {
        &self.parsed.source
    }
    pub fn declarations(&self) -> &[Declaration] {
        &self.parsed.declarations
    }
    pub fn tokens(&self) -> &[Lexeme] {
        &self.parsed.tokens
    }
    pub fn value(&self, name: &str) -> Option<Value<'_>> {
        self.parsed.declarations.iter().find_map(|d| {
            if let Declaration::Constant { name: n, value, .. } = d {
                if n == name {
                    Some(Value(value))
                } else {
                    None
                }
            } else {
                None
            }
        })
    }
    pub fn schema(&self, name: &str) -> Option<Schema<'_>> {
        self.parsed.declarations.iter().find(|d|matches!(d,Declaration::Struct{name:n,..}|Declaration::Type{name:n,..}|Declaration::Enum{name:n,..} if n==name)).map(|declaration|Schema{declaration})
    }
    pub fn schemas(&self) -> impl Iterator<Item = Schema<'_>> {
        self.parsed
            .declarations
            .iter()
            .filter(|d| {
                matches!(
                    d,
                    Declaration::Struct { .. }
                        | Declaration::Type { .. }
                        | Declaration::Enum { .. }
                )
            })
            .map(|declaration| Schema { declaration })
    }
    pub fn default_value(&self) -> Option<Value<'_>> {
        let name = self.parsed.declarations.iter().find_map(|d| {
            if let Declaration::Default { name, .. } = d {
                Some(name.as_str())
            } else {
                None
            }
        })?;
        self.value(name)
    }
    pub fn canonical(&self) -> Result<String, Error> {
        self.canonical_with_limit(Limits::default().max_output_bytes)
    }
    pub fn canonical_with_limit(&self, limit: usize) -> Result<String, Error> {
        let mut out = BoundedOutput::new(limit);
        for d in &self.parsed.declarations {
            canonical_decl(d, &mut out, &self.parsed.declarations);
        }
        if out.exceeded {
            return Err(Error {
                kind: ErrorKind::Limit,
                code: "TLPS7010",
                category: "output-bytes".into(),
                message: "output byte limit exceeded".into(),
                span: Span::default(),
                path: None,
                related: Vec::new(),
                phase: None,
                cause: None,
            });
        }
        Ok(out.output)
    }
    pub fn write_canonical<W: std::io::Write>(
        &self,
        mut writer: W,
        limit: usize,
    ) -> Result<(), Error> {
        let out = self.canonical_with_limit(limit)?;
        writer.write_all(out.as_bytes()).map_err(|e| Error {
            kind: ErrorKind::Io,
            code: "TLPS8001",
            category: "io".into(),
            message: e.to_string(),
            span: Span::default(),
            path: None,
            related: Vec::new(),
            phase: None,
            cause: None,
        })
    }

    /// Return a new document with a native value validated against the
    /// declarations in this document.
    pub fn with_value<T: ToTlps>(
        &self,
        name: impl Into<String>,
        declared_type: Option<TypeExpr>,
        value: &T,
        limits: Limits,
    ) -> Result<Self, Error> {
        let name = name.into();
        let value = value.to_tlps()?;
        validate_built_value(&value, &name, &limits)?;
        let mut declarations = self.parsed.declarations.clone();
        let default = declarations
            .iter()
            .position(|declaration| matches!(declaration, Declaration::Default { .. }))
            .map(|index| declarations.remove(index));
        let replacement = Declaration::Constant {
            name: name.clone(),
            declared_type,
            value,
            name_span: Span::default(),
            value_span: Span::default(),
            span: Span::default(),
        };
        if let Some(index) = declarations.iter().position(|declaration| {
            matches!(declaration, Declaration::Constant { name: existing, .. } if existing == &name)
        }) {
            declarations[index] = replacement;
        } else {
            declarations.push(replacement);
        }
        if let Some(default) = default {
            declarations.push(default);
        }
        check_declaration_budgets(&declarations, &limits)?;

        let mut source = BoundedOutput::new(limits.max_output_bytes);
        for declaration in &declarations {
            canonical_decl(declaration, &mut source, &declarations);
            if source.exceeded {
                return Err(build_limit_error("canonical output limit exceeded"));
            }
        }
        if source.output.len() > limits.max_input_bytes {
            return Err(build_limit_error("built document input limit exceeded"));
        }
        let tokens = lexer::lex_with_limits(&source.output, limits.clone())?;
        validate::validate(&source.output, &declarations, &limits)?;
        Ok(Self {
            parsed: ParsedDocument {
                source: source.output,
                declarations,
                tokens,
            },
        })
    }

    /// Add a native value using its portable type when available.
    pub fn with_native_value<T: ToTlps>(
        &self,
        name: impl Into<String>,
        value: &T,
        limits: Limits,
    ) -> Result<Self, Error> {
        let name = name.into();
        let mut chars = name.chars();
        if !chars
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
            || !chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
        {
            let mut error = number_error();
            error.category = "invalid-name".into();
            error.message = "invalid constant name".into();
            return Err(error);
        }
        self.with_value(name, T::type_expr(), value, limits)
    }

    /// Return a document with a named native value and an explicit default selector.
    pub fn with_default_value<T: ToTlps>(
        &self,
        name: impl Into<String>,
        value: &T,
        limits: Limits,
    ) -> Result<Self, Error> {
        let name = name.into();
        let document = self.with_native_value(name.clone(), value, limits.clone())?;
        document.with_default(&name, limits)
    }

    /// Select an existing constant as the final default declaration.
    pub fn with_default(&self, name: &str, limits: Limits) -> Result<Self, Error> {
        if self
            .parsed
            .declarations
            .iter()
            .any(|d| matches!(d, Declaration::Default { .. }))
        {
            let mut error = number_error();
            error.category = "duplicate-default".into();
            error.message = "duplicate default selector".into();
            return Err(error);
        }
        if !self
            .parsed
            .declarations
            .iter()
            .any(|d| matches!(d, Declaration::Constant { name: existing, .. } if existing == name))
        {
            let mut error = number_error();
            error.category = "default-target".into();
            error.message = format!("default target '{name}' must name an existing constant");
            return Err(error);
        }
        let mut declarations = self.parsed.declarations.clone();
        declarations.push(Declaration::Default {
            name: name.to_owned(),
            name_span: Span::default(),
            span: Span::default(),
        });
        check_declaration_budgets(&declarations, &limits)?;
        let mut output = BoundedOutput::new(limits.max_output_bytes);
        for declaration in &declarations {
            canonical_decl(declaration, &mut output, &declarations);
        }
        if output.exceeded {
            return Err(build_limit_error("canonical output limit exceeded"));
        }
        Self::parse_with_limits(&output.output, limits)
    }
}

fn build_limit_error(message: &str) -> Error {
    Error {
        kind: ErrorKind::Limit,
        code: "TLPS7001",
        category: "resource-limit".into(),
        message: message.into(),
        span: Span::default(),
        path: None,
        related: Vec::new(),
        phase: Some("encoding"),
        cause: None,
    }
}

fn validate_built_value(value: &ParsedValue, name: &str, limits: &Limits) -> Result<(), Error> {
    let mut pending = vec![(value, format!("/values/{name}"), 0usize)];
    let mut visited = 0usize;
    while let Some((value, path, depth)) = pending.pop() {
        visited = visited
            .checked_add(1)
            .ok_or_else(|| value_limit_error("value node count overflow", &path))?;
        if depth >= limits.max_depth && (depth > 0 || limits.max_depth == 0) {
            return Err(value_limit_error("value depth limit exceeded", &path));
        }
        if visited > limits.max_value_nodes {
            return Err(value_limit_error("value node limit exceeded", &path));
        }
        match value {
            ParsedValue::String(string) if string.len() > limits.max_string_bytes => {
                return Err(value_limit_error("string byte limit exceeded", &path));
            }
            ParsedValue::Number(number) => {
                let digit_count = number.bytes().filter(u8::is_ascii_digit).count();
                let exponent = number
                    .find(['e', 'E'])
                    .and_then(|index| {
                        number[index + 1..]
                            .trim_start_matches(['+', '-'])
                            .parse::<usize>()
                            .ok()
                    })
                    .unwrap_or(0);
                if digit_count > limits.max_number_digits || exponent > limits.max_number_exponent {
                    return Err(value_limit_error("number budget exceeded", &path));
                }
            }
            ParsedValue::Array(items) => {
                if items.len() > limits.max_array_entries {
                    return Err(value_limit_error("array entry limit exceeded", &path));
                }
                for (index, child) in items.iter().enumerate().rev() {
                    let child_depth = depth
                        .checked_add(1)
                        .ok_or_else(|| value_limit_error("value depth overflow", &path))?;
                    pending.push((child, format!("{path}/{index}"), child_depth));
                }
            }
            ParsedValue::Object(entries) => {
                if entries.len() > limits.max_map_entries {
                    return Err(value_limit_error("map entry limit exceeded", &path));
                }
                let mut key_bytes = 0usize;
                for (key, child) in entries.iter().rev() {
                    key_bytes = key_bytes
                        .checked_add(key.len())
                        .ok_or_else(|| value_limit_error("key byte limit exceeded", &path))?;
                    if key_bytes > limits.max_key_bytes {
                        return Err(value_limit_error("key byte limit exceeded", &path));
                    }
                    let key = key.replace('~', "~0").replace('/', "~1");
                    let child_depth = depth
                        .checked_add(1)
                        .ok_or_else(|| value_limit_error("value depth overflow", &path))?;
                    pending.push((child, format!("{path}/{key}"), child_depth));
                }
            }
            ParsedValue::Struct { fields, .. } => {
                if fields.len() > limits.max_struct_fields {
                    return Err(value_limit_error("struct field limit exceeded", &path));
                }
                let mut key_bytes = 0usize;
                for (key, child) in fields.iter().rev() {
                    key_bytes = key_bytes
                        .checked_add(key.len())
                        .ok_or_else(|| value_limit_error("key byte limit exceeded", &path))?;
                    if key_bytes > limits.max_key_bytes {
                        return Err(value_limit_error("key byte limit exceeded", &path));
                    }
                    let key = key.replace('~', "~0").replace('/', "~1");
                    let child_depth = depth
                        .checked_add(1)
                        .ok_or_else(|| value_limit_error("value depth overflow", &path))?;
                    pending.push((child, format!("{path}/{key}"), child_depth));
                }
            }
            _ => {}
        }
    }
    Ok(())
}

fn value_limit_error(message: &str, path: &str) -> Error {
    let mut error = build_limit_error(message);
    error.code = "TLPS7006";
    error.category = "value-limits".into();
    error.path = Some(path.to_owned());
    error
}

fn check_declaration_budgets(declarations: &[Declaration], limits: &Limits) -> Result<(), Error> {
    if declarations.len() > limits.max_declarations {
        return Err(build_limit_error("declaration limit exceeded"));
    }
    let mut type_nodes = 0usize;
    let mut pending = Vec::<(&TypeExpr, usize)>::new();
    for declaration in declarations {
        match declaration {
            Declaration::Constant {
                declared_type: Some(ty),
                ..
            }
            | Declaration::Type { target: ty, .. } => pending.push((ty, 0)),
            Declaration::Struct { fields, .. } => {
                if fields.len() > limits.max_struct_fields {
                    return Err(build_limit_error("struct field limit exceeded"));
                }
                pending.extend(
                    fields
                        .iter()
                        .filter_map(|field| field.ty.as_ref())
                        .map(|ty| (ty, 0)),
                );
            }
            Declaration::Enum { members, .. } if members.len() > limits.max_enum_members => {
                return Err(build_limit_error("enum member limit exceeded"));
            }
            Declaration::Enum { .. } => {}
            _ => {}
        }
    }
    while let Some((ty, depth)) = pending.pop() {
        type_nodes = type_nodes
            .checked_add(1)
            .ok_or_else(|| build_limit_error("type node count overflow"))?;
        if type_nodes > limits.max_type_nodes {
            return Err(build_limit_error("type node limit exceeded"));
        }
        if depth >= limits.max_type_depth && (depth > 0 || limits.max_type_depth == 0) {
            return Err(build_limit_error("type depth limit exceeded"));
        }
        let child_depth = depth
            .checked_add(1)
            .ok_or_else(|| build_limit_error("type depth overflow"))?;
        match ty {
            TypeExpr::Array(inner) | TypeExpr::Map(inner) | TypeExpr::Optional(inner) => {
                pending.push((inner, child_depth));
            }
            TypeExpr::Tuple(items) | TypeExpr::Union(items) => {
                if matches!(ty, TypeExpr::Union(_)) && items.len() > limits.max_union_branches {
                    return Err(build_limit_error("union branch limit exceeded"));
                }
                pending.extend(items.iter().map(|item| (item, child_depth)));
            }
            TypeExpr::Name(_) => {}
        }
    }
    Ok(())
}

/// Options for parsing a document.
#[derive(Clone, Debug, Default)]
pub struct ParseOptions {
    pub limits: Limits,
}

/// Borrowed schema declaration view.
#[derive(Clone, Copy, Debug)]
pub struct Schema<'doc> {
    declaration: &'doc Declaration,
}
impl<'doc> Schema<'doc> {
    pub fn name(self) -> &'doc str {
        match self.declaration {
            Declaration::Struct { name, .. }
            | Declaration::Type { name, .. }
            | Declaration::Enum { name, .. } => name,
            _ => "",
        }
    }
    pub fn declaration(self) -> &'doc Declaration {
        self.declaration
    }
    pub fn span(self) -> Span {
        match self.declaration {
            Declaration::Struct { span, .. }
            | Declaration::Type { span, .. }
            | Declaration::Enum { span, .. } => *span,
            _ => Span::default(),
        }
    }
    pub fn kind(self) -> SchemaKind {
        match self.declaration {
            Declaration::Struct { .. } => SchemaKind::Struct,
            Declaration::Type {
                target: TypeExpr::Union(_),
                ..
            } => SchemaKind::Union,
            Declaration::Type { .. } => SchemaKind::Alias,
            Declaration::Enum { .. } => SchemaKind::Enum,
            _ => SchemaKind::Alias,
        }
    }
    pub fn alias_target(self) -> Option<&'doc TypeExpr> {
        if let Declaration::Type { target, .. } = self.declaration {
            Some(target)
        } else {
            None
        }
    }
    pub fn union_branches(self) -> Option<impl Iterator<Item = &'doc TypeExpr>> {
        if let Declaration::Type {
            target: TypeExpr::Union(branches),
            ..
        } = self.declaration
        {
            Some(branches.iter())
        } else {
            None
        }
    }
    pub fn enum_members(self) -> Option<impl Iterator<Item = (&'doc str, &'doc ParsedValue)>> {
        if let Declaration::Enum { members, .. } = self.declaration {
            Some(members.iter().map(|(name, value)| (name.as_str(), value)))
        } else {
            None
        }
    }
    pub fn fields(self) -> Option<impl Iterator<Item = &'doc parser::Field>> {
        if let Declaration::Struct { fields, .. } = self.declaration {
            Some(fields.iter())
        } else {
            None
        }
    }
    pub fn field(self, name: &str) -> Option<&'doc parser::Field> {
        self.fields()?.find(|field| field.name == name)
    }

    pub fn recursive_fields(self) -> Option<impl Iterator<Item = &'doc Field>> {
        let name = self.name();
        self.fields().map(move |fields| {
            fields.filter(move |field| {
                field
                    .ty
                    .as_ref()
                    .is_some_and(|ty| references_type(ty, name))
            })
        })
    }
}

fn references_type(ty: &TypeExpr, name: &str) -> bool {
    match ty {
        TypeExpr::Name(candidate) => candidate == name,
        TypeExpr::Array(inner) | TypeExpr::Map(inner) | TypeExpr::Optional(inner) => {
            references_type(inner, name)
        }
        TypeExpr::Tuple(items) | TypeExpr::Union(items) => {
            items.iter().any(|item| references_type(item, name))
        }
    }
}

impl Field {
    pub fn is_optional(&self) -> bool {
        matches!(self.ty, Some(TypeExpr::Optional(_)))
    }
    pub fn is_required(&self) -> bool {
        self.default.is_none() && !self.is_optional()
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SchemaKind {
    Alias,
    Struct,
    Enum,
    Union,
}

/// A borrowed view into a value owned by a [`Document`].
///
/// The view cannot be returned after its owning document is dropped:
///
/// ```compile_fail
/// use tlps::{Document, Value};
///
/// fn dangling_view<'a>() -> Value<'a> {
///     let document = Document::parse("const value = 1;").unwrap();
///     document.value("value").unwrap()
/// }
/// ```
#[derive(Clone, Copy, Debug)]
pub struct Value<'doc>(pub(crate) &'doc ParsedValue);

impl<'doc> Value<'doc> {
    pub fn parsed(self) -> &'doc ParsedValue {
        self.0
    }
    pub fn kind(self) -> ValueKind {
        match self.0 {
            ParsedValue::Null => ValueKind::Null,
            ParsedValue::Bool(_) => ValueKind::Bool,
            ParsedValue::String(_) => ValueKind::String,
            ParsedValue::Number(_) => ValueKind::Number,
            ParsedValue::Reference(_) => ValueKind::Reference,
            ParsedValue::Array(_) => ValueKind::Array,
            ParsedValue::Object(_) => ValueKind::Object,
            ParsedValue::Struct { .. } => ValueKind::Struct,
        }
    }
    pub fn as_str(self) -> Option<&'doc str> {
        if let ParsedValue::String(s) = self.0 {
            Some(s)
        } else {
            None
        }
    }
    pub fn as_bool(self) -> Option<bool> {
        if let ParsedValue::Bool(v) = self.0 {
            Some(*v)
        } else {
            None
        }
    }
    pub fn as_number(self) -> Option<Number<'doc>> {
        if let ParsedValue::Number(s) = self.0 {
            Some(Number(s))
        } else {
            None
        }
    }
    pub fn elements(self) -> Option<impl Iterator<Item = Value<'doc>>> {
        if let ParsedValue::Array(v) = self.0 {
            Some(v.iter().map(Value))
        } else {
            None
        }
    }
    pub fn entries(self) -> Option<impl Iterator<Item = (&'doc str, Value<'doc>)>> {
        match self.0 {
            ParsedValue::Object(v) | ParsedValue::Struct { fields: v, .. } => {
                Some(v.iter().map(|(k, x)| (k.as_str(), Value(x))))
            }
            _ => None,
        }
    }
    pub fn get(self, key: &str) -> Option<Value<'doc>> {
        self.entries()?.find_map(|(k, v)| (k == key).then_some(v))
    }
    pub fn len(self) -> Option<usize> {
        match self.0 {
            ParsedValue::Array(v) => Some(v.len()),
            ParsedValue::Object(v) => Some(v.len()),
            ParsedValue::Struct { fields, .. } => Some(fields.len()),
            _ => None,
        }
    }
    pub fn is_empty(self) -> Option<bool> {
        self.len().map(|len| len == 0)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ValueKind {
    Null,
    Bool,
    String,
    Number,
    Reference,
    Array,
    Object,
    Struct,
}

/// An exact decimal number view.
#[derive(Clone, Copy, Debug)]
pub struct Number<'doc>(&'doc str);
impl<'doc> Number<'doc> {
    pub fn lexeme(self) -> &'doc str {
        self.0
    }
    pub fn as_i64(self) -> Result<i64, Error> {
        let (negative, magnitude) = exact_integer(self.0).ok_or_else(number_error)?;
        if negative {
            if magnitude == (i64::MAX as u128) + 1 {
                Ok(i64::MIN)
            } else if magnitude <= i64::MAX as u128 {
                Ok(-(magnitude as i64))
            } else {
                Err(number_error())
            }
        } else {
            i64::try_from(magnitude).map_err(|_| number_error())
        }
    }
    pub fn as_u64(self) -> Result<u64, Error> {
        let (negative, magnitude) = exact_integer(self.0).ok_or_else(number_error)?;
        if negative && magnitude != 0 {
            return Err(number_error());
        }
        u64::try_from(magnitude).map_err(|_| number_error())
    }
    pub fn as_f64(self) -> Result<f64, Error> {
        let v = self
            .0
            .replace('_', "")
            .parse::<f64>()
            .map_err(|_| number_error())?;
        if v.is_finite() {
            Ok(v)
        } else {
            Err(number_error())
        }
    }
    pub fn is_integral(self) -> bool {
        exact_integer(self.0).is_some()
    }
    pub fn equal(self, other: Number<'_>) -> bool {
        decimal_parts(self.0) == decimal_parts(other.0)
    }
    pub fn canonical(self) -> String {
        let Some((negative, digits, scale)) = decimal_parts(self.0) else {
            return self.0.replace('_', "");
        };
        if digits == "0" {
            return "0".into();
        }
        let adjusted = digits.len() as i64 - 1 + scale;
        let mut result = if (-6..=20).contains(&adjusted) {
            let point = digits.len() as i64 + scale;
            if point <= 0 {
                format!("0.{}{}", "0".repeat((-point) as usize), digits)
            } else if point as usize >= digits.len() {
                format!("{}{}", digits, "0".repeat(point as usize - digits.len()))
            } else {
                let point = point as usize;
                format!("{}.{}", &digits[..point], &digits[point..])
            }
        } else {
            let mut scientific = digits[..1].to_owned();
            if digits.len() > 1 {
                scientific.push('.');
                scientific.push_str(&digits[1..]);
            }
            scientific.push('e');
            scientific.push_str(&adjusted.to_string());
            scientific
        };
        if negative {
            result.insert(0, '-');
        }
        result
    }
}

fn exact_integer(source: &str) -> Option<(bool, u128)> {
    let source = source.replace('_', "");
    let (negative, body) = source
        .strip_prefix('-')
        .map_or((false, source.as_str()), |s| (true, s));
    let (mantissa, exponent) = if let Some(i) = body.find(['e', 'E']) {
        (&body[..i], body[i + 1..].parse::<i32>().ok()?)
    } else {
        (body, 0i32)
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let mut digits = format!("{whole}{fraction}");
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let scale = exponent.checked_sub(i32::try_from(fraction.len()).ok()?)?;
    if scale < 0 {
        let remove = usize::try_from(-scale).ok()?;
        if remove > digits.len() || !digits.ends_with(&"0".repeat(remove)) {
            return None;
        }
        digits.truncate(digits.len() - remove);
        if digits.is_empty() {
            digits.push('0');
        }
    } else if scale > 0 {
        let add = usize::try_from(scale).ok()?;
        if add > 39 {
            return None;
        }
        digits.extend(std::iter::repeat('0').take(add));
    }
    let magnitude = digits.parse::<u128>().ok()?;
    Some((negative, magnitude))
}

fn decimal_parts(source: &str) -> Option<(bool, String, i64)> {
    let compact = source.replace('_', "");
    let (negative, body) = compact
        .strip_prefix('-')
        .map_or((false, compact.as_str()), |s| (true, s));
    let (mantissa, exponent) = if let Some(i) = body.find(['e', 'E']) {
        (&body[..i], body[i + 1..].parse::<i64>().ok()?)
    } else {
        (body, 0)
    };
    let (whole, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let mut digits = format!("{whole}{fraction}");
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let mut scale = exponent.checked_sub(i64::try_from(fraction.len()).ok()?)?;
    while digits.len() > 1 && digits.starts_with('0') {
        digits.remove(0);
    }
    while digits.len() > 1 && digits.ends_with('0') {
        digits.pop();
        scale = scale.checked_add(1)?;
    }
    if digits.bytes().all(|b| b == b'0') {
        return Some((false, "0".into(), 0));
    }
    Some((negative, digits, scale))
}

/// Owned exact decimal suitable for values constructed by applications.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct OwnedNumber {
    lexeme: String,
}
impl OwnedNumber {
    pub fn new(lexeme: impl Into<String>) -> Result<Self, Error> {
        let lexeme = lexeme.into();
        let tokens = lex(&lexeme)?;
        if tokens.len() != 2 || tokens[0].kind != LexemeKind::Number {
            return Err(number_error());
        }
        Ok(Self { lexeme })
    }
    pub fn as_str(&self) -> &str {
        &self.lexeme
    }
    pub fn canonical(&self) -> String {
        Number(&self.lexeme).canonical()
    }
    pub fn as_i64(&self) -> Result<i64, Error> {
        Number(&self.lexeme).as_i64()
    }
    pub fn as_u64(&self) -> Result<u64, Error> {
        Number(&self.lexeme).as_u64()
    }
    pub fn as_f64(&self) -> Result<f64, Error> {
        Number(&self.lexeme).as_f64()
    }
    pub fn equal(&self, other: &Self) -> bool {
        decimal_parts(&self.lexeme) == decimal_parts(&other.lexeme)
    }
}
fn number_error() -> Error {
    Error {
        kind: ErrorKind::Semantic,
        code: "TLPS5001",
        category: "numeric-range".into(),
        message: "number cannot be represented by the requested type".into(),
        span: Span::default(),
        path: None,
        related: Vec::new(),
        phase: None,
        cause: None,
    }
}

/// Context carried through native conversions.
#[derive(Clone, Debug, Default)]
pub struct DecodeContext {
    pub path: Vec<String>,
    pub limits: Limits,
    nodes: Arc<AtomicUsize>,
    depth: usize,
}
impl DecodeContext {
    pub fn root() -> Self {
        Self {
            limits: Limits::default(),
            ..Self::default()
        }
    }
    pub fn with_limits(limits: Limits) -> Self {
        Self {
            limits,
            ..Self::default()
        }
    }
    pub fn nodes_used(&self) -> usize {
        self.nodes.load(Ordering::Relaxed)
    }
    fn child(&self, segment: String) -> Self {
        let mut x = self.clone();
        x.path.push(segment);
        x.depth = x.depth.saturating_add(1);
        x
    }

    pub fn with_path(&self, segment: impl Into<String>) -> Self {
        self.child(segment.into())
    }
    fn visit(&self) -> Result<(), Error> {
        if self.depth >= self.limits.max_depth && (self.depth > 0 || self.limits.max_depth == 0) {
            return Err(self.limit_error("conversion depth limit exceeded"));
        }
        let mut current = self.nodes.load(Ordering::Relaxed);
        loop {
            if current >= self.limits.max_value_nodes {
                let mut error = self.error("conversion node limit exceeded");
                error.kind = ErrorKind::Limit;
                error.code = "TLPS7006";
                error.category = "conversion-nodes".into();
                return Err(error);
            }
            match self.nodes.compare_exchange_weak(
                current,
                current + 1,
                Ordering::Relaxed,
                Ordering::Relaxed,
            ) {
                Ok(_) => return Ok(()),
                Err(actual) => current = actual,
            }
        }
    }
    fn error(&self, message: &str) -> Error {
        let mut e = number_error();
        e.category = "conversion".into();
        e.message = message.into();
        if !self.path.is_empty() {
            e.path = Some(format!("/{}", self.path.join("/")));
        }
        e
    }
    fn limit_error(&self, message: &str) -> Error {
        let mut error = self.error(message);
        error.kind = ErrorKind::Limit;
        error.code = "TLPS7006";
        error.category = "conversion-limits".into();
        error
    }
}

/// Convert a borrowed TLPS value to a native Rust type.
pub trait FromTlps<'doc>: Sized {
    fn from_tlps(value: Value<'doc>, context: &DecodeContext) -> Result<Self, Error>;
}

/// Helpers for handwritten conversions of TLPS struct values.
pub struct StructDecoder<'doc> {
    value: Value<'doc>,
    context: DecodeContext,
}

impl<'doc> StructDecoder<'doc> {
    pub fn new(
        value: Value<'doc>,
        expected_name: &str,
        context: &DecodeContext,
    ) -> Result<Self, Error> {
        context.visit()?;
        match value.0 {
            ParsedValue::Struct { name, .. } if name == expected_name => Ok(Self {
                value,
                context: context.clone(),
            }),
            ParsedValue::Struct { name, .. } => {
                Err(context.error(&format!("expected struct {expected_name}, found {name}")))
            }
            _ => Err(context.error(&format!("expected struct {expected_name}"))),
        }
    }

    pub fn required<T: FromTlps<'doc>>(&self, name: &str) -> Result<T, Error> {
        let child = self.context.child(name.to_owned());
        let value = self
            .value
            .get(name)
            .ok_or_else(|| child.error("required struct field is missing"))?;
        T::from_tlps(value, &child)
    }

    pub fn optional<T: FromTlps<'doc>>(&self, name: &str) -> Result<Option<T>, Error> {
        let Some(value) = self.value.get(name) else {
            return Ok(None);
        };
        T::from_tlps(value, &self.context.child(name.to_owned())).map(Some)
    }

    pub fn reject_unknown(&self, allowed: &[&str]) -> Result<(), Error> {
        for (name, _) in self.value.entries().into_iter().flatten() {
            if !allowed.contains(&name) {
                return Err(self
                    .context
                    .child(name.to_owned())
                    .error("unknown struct field"));
            }
        }
        Ok(())
    }
}

/// Helpers for handwritten conversions of TLPS enum values.
pub struct EnumDecoder;

impl EnumDecoder {
    pub fn string_variant<'doc>(
        value: Value<'doc>,
        context: &DecodeContext,
        variants: &[&str],
    ) -> Result<&'doc str, Error> {
        context.visit()?;
        let variant = value
            .as_str()
            .ok_or_else(|| context.error("expected string enum value"))?;
        if variants.contains(&variant) {
            Ok(variant)
        } else {
            Err(context.error("unknown string enum variant"))
        }
    }

    pub fn signed_number_variant<'variants, 'doc>(
        value: Value<'doc>,
        context: &DecodeContext,
        variants: &'variants [(&'variants str, i64)],
    ) -> Result<&'variants str, Error> {
        context.visit()?;
        let number = value
            .as_number()
            .ok_or_else(|| context.error("expected numeric enum value"))?;
        let number = number.as_i64().map_err(|mut error| {
            if !context.path.is_empty() {
                error.path = Some(format!("/{}", context.path.join("/")));
            }
            error
        })?;
        variants
            .iter()
            .find_map(|(name, candidate)| (*candidate == number).then_some(*name))
            .ok_or_else(|| context.error("unknown numeric enum variant"))
    }

    pub fn unsigned_number_variant<'variants, 'doc>(
        value: Value<'doc>,
        context: &DecodeContext,
        variants: &'variants [(&'variants str, u64)],
    ) -> Result<&'variants str, Error> {
        context.visit()?;
        let number = value
            .as_number()
            .ok_or_else(|| context.error("expected numeric enum value"))?;
        let number = number.as_u64().map_err(|mut error| {
            if !context.path.is_empty() {
                error.path = Some(format!("/{}", context.path.join("/")));
            }
            error
        })?;
        variants
            .iter()
            .find_map(|(name, candidate)| (*candidate == number).then_some(*name))
            .ok_or_else(|| context.error("unknown numeric enum variant"))
    }
}

/// Access a validated object-union discriminator and its selected branch.
pub struct UnionDecoder<'doc> {
    value: Value<'doc>,
    context: DecodeContext,
    selected_type: &'doc str,
}

impl<'doc> UnionDecoder<'doc> {
    pub fn new(value: Value<'doc>, context: &DecodeContext) -> Result<Self, Error> {
        context.visit()?;
        let selected_type = value.get("$type").and_then(Value::as_str).ok_or_else(|| {
            context
                .child("$type".into())
                .error("missing union discriminator")
        })?;
        Ok(Self {
            value,
            context: context.clone(),
            selected_type,
        })
    }

    pub fn selected_type(&self) -> &'doc str {
        self.selected_type
    }

    pub fn require_branch(&self, expected: &str) -> Result<(), Error> {
        if self.selected_type == expected {
            Ok(())
        } else {
            Err(self.context.error(&format!(
                "expected union branch {expected}, found {}",
                self.selected_type
            )))
        }
    }

    pub fn required<T: FromTlps<'doc>>(&self, name: &str) -> Result<T, Error> {
        if name == "$type" {
            return Err(self
                .context
                .error("union discriminator is not a branch field"));
        }
        let child = self.context.child(name.to_owned());
        let value = self
            .value
            .get(name)
            .ok_or_else(|| child.error("required union field is missing"))?;
        T::from_tlps(value, &child)
    }
}

impl<'doc> FromTlps<'doc> for &'doc str {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        v.as_str().ok_or_else(|| c.error("expected string"))
    }
}
impl<'doc> FromTlps<'doc> for String {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        v.as_str()
            .map(str::to_owned)
            .ok_or_else(|| c.error("expected string"))
    }
}
impl<'doc> FromTlps<'doc> for bool {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        v.as_bool().ok_or_else(|| c.error("expected bool"))
    }
}
impl<'doc> FromTlps<'doc> for Number<'doc> {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        v.as_number().ok_or_else(|| c.error("expected number"))
    }
}
macro_rules! number_from {($($t:ty:$m:ident),*$(,)?)=>{$(impl<'doc> FromTlps<'doc> for $t{fn from_tlps(v:Value<'doc>,c:&DecodeContext)->Result<Self,Error>{c.visit()?;let n=v.as_number().ok_or_else(||c.error("expected number"))?;n.$m().and_then(|x|<$t>::try_from(x).map_err(|_|number_error())).map_err(|mut e|{e.path=if c.path.is_empty(){None}else{Some(format!("/{}",c.path.join("/")))};e})}})*}}
number_from!(i8:as_i64,i16:as_i64,i32:as_i64,i64:as_i64,u8:as_u64,u16:as_u64,u32:as_u64,u64:as_u64);
impl<'doc> FromTlps<'doc> for f64 {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        v.as_number()
            .ok_or_else(|| c.error("expected number"))?
            .as_f64()
    }
}
impl<'doc> FromTlps<'doc> for f32 {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        let n = f64::from_tlps(v, c)?;
        let f = n as f32;
        if f.is_finite() {
            Ok(f)
        } else {
            Err(c.error("number is outside float32 range"))
        }
    }
}
impl<'doc, T: FromTlps<'doc>> FromTlps<'doc> for Option<T> {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        if matches!(v.0, ParsedValue::Null) {
            c.visit()?;
            Ok(None)
        } else {
            T::from_tlps(v, c).map(Some)
        }
    }
}
impl<'doc, T: FromTlps<'doc>> FromTlps<'doc> for Box<T> {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        T::from_tlps(v, c).map(Box::new)
    }
}
impl<'doc, T: FromTlps<'doc>> FromTlps<'doc> for Vec<T> {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        let xs = if let ParsedValue::Array(xs) = v.0 {
            xs
        } else {
            return Err(c.error("expected array"));
        };
        if xs.len() > c.limits.max_array_entries {
            return Err(c.limit_error("array entry limit exceeded"));
        }
        xs.iter()
            .enumerate()
            .map(|(i, x)| T::from_tlps(Value(x), &c.child(i.to_string())))
            .collect()
    }
}
impl<'doc, T: FromTlps<'doc>> FromTlps<'doc> for std::collections::BTreeMap<String, T> {
    fn from_tlps(v: Value<'doc>, c: &DecodeContext) -> Result<Self, Error> {
        c.visit()?;
        let entries = if let ParsedValue::Object(entries) = v.0 {
            entries
        } else {
            return Err(c.error("expected object"));
        };
        if entries.len() > c.limits.max_map_entries {
            return Err(c.limit_error("map entry limit exceeded"));
        }
        let mut out = std::collections::BTreeMap::new();
        for (k, value) in entries {
            out.insert(k.clone(), T::from_tlps(Value(value), &c.child(k.clone()))?);
        }
        Ok(out)
    }
}
macro_rules! tuple_from{($n:expr;$($idx:tt:$T:ident),+)=>{impl<'doc,$($T:FromTlps<'doc>),+> FromTlps<'doc> for ($($T,)+){fn from_tlps(v:Value<'doc>,c:&DecodeContext)->Result<Self,Error>{c.visit()?;let xs=if let ParsedValue::Array(xs)=v.0{xs}else{return Err(c.error("expected tuple array"))};if xs.len()!=$n{return Err(c.error("tuple length mismatch"));}Ok(($($T::from_tlps(Value(&xs[$idx]),&c.child($idx.to_string()))?,)+))}}};}
tuple_from!(1;0:A);
tuple_from!(2;0:A,1:B);
tuple_from!(3;0:A,1:B,2:C);
tuple_from!(4;0:A,1:B,2:C,3:D);

/// Build a TLPS value from an owned Rust value.
pub trait ToTlps {
    fn to_tlps(&self) -> Result<ParsedValue, Error>;

    /// Portable type used when constructing a document from a native value.
    /// Custom types may return their schema name or leave the type unknown.
    fn type_expr() -> Option<TypeExpr>
    where
        Self: Sized,
    {
        None
    }
}

impl ToTlps for ParsedValue {
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(self.clone())
    }
}

/// Assemble a struct value for a handwritten `ToTlps` implementation.
#[derive(Clone, Debug)]
pub struct StructEncoder {
    name: String,
    forced: bool,
    fields: Vec<(String, ParsedValue)>,
}

impl StructEncoder {
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            forced: false,
            fields: Vec::new(),
        }
    }

    pub fn forced(mut self) -> Self {
        self.forced = true;
        self
    }

    pub fn field<T: ToTlps>(mut self, name: impl Into<String>, value: &T) -> Result<Self, Error> {
        let name = name.into();
        if self.fields.iter().any(|(existing, _)| existing == &name) {
            let mut error = number_error();
            error.code = "TLPS3003";
            error.category = "duplicate-field".into();
            error.message = format!("duplicate struct field '{name}'");
            return Err(error);
        }
        self.fields.push((name, value.to_tlps()?));
        Ok(self)
    }

    pub fn finish(self) -> ParsedValue {
        ParsedValue::Struct {
            name: self.name,
            forced: self.forced,
            fields: self.fields,
        }
    }
}

impl ToTlps for str {
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(ParsedValue::String(self.into()))
    }
}
impl ToTlps for String {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Name("string".into()))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        self.as_str().to_tlps()
    }
}
impl ToTlps for OwnedNumber {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Name("number".into()))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(ParsedValue::Number(self.as_str().to_owned()))
    }
}
impl ToTlps for bool {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Name("bool".into()))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(ParsedValue::Bool(*self))
    }
}
macro_rules! number_to {($(($t:ty, $name:literal)),*$(,)?)=>{$(impl ToTlps for $t{
    fn type_expr() -> Option<TypeExpr> { Some(TypeExpr::Name($name.into())) }
    fn to_tlps(&self)->Result<ParsedValue,Error>{Ok(ParsedValue::Number(self.to_string()))}
})*}}
number_to!(
    (i8, "int8"),
    (i16, "int16"),
    (i32, "int32"),
    (i64, "int64"),
    (u8, "uint8"),
    (u16, "uint16"),
    (u32, "uint32"),
    (u64, "uint64")
);
impl ToTlps for f32 {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Name("float32".into()))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        if !self.is_finite() {
            return Err(number_error());
        }
        Ok(ParsedValue::Number(self.to_string()))
    }
}
impl ToTlps for f64 {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Name("float64".into()))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        if !self.is_finite() {
            return Err(number_error());
        }
        Ok(ParsedValue::Number(self.to_string()))
    }
}
impl<T: ToTlps> ToTlps for Option<T> {
    fn type_expr() -> Option<TypeExpr> {
        T::type_expr().map(|t| TypeExpr::Union(vec![t, TypeExpr::Name("null".into())]))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        match self {
            Some(v) => v.to_tlps(),
            None => Ok(ParsedValue::Null),
        }
    }
}
impl<T: ToTlps> ToTlps for Box<T> {
    fn type_expr() -> Option<TypeExpr> {
        T::type_expr()
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        self.as_ref().to_tlps()
    }
}
impl<T: ToTlps> ToTlps for Vec<T> {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Array(Box::new(
            T::type_expr().unwrap_or_else(|| TypeExpr::Name("any".into())),
        )))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(ParsedValue::Array(
            self.iter().map(ToTlps::to_tlps).collect::<Result<_, _>>()?,
        ))
    }
}
impl<K: std::fmt::Display + Ord, V: ToTlps> ToTlps for std::collections::BTreeMap<K, V> {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Map(Box::new(
            V::type_expr().unwrap_or_else(|| TypeExpr::Name("any".into())),
        )))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        let mut entries = Vec::with_capacity(self.len());
        for (key, value) in self {
            entries.push((key.to_string(), value.to_tlps()?));
        }
        Ok(ParsedValue::Object(entries))
    }
}
impl<T: ToTlps, const N: usize> ToTlps for [T; N] {
    fn type_expr() -> Option<TypeExpr> {
        Some(TypeExpr::Array(Box::new(
            T::type_expr().unwrap_or_else(|| TypeExpr::Name("any".into())),
        )))
    }
    fn to_tlps(&self) -> Result<ParsedValue, Error> {
        Ok(ParsedValue::Array(
            self.iter().map(ToTlps::to_tlps).collect::<Result<_, _>>()?,
        ))
    }
}
macro_rules! tuple_to{($($T:ident:$idx:tt),+)=>{impl<$($T:ToTlps),+> ToTlps for ($($T,)+){fn to_tlps(&self)->Result<ParsedValue,Error>{Ok(ParsedValue::Array(vec![$(self.$idx.to_tlps()?),+]))}}};}
tuple_to!(A:0,B:1);
tuple_to!(A:0,B:1,C:2);
tuple_to!(A:0,B:1,C:2,D:3);

struct BoundedOutput {
    output: String,
    limit: usize,
    exceeded: bool,
}

impl BoundedOutput {
    fn new(limit: usize) -> Self {
        Self {
            output: String::with_capacity(limit.min(4096)),
            limit,
            exceeded: false,
        }
    }

    fn push_str(&mut self, value: &str) {
        let remaining = self.limit.saturating_sub(self.output.len());
        if value.len() <= remaining {
            self.output.push_str(value);
        } else {
            let mut end = remaining.min(value.len());
            while !value.is_char_boundary(end) {
                end -= 1;
            }
            self.output.push_str(&value[..end]);
            self.exceeded = true;
        }
    }

    fn push(&mut self, value: char) {
        let mut encoded = [0; 4];
        self.push_str(value.encode_utf8(&mut encoded));
    }

    fn quoted(&mut self, value: &str) {
        self.push('"');
        for character in value.chars() {
            match character {
                '"' => self.push_str("\\\""),
                '\\' => self.push_str("\\\\"),
                '\n' => self.push_str("\\n"),
                '\r' => self.push_str("\\r"),
                '\t' => self.push_str("\\t"),
                '\u{8}' => self.push_str("\\b"),
                '\u{c}' => self.push_str("\\f"),
                c if (c as u32) > 0 && (c as u32) < 0x10 => {
                    self.push_str(&format!("\\x{:02X}", c as u32))
                }
                c if c < ' ' => self.push_str(&format!("\\u{:04X}", c as u32)),
                c => self.push(c),
            }
        }
        self.push('"');
    }

    fn key(&mut self, value: &str) {
        if !value.is_empty()
            && value.bytes().enumerate().all(|(i, b)| {
                if i == 0 {
                    b.is_ascii_alphabetic() || b == b'_'
                } else {
                    b.is_ascii_alphanumeric() || b == b'_'
                }
            })
            && !matches!(
                value,
                "const" | "struct" | "type" | "enum" | "default" | "true" | "false" | "null"
            )
        {
            self.push_str(value);
        } else {
            self.quoted(value);
        }
    }
}

fn canonical_decl(d: &Declaration, o: &mut BoundedOutput, declarations: &[Declaration]) {
    match d {
        Declaration::Constant {
            name,
            declared_type,
            value,
            ..
        } => {
            o.push_str("const ");
            o.push_str(name);
            if let Some(t) = declared_type {
                o.push_str(": ");
                canonical_type(t, o);
            }
            o.push_str(" = ");
            canonical_value_typed(value, declared_type.as_ref(), o, declarations);
            o.push_str(";\n");
        }
        Declaration::Struct { name, fields, .. } => {
            o.push_str("struct ");
            o.push_str(name);
            o.push_str(" {\n");
            for f in fields {
                o.push_str("    ");
                o.push_str(&f.name);
                if let Some(t) = &f.ty {
                    o.push_str(": ");
                    canonical_type(t, o);
                }
                if let Some(v) = &f.default {
                    o.push_str(" = ");
                    canonical_value_typed(v, f.ty.as_ref(), o, declarations);
                }
                o.push_str(";\n");
            }
            o.push_str("};\n");
        }
        Declaration::Type { name, target, .. } => {
            o.push_str("type ");
            o.push_str(name);
            o.push_str(" = ");
            canonical_type(target, o);
            o.push_str(";\n");
        }
        Declaration::Enum {
            name,
            underlying,
            members,
            ..
        } => {
            o.push_str("enum ");
            o.push_str(name);
            o.push_str(": ");
            o.push_str(underlying);
            o.push_str(" {\n");
            for (n, v) in members {
                o.push_str("    ");
                o.push_str(n);
                o.push_str(" = ");
                canonical_value(v, o, declarations);
                o.push_str(";\n");
            }
            o.push_str("};\n");
        }
        Declaration::Default { name, .. } => {
            o.push_str("default ");
            o.push_str(name);
            o.push_str(";\n");
        }
    }
}
fn is_float_type(t: &TypeExpr) -> bool {
    matches!(t,TypeExpr::Name(n) if n=="float32"||n=="float64")
}
fn canonical_type(t: &TypeExpr, o: &mut BoundedOutput) {
    match t {
        TypeExpr::Name(n) => o.push_str(n),
        TypeExpr::Array(x) => {
            o.push_str("array<");
            canonical_type(x, o);
            o.push('>');
        }
        TypeExpr::Map(x) => {
            o.push_str("map<");
            canonical_type(x, o);
            o.push('>');
        }
        TypeExpr::Optional(x) => {
            o.push_str("optional<");
            canonical_type(x, o);
            o.push('>');
        }
        TypeExpr::Tuple(xs) => {
            o.push_str("tuple<");
            for (i, x) in xs.iter().enumerate() {
                if i > 0 {
                    o.push_str(", ");
                }
                canonical_type(x, o);
            }
            o.push('>');
        }
        TypeExpr::Union(xs) => {
            for (i, x) in xs.iter().enumerate() {
                if i > 0 {
                    o.push_str(" | ");
                }
                canonical_type(x, o);
            }
        }
    }
}
fn canonical_value(v: &ParsedValue, o: &mut BoundedOutput, declarations: &[Declaration]) {
    canonical_value_typed(v, None, o, declarations)
}
fn canonical_value_typed(
    v: &ParsedValue,
    ty: Option<&TypeExpr>,
    o: &mut BoundedOutput,
    declarations: &[Declaration],
) {
    match v {
        ParsedValue::Null => o.push_str("null"),
        ParsedValue::Bool(b) => o.push_str(if *b { "true" } else { "false" }),
        ParsedValue::String(s) => o.quoted(s),
        ParsedValue::Number(s) => {
            if ty.is_some_and(is_float_type)
                && s.replace('_', "").parse::<f64>().is_ok_and(|x| x == 0.0)
            {
                o.push_str("0");
            } else {
                o.push_str(s);
            }
        }
        ParsedValue::Reference(s) => o.push_str(s),
        ParsedValue::Array(xs) => {
            o.push('[');
            for (i, x) in xs.iter().enumerate() {
                if i > 0 {
                    o.push_str(", ");
                }
                canonical_value(x, o, declarations);
            }
            o.push(']');
        }
        ParsedValue::Object(xs) => {
            o.push('{');
            for (i, (k, x)) in xs.iter().enumerate() {
                if i > 0 {
                    o.push_str(", ");
                }
                o.key(k);
                o.push_str(": ");
                canonical_value(x, o, declarations);
            }
            o.push('}');
        }
        ParsedValue::Struct {
            name,
            forced,
            fields,
        } => {
            o.push_str(name);
            if *forced {
                o.push('!');
            }
            o.push('{');
            let schema = declarations.iter().find_map(|d| {
                if let Declaration::Struct {
                    name: n, fields, ..
                } = d
                {
                    (n == name).then_some(fields)
                } else {
                    None
                }
            });
            let mut ordered: Vec<(&str, &ParsedValue, Option<&TypeExpr>)> = Vec::new();
            if let Some(schema) = schema {
                for field in schema {
                    if let Some(default) = &field.default {
                        let value = fields
                            .iter()
                            .find(|(key, _)| key == &field.name)
                            .map_or(default, |(_, value)| value);
                        ordered.push((&field.name, value, field.ty.as_ref()));
                    }
                }
                for (key, value) in fields {
                    if let Some(field) = schema
                        .iter()
                        .find(|field| field.name == *key && field.default.is_none())
                    {
                        ordered.push((key, value, field.ty.as_ref()));
                    }
                }
                for (key, value) in fields {
                    if !schema.iter().any(|f| f.name == *key) {
                        ordered.push((key, value, None));
                    }
                }
            } else {
                for (key, value) in fields {
                    ordered.push((key, value, None));
                }
            }
            for (i, (k, x, field_ty)) in ordered.iter().enumerate() {
                if i > 0 {
                    o.push_str(", ");
                }
                o.key(k);
                o.push_str(" = ");
                canonical_value_typed(x, *field_ty, o, declarations);
            }
            o.push('}');
        }
    }
}
