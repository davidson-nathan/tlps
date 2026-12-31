import ctypes as C
from pathlib import Path

U8 = C.c_uint8
U32 = C.c_uint32
U64 = C.c_uint64
SZ = C.c_size_t
I32 = C.c_int32
P = C.c_void_p


class Version(C.Structure):
    _fields_ = [("major", U32), ("minor", U32)]


class Capabilities(C.Structure):
    _fields_ = [("struct_size", U32), ("reserved", U32), ("bits", U64)]


class AbiInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("reserved", U32), ("abi_version", Version),
                ("language_contract", Version), ("public_baseline", Version),
                ("canonical_format", Version), ("capabilities", Capabilities)]


class ByteView(C.Structure):
    _fields_ = [("data", C.POINTER(U8)), ("length", SZ)]


class TextView(C.Structure):
    _fields_ = [("data", C.c_void_p), ("length", SZ)]


class Position(C.Structure):
    _fields_ = [("byte_offset", U64), ("line", U32), ("column", U32)]


class Span(C.Structure):
    _fields_ = [("start", Position), ("end", Position)]


class DiagnosticInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("code", I32), ("severity", I32),
                ("phase", I32), ("related_count", U32), ("primary_span", Span),
                ("message", TextView), ("path", TextView), ("origin", TextView)]


class RelatedSpan(C.Structure):
    _fields_ = [("struct_size", U32), ("span", Span), ("label", TextView)]


class ValueInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("category", I32), ("flags", U32),
                ("span", Span), ("declared_type", P), ("resolved_type", P),
                ("dynamic_type", P), ("number_lexeme", TextView),
                ("enum_name", TextView), ("enum_member", TextView),
                ("struct_name", TextView), ("union_branch", TextView),
                ("union_path_count", SZ), ("union_discriminator", TextView),
                ("union_discriminator_key", TextView), ("union_discriminator_span", Span),
                ("reference", TextView), ("origin", TextView)]


class TypeInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("kind", I32), ("flags", U32),
                ("name", TextView), ("identity", TextView), ("canonical", TextView),
                ("underlying", P), ("argument_count", SZ), ("branch_count", SZ),
                ("requires_discriminator", U8), ("discriminator_key", TextView)]


class DeclarationInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("kind", I32), ("index", SZ),
                ("name", TextView), ("span", Span), ("declared_type", P),
                ("resolved_type", P), ("value", P), ("reference", TextView),
                ("dependency_count", SZ)]


class FieldInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("flags", U32), ("name", TextView),
                ("type", P), ("required", U8), ("optional", U8),
                ("has_default", U8), ("default_value", P)]


class EnumMemberInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("index", SZ), ("name", TextView), ("value", P)]


class UnionInfo(C.Structure):
    _fields_ = [("struct_size", U32), ("flags", U32), ("branch_count", SZ),
                ("discriminator_key", TextView)]


class OwnedBuffer(C.Structure):
    _fields_ = [("data", C.POINTER(U8)), ("length", SZ)]


class Limits(C.Structure):
    _fields_ = [("struct_size", U32), ("reserved", U32)] + [
        (name, U64)
        for name in (
            'max_input_bytes', 'max_output_bytes', 'max_tokens',
            'max_depth', 'max_type_depth', 'max_type_nodes',
            'max_declarations', 'max_identifier_bytes', 'max_struct_fields',
            'max_map_entries', 'max_array_entries', 'max_string_bytes',
            'max_key_bytes', 'max_value_nodes', 'max_enum_members',
            'max_union_branches', 'max_total_struct_fields', 'max_total_enum_members',
            'max_total_union_branches', 'max_total_array_entries', 'max_total_map_entries',
            'max_const_reference_work', 'max_reference_work', 'max_validation_work',
            'max_union_work', 'max_diagnostics', 'max_diagnostic_records',
            'max_related_spans', 'max_conversion_nodes', 'max_number_digits',
        )
    ] + [("max_number_exponent", C.c_int64)]


class ParseOptions(C.Structure):
    _fields_ = [("struct_size", U32), ("reserved", U32), ("limits", C.POINTER(Limits))]


def _library():
    root = Path(__file__).resolve().parents[3]
    candidates = [root / "build/c-shared/libtlps_c.so",
                  root / "build/c-shared/libtlps_c.dylib",
                  root / "build/c-shared/tlps_c.dll"]
    for item in candidates:
        if item.exists():
            return C.CDLL(str(item))
    raise ImportError("libtlps_c was not found; build it with make build-c-shared")


lib = _library()


def bind(name, args, result=I32):
    fn = getattr(lib, "Tlps_" + name)
    fn.argtypes, fn.restype = args, result
    return fn


