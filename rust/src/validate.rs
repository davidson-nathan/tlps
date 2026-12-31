use crate::{Declaration, Error, ErrorKind, ParsedValue, RelatedLocation, Span, TypeExpr};
use std::collections::{HashMap, HashSet};

pub(crate) fn validate(
    source: &str,
    declarations: &[Declaration],
    limits: &crate::Limits,
) -> Result<(), Error> {
    let all_constants = declarations
        .iter()
        .filter_map(|declaration| match declaration {
            Declaration::Constant { name, .. } => Some(name.clone()),
            _ => None,
        })
        .collect::<HashSet<_>>();
    let mut symbols: HashMap<&str, (usize, &Declaration)> = HashMap::new();
    let mut constants = HashSet::new();
    let mut schemas: HashSet<&str> = HashSet::from([
        "any", "null", "bool", "string", "number", "int8", "int16", "int32", "int64", "uint8",
        "uint16", "uint32", "uint64", "float32", "float64",
    ]);
    let mut structs = HashSet::new();
    let mut struct_schemas: HashMap<&str, &Vec<crate::Field>> = HashMap::new();
    let mut aliases: HashMap<&str, &TypeExpr> = HashMap::new();
    let mut enums: HashMap<&str, &Vec<(String, ParsedValue)>> = HashMap::new();
    let mut unions: HashMap<&str, Vec<(String, TypeExpr)>> = HashMap::new();
    let mut default_seen = false;
    let mut reference_work = 0usize;

    for (index, declaration) in declarations.iter().enumerate() {
        let (name, span) = match declaration {
            Declaration::Constant {
                name, name_span, ..
            } => (Some(name.as_str()), *name_span),
            Declaration::Struct { name, span, .. }
            | Declaration::Type { name, span, .. }
            | Declaration::Enum { name, span, .. } => (Some(name.as_str()), *span),
            Declaration::Default { name_span, .. } => (None, *name_span),
        };
        if let Some(name) = name {
            if is_reserved_name(name) {
                return Err(failure(
                    "reserved-name",
                    "TLPS3002",
                    span,
                    format!("reserved name '{name}'"),
                ));
            }
            if let Some((_, first)) = symbols.get(name) {
                let kind = if matches!(
                    (first, declaration),
                    (Declaration::Struct { .. }, Declaration::Constant { .. })
                        | (Declaration::Constant { .. }, Declaration::Struct { .. })
                ) {
                    "struct-const-conflict"
                } else if matches!(
                    (first, declaration),
                    (Declaration::Struct { .. }, Declaration::Struct { .. })
                ) {
                    "duplicate-struct"
                } else {
                    "duplicate-declaration"
                };
                let span = locate_key(name, source, 0, 2).unwrap_or(span);
                let mut error = failure(
                    kind,
                    "TLPS3001",
                    span,
                    format!("duplicate declaration: {name}"),
                );
                if kind == "duplicate-declaration" && limits.max_diagnostics > 0 {
                    if let Some(first_span) = declaration_name_span(first) {
                        error.related.push(RelatedLocation {
                            span: first_span,
                            label: "first declaration".into(),
                        });
                    }
                }
                return Err(error);
            }
            symbols.insert(name, (index, declaration));
        } else if let Declaration::Default { name, .. } = declaration {
            if default_seen {
                return Err(failure(
                    "duplicate-default",
                    "TLPS4004",
                    span,
                    "duplicate default selector",
                ));
            }
            default_seen = true;
            if !constants.contains(name.as_str()) {
                return Err(failure(
                    "default-target",
                    "TLPS4004",
                    span,
                    format!("default target '{name}' must name an earlier constant"),
                ));
            }
        }

        match declaration {
            Declaration::Constant {
                name,
                declared_type,
                value,
                name_span,
                value_span,
                ..
            } => {
                check_empty_inference(value, declared_type.as_ref(), *value_span)?;
                if let Some(ty) = declared_type {
                    check_type(ty, &schemas, *name_span, source)?;
                    if union_match_count(value, ty, &aliases, &struct_schemas, &enums, &unions) > 1
                    {
                        return Err(failure(
                            "ambiguous-type",
                            "TLPS6008",
                            *value_span,
                            "value matches multiple union branches",
                        ));
                    }
                    if let Some((category, position)) = object_union_diagnostic(
                        value,
                        ty,
                        source,
                        *value_span,
                        &aliases,
                        &struct_schemas,
                        &enums,
                        &unions,
                    ) {
                        return Err(failure(
                            category,
                            "TLPS6009",
                            position,
                            "invalid object-union discriminator",
                        ));
                    }
                    if !matches_type(value, ty, &aliases, &struct_schemas, &enums, &unions) {
                        let mismatch = value_mismatch_span(
                            value,
                            ty,
                            source,
                            *value_span,
                            &aliases,
                            &struct_schemas,
                            &enums,
                            &unions,
                        );
                        if type_is_enum(ty, &aliases, &enums) {
                            let enum_span = if matches!(value, ParsedValue::String(_)) {
                                Span::new(mismatch.start.saturating_sub(1), mismatch.end)
                            } else {
                                mismatch
                            };
                            return Err(failure(
                                "enum-value-mismatch",
                                "TLPS5002",
                                enum_span,
                                "value is not a declared enum member",
                            ));
                        }
                        if is_numeric_range_error(value, ty, &aliases) {
                            return Err(failure(
                                "numeric-range",
                                "TLPS6002",
                                mismatch,
                                "numeric value is outside the declared type range",
                            )
                            .with_value_path(name));
                        }
                        return Err(failure(
                            "type-mismatch",
                            "TLPS5002",
                            mismatch,
                            format!("value does not match declared type {ty:?}"),
                        )
                        .with_nested_value_path(
                            name,
                            value,
                            ty,
                            &aliases,
                            &struct_schemas,
                            &enums,
                            &unions,
                        ));
                    }
                }
                check_value_names(
                    value,
                    &constants,
                    &all_constants,
                    &schemas,
                    &structs,
                    *value_span,
                    source,
                    limits.max_reference_work,
                    &mut reference_work,
                )
                .map_err(|error| error.with_value_path(name))?;
                check_struct_values(
                    value,
                    &struct_schemas,
                    &aliases,
                    &enums,
                    &unions,
                    *value_span,
                    source,
                )
                .map_err(|error| error.with_value_path(name))?;
                constants.insert(name.as_str());
            }
            Declaration::Struct { name, fields, .. } => {
                schemas.insert(name);
                structs.insert(name.as_str());
                struct_schemas.insert(name, fields);
                let mut field_names = HashSet::new();
                for field in fields {
                    if !field_names.insert(field.name.as_str()) {
                        return Err(failure(
                            "duplicate-field",
                            "TLPS3003",
                            field.span,
                            format!("duplicate struct field '{}'", field.name),
                        ));
                    }
                    if field.ty.is_none() && field.default.is_none() {
                        return Err(failure(
                            "invalid-field",
                            "TLPS4001",
                            field.span,
                            "struct field requires a type or default",
                        ));
                    }
                    if let Some(ty) = &field.ty {
                        check_field_type(ty, &schemas, field.span, source)?;
                        if has_unguarded_self_reference(ty, name, false) {
                            return Err(failure(
                                "unguarded-recursion",
                                "TLPS4008",
                                field.span,
                                format!(
                                    "unguarded self-reference to struct {name} in field '{}'",
                                    field.name
                                ),
                            ));
                        }
                        if field.default.is_some() && matches!(ty, TypeExpr::Optional(_)) {
                            return Err(failure(
                                "invalid-optional-default",
                                "TLPS4007",
                                field.span,
                                "optional field cannot have a default",
                            ));
                        }
                    }
                    if let Some(value) = &field.default {
                        check_empty_inference(value, field.ty.as_ref(), field.span)?;
                        check_value_names(
                            value,
                            &constants,
                            &all_constants,
                            &schemas,
                            &structs,
                            field.span,
                            source,
                            limits.max_reference_work,
                            &mut reference_work,
                        )?;
                        check_struct_values(
                            value,
                            &struct_schemas,
                            &aliases,
                            &enums,
                            &unions,
                            field.span,
                            source,
                        )?;
                        if field.ty.as_ref().is_some_and(|ty| {
                            !matches_type(value, ty, &aliases, &struct_schemas, &enums, &unions)
                        }) {
                            return Err(failure(
                                "type-mismatch",
                                "TLPS5002",
                                field.span,
                                format!(
                                    "default for field '{}' does not match its type",
                                    field.name
                                ),
                            ));
                        }
                    }
                }
            }
            Declaration::Type { name, target, span } => {
                if has_duplicate_union_branch(target) {
                    return Err(failure(
                        "duplicate-union-branch",
                        "TLPS3006",
                        locate_key(name, source, span.start, 1).unwrap_or(*span),
                        "duplicate union branch",
                    ));
                }
                check_type(
                    target,
                    &schemas,
                    locate_key(name, source, span.start, 1).unwrap_or(*span),
                    source,
                )?;
                if let TypeExpr::Union(branches) = target {
                    let leaves = object_branches(branches, &aliases, &structs);
                    if leaves.iter().filter(|(_, _, is_map)| *is_map).count() > 1 {
                        unions.insert(
                            name,
                            leaves
                                .into_iter()
                                .map(|(label, ty, _)| (label, ty))
                                .collect(),
                        );
                    }
                }
                schemas.insert(name);
                aliases.insert(name, target);
            }
            Declaration::Enum {
                name,
                underlying,
                members,
                span,
            } => {
                if !matches!(
                    underlying.as_str(),
                    "string"
                        | "int8"
                        | "int16"
                        | "int32"
                        | "int64"
                        | "uint8"
                        | "uint16"
                        | "uint32"
                        | "uint64"
                ) {
                    return Err(failure(
                        "invalid-enum-underlying",
                        "TLPS4002",
                        *span,
                        "invalid enum underlying type",
                    ));
                }
                let mut member_names = HashSet::new();
                let mut member_values = HashSet::new();
                for (member, value) in members {
                    if !member_names.insert(member) {
                        return Err(failure(
                            "duplicate-enum-member",
                            "TLPS3004",
                            *span,
                            format!("duplicate enum member '{member}'"),
                        ));
                    }
                    let signature = match value {
                        ParsedValue::String(s) => format!("s:{s}"),
                        ParsedValue::Number(n) => format!("n:{}", n.replace('_', "")),
                        _ => {
                            return Err(failure(
                                "invalid-enum-member",
                                "TLPS4002",
                                *span,
                                "enum member must be a string or number literal",
                            ))
                        }
                    };
                    if !member_values.insert(signature) {
                        return Err(failure(
                            "duplicate-enum-value",
                            "TLPS3004",
                            *span,
                            "duplicate enum value",
                        ));
                    }
                }
                schemas.insert(name);
                enums.insert(name, members);
            }
            Declaration::Default { .. } => {}
        }
    }
    Ok(())
}

