use std::{
    collections::BTreeSet,
    fs,
    path::{Path, PathBuf},
};
use tlps::{Declaration, Document, Limits, ParsedValue, TypeExpr};

fn entries(dir: &Path) -> Vec<PathBuf> {
    let mut xs = fs::read_dir(dir)
        .expect("fixture group exists")
        .map(|x| x.expect("fixture entry").path())
        .collect::<Vec<_>>();
    xs.sort();
    xs
}
fn stems(dir: &Path, suffix: &str) -> BTreeSet<String> {
    entries(dir)
        .iter()
        .filter_map(|p| {
            p.file_name()?
                .to_str()?
                .strip_suffix(suffix)
                .map(str::to_owned)
        })
        .collect()
}

fn check_members(dir: &Path, allowed: &[&str]) {
    for path in entries(dir) {
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .expect("UTF-8 fixture name");
        assert!(
            allowed.iter().any(|suffix| name.ends_with(suffix)),
            "unsupported fixture companion: {}",
            path.display()
        );
    }
}

fn check_values(path: &Path) {
    let text = fs::read_to_string(path).expect("semantic companion is UTF-8");
    for (index, line) in text.lines().enumerate() {
        let columns = line.split('\t').collect::<Vec<_>>();
        assert_eq!(
            columns.len(),
            3,
            "{}:{} must have three tab-separated columns",
            path.display(),
            index + 1
        );
        assert!(
            !columns[0].is_empty(),
            "{}:{} has no record kind",
            path.display(),
            index + 1
        );
        assert!(
            columns[2].starts_with('{') && columns[2].ends_with('}'),
            "{}:{} has malformed JSON object",
            path.display(),
            index + 1
        );
        balanced_json(columns[2])
            .unwrap_or_else(|e| panic!("{}:{}: {e}", path.display(), index + 1));
    }
}

fn json_raw<'a>(object: &'a str, key: &str) -> Option<&'a str> {
    let marker = format!("\"{key}\":");
    let start = object.find(&marker)? + marker.len();
    let bytes = object.as_bytes();
    let mut end = start;
    if bytes.get(start) == Some(&b'"') {
        end += 1;
        let mut escaped = false;
        while end < bytes.len() {
            let byte = bytes[end];
            end += 1;
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                break;
            }
        }
    } else if matches!(bytes.get(start), Some(b'[' | b'{')) {
        let mut stack = vec![bytes[start]];
        end += 1;
        let mut quoted = false;
        let mut escaped = false;
        while end < bytes.len() && !stack.is_empty() {
            let byte = bytes[end];
            end += 1;
            if quoted {
                if escaped {
                    escaped = false;
                } else if byte == b'\\' {
                    escaped = true;
                } else if byte == b'"' {
                    quoted = false;
                }
            } else {
                match byte {
                    b'"' => quoted = true,
                    b'[' | b'{' => stack.push(byte),
                    b']' => {
                        assert_eq!(stack.pop(), Some(b'['));
                    }
                    b'}' => {
                        assert_eq!(stack.pop(), Some(b'{'));
                    }
                    _ => {}
                }
            }
        }
    } else {
        while end < bytes.len() && !matches!(bytes[end], b',' | b'}' | b' ' | b'\n') {
            end += 1;
        }
    }
    object.get(start..end)
}

fn json_string(object: &str, key: &str) -> Option<String> {
    let raw = json_raw(object, key)?;
    if !raw.starts_with('"') || !raw.ends_with('"') {
        return None;
    }
    let mut out = String::new();
    let mut chars = raw[1..raw.len() - 1].chars();
    while let Some(ch) = chars.next() {
        if ch != '\\' {
            out.push(ch);
            continue;
        }
        match chars.next()? {
            '"' => out.push('"'),
            '\\' => out.push('\\'),
            '/' => out.push('/'),
            'b' => out.push('\u{8}'),
            'f' => out.push('\u{c}'),
            'n' => out.push('\n'),
            'r' => out.push('\r'),
            't' => out.push('\t'),
            'u' => {
                let hex = chars.by_ref().take(4).collect::<String>();
                out.push(char::from_u32(u32::from_str_radix(&hex, 16).ok()?)?);
            }
            _ => return None,
        }
    }
    Some(out)
}

