# Changelog

Release notes for TLPS are listed in reverse chronological order.

## [0.3.3] (2026-12-31)

### Added
- Add native value encoding and explicit default selection across language implementations.
- Add Go `MarshalDefault`, Python `dumps` and `dumps_default`, and JavaScript `stringify` and `stringifyDefault`.
- Add C native value encoding, C++ document conversion, and Rust native/default document helpers.
- Add APIs to select a default when encoding existing documents.

### Changed
- Preserve contextual types for empty collections, including nested collections.
- Update Rust and C++ validation for explicitly typed empty collections.
- Update WebAssembly loading and Emscripten build handling.

### Fixed
- Preserve nil versus empty Go collections when marshaling and unmarshaling.
- Quote reserved Go object keys during encoding.

## [0.3.2] (2026-12-30)

### Fixed
- Verify native VS Code extensions match their target platform before distribution.
- Confirm Marketplace availability for Linux, macOS, and Windows extensions.

### Changed
- Standardize npm release archives as `tlps-npm-0.3.2.tgz`.

## [0.3.1] (2026-12-29)

### Fixed
- Fix VS Code Marketplace trusted publishing authentication.
- Verify release packages before publication.

### Changed
- Consolidate release assembly and verification.
- Check Marketplace OIDC compatibility in local and GitHub CI.
- Verify extensions for all five supported platforms.

## [0.3.0] (2026-12-29)

### Added
- Add typed schemas, enums, unions, defaults, and document APIs.
- Add native C, C++, and Rust implementations.
- Add Python and JavaScript/TypeScript bindings.
- Add WebAssembly support for browsers and Web Workers.
- Add CLI querying, formatting, and JSON/TLPS output.
- Add VS Code language tooling and document management commands.
- Add structured diagnostics, resource limits, and shared conformance fixtures.

### Changed
- Move the Go module to `github.com/davidson-nathan/tlps/go`.
- Decode the complete root by default and use explicit named/default decoding.
- Replace the legacy return selector with `default`.
- Expand release packaging and artifact validation.

### Fixed
- Align diagnostic spans, numeric validation, and union handling across implementations.

## [0.2.2] (2026-07-09)

### Added
- Accept trailing commas in collections.
- Accumulate decoding errors to report multiple problems.

## [0.2.1] (2026-06-05)

### Added
- Support struct definitions and schema validation.

## [0.2.0] (2026-06-05)

### Changed
- Rename tlpconfig to tlps and adopt the .tlps schema format.
- Rename object terminology to map in the Go API.

### Fixed
- Resolve lint findings and remove unused code.

## [0.1.1] (2026-05-24)

### Added
- Support hyphenated identifiers and quoted object keys.

## [0.1.0] (2026-05-24)

### Added
- Provide declarative .tlpc configuration parsing and Go struct mapping.
- Add marshaling and unmarshaling APIs with strict number handling and error context.