fn declaration_name_span(declaration: &Declaration) -> Option<Span> {
    match declaration {
        Declaration::Constant { name_span, .. } | Declaration::Default { name_span, .. } => {
            Some(*name_span)
        }
        Declaration::Struct { name, span, .. }
        | Declaration::Type { name, span, .. }
        | Declaration::Enum { name, span, .. } => {
            let _ = name;
            Some(*span)
        }
    }
}

fn type_is_enum(
    ty: &TypeExpr,
    aliases: &HashMap<&str, &TypeExpr>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
) -> bool {
    match ty {
        TypeExpr::Name(name) => {
            enums.contains_key(name.as_str())
                || aliases
                    .get(name.as_str())
                    .is_some_and(|target| type_is_enum(target, aliases, enums))
        }
        _ => false,
    }
}

fn is_numeric_range_error(
    value: &ParsedValue,
    ty: &TypeExpr,
    aliases: &HashMap<&str, &TypeExpr>,
) -> bool {
    let ParsedValue::Number(raw) = value else {
        return false;
    };
    let target = match ty {
        TypeExpr::Name(name) => aliases.get(name.as_str()).copied().unwrap_or(ty),
        _ => ty,
    };
    let TypeExpr::Name(name) = target else {
        return false;
    };
    let number = match crate::OwnedNumber::new(raw.clone()) {
        Ok(number) => number,
        Err(_) => return false,
    };
    match name.as_str() {
        "int8" => number.as_i64().is_ok_and(|n| !(-128..=127).contains(&n)),
        "int16" => number
            .as_i64()
            .is_ok_and(|n| !(-32768..=32767).contains(&n)),
        "int32" => number
            .as_i64()
            .is_ok_and(|n| !(-(1_i64 << 31)..=(1_i64 << 31) - 1).contains(&n)),
        "int64" => false,
        "uint8" => number.as_u64().is_ok_and(|n| n > u8::MAX as u64),
        "uint16" => number.as_u64().is_ok_and(|n| n > u16::MAX as u64),
        "uint32" => number.as_u64().is_ok_and(|n| n > u32::MAX as u64),
        "uint64" => false,
        _ => false,
    }
}