fn json_array_strings(object: &str, key: &str) -> Option<Vec<String>> {
    let raw = json_raw(object, key)?;
    if !raw.starts_with('[') || !raw.ends_with(']') {
        return None;
    }
    let mut values = Vec::new();
    let mut index = 1;
    let bytes = raw.as_bytes();
    while index + 1 < bytes.len() {
        while index < bytes.len() && matches!(bytes[index], b' ' | b',') {
            index += 1;
        }
        if index + 1 >= bytes.len() {
            break;
        }
        assert_eq!(bytes[index], b'"', "expected JSON string array element");
        let start = index;
        index += 1;
        let mut escaped = false;
        while index < bytes.len() {
            let byte = bytes[index];
            index += 1;
            if escaped {
                escaped = false;
            } else if byte == b'\\' {
                escaped = true;
            } else if byte == b'"' {
                break;
            }
        }
        values.push(json_string(
            &format!("{{\"x\":{}}}", &raw[start..index]),
            "x",
        )?);
    }
    Some(values)
}

fn format_type(ty: &TypeExpr) -> String {
    match ty {
        TypeExpr::Name(name) => name.clone(),
        TypeExpr::Array(inner) => format!("array<{}>", format_type(inner)),
        TypeExpr::Map(inner) => format!("map<{}>", format_type(inner)),
        TypeExpr::Optional(inner) => format!("optional<{}>", format_type(inner)),
        TypeExpr::Tuple(items) => format!(
            "tuple<{}>",
            items.iter().map(format_type).collect::<Vec<_>>().join(", ")
        ),
        TypeExpr::Union(items) => items
            .iter()
            .map(format_type)
            .collect::<Vec<_>>()
            .join(" | "),
    }
}

fn category(value: &ParsedValue) -> &'static str {
    match value {
        ParsedValue::Null => "null",
        ParsedValue::Bool(_) => "bool",
        ParsedValue::String(_) => "string",
        ParsedValue::Number(_) => "number",
        ParsedValue::Reference(_) => "reference",
        ParsedValue::Array(_) => "array",
        ParsedValue::Object(_) | ParsedValue::Struct { .. } => "object",
    }
}

fn resolve<'a>(value: &'a ParsedValue, doc: &'a Document, depth: usize) -> &'a ParsedValue {
    if depth > 64 {
        return value;
    }
    if let ParsedValue::Reference(name) = value {
        if let Some(Declaration::Constant { value, .. }) = doc.declarations().iter().find(
            |d| matches!(d, Declaration::Constant { name: candidate, .. } if candidate == name),
        ) {
            return resolve(value, doc, depth + 1);
        }
    }
    value
}

fn value_at_path<'a>(doc: &'a Document, path: &str) -> Option<&'a ParsedValue> {
    let mut parts = path.strip_prefix("/values/")?.split('/');
    let name = parts.next()?;
    let Declaration::Constant { value, .. } = doc.declarations().iter().find(
        |d| matches!(d, Declaration::Constant { name: candidate, .. } if candidate == name),
    )?
    else {
        return None;
    };
    let mut current = value;
    for raw_part in parts {
        let part = decode_path_segment(raw_part)?;
        current = resolve(current, doc, 0);
        current = match current {
            ParsedValue::Array(values) => values.get(part.parse::<usize>().ok()?)?,
            ParsedValue::Object(entries) => &entries.iter().find(|(key, _)| key == &part)?.1,
            ParsedValue::Struct { name, fields, .. } => {
                if let Some((_, value)) = fields.iter().find(|(key, _)| key == &part) {
                    value
                } else {
                    let field =
                        doc.declarations()
                            .iter()
                            .find_map(|declaration| match declaration {
                                Declaration::Struct {
                                    name: schema_name,
                                    fields,
                                    ..
                                } if schema_name == name => {
                                    fields.iter().find(|field| field.name == part)
                                }
                                _ => None,
                            })?;
                    field.default.as_ref()?
                }
            }
            _ => return None,
        };
    }
    Some(resolve(current, doc, 0))
}

fn decode_path_segment(segment: &str) -> Option<String> {
    let segment = segment.replace("~1", "/").replace("~0", "~");
    let mut out = String::new();
    let mut chars = segment.chars();
    while let Some(ch) = chars.next() {
        if ch != '\\' {
            out.push(ch);
            continue;
        }
        match chars.next()? {
            'u' => {
                let code = chars.by_ref().take(4).collect::<String>();
                out.push(char::from_u32(u32::from_str_radix(&code, 16).ok()?)?);
            }
            other => {
                out.push('\\');
                out.push(other);
            }
        }
    }
    Some(out)
}

