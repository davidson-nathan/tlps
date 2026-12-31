use tlps::{
    DecodeContext, Document, EnumDecoder, ErrorKind, FromTlps, Limits, OwnedNumber, ParsedValue,
    StructDecoder, StructEncoder, ToTlps, TypeExpr, UnionDecoder,
};

#[derive(Debug, Eq, PartialEq)]
struct Point {
    x: i32,
    y: i32,
}

#[derive(Debug, Eq, PartialEq)]
struct RecursiveNode {
    value: i32,
    next: Option<Box<RecursiveNode>>,
}

impl<'doc> FromTlps<'doc> for RecursiveNode {
    fn from_tlps(value: tlps::Value<'doc>, context: &DecodeContext) -> Result<Self, tlps::Error> {
        let fields = StructDecoder::new(value, "Node", context)?;
        fields.reject_unknown(&["value", "next"])?;
        Ok(Self {
            value: fields.required("value")?,
            next: fields.required::<Option<Box<RecursiveNode>>>("next")?,
        })
    }
}

impl ToTlps for RecursiveNode {
    fn to_tlps(&self) -> Result<ParsedValue, tlps::Error> {
        Ok(StructEncoder::new("Node")
            .field("value", &self.value)?
            .field("next", &self.next)?
            .finish())
    }
}

impl<'doc> FromTlps<'doc> for Point {
    fn from_tlps(value: tlps::Value<'doc>, context: &DecodeContext) -> Result<Self, tlps::Error> {
        let fields = StructDecoder::new(value, "Point", context)?;
        fields.reject_unknown(&["x", "y"])?;
        Ok(Self {
            x: fields.required("x")?,
            y: fields.required("y")?,
        })
    }
}

impl ToTlps for Point {
    fn to_tlps(&self) -> Result<ParsedValue, tlps::Error> {
        Ok(StructEncoder::new("Point")
            .field("x", &self.x)?
            .field("y", &self.y)?
            .finish())
    }
}

#[test]
fn document_borrows_constant_values_and_retains_exact_number_text() {
    let doc = Document::parse("const text = \"café\"; const count = 1_024;").unwrap();
    assert_eq!(doc.value("text").and_then(|v| v.as_str()), Some("café"));
    let number = doc.value("count").and_then(|v| v.as_number()).unwrap();
    assert_eq!(number.lexeme(), "1_024");
    assert_eq!(number.as_i64().unwrap(), 1024);
}

#[test]
fn parser_preserves_order_and_canonicalizes_basic_values() {
    let doc =
        Document::parse("// comment\r\nconst b = { \"z\": 2, a: [true, null,], }; const a = 1")
            .unwrap();
    assert_eq!(doc.declarations().len(), 2);
    assert_eq!(
        doc.canonical().unwrap(),
        "const b = {z: 2, a: [true, null]};\nconst a = 1;\n"
    );
    let tokens = doc.tokens();
    let bytes = tokens
        .iter()
        .filter(|t| t.kind != tlps::LexemeKind::Eof)
        .map(|t| t.raw.as_str())
        .collect::<String>();
    assert_eq!(bytes, doc.source());
}

#[test]
fn lexical_and_syntax_errors_are_structured() {
    assert_eq!(tlps::lex("const café = 1").unwrap_err().code, "TLPS1004");
    assert_eq!(
        Document::parse("const x = [1 2]").unwrap_err().kind,
        ErrorKind::Syntax
    );
    assert_eq!(
        Document::parse_bytes(&[0xff]).unwrap_err().kind,
        ErrorKind::InvalidUtf8
    );
}

