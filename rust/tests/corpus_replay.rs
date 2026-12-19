use std::{fs, path::Path};
use tlps::{Document, Error, Lexeme, Limits};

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
            doc.canonical().expect("output stays within replay budget"),
            doc.tokens().to_vec(),
        )
    })
}

fn files(path: &Path) -> Vec<std::path::PathBuf> {
    let mut out = fs::read_dir(path)
        .expect("corpus directory exists")
        .map(|e| e.expect("directory entry").path())
        .collect::<Vec<_>>();
    out.sort();
    out
}

#[test]
fn shared_fuzz_corpus_replays_deterministically() {
    let root = Path::new("../tests/fixtures/fuzz");
    for group in ["lexer", "parser", "marshal"] {
        let inputs = files(&root.join(group));
        assert!(!inputs.is_empty(), "empty {group} corpus");
        for path in inputs {
            let bytes = fs::read(&path).expect("read corpus seed");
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
                let text = std::str::from_utf8(&bytes).expect("lexer corpus is UTF-8");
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
fn arbitrary_bytes_do_not_panic_or_exceed_bounded_input() {
    let mut state = 0x9e37_79b9_u32;
    for length in 0..192usize {
        let mut bytes = vec![0; length];
        for byte in &mut bytes {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            *byte = state as u8;
        }
        let result = std::panic::catch_unwind(|| Document::parse_bytes(&bytes));
        assert!(
            result.is_ok(),
            "parser panicked for deterministic byte input of length {length}"
        );
    }
}