fn check_semantic_values(doc: &Document, path: &Path) {
    for line in fs::read_to_string(path)
        .expect("semantic companion")
        .lines()
    {
        let mut columns = line.splitn(3, '\t');
        let kind = columns.next().unwrap();
        let record_path = columns.next().unwrap();
        let json = columns.next().unwrap();
        match kind {
            "document" => {
                let names = doc
                    .declarations()
                    .iter()
                    .filter_map(|d| {
                        if let Declaration::Constant { name, .. } = d {
                            Some(name.clone())
                        } else {
                            None
                        }
                    })
                    .collect::<Vec<_>>();
                assert_eq!(
                    json_array_strings(json, "constants").unwrap(),
                    names,
                    "{}",
                    path.display()
                );
                let default = doc.declarations().iter().find_map(|d| {
                    if let Declaration::Default { name, .. } = d {
                        Some(name.as_str())
                    } else {
                        None
                    }
                });
                assert_eq!(
                    json_string(json, "version").as_deref(),
                    Some("v0.3.0"),
                    "{}",
                    path.display()
                );
                assert_eq!(
                    json_string(json, "root_kind").as_deref(),
                    Some("object"),
                    "{}",
                    path.display()
                );
                assert_eq!(
                    json_raw(json, "default"),
                    Some(
                        default
                            .map_or("null".to_owned(), |x| format!("\"{x}\""))
                            .as_str()
                    ),
                    "{}",
                    path.display()
                );
            }
            "declaration" => {
                let index = record_path
                    .strip_prefix("/declarations/")
                    .unwrap()
                    .parse::<usize>()
                    .unwrap();
                let declaration = &doc.declarations()[index];
                let (expected_kind, name) = match declaration {
                    Declaration::Constant { name, .. } => ("const", name.as_str()),
                    Declaration::Struct { name, .. } => ("struct", name.as_str()),
                    Declaration::Type { name, .. } => ("type", name.as_str()),
                    Declaration::Enum { name, .. } => ("enum", name.as_str()),
                    Declaration::Default { name, .. } => ("default", name.as_str()),
                };
                assert_eq!(
                    json_string(json, "kind").as_deref(),
                    Some(expected_kind),
                    "{}",
                    path.display()
                );
                assert_eq!(
                    json_string(json, "name").as_deref(),
                    Some(name),
                    "{}",
                    path.display()
                );
                let declared = match declaration {
                    Declaration::Constant { declared_type, .. } => {
                        declared_type.as_ref().map(format_type)
                    }
                    Declaration::Type { target, .. } => Some(format_type(target)),
                    Declaration::Enum { underlying, .. } => Some(underlying.clone()),
                    Declaration::Struct { .. } | Declaration::Default { .. } => None,
                };
                if declared.is_some() {
                    assert_eq!(
                        json_string(json, "declared_type"),
                        declared,
                        "{}",
                        path.display()
                    );
                } else if let Some(raw) = json_raw(json, "declared_type") {
                    assert_eq!(raw, "null", "{}", path.display());
                }
                assert_eq!(
                    json_raw(json, "index").and_then(|x| x.parse::<usize>().ok()),
                    Some(index),
                    "{}",
                    path.display()
                );
            }
            "schema" => {
                let name = record_path.strip_prefix("/types/").unwrap();
                let schema = doc
                    .schema(name)
                    .unwrap_or_else(|| panic!("missing schema {name} in {}", path.display()));
                assert_eq!(
                    json_string(json, "name").as_deref(),
                    Some(name),
                    "{}",
                    path.display()
                );
                let expected_kind = match schema.kind() {
                    tlps::SchemaKind::Struct => "struct",
                    tlps::SchemaKind::Alias => "alias",
                    tlps::SchemaKind::Enum => "enum",
                    tlps::SchemaKind::Union => "union",
                };
                assert_eq!(
                    json_string(json, "kind").as_deref(),
                    Some(expected_kind),
                    "{}",
                    path.display()
                );
                let identity = format!("{expected_kind}:{name}");
                if let Some(value) = json_string(json, "identity") {
                    assert_eq!(value, identity, "{}", path.display());
                }
                if let Some(expected_fields) = json_array_strings(json, "fields") {
                    let actual = schema
                        .fields()
                        .unwrap()
                        .map(|field| field.name.clone())
                        .collect::<Vec<_>>();
                    assert_eq!(expected_fields, actual, "{}", path.display());
                }
                if let Declaration::Type { target, .. } = schema.declaration() {
                    if schema.kind() == tlps::SchemaKind::Alias {
                        assert_eq!(
                            json_string(json, "underlying").as_deref(),
                            Some(format_type(target).as_str()),
                            "{}",
                            path.display()
                        );
                    }
                }
                if let Declaration::Enum {
                    underlying,
                    members,
                    ..
                } = schema.declaration()
                {
                    assert_eq!(
                        json_string(json, "underlying").as_deref(),
                        Some(underlying.as_str()),
                        "{}",
                        path.display()
                    );
                    if let Some(expected_members) = json_array_strings(json, "members") {
                        assert_eq!(
                            expected_members,
                            members
                                .iter()
                                .map(|(name, _)| name.clone())
                                .collect::<Vec<_>>(),
                            "{}",
                            path.display()
                        );
                    }
                }
                if let Some(expected_branches) = json_array_strings(json, "branches") {
                    let actual = match schema.declaration() {
                        Declaration::Type {
                            target: TypeExpr::Union(branches),
                            ..
                        } => branches.iter().map(format_type).collect(),
                        _ => Vec::<String>::new(),
                    };
                    assert_eq!(expected_branches, actual, "{}", path.display());
                }
                if schema.kind() == tlps::SchemaKind::Union {
                    if let Some(key) = json_string(json, "discriminator_key") {
                        assert_eq!(key, "$type", "{}", path.display());
                    }
                    if let Some(raw) = json_raw(json, "discriminator_required") {
                        assert_eq!(raw, "true", "{}", path.display());
                    }
                }
            }
            "field" => {
                let mut parts = record_path.split('/');
                let schema_name = parts.nth(2).unwrap();
                let field_name = parts.nth(1).unwrap();
                let schema = doc.schema(schema_name).unwrap();
                let field = schema
                    .fields()
                    .unwrap()
                    .find(|field| field.name == field_name)
                    .unwrap();
                assert_eq!(
                    json_string(json, "name").as_deref(),
                    Some(field_name),
                    "{}",
                    path.display()
                );
                if let Some(ty) = &field.ty {
                    assert_eq!(
                        json_string(json, "type").as_deref(),
                        Some(format_type(ty).as_str()),
                        "{}",
                        path.display()
                    );
                }
                if let Some(raw) = json_raw(json, "has_default") {
                    assert_eq!(
                        raw,
                        if field.default.is_some() {
                            "true"
                        } else {
                            "false"
                        },
                        "{}",
                        path.display()
                    );
                }
                if let Some(raw) = json_raw(json, "optional") {
                    assert_eq!(
                        raw,
                        if matches!(field.ty, Some(TypeExpr::Optional(_))) {
                            "true"
                        } else {
                            "false"
                        },
                        "{}",
                        path.display()
                    );
                }
                if let Some(raw) = json_raw(json, "required") {
                    let required =
                        field.default.is_none() && !matches!(field.ty, Some(TypeExpr::Optional(_)));
                    assert_eq!(
                        raw,
                        if required { "true" } else { "false" },
                        "{}",
                        path.display()
                    );
                }
                if let Some(default) = json_raw(json, "default") {
                    if let Some(field_default) = &field.default {
                        assert_eq!(
                            json_string(default, "category").as_deref(),
                            Some(category(field_default)),
                            "{}",
                            path.display()
                        );
                        if let ParsedValue::String(value) = field_default {
                            assert_eq!(
                                json_string(default, "value").as_deref(),
                                Some(value.as_str()),
                                "{}",
                                path.display()
                            );
                        }
                        if let ParsedValue::Number(value) = field_default {
                            assert_eq!(
                                json_string(default, "lexeme").as_deref(),
                                Some(value.as_str()),
                                "{}",
                                path.display()
                            );
                        }
                    }
                }
            }
            "enum-member" => {
                let parts = record_path.split('/').collect::<Vec<_>>();
                let schema = doc.schema(parts[2]).unwrap();
                let index = parts[4].parse::<usize>().unwrap();
                let (name, _) = schema.enum_members().unwrap().nth(index).unwrap();
                assert_eq!(
                    json_string(json, "name").as_deref(),
                    Some(name),
                    "{}",
                    path.display()
                );
            }
            "value" => {
                let value = value_at_path(doc, record_path)
                    .unwrap_or_else(|| panic!("missing value {record_path} in {}", path.display()));
                assert_eq!(
                    json_string(json, "category").as_deref(),
                    Some(category(value)),
                    "{}",
                    path.display()
                );
                match value {
                    ParsedValue::String(text) => assert_eq!(
                        json_string(json, "value").as_deref(),
                        Some(text.as_str()),
                        "{}",
                        path.display()
                    ),
                    ParsedValue::Bool(value) => assert_eq!(
                        json_raw(json, "value"),
                        Some(if *value { "true" } else { "false" }),
                        "{}",
                        path.display()
                    ),
                    ParsedValue::Null => {}
                    ParsedValue::Number(lexeme) => {
                        assert_eq!(
                            json_string(json, "lexeme").as_deref(),
                            Some(lexeme.as_str()),
                            "{}",
                            path.display()
                        );
                        assert_eq!(
                            json_string(json, "canonical").as_deref(),
                            Some(
                                tlps::OwnedNumber::new(lexeme.clone())
                                    .unwrap()
                                    .canonical()
                                    .as_str()
                            ),
                            "{}",
                            path.display()
                        );
                    }
                    ParsedValue::Array(items) => assert_eq!(
                        json_raw(json, "length").and_then(|x| x.parse::<usize>().ok()),
                        Some(items.len()),
                        "{}",
                        path.display()
                    ),
                    ParsedValue::Object(entries) => {
                        if let Some(keys) = json_array_strings(json, "keys") {
                            let actual = entries
                                .iter()
                                .filter(|(key, _)| {
                                    key != "$type" || json_raw(json, "discriminator_key").is_none()
                                })
                                .map(|(key, _)| key.clone())
                                .collect::<Vec<_>>();
                            assert_eq!(keys, actual, "{}", path.display());
                        }
                    }
                    ParsedValue::Struct { name, fields, .. } => {
                        if let Some(keys) = json_array_strings(json, "keys") {
                            let mut effective = fields
                                .iter()
                                .map(|(key, _)| key.clone())
                                .collect::<Vec<_>>();
                            if let Some(Declaration::Struct { fields: schema, .. }) = doc.declarations().iter().find(|declaration| matches!(declaration, Declaration::Struct { name: schema_name, .. } if schema_name == name)) {
                                for field in schema {
                                    if field.default.is_some() && !effective.contains(&field.name) {
                                        effective.push(field.name.clone());
                                    }
                                }
                            }
                            let mut expected = keys;
                            expected.sort();
                            effective.sort();
                            assert_eq!(expected, effective, "{}", path.display());
                        }
                    }
                    ParsedValue::Reference(_) => {
                        unreachable!("references resolve before comparison")
                    }
                }
                if let Some(label) = json_string(json, "selected_branch") {
                    let entries = match value {
                        ParsedValue::Object(entries) => entries,
                        _ => panic!("discriminator value is not an object"),
                    };
                    assert!(
                        matches!(entries.first(), Some((key, ParsedValue::String(value))) if key == "$type" && value == &label),
                        "{}",
                        path.display()
                    );
                    assert_eq!(
                        json_string(json, "discriminator").as_deref(),
                        Some(label.as_str()),
                        "{}",
                        path.display()
                    );
                    assert_eq!(
                        json_string(json, "dynamic_type").as_deref(),
                        Some(label.as_str()),
                        "{}",
                        path.display()
                    );
                    let branch_identity = doc.schema(&label).map(|schema| match schema.kind() {
                        tlps::SchemaKind::Alias => format!("alias:{label}"),
                        tlps::SchemaKind::Struct => format!("struct:{label}"),
                        _ => label.clone(),
                    });
                    if let Some(expected) = json_string(json, "union_branch") {
                        assert_eq!(
                            branch_identity.as_deref(),
                            Some(expected.as_str()),
                            "{}",
                            path.display()
                        );
                    }
                }
                if let ParsedValue::Struct { forced, .. } = value {
                    if let Some(raw) = json_raw(json, "forced") {
                        assert_eq!(
                            raw,
                            if *forced { "true" } else { "false" },
                            "{}",
                            path.display()
                        );
                    }
                }
            }
            _ => panic!(
                "unsupported expected record kind {kind} in {}",
                path.display()
            ),
        }
    }
}