#[test]
fn standard_conversions_use_checked_values() {
    let doc = Document::parse("const n = 42; const xs = [1, 2, 3]; const absent = null;").unwrap();
    let n = i32::from_tlps(doc.value("n").unwrap(), &tlps::DecodeContext::root()).unwrap();
    let xs = Vec::<u8>::from_tlps(doc.value("xs").unwrap(), &tlps::DecodeContext::root()).unwrap();
    let none =
        Option::<String>::from_tlps(doc.value("absent").unwrap(), &tlps::DecodeContext::root())
            .unwrap();
    assert_eq!(n, 42);
    assert_eq!(xs, vec![1, 2, 3]);
    assert_eq!(none, None);
    assert_eq!(
        "hello".to_tlps().unwrap(),
        ParsedValue::String("hello".into())
    );
    assert_eq!(
        1.25_f64.to_tlps().unwrap(),
        ParsedValue::Number("1.25".into())
    );
    assert_eq!(
        f64::INFINITY.to_tlps().unwrap_err().category,
        "numeric-range"
    );
    assert_eq!(f32::NAN.to_tlps().unwrap_err().category, "numeric-range");
}

#[test]
fn exact_numbers_handle_decimal_integer_forms_and_boundaries() {
    assert_eq!(OwnedNumber::new("1e6").unwrap().canonical(), "1000000");
    assert_eq!(OwnedNumber::new("1e-7").unwrap().canonical(), "1e-7");
    assert_eq!(OwnedNumber::new("-0.000").unwrap().canonical(), "0");
    assert_eq!(OwnedNumber::new("1_000e-2").unwrap().canonical(), "10");
    assert_eq!(OwnedNumber::new("1200e-2").unwrap().as_i64().unwrap(), 12);
    assert_eq!(
        OwnedNumber::new("-9223372036854775808")
            .unwrap()
            .as_i64()
            .unwrap(),
        i64::MIN
    );
    assert!(OwnedNumber::new("1.5").unwrap().as_i64().is_err());
    assert!(OwnedNumber::new("18446744073709551616")
        .unwrap()
        .as_u64()
        .is_err());
    assert!(OwnedNumber::new("1e9999").unwrap().as_f64().is_err());
    assert!(OwnedNumber::new("1_000e-3")
        .unwrap()
        .equal(&OwnedNumber::new("1").unwrap()));
    assert!(!OwnedNumber::new("1.25")
        .unwrap()
        .equal(&OwnedNumber::new("1.5").unwrap()));
}

#[test]
fn options_bound_reader_and_output() {
    let limits = tlps::Limits {
        max_input_bytes: 8,
        ..tlps::Limits::default()
    };
    assert_eq!(
        Document::parse_reader(&b"const value = 1;"[..], limits)
            .unwrap_err()
            .kind,
        ErrorKind::Limit
    );
    let doc = Document::parse("const x = 1;").unwrap();
    assert_eq!(
        doc.canonical_with_limit(2).unwrap_err().kind,
        ErrorKind::Limit
    );
    let mut bytes = Vec::new();
    doc.write_canonical(&mut bytes, 32).unwrap();
    assert_eq!(String::from_utf8(bytes).unwrap(), "const x = 1;\n");
}

#[test]
fn canonical_output_limits_are_inclusive_for_string_and_writer_apis() {
    let doc = Document::parse("const x = 1;").unwrap();
    let expected = "const x = 1;\n";
    assert_eq!(doc.canonical_with_limit(expected.len()).unwrap(), expected);
    assert_eq!(
        doc.canonical_with_limit(expected.len() - 1)
            .unwrap_err()
            .kind,
        ErrorKind::Limit
    );

    let mut exact = Vec::new();
    doc.write_canonical(&mut exact, expected.len()).unwrap();
    assert_eq!(exact, expected.as_bytes());
    let mut short = Vec::new();
    assert_eq!(
        doc.write_canonical(&mut short, expected.len() - 1)
            .unwrap_err()
            .kind,
        ErrorKind::Limit
    );
    assert!(short.is_empty());
}