abi_get = bind("Abi_GetInfo", [C.POINTER(AbiInfo)])
abi_negotiate = bind("Abi_Negotiate", [C.POINTER(Version), U64, C.POINTER(AbiInfo)])
status_success = bind("Status_IsSuccess", [I32], U8)
status_info = bind("Status_GetInfo", [I32, P])
allocator_default = bind("Allocator_Default", [], P)
limits_init = bind("Limits_Init", [C.POINTER(Limits)])
parse_options_init = bind("ParseOptions_Init", [C.POINTER(ParseOptions)])
context_create = bind("Context_Create", [P, C.POINTER(P)])
context_release = bind("Context_Release", [P])
parse_memory = bind("Document_ParseMemory", [P, ByteView, C.POINTER(ParseOptions), C.POINTER(P), C.POINTER(P)])
parse_callback = bind("Document_ParseCallback", [P, P, P, C.POINTER(ParseOptions), C.POINTER(P), C.POINTER(P)])
document_release = bind("Document_Release", [P])
diagnostic_release = bind("DiagnosticList_Release", [P])
diagnostic_count = bind("DiagnosticList_Count", [P, C.POINTER(SZ)])
diagnostic_at = bind("DiagnosticList_At", [P, SZ, C.POINTER(P)])
diagnostic_info = bind("Diagnostic_GetInfo", [P, C.POINTER(DiagnosticInfo)])
diagnostic_related = bind("Diagnostic_GetRelated", [P, SZ, C.POINTER(RelatedSpan)])
document_root = bind("Document_Root", [P, C.POINTER(P)])
document_schema = bind("Document_Schema", [P, C.POINTER(P)])
document_default_name = bind("Document_DefaultName", [P, C.POINTER(TextView), C.POINTER(U8)])
document_value = bind("Document_Value", [P, TextView, C.POINTER(P)])
document_name_count = bind("Document_NameCount", [P, C.POINTER(SZ)])
document_name_at = bind("Document_NameAt", [P, SZ, C.POINTER(TextView)])
value_info = bind("Value_GetInfo", [P, P])
value_bool = bind("Value_GetBool", [P, C.POINTER(U8)])
value_string = bind("Value_GetString", [P, C.POINTER(TextView)])
value_length = bind("Value_Length", [P, C.POINTER(SZ)])
value_at = bind("Value_At", [P, SZ, C.POINTER(P)])
value_key_at = bind("Value_KeyAt", [P, SZ, C.POINTER(TextView)])
value_field = bind("Value_Field", [P, TextView, C.POINTER(P)])
value_absent_count = bind("Value_AbsentFieldCount", [P, C.POINTER(SZ)])
value_absent_at = bind("Value_AbsentFieldAt", [P, SZ, C.POINTER(TextView)])
value_union_path = bind("Value_UnionPathAt", [P, SZ, C.POINTER(TextView)])
type_count = bind("Schema_TypeCount", [P, C.POINTER(SZ)])
type_at = bind("Schema_TypeAt", [P, SZ, C.POINTER(P)])
type_info = bind("Type_GetInfo", [P, C.POINTER(TypeInfo)])
type_argument = bind("Type_ArgumentAt", [P, SZ, C.POINTER(P)])
type_branch = bind("Type_BranchAt", [P, SZ, C.POINTER(P)])
type_field_count = bind("Type_FieldCount", [P, C.POINTER(SZ)])
type_field_at = bind("Type_FieldAt", [P, SZ, C.POINTER(P)])
field_info = bind("Field_GetInfo", [P, C.POINTER(FieldInfo)])
type_enum_count = bind("Type_EnumMemberCount", [P, C.POINTER(SZ)])
type_enum_at = bind("Type_EnumMemberAt", [P, SZ, C.POINTER(P)])
enum_info = bind("EnumMember_GetInfo", [P, C.POINTER(EnumMemberInfo)])
type_union_info = bind("Type_GetUnionInfo", [P, P])
declaration_count = bind("Document_DeclarationCount", [P, C.POINTER(SZ)])
declaration_at = bind("Document_DeclarationAt", [P, SZ, C.POINTER(P)])
declaration_info = bind("Declaration_GetInfo", [P, C.POINTER(DeclarationInfo)])
declaration_dependency = bind("Declaration_DependencyAt", [P, SZ, C.POINTER(TextView)])
value_number = bind("Value_GetNumber", [P, C.POINTER(TextView)])
value_key_at = bind("Value_KeyAt", [P, SZ, C.POINTER(TextView)])
document_encode = bind("Document_EncodeOwned", [P, P, C.POINTER(P)])
document_encode_default = bind("Document_EncodeWithDefault", [P, TextView, P, P, SZ, C.POINTER(SZ)])
value_encode = bind("Value_EncodeOwned", [P, P, C.POINTER(P)])
encoded_data = bind("EncodedBuffer_Data", [P, C.POINTER(ByteView)])
encoded_release = bind("EncodedBuffer_Release", [P])


InputRead = C.CFUNCTYPE(I32, P, C.POINTER(U8), SZ, C.POINTER(SZ), C.POINTER(U8))


def check(status, operation):
    if status != 0:
        from .errors import TLPSError
        raise TLPSError(f"{operation} failed with TLPS status {status}", status)


def text(view):
    if not view.length:
        return ""
    return C.string_at(view.data, view.length).decode("utf-8")


info = AbiInfo()
info.struct_size = C.sizeof(AbiInfo)
check(abi_get(C.byref(info)), "ABI info")
required = Version(1, 0)
negotiated = AbiInfo()
negotiated.struct_size = C.sizeof(AbiInfo)
check(abi_negotiate(C.byref(required), 0x1FF, C.byref(negotiated)), "ABI negotiation")
