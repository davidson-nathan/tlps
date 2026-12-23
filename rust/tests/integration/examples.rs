#[path = "../../examples/basic.rs"]
#[allow(dead_code)]
mod basic;
#[path = "../../examples/exact_numbers.rs"]
#[allow(dead_code)]
mod exact_numbers;

#[test]
fn examples_match_checked_stdout_exactly() {
    assert_eq!(
        format!("{}\n", basic::output().unwrap()),
        include_str!("../../../tests/fixtures/examples/rust/basic.stdout")
    );
    assert_eq!(
        format!("{}\n", exact_numbers::output().unwrap()),
        include_str!("../../../tests/fixtures/examples/rust/exact_numbers.stdout")
    );
}
