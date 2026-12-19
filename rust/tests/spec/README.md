# Rust specification fixture runner

`runner.rs` reads the shared fixture and companion files directly. It rejects
unsupported files and malformed or missing companions. It checks valid and
canonical semantic records, exact canonical bytes and idempotence, invalid
diagnostic categories/codes/spans/paths/related locations, and every
case-specific resource-limit fixture.

The semantic comparison currently covers declaration identity/order, document
constants/default selector, schema kind and fields/branches, field types and
defaults, enum-member identity, and value categories, scalar values, number
lexemes/canonical forms, collection keys/lengths, struct defaults, and
discriminator metadata represented in the fixture records.

The private syntax tests verify byte-exact trivia/token coverage, declaration,
field, enum-member, type/value, collection-entry nodes, omitted-separator and
missing-delimiter recovery, unexpected-token retention, unresolved references,
cooked strings, and struct presence/default syntax without semantic
resolution in the syntax-only test entry point. The AST builder consumes the
CST token leaves. No CST or AST type is re-exported by the crate. The syntax
tree still lacks complete grammar-specific error nodes and recovery for every
production, and the AST builder does not yet consume production nodes directly.

Last reviewed: 2026-12-12