fn balanced_json(input: &str) -> Result<(), String> {
    let mut stack = Vec::new();
    let mut quoted = false;
    let mut escaped = false;
    for ch in input.chars() {
        if quoted {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                quoted = false;
            }
            continue;
        }
        match ch {
            '"' => quoted = true,
            '{' | '[' => stack.push(ch),
            '}' => {
                if stack.pop() != Some('{') {
                    return Err("mismatched JSON object delimiter".into());
                }
            }
            ']' if stack.pop() != Some('[') => {
                return Err("mismatched JSON array delimiter".into());
            }
            ']' => {}
            _ => {}
        }
    }
    if quoted || escaped || !stack.is_empty() {
        Err("unterminated JSON value".into())
    } else {
        Ok(())
    }
}

fn check_error(path: &Path) {
    let text = fs::read_to_string(path).expect("error companion is UTF-8");
    let allowed = [
        "category",
        "code",
        "severity",
        "phase",
        "origin",
        "offset",
        "end_offset",
        "line",
        "column",
        "end_line",
        "end_column",
        "path",
        "cause",
        "related",
    ];
    let mut keys = BTreeSet::new();
    for line in text.lines() {
        let (key, value) = line
            .split_once('=')
            .expect("error expectation uses key=value");
        assert!(
            allowed.contains(&key),
            "unknown error expectation field {key} in {}",
            path.display()
        );
        assert!(
            keys.insert(key),
            "duplicate error expectation field {key} in {}",
            path.display()
        );
        assert!(
            !value.is_empty(),
            "empty error expectation {key} in {}",
            path.display()
        );
        if matches!(
            key,
            "offset" | "end_offset" | "line" | "column" | "end_line" | "end_column"
        ) {
            value.parse::<usize>().expect("numeric source position");
        }
        if key == "related" {
            assert!(
                value.starts_with('[') && value.ends_with(']'),
                "related spans must be JSON array"
            );
            balanced_json(value).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
        }
    }
    for required in ["category", "offset", "line", "column"] {
        assert!(
            keys.contains(required),
            "{} missing {required}",
            path.display()
        );
    }
    assert_eq!(
        keys.contains("end_offset"),
        keys.contains("end_line") && keys.contains("end_column"),
        "end position fields must be complete in {}",
        path.display()
    );
}

