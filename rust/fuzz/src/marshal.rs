#![no_main]

mod common;

use libfuzzer_sys::fuzz_target;
use tlps::{DecodeContext, Document, FromTlps, ParsedValue};

fn check(input: &[u8]) {
    if input.len() > common::limits().max_input_bytes {
        return;
    }
    let Ok(number) = std::str::from_utf8(input) else {
        return;
    };
    let source = format!("const value = {number};");
    let first = Document::parse_with_options(
        &source,
        tlps::ParseOptions {
            limits: common::limits(),
        },
    );
    let second = Document::parse_with_options(
        &source,
        tlps::ParseOptions {
            limits: common::limits(),
        },
    );
    let fingerprint = |result: &Result<Document, tlps::Error>| match result {
        Ok(document) => Ok(document.canonical_with_limit(common::limits().max_output_bytes)),
        Err(error) => Err(Box::new(error.clone())),
    };
    assert_eq!(
        fingerprint(&first),
        fingerprint(&second),
        "number parse classification changed"
    );
    if let Ok(document) = first {
        let value = document.value("value").expect("declared value");
        let Some(number) = value.as_number() else {
            return;
        };
        let conversions = (number.as_i64(), number.as_u64(), number.as_f64());
        let repeat = value.as_number().expect("number declaration");
        assert_eq!(
            conversions,
            (repeat.as_i64(), repeat.as_u64(), repeat.as_f64()),
            "number conversion changed"
        );
        let canonical = document
            .canonical_with_limit(common::limits().max_output_bytes)
            .expect("canonical number output is bounded");
        let reparsed = common::parse(canonical.as_bytes()).expect("canonical number reparses");
        assert!(matches!(
            reparsed.value("value").map(|value| value.parsed()),
            Some(ParsedValue::Number(_))
        ));
        assert_eq!(
            reparsed.canonical_with_limit(common::limits().max_output_bytes),
            Ok(canonical),
            "canonical number output is not idempotent"
        );
        let context = DecodeContext::with_limits(common::limits());
        let converted = <i64 as FromTlps>::from_tlps(value, &context);
        let repeat_context = DecodeContext::with_limits(common::limits());
        assert_eq!(
            converted,
            <i64 as FromTlps>::from_tlps(value, &repeat_context),
            "bounded number conversion changed"
        );
    }
}

fuzz_target!(|input: &[u8]| {
    check(input);
    check(input);
});