fn has_duplicate_union_branch(ty: &TypeExpr) -> bool {
    match ty {
        TypeExpr::Union(branches) => {
            let mut seen = HashSet::new();
            branches
                .iter()
                .any(|branch| !seen.insert(format!("{branch:?}")))
        }
        _ => false,
    }
}

#[allow(clippy::too_many_arguments)]
fn object_union_diagnostic(
    value: &ParsedValue,
    ty: &TypeExpr,
    source: &str,
    root: Span,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashMap<&str, &Vec<crate::Field>>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
) -> Option<(&'static str, Span)> {
    let TypeExpr::Name(name) = ty else {
        return None;
    };
    let branches = unions.get(name.as_str())?;
    let ParsedValue::Object(entries) = value else {
        return None;
    };
    let object_start = locate_value(value, source, root.start).unwrap_or(root);
    let marker_index = entries.iter().position(|(key, _)| key == "$type");
    let Some((first_key, first_value)) = entries.first() else {
        return Some(("invalid-discriminator", object_start));
    };
    if first_key != "$type" {
        return Some(("invalid-discriminator", object_start));
    }
    let ParsedValue::String(label) = first_value else {
        let pos = locate_key("$type", source, root.start, 1).unwrap_or(object_start);
        return Some(("invalid-discriminator", pos));
    };
    if marker_index != Some(0) {
        return Some(("invalid-discriminator", object_start));
    }
    let Some((_, branch)) = branches.iter().find(|(candidate, _)| candidate == label) else {
        return Some(("unknown-discriminator", object_start));
    };
    let payload = ParsedValue::Object(entries[1..].to_vec());
    if matches_type(&payload, branch, aliases, structs, enums, unions) {
        None
    } else {
        Some(("discriminator-mismatch", object_start))
    }
}