fn position(source: &str, offset: usize) -> (usize, usize) {
    let prefix = &source[..offset.min(source.len())];
    let line = prefix.bytes().filter(|byte| *byte == b'\n').count() + 1;
    let column = prefix.rsplit('\n').next().unwrap_or("").chars().count() + 1;
    (line, column)
}

fn expected_num(record: &str, key: &str) -> usize {
    let marker = format!("\"{key}\":");
    let start = record.find(&marker).expect("related field exists") + marker.len();
    let digits = record[start..]
        .bytes()
        .take_while(u8::is_ascii_digit)
        .count();
    record[start..start + digits]
        .parse()
        .expect("related number")
}

fn check_error_result(source: &str, error: &tlps::Error, expected: &str, path: &Path) {
    let values = expected
        .lines()
        .filter_map(|line| line.split_once('='))
        .collect::<std::collections::BTreeMap<_, _>>();
    assert_eq!(error.category, values["category"], "{}", path.display());
    if let Some(code) = values.get("code") {
        assert_eq!(&error.code, code, "{}", path.display());
    }
    assert_eq!(
        error.span.start,
        values["offset"].parse::<usize>().unwrap(),
        "{}",
        path.display()
    );
    let (line, column) = position(source, error.span.start);
    assert_eq!(
        line,
        values["line"].parse::<usize>().unwrap(),
        "{}",
        path.display()
    );
    assert_eq!(
        column,
        values["column"].parse::<usize>().unwrap(),
        "{}",
        path.display()
    );
    if let Some(end) = values.get("end_offset") {
        assert_eq!(
            error.span.end,
            end.parse::<usize>().unwrap(),
            "{}",
            path.display()
        );
        let (end_line, end_column) = position(source, error.span.end);
        assert_eq!(
            end_line,
            values["end_line"].parse::<usize>().unwrap(),
            "{}",
            path.display()
        );
        assert_eq!(
            end_column,
            values["end_column"].parse::<usize>().unwrap(),
            "{}",
            path.display()
        );
    }
    if let Some(expected_path) = values.get("path") {
        assert_eq!(
            error.path.as_deref(),
            Some(*expected_path),
            "{}",
            path.display()
        );
    }
    if let Some(phase) = values.get("phase") {
        assert_eq!(error.phase, Some(*phase), "{}", path.display());
    }
    if let Some(cause) = values.get("cause") {
        assert_eq!(error.cause, Some(*cause), "{}", path.display());
    }
    if let Some(related) = values.get("related") {
        assert_eq!(error.related.len(), 1, "{}", path.display());
        let actual = &error.related[0];
        assert_eq!(
            actual.span.start,
            expected_num(related, "offset"),
            "{}",
            path.display()
        );
        assert_eq!(
            actual.span.end,
            expected_num(related, "end_offset"),
            "{}",
            path.display()
        );
        assert!(
            related.contains(&format!("\"label\":\"{}\"", actual.label)),
            "{}",
            path.display()
        );
    }
}