#[test]
fn key_byte_budget_is_cumulative_and_inclusive() {
    let schema = Document::parse("").unwrap();
    let value =
        std::collections::BTreeMap::from([("a".to_owned(), 1_i32), ("bc".to_owned(), 2_i32)]);
    let exact_limits = tlps::Limits {
        max_key_bytes: 3,
        ..tlps::Limits::default()
    };
    assert!(schema
        .with_value("value", None, &value, exact_limits.clone())
        .is_ok());

    let below_aggregate_limits = tlps::Limits {
        max_key_bytes: 2,
        ..tlps::Limits::default()
    };
    let error = schema
        .with_value("value", None, &value, below_aggregate_limits.clone())
        .unwrap_err();
    assert_eq!(error.kind, ErrorKind::Limit);

    assert!(Document::parse_with_limits("const value = {a: 1, bc: 2}", exact_limits).is_ok());
    let error = Document::parse_with_limits("const value = {a: 1, bc: 2}", below_aggregate_limits)
        .unwrap_err();
    assert_eq!(error.kind, ErrorKind::Limit);
}

#[test]
fn diagnostics_limit_bounds_related_locations_without_changing_primary_error() {
    let error = Document::parse_with_limits(
        "const value = 1; const value = 2;",
        tlps::Limits {
            max_diagnostics: 0,
            ..tlps::Limits::default()
        },
    )
    .unwrap_err();

    assert_eq!(error.kind, ErrorKind::Semantic);
    assert_eq!(error.code, "TLPS3001");
    assert_eq!(error.category, "duplicate-declaration");
    assert!(error.related.is_empty());

    let error = Document::parse("const value = 1; const value = 2;").unwrap_err();
    assert_eq!(error.related.len(), 1);
    assert_eq!(error.related[0].label, "first declaration");
}

#[test]
fn reference_work_limit_is_inclusive() {
    let source = "const first = 1; const second = 2; const values = [first, second];";
    let exact = tlps::Limits {
        max_reference_work: 2,
        ..tlps::Limits::default()
    };
    assert!(Document::parse_with_limits(source, exact).is_ok());

    let below = tlps::Limits {
        max_reference_work: 1,
        ..tlps::Limits::default()
    };
    let error = Document::parse_with_limits(source, below).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Limit);
    assert_eq!(error.code, "TLPS7008");
    assert_eq!(error.category, "resource-limit");
}

#[test]
fn schemas_expose_declaration_order_and_fields() {
    let doc = Document::parse("struct Box { value: string }").unwrap();
    let schema = doc.schema("Box").unwrap();
    assert_eq!(schema.name(), "Box");
    assert_eq!(schema.kind(), tlps::SchemaKind::Struct);
    assert_eq!(
        schema
            .fields()
            .unwrap()
            .map(|f| f.name.as_str())
            .collect::<Vec<_>>(),
        vec!["value"]
    );
}

#[test]
fn schema_views_expose_union_branches_and_field_presence_metadata() {
    let doc = Document::parse(
        "struct Item { id: int32; label: optional<string>; note: string = \"n/a\"; }; type Choice = Item | string;",
    )
    .unwrap();
    let schema = doc.schema("Item").unwrap();
    let fields = schema.fields().unwrap().collect::<Vec<_>>();
    assert!(fields[0].is_required());
    assert!(fields[1].is_optional());
    assert!(!fields[1].is_required());
    assert!(!fields[2].is_required());
    assert_eq!(
        schema.field("id").unwrap().ty,
        Some(TypeExpr::Name("int32".into()))
    );
    assert!(schema.span().end > schema.span().start);

    let union = doc.schema("Choice").unwrap();
    assert_eq!(
        union
            .union_branches()
            .unwrap()
            .map(format_type_for_test)
            .collect::<Vec<_>>(),
        vec!["Item", "string"]
    );
}