#[allow(clippy::too_many_arguments)]
fn value_mismatch_span(
    value: &ParsedValue,
    ty: &TypeExpr,
    source: &str,
    root: Span,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashMap<&str, &Vec<crate::Field>>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
) -> Span {
    let target = match ty {
        TypeExpr::Name(n) => aliases.get(n.as_str()).copied().unwrap_or(ty),
        _ => ty,
    };
    match (value, target) {
        (ParsedValue::Array(values), TypeExpr::Array(inner)) => {
            if values.len() == 1
                && !matches!(values[0], ParsedValue::Array(_) | ParsedValue::Object(_))
            {
                return locate_value(value, source, root.start).unwrap_or(root);
            }
            for item in values {
                if !matches_type(item, inner, aliases, structs, enums, unions) {
                    return value_mismatch_span(
                        item, inner, source, root, aliases, structs, enums, unions,
                    );
                }
            }
        }
        (ParsedValue::Object(values), TypeExpr::Map(inner)) => {
            for (_, item) in values {
                if !matches_type(item, inner, aliases, structs, enums, unions) {
                    return value_mismatch_span(
                        item, inner, source, root, aliases, structs, enums, unions,
                    );
                }
            }
        }
        (ParsedValue::Array(values), TypeExpr::Tuple(types)) => {
            for (item, inner) in values.iter().zip(types) {
                if !matches_type(item, inner, aliases, structs, enums, unions) {
                    return value_mismatch_span(
                        item, inner, source, root, aliases, structs, enums, unions,
                    );
                }
            }
        }
        _ => {}
    }
    let span = locate_value(value, source, root.start).unwrap_or(root);
    if matches!(value, ParsedValue::String(_)) {
        Span::new(span.start.saturating_add(1), span.end)
    } else {
        span
    }
}

fn locate_value(value: &ParsedValue, source: &str, from: usize) -> Option<Span> {
    let tokens = crate::lex(source).ok()?;
    tokens
        .into_iter()
        .filter(|t| t.span.start >= from)
        .find_map(|t| {
            let matched = match value {
                ParsedValue::String(s) => {
                    matches!(t.kind, crate::LexemeKind::String) && t.cooked.as_deref() == Some(s)
                }
                ParsedValue::Number(s) => t.kind == crate::LexemeKind::Number && t.raw == *s,
                ParsedValue::Bool(b) => t.raw == if *b { "true" } else { "false" },
                ParsedValue::Null => t.raw == "null",
                ParsedValue::Reference(s) => t.kind == crate::LexemeKind::Identifier && t.raw == *s,
                ParsedValue::Array(_) => t.raw == "[",
                ParsedValue::Object(_) => t.raw == "{",
                ParsedValue::Struct { name, .. } => {
                    t.kind == crate::LexemeKind::Identifier && t.raw == *name
                }
            };
            matched.then_some(t.span)
        })
}

fn is_reserved_name(s: &str) -> bool {
    matches!(
        s,
        "const"
            | "struct"
            | "type"
            | "enum"
            | "default"
            | "true"
            | "false"
            | "null"
            | "any"
            | "bool"
            | "string"
            | "number"
            | "int8"
            | "int16"
            | "int32"
            | "int64"
            | "uint8"
            | "uint16"
            | "uint32"
            | "uint64"
            | "float32"
            | "float64"
            | "array"
            | "map"
            | "tuple"
            | "optional"
    )
}

fn failure(category: &str, code: &'static str, span: Span, message: impl Into<String>) -> Error {
    let phase = match category {
        "duplicate-declaration"
        | "struct-const-conflict"
        | "forward-reference"
        | "default-target" => Some("resolution"),
        "unknown-field"
        | "numeric-range"
        | "enum-value-mismatch"
        | "type-mismatch"
        | "ambiguous-type"
        | "missing-required-field" => Some("validation"),
        _ => None,
    };
    let cause = match category {
        "duplicate-declaration" => Some("ErrDuplicateDeclaration"),
        "forward-reference" => Some("ErrUnknownReference"),
        "unknown-field" => Some("ErrUnknownField"),
        "numeric-range" => Some("ErrNumericRange"),
        _ => None,
    };
    Error {
        kind: ErrorKind::Semantic,
        code,
        category: category.into(),
        message: message.into(),
        span,
        path: None,
        related: Vec::new(),
        phase,
        cause,
    }
}