fn check_limits(path: &Path) {
    let text = fs::read_to_string(path).expect("limits companion is UTF-8");
    let mut keys = BTreeSet::new();
    for line in text.lines() {
        let (key, value) = line.split_once('=').expect("limit uses key=value");
        assert!(key.starts_with("max_"), "unknown limit key {key}");
        assert!(keys.insert(key), "duplicate limit key {key}");
        value.parse::<u64>().expect("non-negative integer limit");
    }
}

fn load_limits(path: &Path) -> Limits {
    let mut limits = Limits::default();
    for line in fs::read_to_string(path)
        .expect("limits companion is UTF-8")
        .lines()
    {
        let (key, value) = line.split_once('=').expect("limit uses key=value");
        let value = value.parse::<usize>().expect("non-negative integer limit");
        match key {
            "max_input_bytes" => limits.max_input_bytes = value,
            "max_tokens" => limits.max_tokens = value,
            "max_depth" => limits.max_depth = value,
            "max_type_depth" => limits.max_type_depth = value,
            "max_declarations" => limits.max_declarations = value,
            "max_array_entries" => limits.max_array_entries = value,
            "max_map_entries" => limits.max_map_entries = value,
            "max_string_bytes" => limits.max_string_bytes = value,
            "max_number_digits" => limits.max_number_digits = value,
            "max_number_exponent" => limits.max_number_exponent = value,
            "max_struct_fields" => limits.max_struct_fields = value,
            "max_enum_members" => limits.max_enum_members = value,
            "max_type_nodes" => limits.max_type_nodes = value,
            "max_value_nodes" => limits.max_value_nodes = value,
            "max_union_branches" => limits.max_union_branches = value,
            "max_identifier_bytes" => limits.max_identifier_bytes = value,
            "max_key_bytes" => limits.max_key_bytes = value,
            "max_reference_work" => limits.max_reference_work = value,
            unknown => panic!("unsupported limit key {unknown} in {}", path.display()),
        }
    }
    limits
}

