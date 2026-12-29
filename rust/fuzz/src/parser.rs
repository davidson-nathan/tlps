#![no_main]

mod common;

use libfuzzer_sys::fuzz_target;

fn check(input: &[u8]) {
    let first = common::parse(input);
    let fingerprint = |result: &Result<tlps::Document, Box<tlps::Error>>| match result {
        Ok(document) => Ok((
            document.declarations().len(),
            document.canonical_with_limit(common::limits().max_output_bytes),
            document.tokens().to_vec(),
        )),
        Err(error) => Err(error.clone()),
    };
    let first_fingerprint = fingerprint(&first);
    let second_fingerprint = fingerprint(&common::parse(input));
    assert_eq!(
        first_fingerprint, second_fingerprint,
        "parser outcome changed"
    );
    if let Ok(document) = first {
        let canonical = document
            .canonical_with_limit(common::limits().max_output_bytes)
            .expect("canonical output is bounded");
        let reparsed = common::parse(canonical.as_bytes()).expect("canonical output reparses");
        assert_eq!(
            reparsed.canonical_with_limit(common::limits().max_output_bytes),
            Ok(canonical),
            "canonical output is not idempotent"
        );
        if let Some(value) = document.value("value") {
            let context = tlps::DecodeContext::with_limits(common::limits());
            let conversion = <i64 as tlps::FromTlps>::from_tlps(value, &context);
            let repeat_context = tlps::DecodeContext::with_limits(common::limits());
            assert_eq!(
                conversion,
                <i64 as tlps::FromTlps>::from_tlps(value, &repeat_context),
                "bounded conversion outcome changed"
            );
        }
    }
}

fuzz_target!(|input: &[u8]| {
    check(input);
    check(input);
});