trait ValuePathError {
    fn with_value_path(self, name: &str) -> Self;
    #[allow(clippy::too_many_arguments)]
    fn with_nested_value_path(
        self,
        name: &str,
        value: &ParsedValue,
        ty: &TypeExpr,
        aliases: &HashMap<&str, &TypeExpr>,
        structs: &HashMap<&str, &Vec<crate::Field>>,
        enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
        unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
    ) -> Self;
}
impl ValuePathError for Error {
    fn with_value_path(mut self, name: &str) -> Self {
        let base = format!("/values/{name}");
        self.path = Some(if self.category == "unknown-field" {
            let field = self.message.split('\'').nth(1).unwrap_or("");
            format!("{base}/{field}")
        } else {
            base
        });
        self
    }

    fn with_nested_value_path(
        mut self,
        name: &str,
        value: &ParsedValue,
        ty: &TypeExpr,
        aliases: &HashMap<&str, &TypeExpr>,
        structs: &HashMap<&str, &Vec<crate::Field>>,
        enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
        unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
    ) -> Self {
        self.path = Some(format!(
            "/values/{name}{}",
            nested_mismatch_path(value, ty, aliases, structs, enums, unions).unwrap_or_default()
        ));
        self
    }
}

fn nested_mismatch_path(
    value: &ParsedValue,
    ty: &TypeExpr,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashMap<&str, &Vec<crate::Field>>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
) -> Option<String> {
    let target = match ty {
        TypeExpr::Name(name) => aliases.get(name.as_str()).copied().unwrap_or(ty),
        _ => ty,
    };
    match (value, target) {
        (ParsedValue::Array(items), TypeExpr::Array(inner)) => items
            .iter()
            .enumerate()
            .find(|(_, item)| !matches_type(item, inner, aliases, structs, enums, unions))
            .map(|(index, item)| {
                format!(
                    "/{index}{}",
                    nested_mismatch_path(item, inner, aliases, structs, enums, unions)
                        .unwrap_or_default()
                )
            }),
        (ParsedValue::Object(items), TypeExpr::Map(inner)) => items
            .iter()
            .find(|(_, item)| !matches_type(item, inner, aliases, structs, enums, unions))
            .map(|(key, item)| {
                format!(
                    "/{key}{}",
                    nested_mismatch_path(item, inner, aliases, structs, enums, unions)
                        .unwrap_or_default()
                )
            }),
        _ => None,
    }
}