#[test]
fn shared_fixture_companions_are_complete_and_valid_inputs_parse() {
    let root = Path::new("../tests/fixtures/spec");
    for (group, companions) in [
        ("valid", vec![".expected.values"]),
        ("invalid", vec![".expected.error"]),
        ("canonical", vec![".expected.output", ".expected.values"]),
        ("limits", vec![".limits"]),
    ] {
        let dir = root.join(group);
        let allowed = match group {
            "valid" => vec![".tlps", ".expected.values"],
            "invalid" => vec![".tlps", ".expected.error"],
            "canonical" => vec![".tlps", ".expected.output", ".expected.values"],
            _ => vec![".tlps", ".limits", ".expected.values", ".expected.error"],
        };
        check_members(&dir, &allowed);
        let sources = stems(&dir, ".tlps");
        assert!(!sources.is_empty(), "empty fixture group {group}");
        for suffix in companions {
            assert_eq!(
                sources,
                stems(&dir, suffix),
                "fixture companion mismatch in {group} for {suffix}"
            );
        }
        if group == "valid" || group == "canonical" {
            for stem in &sources {
                check_values(&dir.join(format!("{stem}.expected.values")));
            }
        }
        if group == "invalid" {
            for stem in &sources {
                check_error(&dir.join(format!("{stem}.expected.error")));
            }
        }
        if group == "limits" {
            for stem in &sources {
                check_limits(&dir.join(format!("{stem}.limits")));
                let values = dir.join(format!("{stem}.expected.values"));
                let error = dir.join(format!("{stem}.expected.error"));
                assert_ne!(
                    values.exists(),
                    error.exists(),
                    "limit fixture must have exactly one expected result: {stem}"
                );
                if values.exists() {
                    check_values(&values);
                } else {
                    check_error(&error);
                }
            }
        }
        if group == "valid" || group == "canonical" {
            for source in entries(&dir)
                .into_iter()
                .filter(|p| p.extension().is_some_and(|e| e == "tlps"))
            {
                let bytes = fs::read(&source).expect("fixture source");
                let doc = Document::parse_bytes(&bytes)
                    .unwrap_or_else(|e| panic!("{}: {e}", source.display()));
                check_semantic_values(&doc, &source.with_extension("expected.values"));
                if group == "canonical" {
                    let expected = fs::read(source.with_extension("expected.output"))
                        .expect("canonical expected output");
                    assert_eq!(
                        doc.canonical().unwrap().as_bytes(),
                        expected.as_slice(),
                        "canonical output mismatch for {}",
                        source.display()
                    );
                    let output = doc.canonical().unwrap();
                    let reparsed = Document::parse(&output).expect("canonical output reparses");
                    assert_eq!(
                        reparsed.canonical().unwrap(),
                        output,
                        "canonical output is idempotent for {}",
                        source.display()
                    );
                }
            }
        }
    }
}