#[test]
fn enum_and_object_union_helpers_select_declared_variants_and_branches() {
    let doc = Document::parse(
        "type Strings = map<string>; type Numbers = map<number>; type Value = Strings | Numbers; const text: Value = {\"$type\": \"Strings\", name: \"edge\"}; const mode = \"fast\";",
    )
    .unwrap();
    let context = DecodeContext::root();
    let union = UnionDecoder::new(doc.value("text").unwrap(), &context).unwrap();
    assert_eq!(union.selected_type(), "Strings");
    union.require_branch("Strings").unwrap();
    assert_eq!(union.required::<String>("name").unwrap(), "edge");
    assert!(union.require_branch("Numbers").is_err());
    assert_eq!(
        EnumDecoder::string_variant(
            doc.value("mode").unwrap(),
            &DecodeContext::root(),
            &["fast", "slow"]
        )
        .unwrap(),
        "fast"
    );

    let numeric = Document::parse(
        "enum Numeric: int8 { low = -128; one = 1; }; enum Unsigned: uint8 { top = 255; }; const code: Numeric = 1; const top = 255; const fraction = 1.5;",
    )
    .unwrap();
    assert_eq!(
        EnumDecoder::signed_number_variant(
            numeric.value("code").unwrap(),
            &DecodeContext::root(),
            &[("low", -128), ("one", 1)],
        )
        .unwrap(),
        "one"
    );
    assert_eq!(
        EnumDecoder::unsigned_number_variant(
            numeric.value("top").unwrap(),
            &DecodeContext::root(),
            &[("top", 255)],
        )
        .unwrap(),
        "top"
    );
    assert_eq!(
        EnumDecoder::signed_number_variant(
            numeric.value("fraction").unwrap(),
            &DecodeContext::root().with_path("mode"),
            &[("one", 1)],
        )
        .unwrap_err()
        .path
        .as_deref(),
        Some("/mode")
    );
}

#[test]
fn struct_builder_obeys_strict_and_forced_field_policies() {
    let schemas = Document::parse("struct User { name: string = \"anonymous\"; };").unwrap();
    let extra = 1i32;
    let strict = StructEncoder::new("User")
        .field("unknown", &extra)
        .unwrap()
        .finish();
    assert!(schemas
        .with_value(
            "user",
            Some(TypeExpr::Name("User".into())),
            &strict,
            tlps::Limits::default(),
        )
        .is_err());

    let forced = StructEncoder::new("User")
        .forced()
        .field("unknown", &extra)
        .unwrap()
        .finish();
    assert!(schemas
        .with_value(
            "user",
            Some(TypeExpr::Name("User".into())),
            &forced,
            tlps::Limits::default(),
        )
        .is_ok());

    let type_limited = schemas.with_value(
        "user",
        Some(TypeExpr::Name("User".into())),
        &StructEncoder::new("User").finish(),
        tlps::Limits {
            max_type_nodes: 0,
            ..tlps::Limits::default()
        },
    );
    assert_eq!(type_limited.unwrap_err().kind, ErrorKind::Limit);
}

#[test]
fn guarded_recursive_schema_converts_finite_owned_values() {
    let doc = Document::parse(
        "struct Node { value: int32; next: optional<Node>; }; const root: Node = Node{value = 1, next = Node{value = 2, next = null}};",
    )
    .unwrap();
    let context = DecodeContext::root();
    let value = RecursiveNode::from_tlps(doc.value("root").unwrap(), &context).unwrap();
    assert_eq!(value.value, 1);
    assert_eq!(value.next.as_ref().unwrap().value, 2);
    assert!(value.next.as_ref().unwrap().next.is_none());
    assert!(context.nodes_used() >= 5);

    let schemas = Document::parse("struct Node { value: int32; next: optional<Node>; };").unwrap();
    let recursive_fields = schemas
        .schema("Node")
        .unwrap()
        .recursive_fields()
        .unwrap()
        .map(|field| field.name.as_str())
        .collect::<Vec<_>>();
    assert_eq!(recursive_fields, ["next"]);
    let built = schemas
        .with_value(
            "root",
            Some(TypeExpr::Name("Node".into())),
            &value,
            tlps::Limits::default(),
        )
        .unwrap();
    assert!(built.canonical().unwrap().contains("next = Node"));
}

fn format_type_for_test(ty: &TypeExpr) -> String {
    match ty {
        TypeExpr::Name(name) => name.clone(),
        _ => format!("{ty:?}"),
    }
}

