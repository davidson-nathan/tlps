#![no_main]

mod common;

use libfuzzer_sys::fuzz_target;
use tlps::{LexemeKind, Lexer};

fn check(input: &[u8]) {
    if input.len() > common::limits().max_input_bytes {
        return;
    }
    let Ok(source) = std::str::from_utf8(input) else {
        return;
    };
    let first = Lexer::new(source, common::limits()).collect();
    let second = Lexer::new(source, common::limits()).collect();
    assert_eq!(first, second, "lexer classification changed");
    if let Ok(tokens) = first {
        let rebuilt = tokens
            .iter()
            .filter(|token| token.kind != LexemeKind::Eof)
            .map(|token| token.raw.as_str())
            .collect::<String>();
        assert_eq!(rebuilt, source, "lexer lost source bytes");
    }
}

fuzz_target!(|input: &[u8]| {
    check(input);
    check(input);
});
