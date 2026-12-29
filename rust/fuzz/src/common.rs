use tlps::Limits;

pub fn limits() -> Limits {
    Limits {
        max_input_bytes: 1 << 16,
        max_output_bytes: 1 << 16,
        max_tokens: 8_192,
        max_depth: 64,
        max_type_depth: 64,
        max_declarations: 2_048,
        max_struct_fields: 2_048,
        max_enum_members: 2_048,
        max_type_nodes: 8_192,
        max_value_nodes: 8_192,
        max_union_branches: 2_048,
        max_identifier_bytes: 256,
        max_key_bytes: 1 << 16,
        max_reference_work: 8_192,
        max_array_entries: 2_048,
        max_map_entries: 2_048,
        max_string_bytes: 1 << 14,
        max_number_digits: 4_096,
        max_number_exponent: 4_096,
        max_diagnostics: 32,
    }
}

#[allow(dead_code)]
pub fn parse(bytes: &[u8]) -> Result<tlps::Document, Box<tlps::Error>> {
    tlps::Document::parse_bytes_with_options(bytes, tlps::ParseOptions { limits: limits() })
        .map_err(Box::new)
}
