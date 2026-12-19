#![forbid(unsafe_code)]

use std::{fs, path::Path};
use tlps::{Document, LexemeKind, ParsedValue};

pub fn exercise_lexer(input: &[u8]) {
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

pub fn exercise_parser(input: &[u8]) {
    if let Ok(doc) = Document::parse_bytes(input) {
        let canonical = doc.canonical().expect("canonical output is bounded");
        let reparsed = Document::parse(&canonical).expect("canonical output reparses");
        assert_eq!(canonical, reparsed.canonical().expect("idempotent output"));
    }
}

pub fn exercise_marshal(input: &[u8]) {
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
        .expect("shared corpus exists")
        .map(|e| e.expect("corpus entry").path())
        .collect::<Vec<_>>();
    paths.sort();
    assert!(!paths.is_empty(), "{group} corpus is empty");
    paths
}

#[test]
fn lexer_corpus() {
    for p in corpus("lexer") {
        exercise_lexer(&fs::read(p).expect("read lexer seed"));
    }
}
#[test]
fn parser_corpus() {
    for p in corpus("parser") {
        exercise_parser(&fs::read(p).expect("read parser seed"));
    }
}
#[test]
fn marshal_corpus() {
    for p in corpus("marshal") {
        exercise_marshal(&fs::read(p).expect("read number seed"));
    }
}