#[test]
fn handwritten_struct_conversions_are_path_aware_and_schema_checked() {
    let source = "struct Point { x: int32; y: int32; }; const point: Point = Point{x = 7, y = 9};";
    let parsed = Document::parse(source).unwrap();
    assert_eq!(
        Point::from_tlps(parsed.value("point").unwrap(), &DecodeContext::root()).unwrap(),
        Point { x: 7, y: 9 }
    );

    let schemas = Document::parse("struct Point { x: int32; y: int32; };").unwrap();
    let built = schemas
        .with_value(
            "point",
            Some(TypeExpr::Name("Point".into())),
            &Point { x: 7, y: 9 },
            tlps::Limits::default(),
        )
        .unwrap();
    assert_eq!(
        built.canonical().unwrap(),
        "struct Point {\n    x: int32;\n    y: int32;\n};\nconst point: Point = Point{x = 7, y = 9};\n"
    );

    let wrong = "struct Point { x: int32; y: int32; }; const point = Point{x = 7};";
    let invalid = Document::parse(wrong).unwrap_err();
    assert_eq!(invalid.kind, ErrorKind::Semantic);
    let wrong_native = "not a point".to_owned();
    let rejected = schemas.with_value(
        "point",
        Some(TypeExpr::Name("Point".into())),
        &wrong_native,
        tlps::Limits::default(),
    );
    let rejected_error = rejected.unwrap_err();
    assert_eq!(rejected_error.kind, ErrorKind::Semantic);
    assert_eq!(rejected_error.path.as_deref(), Some("/values/point"));

    let bounded = schemas.with_value(
        "point",
        Some(TypeExpr::Name("Point".into())),
        &Point { x: 7, y: 9 },
        tlps::Limits {
            max_value_nodes: 2,
            ..tlps::Limits::default()
        },
    );
    let error = bounded.unwrap_err();
    assert_eq!(error.kind, ErrorKind::Limit);
    assert_eq!(error.path.as_deref(), Some("/values/point/y"));
}

#[test]
fn native_conversion_budgets_count_nested_values_and_preserve_paths() {
    let doc = Document::parse("const values = [1, 2]; const object = {a: 1, b: 2};").unwrap();
    let limits = tlps::Limits {
        max_value_nodes: 2,
        ..tlps::Limits::default()
    };
    let context = DecodeContext::with_limits(limits);
    let error = Vec::<i32>::from_tlps(doc.value("values").unwrap(), &context).unwrap_err();
    assert_eq!(error.kind, ErrorKind::Limit);
    assert_eq!(error.category, "conversion-nodes");
    assert_eq!(error.path.as_deref(), Some("/1"));
    assert_eq!(context.nodes_used(), 2);

    let map_context = DecodeContext::with_limits(tlps::Limits {
        max_map_entries: 1,
        ..tlps::Limits::default()
    });
    let map_error = std::collections::BTreeMap::<String, i32>::from_tlps(
        doc.value("object").unwrap(),
        &map_context,
    )
    .unwrap_err();
    assert_eq!(map_error.kind, ErrorKind::Limit);

    let depth_context = DecodeContext::with_limits(tlps::Limits {
        max_depth: 1,
        ..tlps::Limits::default()
    });
    let depth_error =
        Vec::<i32>::from_tlps(doc.value("values").unwrap(), &depth_context).unwrap_err();
    assert_eq!(depth_error.kind, ErrorKind::Limit);
    assert_eq!(depth_error.path.as_deref(), Some("/0"));
}

