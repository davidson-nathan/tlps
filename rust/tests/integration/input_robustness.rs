use tlps::Document;

#[test]
fn arbitrary_bytes_do_not_panic() {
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

#[path = "seed_corpus.rs"]
mod seed_corpus;