fn check_empty_inference(
    value: &ParsedValue,
    context: Option<&TypeExpr>,
    span: Span,
) -> Result<(), Error> {
    if let Some(TypeExpr::Union(branches)) = context {
        let mut failure = None;
        for branch in branches {
            if matches!(
                (value, branch),
                (
                    ParsedValue::Array(_),
                    TypeExpr::Array(_) | TypeExpr::Tuple(_)
                ) | (ParsedValue::Object(_), TypeExpr::Map(_))
            ) {
                match check_empty_inference(value, Some(branch), span) {
                    Ok(()) => return Ok(()),
                    Err(error) => failure = Some(error),
                }
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
    }
    match value {
        ParsedValue::Array(items) => {
            if items.is_empty() {
                let allowed = matches!(context, Some(TypeExpr::Array(_)))
                    || matches!(context, Some(TypeExpr::Tuple(_)));
                if !allowed {
                    return Err(failure(
                        "empty-inference",
                        "TLPS5004",
                        span,
                        "empty array requires a contextual array or tuple type",
                    ));
                }
            } else {
                let inner = if let Some(TypeExpr::Array(t)) = context {
                    Some(t.as_ref())
                } else {
                    None
                };
                for (index, item) in items.iter().enumerate() {
                    let item_type = match context {
                        Some(TypeExpr::Tuple(types)) => types.get(index),
                        _ => inner,
                    };
                    check_empty_inference(item, item_type, span)?;
                }
            }
            Ok(())
        }
        ParsedValue::Object(entries) => {
            if entries.is_empty() {
                let allowed = matches!(context, Some(TypeExpr::Map(_)));
                if !allowed {
                    return Err(failure(
                        "empty-inference",
                        "TLPS5004",
                        span,
                        "empty map requires a contextual map or struct type",
                    ));
                }
            } else {
                let inner = if let Some(TypeExpr::Map(t)) = context {
                    Some(t.as_ref())
                } else {
                    None
                };
                for (_, item) in entries {
                    check_empty_inference(item, inner, span)?;
                }
            }
            Ok(())
        }
        // Struct fields are checked against their declared types by
        // check_struct_values, which has access to the schema.
        ParsedValue::Struct { .. } => Ok(()),
        _ => Ok(()),
    }
}

fn check_type(
    ty: &TypeExpr,
    schemas: &HashSet<&str>,
    span: Span,
    source: &str,
) -> Result<(), Error> {
    check_type_inner(ty, schemas, span, false, false, source)
}
fn check_field_type(
    ty: &TypeExpr,
    schemas: &HashSet<&str>,
    span: Span,
    source: &str,
) -> Result<(), Error> {
    check_type_inner(ty, schemas, span, true, false, source)
}

fn has_unguarded_self_reference(ty: &TypeExpr, name: &str, guarded: bool) -> bool {
    match ty {
        TypeExpr::Name(n) => n == name && !guarded,
        TypeExpr::Array(inner) | TypeExpr::Map(inner) | TypeExpr::Optional(inner) => {
            has_unguarded_self_reference(inner, name, true)
        }
        TypeExpr::Tuple(parts) => parts
            .iter()
            .any(|part| has_unguarded_self_reference(part, name, guarded)),
        TypeExpr::Union(parts) => {
            let null_guard = parts
                .iter()
                .any(|part| matches!(part,TypeExpr::Name(n) if n=="null"));
            parts
                .iter()
                .any(|part| has_unguarded_self_reference(part, name, guarded || null_guard))
        }
    }
}
fn check_type_inner(
    ty: &TypeExpr,
    schemas: &HashSet<&str>,
    span: Span,
    field_outer: bool,
    in_optional: bool,
    source: &str,
) -> Result<(), Error> {
    match ty {
        TypeExpr::Name(name) if name != "null" && !schemas.contains(name.as_str()) => Err(failure(
            "unknown-type",
            "TLPS4002",
            locate_key(name, source, span.start, 1).unwrap_or(span),
            format!("unknown type '{name}'"),
        )),
        TypeExpr::Optional(inner) => {
            if !field_outer || in_optional {
                let error_span = if in_optional || matches!(inner.as_ref(), TypeExpr::Optional(_)) {
                    source[span.start..]
                        .find('>')
                        .map(|offset| Span::new(span.start + offset, span.start + offset + 1))
                        .unwrap_or(span)
                } else {
                    span
                };
                return Err(failure(
                    "invalid-optional",
                    "TLPS4006",
                    error_span,
                    "optional is only valid as the outermost struct field type",
                ));
            }
            if matches!(inner.as_ref(), TypeExpr::Optional(_)) {
                return Err(failure(
                    "invalid-optional",
                    "TLPS4006",
                    span,
                    "optional cannot contain optional",
                ));
            }
            check_type_inner(inner, schemas, span, false, true, source)
        }
        TypeExpr::Array(inner) | TypeExpr::Map(inner) => {
            check_type_inner(inner, schemas, span, false, in_optional, source)
        }
        TypeExpr::Tuple(args) | TypeExpr::Union(args) => {
            if matches!(ty, TypeExpr::Tuple(_)) && args.is_empty() {
                return Err(failure(
                    "type-arity",
                    "TLPS4005",
                    span,
                    "tuple requires at least one argument",
                ));
            }
            if matches!(ty, TypeExpr::Union(_)) {
                let mut branches = HashSet::new();
                for arg in args {
                    let key = format!("{arg:?}");
                    if !branches.insert(key) {
                        return Err(failure(
                            "duplicate-union-branch",
                            "TLPS3006",
                            locate_duplicate_branch(arg, source, span).unwrap_or(span),
                            "duplicate union branch",
                        ));
                    }
                }
            }
            for arg in args {
                check_type_inner(arg, schemas, span, false, in_optional, source)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

#[allow(clippy::too_many_arguments)]
fn check_value_names(
    value: &ParsedValue,
    constants: &HashSet<&str>,
    all_constants: &HashSet<String>,
    _schemas: &HashSet<&str>,
    structs: &HashSet<&str>,
    span: Span,
    source: &str,
    max_reference_work: usize,
    reference_work: &mut usize,
) -> Result<(), Error> {
    match value {
        ParsedValue::Reference(name) if !constants.contains(name.as_str()) => {
            let (category, message) = if all_constants.contains(name) {
                (
                    "forward-reference",
                    format!("constant reference '{name}' must name an earlier declaration"),
                )
            } else {
                ("invalid-value", format!("unknown value reference '{name}'"))
            };
            Err(failure(category, "TLPS4003", span, message))
        }
        ParsedValue::Reference(name) => {
            *reference_work = reference_work.saturating_add(1);
            if *reference_work > max_reference_work {
                let mut error = failure(
                    "resource-limit",
                    "TLPS7008",
                    locate_key(name, source, span.start, 1).unwrap_or(span),
                    "reference expansion work limit exceeded",
                );
                error.kind = ErrorKind::Limit;
                error.phase = Some("resolution");
                return Err(error);
            }
            Ok(())
        }
        ParsedValue::Array(items) => {
            for item in items {
                check_value_names(
                    item,
                    constants,
                    all_constants,
                    _schemas,
                    structs,
                    span,
                    source,
                    max_reference_work,
                    reference_work,
                )?;
            }
            Ok(())
        }
        ParsedValue::Object(entries) => {
            let mut keys = HashSet::new();
            for (key, item) in entries {
                if !keys.insert(key) {
                    let duplicate = locate_key(key, source, span.start, 2).unwrap_or(span);
                    return Err(failure(
                        "duplicate-key",
                        "TLPS3005",
                        duplicate,
                        format!("duplicate object key '{key}'"),
                    ));
                }
                check_value_names(
                    item,
                    constants,
                    all_constants,
                    _schemas,
                    structs,
                    span,
                    source,
                    max_reference_work,
                    reference_work,
                )?;
            }
            Ok(())
        }
        ParsedValue::Struct { name, fields, .. } => {
            if !structs.contains(name.as_str()) {
                return Err(failure(
                    "unknown-struct",
                    "TLPS4002",
                    span,
                    format!("unknown struct '{name}'"),
                ));
            }
            let mut keys = HashSet::new();
            for (key, item) in fields {
                if !keys.insert(key) {
                    return Err(failure(
                        "duplicate-field",
                        "TLPS3003",
                        locate_key(key, source, span.start, 2).unwrap_or(span),
                        format!("duplicate struct field '{key}'"),
                    ));
                }
                check_value_names(
                    item,
                    constants,
                    all_constants,
                    _schemas,
                    structs,
                    span,
                    source,
                    max_reference_work,
                    reference_work,
                )?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

fn locate_key(key: &str, source: &str, from: usize, occurrence: usize) -> Option<Span> {
    crate::lexer::lex(source)
        .ok()?
        .into_iter()
        .filter(|token| token.span.start >= from)
        .filter(|token| match token.kind {
            crate::lexer::LexemeKind::Identifier => token.raw == key,
            crate::lexer::LexemeKind::String => token.cooked.as_deref() == Some(key),
            _ => false,
        })
        .nth(occurrence.saturating_sub(1))
        .map(|token| token.span)
}

fn locate_duplicate_branch(ty: &TypeExpr, source: &str, span: Span) -> Option<Span> {
    match ty {
        TypeExpr::Name(name) => locate_key(name, source, span.start, 2),
        _ => None,
    }
}

#[allow(clippy::too_many_arguments)]
fn matches_type(
    value: &ParsedValue,
    ty: &TypeExpr,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashMap<&str, &Vec<crate::Field>>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
) -> bool {
    match ty {
        TypeExpr::Name(name) => {
            if let Some(branches) = unions.get(name.as_str()) {
                let ParsedValue::Object(entries) = value else {
                    return false;
                };
                let Some((key, ParsedValue::String(label))) = entries.first() else {
                    return false;
                };
                if key != "$type" {
                    return false;
                }
                let Some((_, branch)) = branches.iter().find(|(candidate, _)| candidate == label)
                else {
                    return false;
                };
                let object = ParsedValue::Object(entries[1..].to_vec());
                return matches_type(&object, branch, aliases, structs, enums, unions);
            }
            if let Some(target) = aliases.get(name.as_str()) {
                return matches_type(value, target, aliases, structs, enums, unions);
            }
            if structs.contains_key(name.as_str()) {
                return matches!(value, ParsedValue::Struct { name: actual, .. } if actual == name);
            }
            if let Some(members) = enums.get(name.as_str()) {
                return members.iter().any(|(_, member)| member == value);
            }
            match name.as_str() {
                "any" => {
                    !matches!(value, ParsedValue::Array(a) if a.is_empty())
                        && !matches!(value, ParsedValue::Object(o) if o.is_empty())
                }
                "null" => matches!(value, ParsedValue::Null),
                "bool" => matches!(value, ParsedValue::Bool(_)),
                "string" => matches!(value, ParsedValue::String(_)),
                "number" => matches!(value, ParsedValue::Number(_)),
                "int8" => fits_signed(value, 8),
                "int16" => fits_signed(value, 16),
                "int32" => fits_signed(value, 32),
                "int64" => fits_signed(value, 64),
                "uint8" => fits_unsigned(value, 8),
                "uint16" => fits_unsigned(value, 16),
                "uint32" => fits_unsigned(value, 32),
                "uint64" => fits_unsigned(value, 64),
                "float32" | "float64" => {
                    matches!(value, ParsedValue::Number(n) if n.replace('_', "").parse::<f64>().is_ok_and(|f| f.is_finite()))
                }
                _ => false,
            }
        }
        TypeExpr::Array(inner) => {
            matches!(value, ParsedValue::Array(xs) if xs.iter().all(|x| matches_type(x, inner, aliases, structs, enums,unions)))
        }
        TypeExpr::Map(inner) => {
            matches!(value, ParsedValue::Object(xs) if xs.iter().all(|(_, x)| matches_type(x, inner, aliases, structs, enums,unions)))
        }
        TypeExpr::Tuple(types) => {
            matches!(value, ParsedValue::Array(xs) if xs.len() == types.len() && xs.iter().zip(types).all(|(x, t)| matches_type(x, t, aliases, structs, enums,unions)))
        }
        TypeExpr::Optional(inner) => {
            matches!(value, ParsedValue::Null)
                || matches_type(value, inner, aliases, structs, enums, unions)
        }
        TypeExpr::Union(types) => {
            types
                .iter()
                .filter(|t| matches_type(value, t, aliases, structs, enums, unions))
                .count()
                == 1
        }
    }
}

fn union_match_count(
    value: &ParsedValue,
    ty: &TypeExpr,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashMap<&str, &Vec<crate::Field>>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
) -> usize {
    let target = match ty {
        TypeExpr::Name(name) => aliases.get(name.as_str()).copied().unwrap_or(ty),
        _ => ty,
    };
    if let TypeExpr::Union(branches) = target {
        branches
            .iter()
            .filter(|branch| matches_type(value, branch, aliases, structs, enums, unions))
            .count()
    } else {
        0
    }
}

fn object_branches(
    branches: &[TypeExpr],
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashSet<&str>,
) -> Vec<(String, TypeExpr, bool)> {
    let mut result = Vec::new();
    for branch in branches {
        if let TypeExpr::Name(name) = branch {
            if let Some(is_map) = object_kind(name, aliases, structs, 0) {
                result.push((name.clone(), branch.clone(), is_map));
            }
        }
    }
    result
}

fn object_kind(
    name: &str,
    aliases: &HashMap<&str, &TypeExpr>,
    structs: &HashSet<&str>,
    depth: usize,
) -> Option<bool> {
    if depth > 64 {
        return None;
    }
    if structs.contains(name) {
        return Some(false);
    }
    match aliases.get(name) {
        Some(TypeExpr::Map(_)) => Some(true),
        Some(TypeExpr::Name(next)) => object_kind(next, aliases, structs, depth + 1),
        _ => None,
    }
}

fn fits_signed(value: &ParsedValue, bits: u32) -> bool {
    let ParsedValue::Number(number) = value else {
        return false;
    };
    let Ok(number) = crate::OwnedNumber::new(number.clone()).and_then(|n| n.as_i64()) else {
        return false;
    };
    let min = -(1i128 << (bits - 1));
    let max = (1i128 << (bits - 1)) - 1;
    (number as i128) >= min && (number as i128) <= max
}

fn fits_unsigned(value: &ParsedValue, bits: u32) -> bool {
    let ParsedValue::Number(number) = value else {
        return false;
    };
    let Ok(number) = crate::OwnedNumber::new(number.clone()).and_then(|n| n.as_u64()) else {
        return false;
    };
    bits == 64 || number < (1u64 << bits)
}

fn check_struct_values(
    value: &ParsedValue,
    schemas: &HashMap<&str, &Vec<crate::Field>>,
    aliases: &HashMap<&str, &TypeExpr>,
    enums: &HashMap<&str, &Vec<(String, ParsedValue)>>,
    unions: &HashMap<&str, Vec<(String, TypeExpr)>>,
    span: Span,
    source: &str,
) -> Result<(), Error> {
    match value {
        ParsedValue::Struct {
            name,
            forced,
            fields,
        } => {
            let Some(schema) = schemas.get(name.as_str()) else {
                return Ok(());
            };
            for (key, value) in fields {
                let Some(field) = schema.iter().find(|field| field.name == *key) else {
                    if !forced {
                        return Err(failure(
                            "unknown-field",
                            "TLPS2004",
                            locate_key(key, source, span.start, 1).unwrap_or(span),
                            format!("unknown field '{key}' in struct '{name}'"),
                        ));
                    }
                    check_empty_inference(value, None, span)?;
                    continue;
                };
                if let Some(ty) = &field.ty {
                    check_empty_inference(value, Some(ty), span)?;
                    if !matches_type(value, ty, aliases, schemas, enums, unions) {
                        return Err(failure(
                            "type-mismatch",
                            "TLPS5002",
                            span,
                            format!("field '{key}' does not match its type"),
                        ));
                    }
                } else {
                    check_empty_inference(value, None, span)?;
                }
                check_struct_values(value, schemas, aliases, enums, unions, span, source)?;
            }
            for field in schema.iter() {
                if field.default.is_none()
                    && !matches!(field.ty, Some(TypeExpr::Optional(_)))
                    && !fields.iter().any(|(key, _)| key == &field.name)
                {
                    return Err(failure(
                        "missing-required-field",
                        "TLPS5003",
                        span,
                        format!("missing required field '{}' in struct '{name}'", field.name),
                    ));
                }
            }
            Ok(())
        }
        ParsedValue::Array(items) => {
            for item in items {
                check_struct_values(item, schemas, aliases, enums, unions, span, source)?;
            }
            Ok(())
        }
        ParsedValue::Object(entries) => {
            for (_, item) in entries {
                check_struct_values(item, schemas, aliases, enums, unions, span, source)?;
            }
            Ok(())
        }
        _ => Ok(()),
    }
}