#[test]
fn invalid_fixture_sources_are_rejected() {
    let dir = Path::new("../tests/fixtures/spec/invalid");
    for source in entries(dir)
        .into_iter()
        .filter(|p| p.extension().is_some_and(|e| e == "tlps"))
    {
        let bytes = fs::read(&source).expect("invalid fixture source");
        let error = Document::parse_bytes(&bytes).expect_err("invalid fixture must fail");
        let expectation =
            fs::read_to_string(source.with_extension("expected.error")).expect("error companion");
        check_error_result(
            std::str::from_utf8(&bytes).unwrap(),
            &error,
            &expectation,
            &source,
        );
    }
}

#[test]
fn limit_fixtures_run_with_case_local_budgets() {
    let dir = Path::new("../tests/fixtures/spec/limits");
    for source in entries(dir)
        .into_iter()
        .filter(|p| p.extension().is_some_and(|e| e == "tlps"))
    {
        let text = fs::read_to_string(&source).expect("limit fixture source");
        let limits = load_limits(&source.with_extension("limits"));
        let result = Document::parse_with_limits(&text, limits);
        let expected_values = source.with_extension("expected.values");
        if expected_values.exists() {
            let doc = result.unwrap_or_else(|error| panic!("{}: {error}", source.display()));
            check_semantic_values(&doc, &expected_values);
        } else {
            let error = match result {
                Ok(_) => panic!(
                    "over-limit fixture unexpectedly passed: {}",
                    source.display()
                ),
                Err(error) => error,
            };
            let expected = fs::read_to_string(source.with_extension("expected.error"))
                .expect("error companion");
            check_error_result(&text, &error, &expected, &source);
        }
    }
}

#[test]
fn runner_contract_rejects_malformed_and_unsupported_fixture_data() {
    let root = std::env::temp_dir().join(format!("tlps-rust-runner-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(&root).unwrap();
    let unsupported = root.join("unexpected.txt");
    fs::write(&unsupported, "x").unwrap();
    assert!(std::panic::catch_unwind(|| check_members(&root, &[".tlps"])).is_err());

    let bad_values = root.join("bad.expected.values");
    fs::write(&bad_values, "value\t/path\n").unwrap();
    assert!(std::panic::catch_unwind(|| check_values(&bad_values)).is_err());

    let bad_error = root.join("bad.expected.error");
    fs::write(
        &bad_error,
        "category=syntax\ncategory=duplicate\noffset=0\nline=1\ncolumn=1\n",
    )
    .unwrap();
    assert!(std::panic::catch_unwind(|| check_error(&bad_error)).is_err());

    let malformed_json = root.join("malformed.expected.values");
    fs::write(&malformed_json, "value\t/path\t{\"category\": [}\n").unwrap();
    assert!(std::panic::catch_unwind(|| check_values(&malformed_json)).is_err());
    assert!(entries(&root).windows(2).all(|pair| pair[0] <= pair[1]));
    fs::remove_dir_all(root).unwrap();
}