#[test]
fn writer_failures_and_nested_conversion_limits_return_errors() {
    struct FailingWriter;
    impl std::io::Write for FailingWriter {
        fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("writer stopped"))
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    let doc = Document::parse("const nested = [[1]];").unwrap();
    let write_error = doc.write_canonical(FailingWriter, 1024).unwrap_err();
    assert_eq!(write_error.kind, ErrorKind::Io);

    let context = DecodeContext::with_limits(tlps::Limits {
        max_value_nodes: 2,
        ..tlps::Limits::default()
    });
    let conversion_error =
        Vec::<Vec<i32>>::from_tlps(doc.value("nested").unwrap(), &context).unwrap_err();
    assert_eq!(conversion_error.kind, ErrorKind::Limit);
    assert_eq!(conversion_error.path.as_deref(), Some("/0/0"));
    assert_eq!(context.nodes_used(), 2);
}

#[test]
fn repeated_parse_drop_and_user_conversion_unwind_are_contained() {
    for _ in 0..256 {
        let doc = Document::parse("struct Node { value: int32; }; const root = Node{value = 1};")
            .unwrap();
        let number = i32::from_tlps(
            doc.value("root").unwrap().get("value").unwrap(),
            &DecodeContext::root(),
        )
        .unwrap();
        assert_eq!(number, 1);
    }

    struct PanickingConversion;
    impl<'doc> FromTlps<'doc> for PanickingConversion {
        fn from_tlps(_: tlps::Value<'doc>, _: &DecodeContext) -> Result<Self, tlps::Error> {
            panic!("user conversion panic")
        }
    }
    let doc = Document::parse("const value = 1;").unwrap();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        PanickingConversion::from_tlps(doc.value("value").unwrap(), &DecodeContext::root())
    }));
    assert!(result.is_err());
}

#[test]
fn conversion_failure_drops_temporary_collection_values() {
    static DROPS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

    #[derive(Debug)]
    struct CountedValue;
    impl Drop for CountedValue {
        fn drop(&mut self) {
            DROPS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
    }
    impl<'doc> FromTlps<'doc> for CountedValue {
        fn from_tlps(
            value: tlps::Value<'doc>,
            context: &DecodeContext,
        ) -> Result<Self, tlps::Error> {
            let number = i32::from_tlps(value, context)?;
            if number == 1 {
                Ok(Self)
            } else {
                let _ = i8::from_tlps(value, context)?;
                Ok(Self)
            }
        }
    }

    DROPS.store(0, std::sync::atomic::Ordering::SeqCst);
    let doc = Document::parse("const values = [1, 300];").unwrap();
    let error =
        Vec::<CountedValue>::from_tlps(doc.value("values").unwrap(), &DecodeContext::root())
            .unwrap_err();
    assert_eq!(error.category, "numeric-range");
    assert_eq!(DROPS.load(std::sync::atomic::Ordering::SeqCst), 1);
}

#[test]
fn native_default_collections_round_trip() {
    let original = vec![Vec::<String>::new(), vec!["hello".to_owned()]];
    let doc = Document::parse("")
        .unwrap()
        .with_default_value("config", &original, Limits::default())
        .unwrap();
    let source = doc.canonical().unwrap();
    assert!(source.contains("array<array<string>>"));
    let reparsed = Document::parse(&source).unwrap();
    let value = reparsed.default_value().unwrap();
    let decoded = <Vec<Vec<String>> as FromTlps>::from_tlps(value, &DecodeContext::root()).unwrap();
    assert_eq!(decoded, original);
    assert!(doc.with_default("config", Limits::default()).is_err());
    assert!(Document::parse("const x = 1;")
        .unwrap()
        .with_default("missing", Limits::default())
        .is_err());
    let empty = std::collections::BTreeMap::<String, ParsedValue>::new();
    let doc = Document::parse("")
        .unwrap()
        .with_default_value("config", &empty, Limits::default())
        .unwrap();
    assert!(doc.canonical().unwrap().contains("map<any>"));
    assert!(Document::parse(&doc.canonical().unwrap()).is_ok());
    let optional = vec![Some(Vec::<String>::new()), None];
    let doc = Document::parse("")
        .unwrap()
        .with_default_value("config", &optional, Limits::default())
        .unwrap();
    assert!(Document::parse(&doc.canonical().unwrap()).is_ok());
}
