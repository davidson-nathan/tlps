use std::{fs, path::Path};
use tlps::{Document, Error, Lexeme, LexemeKind, Limits, ParsedValue};

type ParseOutcome = Result<(usize, String, Vec<Lexeme>), Error>;

fn parse_outcome(bytes: &[u8]) -> ParseOutcome {
    let limits = Limits {
        max_input_bytes: 1 << 20,
        max_tokens: 100_000,
        max_depth: 128,
        max_type_depth: 128,
        max_value_nodes: 100_000,
        max_type_nodes: 100_000,
        max_reference_work: 100_000,
        max_output_bytes: 1 << 20,
        ..Limits::default()
    };
    Document::parse_bytes_with_options(bytes, tlps::ParseOptions { limits }).map(|doc| {
        (
            doc.declarations().len(),
            doc.canonical()
                .expect("output stays within the configured limit"),
            doc.tokens().to_vec(),
        )
    })
}

fn files(path: &Path) -> Vec<std::path::PathBuf> {
    let mut out = fs::read_dir(path)
        .expect("seed corpus directory exists")
        .map(|e| e.expect("directory entry").path())
        .collect::<Vec<_>>();
    out.sort();
    out
}

fn check_lexer(input: &[u8]) {
    if let Ok(source) = std::str::from_utf8(input) {
        if let Ok(tokens) = tlps::lex(source) {
            let rebuilt = tokens
                .iter()
                .filter(|t| t.kind != LexemeKind::Eof)
                .map(|t| t.raw.as_str())
                .collect::<String>();
            assert_eq!(rebuilt, source);
        }
    }
}

fn check_parser(input: &[u8]) {
    if let Ok(doc) = Document::parse_bytes(input) {
        let canonical = doc.canonical().expect("canonical output is bounded");
        let reparsed = Document::parse(&canonical).expect("canonical output reparses");
        assert_eq!(canonical, reparsed.canonical().expect("idempotent output"));
    }
}

fn check_marshal(input: &[u8]) {
    let Ok(number) = std::str::from_utf8(input) else {
        return;
    };
    let source = format!("const number = {number};");
    if let Ok(doc) = Document::parse(&source) {
        let value = doc.value("number").expect("declared value");
        if let Some(n) = value.as_number() {
            let _ = (n.as_i64(), n.as_u64(), n.as_f64());
        }
        let encoded = doc.canonical().expect("bounded canonical output");
        let reparsed = Document::parse(&encoded).expect("canonical number document reparses");
        assert!(matches!(
            reparsed.value("number").map(|v| v.parsed()),
            Some(ParsedValue::Number(_))
        ));
    }
}

fn corpus(group: &str) -> Vec<std::path::PathBuf> {
    let dir = Path::new("../tests/fixtures/fuzz").join(group);
    let mut paths = fs::read_dir(dir)
        .expect("seed corpus exists")
        .map(|e| e.expect("seed corpus entry").path())
        .collect::<Vec<_>>();
    paths.sort();
    assert!(!paths.is_empty(), "{group} seed corpus is empty");
    paths
}

#[test]
fn shared_seed_corpus_has_stable_outcomes() {
    let root = Path::new("../tests/fixtures/fuzz");
    for group in ["lexer", "parser", "marshal"] {
        let inputs = files(&root.join(group));
        assert!(!inputs.is_empty(), "empty {group} seed corpus");
        for path in inputs {
            let bytes = fs::read(&path).expect("read seed");
            if group == "marshal" {
                let text = std::str::from_utf8(&bytes).expect("number seed is UTF-8");
                let wrapped = format!("const value = {text};");
                let first = Document::parse(&wrapped);
                let second = Document::parse(&wrapped);
                match (first, second) {
                    (Ok(left), Ok(right)) => {
                        assert_eq!(left.canonical(), right.canonical(), "{}", path.display());
                        let canonical = left.canonical().unwrap();
                        let reparsed = Document::parse(&canonical).unwrap();
                        assert_eq!(
                            reparsed.canonical().unwrap(),
                            canonical,
                            "{}",
                            path.display()
                        );
                    }
                    (Err(left), Err(right)) => assert_eq!(left, right, "{}", path.display()),
                    _ => panic!(
                        "nondeterministic marshal classification for {}",
                        path.display()
                    ),
                }
            } else if group == "lexer" {
                let text = std::str::from_utf8(&bytes).expect("lexer seed is UTF-8");
                assert_eq!(tlps::lex(text), tlps::lex(text), "{}", path.display());
            } else {
                assert_eq!(
                    parse_outcome(&bytes),
                    parse_outcome(&bytes),
                    "nondeterministic parser outcome for {}",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn lexer_stream_reconstructs_each_seed_byte_for_byte() {
    let root = Path::new("../tests/fixtures/fuzz");
    for group in ["lexer", "parser"] {
        for path in files(&root.join(group)) {
            let source = fs::read_to_string(&path).expect("UTF-8 source seed");
            if let Ok(tokens) = tlps::lex(&source) {
                let joined = tokens
                    .iter()
                    .filter(|t| t.kind != tlps::LexemeKind::Eof)
                    .map(|t| t.raw.as_str())
                    .collect::<String>();
                assert_eq!(joined, source, "lossy lexer for {}", path.display());
            }
        }
    }
}

#[test]
fn lexer_seed_corpus() {
    for path in corpus("lexer") {
        check_lexer(&fs::read(path).expect("read lexer seed"));
    }
}

#[test]
fn parser_seed_corpus() {
    for path in corpus("parser") {
        check_parser(&fs::read(path).expect("read parser seed"));
    }
}

#[test]
fn marshal_seed_corpus() {
    for path in corpus("marshal") {
        check_marshal(&fs::read(path).expect("read number seed"));
    }
}
