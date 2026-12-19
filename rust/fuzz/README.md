# Rust corpus and fuzz entry points

`harness.rs` provides deterministic standard-library-only byte entry points
for lexer, parser, and number/marshal exercises. It is registered as an
ordinary Cargo integration target so every committed root corpus input replays
without an external fuzz dependency. Corpus replay compares full structured
parser errors or token/canonical results across repeated runs. Expected parse
errors are accepted; a panic, nondeterministic output, loss of source bytes,
or canonical output that cannot be parsed again fails the target.

An exploratory coverage-guided fuzz engine is not bundled. No fuzz crate or
tool is installed by this project.

Last reviewed: 2026-12-12
