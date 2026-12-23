import json
import pathlib
import unittest

from tlps import _abi as a
from tlps import Context, Number
from tlps.value import Value


ROOT = pathlib.Path(__file__).resolve().parents[3]
SPEC = ROOT / "tests" / "fixtures" / "spec"
GROUPS = ("valid", "invalid", "canonical", "limits")
SUFFIXES = (".expected.values", ".expected.error", ".expected.output", ".limits")

CATEGORY_CODES = {
    "ambiguous-type": "TLPS_DIAGNOSTIC_UNION_AMBIGUOUS",
    "bom": "TLPS_DIAGNOSTIC_BOM",
    "default-not-final": "TLPS_DIAGNOSTIC_DEFAULT_TARGET",
    "default-target": "TLPS_DIAGNOSTIC_DEFAULT_TARGET",
    "discriminator-mismatch": "TLPS_DIAGNOSTIC_DISCRIMINATOR",
    "duplicate-declaration": "TLPS_DIAGNOSTIC_DUPLICATE_DECLARATION",
    "duplicate-field": "TLPS_DIAGNOSTIC_DUPLICATE_FIELD",
    "duplicate-key": "TLPS_DIAGNOSTIC_DUPLICATE_KEY",
    "duplicate-union-branch": "TLPS_DIAGNOSTIC_DUPLICATE_UNION_BRANCH",
    "empty-inference": "TLPS_DIAGNOSTIC_EMPTY_INFERENCE",
    "enum-value-mismatch": "TLPS_DIAGNOSTIC_ENUM",
    "forward-reference": "TLPS_DIAGNOSTIC_UNKNOWN_REFERENCE",
    "invalid-discriminator": "TLPS_DIAGNOSTIC_DISCRIMINATOR",
    "invalid-number": "TLPS_DIAGNOSTIC_INVALID_NUMBER",
    "invalid-numeric-escape": "TLPS_DIAGNOSTIC_INVALID_NUMERIC_ESCAPE",
    "invalid-optional": "TLPS_DIAGNOSTIC_INVALID_OPTIONAL",
    "invalid-optional-default": "TLPS_DIAGNOSTIC_INVALID_OPTIONAL",
    "missing-required-field": "TLPS_DIAGNOSTIC_MISSING_REQUIRED_FIELD",
    "non-scalar-escape": "TLPS_DIAGNOSTIC_NON_SCALAR_ESCAPE",
    "numeric-range": "TLPS_DIAGNOSTIC_NUMERIC_RANGE",
    "reserved-name": "TLPS_DIAGNOSTIC_RESERVED_NAME",
    "resource-limit": "TLPS_DIAGNOSTIC_LIMIT",
    "struct-const-conflict": "TLPS_DIAGNOSTIC_STRUCT_CONST_CONFLICT",
    "type-arity": "TLPS_DIAGNOSTIC_TYPE_ARITY",
    "type-mismatch": "TLPS_DIAGNOSTIC_TYPE_MISMATCH",
    "unknown-discriminator": "TLPS_DIAGNOSTIC_DISCRIMINATOR",
    "unknown-field": "TLPS_DIAGNOSTIC_INVALID_OBJECT_KEY",
    "unknown-struct": "TLPS_DIAGNOSTIC_UNKNOWN_STRUCT",
    "unknown-type": "TLPS_DIAGNOSTIC_UNKNOWN_TYPE",
    "unescaped-control": "TLPS_DIAGNOSTIC_UNESCAPED_CONTROL",
    "unterminated-comment": "TLPS_DIAGNOSTIC_UNTERMINATED_COMMENT",
    "unterminated-string": "TLPS_DIAGNOSTIC_UNTERMINATED_STRING",
    "unknown-escape": "TLPS_DIAGNOSTIC_UNKNOWN_ESCAPE",
    "duplicate-struct": "TLPS_DIAGNOSTIC_DUPLICATE_DECLARATION",
    "enum-separator": "TLPS_DIAGNOSTIC_SYNTAX",
    "invalid-declaration": "TLPS_DIAGNOSTIC_SYNTAX",
    "missing-comma": "TLPS_DIAGNOSTIC_SYNTAX",
    "reserved-object-key": "TLPS_DIAGNOSTIC_SYNTAX",
    "non-ascii-identifier": "TLPS_DIAGNOSTIC_SYNTAX",
    "unguarded-recursion": "TLPS_DIAGNOSTIC_RECURSION",
    "invalid-value": "TLPS_DIAGNOSTIC_INVALID_VALUE",
}

CATEGORY_CODE_VALUES = {
    "TLPS_DIAGNOSTIC_UNION_AMBIGUOUS": 6008,
    "TLPS_DIAGNOSTIC_BOM": 1002,
    "TLPS_DIAGNOSTIC_DEFAULT_TARGET": 4004,
    "TLPS_DIAGNOSTIC_DISCRIMINATOR": 6009,
    "TLPS_DIAGNOSTIC_DUPLICATE_DECLARATION": 3001,
    "TLPS_DIAGNOSTIC_DUPLICATE_FIELD": 3002,
    "TLPS_DIAGNOSTIC_DUPLICATE_KEY": 3003,
    "TLPS_DIAGNOSTIC_DUPLICATE_UNION_BRANCH": 3005,
    "TLPS_DIAGNOSTIC_EMPTY_INFERENCE": 5002,
    "TLPS_DIAGNOSTIC_ENUM": 6006,
    "TLPS_DIAGNOSTIC_UNKNOWN_REFERENCE": 4003,
    "TLPS_DIAGNOSTIC_INVALID_NUMBER": 1014,
    "TLPS_DIAGNOSTIC_INVALID_NUMERIC_ESCAPE": 1011,
    "TLPS_DIAGNOSTIC_INVALID_OPTIONAL": 6010,
    "TLPS_DIAGNOSTIC_MISSING_REQUIRED_FIELD": 6004,
    "TLPS_DIAGNOSTIC_NON_SCALAR_ESCAPE": 1012,
    "TLPS_DIAGNOSTIC_NUMERIC_RANGE": 6002,
    "TLPS_DIAGNOSTIC_RESERVED_NAME": 4005,
    "TLPS_DIAGNOSTIC_LIMIT": 7001,
    "TLPS_DIAGNOSTIC_STRUCT_CONST_CONFLICT": 3006,
    "TLPS_DIAGNOSTIC_TYPE_ARITY": 5003,
    "TLPS_DIAGNOSTIC_TYPE_MISMATCH": 6001,
    "TLPS_DIAGNOSTIC_INVALID_OBJECT_KEY": 2004,
    "TLPS_DIAGNOSTIC_UNKNOWN_STRUCT": 4002,
    "TLPS_DIAGNOSTIC_UNKNOWN_TYPE": 4001,
    "TLPS_DIAGNOSTIC_UNESCAPED_CONTROL": 1007,
    "TLPS_DIAGNOSTIC_UNTERMINATED_COMMENT": 1006,
    "TLPS_DIAGNOSTIC_UNTERMINATED_STRING": 1005,
    "TLPS_DIAGNOSTIC_UNKNOWN_ESCAPE": 1013,
    "TLPS_DIAGNOSTIC_SYNTAX": 2001,
    "TLPS_DIAGNOSTIC_RECURSION": 6005,
    "TLPS_DIAGNOSTIC_INVALID_VALUE": 2001,
}


def discover(group):
    directory = SPEC / group
    if not directory.is_dir():
        raise AssertionError(f"missing fixture group: {directory}")
    sources = {path.name[:-len(".tlps")] for path in directory.iterdir()
               if path.is_file() and path.name.endswith(".tlps")}
    companions = {}
    for path in directory.iterdir():
        if not path.is_file():
            raise AssertionError(f"unsupported fixture entry: {path}")
        if path.name.endswith(".tlps"):
            continue
        suffix = next((item for item in SUFFIXES if path.name.endswith(item)), None)
        if suffix is None:
            raise AssertionError(f"unsupported fixture file: {path}")
        stem = path.name[:-len(suffix)]
        if stem not in sources:
            raise AssertionError(f"orphan fixture companion: {path}")
        companions.setdefault(stem, set()).add(suffix)
    required = {
        "valid": {".expected.values"},
        "invalid": {".expected.error"},
        "canonical": {".expected.values", ".expected.output"},
    }
    if group == "limits":
        for stem in sources:
            got = companions.get(stem, set())
            if (".limits" not in got or
                    len(got & {".expected.values", ".expected.error"}) != 1 or
                    got - {".limits", ".expected.values", ".expected.error"}):
                raise AssertionError(f"invalid limits companions for {stem}")
    else:
        for stem in sources:
            if companions.get(stem) != required[group]:
                raise AssertionError(f"invalid companions for {stem}")
    if not sources:
        raise AssertionError(f"empty fixture group: {group}")
    return sorted(sources)


def read_semantic_records(path):
    records = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line:
            continue
        columns = line.split("\t")
        if len(columns) != 3 or not columns[0] or (
                columns[0] == "document" and columns[1] != ""
        ) or (columns[0] != "document" and not columns[1].startswith("/")):
            raise AssertionError(f"malformed semantic record in {path}: {line!r}")
        kind, record_path, payload = columns
        records.append((kind, record_path, json.loads(payload)))
    if not records or records[0][0:2] != ("document", ""):
        raise AssertionError(f"missing document semantic record in {path}")
    return records


def canonical_semantics(records):
    # Encoding may normalize numeric spelling while preserving its value.
    return [(kind, path, {**record, "lexeme": record["canonical"]}
             if kind == "value" and record.get("category") == "number" else record)
            for kind, path, record in records]


def value_at_path(values, path):
    value = values
    for segment in path.split("/")[2:]:
        segment = segment.replace("~1", "/").replace("~0", "~")
        value = value[int(segment)] if isinstance(value, list) else value[segment]
    return value


def assert_value_records(test, document, records):
    values = document.to_python()
    names = list(values)
    document_record = records[0][2]
    test.assertEqual(document_record["constants"], names)
    for kind, path, record in records:
        if kind != "value" or not path.startswith("/values/"):
            continue
        value = value_at_path(values, path)
        category = record["category"]
        if category == "number":
            test.assertIsInstance(value, Number, path)
            test.assertEqual(record["lexeme"], value.lexeme, path)
            test.assertEqual(record["canonical"], value.canonical, path)
        elif category == "string":
            test.assertEqual(record["value"], value, path)
        elif category == "bool":
            test.assertIs(type(value), bool, path)
            test.assertEqual(record["value"], value, path)
        elif category == "null":
            test.assertIsNone(value, path)
        elif category == "array":
            test.assertIsInstance(value, list, path)
            test.assertEqual(record["length"], len(value), path)
        elif category == "object":
            test.assertIsInstance(value, dict, path)
            test.assertEqual(record["keys"], list(value), path)
        else:
            test.fail(f"unknown semantic value category {category!r} at {path}")


TYPE_KINDS = {
    20: "alias", 22: "struct", 21: "enum", 23: "union",
}
DECLARATION_KINDS = {
    1: "const", 2: "struct", 3: "type", 4: "enum", 5: "default",
}
VALUE_CATEGORIES = {1: "null", 2: "bool", 3: "string", 4: "number",
                    5: "array", 6: "object"}


def _type_info(handle):
    info = a.TypeInfo()
    info.struct_size = __import__("ctypes").sizeof(info)
    a.check(a.type_info(handle, __import__("ctypes").byref(info)), "type info")
    return info


def _type_name(handle):
    info = _type_info(handle)
    return a.text(info.name) or a.text(info.canonical)


def _type_display(handle, depth=0):
    if not handle or depth > 64:
        raise AssertionError("invalid or excessively nested type")
    info = _type_info(handle)
    if info.name.length:
        return a.text(info.name)
    if info.kind in (16, 17, 18, 19):
        names = {16: "array", 17: "map", 18: "tuple", 19: "optional"}
        args = []
        for index in range(info.argument_count):
            child = a.P()
            a.check(a.type_argument(handle, index, __import__("ctypes").byref(child)),
                    "type argument")
            args.append(_type_display(child, depth + 1))
        return f"{names[info.kind]}<{', '.join(args)}>"
    if info.kind == 23:
        branches = []
        for index in range(info.branch_count):
            child = a.P()
            a.check(a.type_branch(handle, index, __import__("ctypes").byref(child)),
                    "type branch")
            branches.append(_type_display(child, depth + 1))
        return " | ".join(branches)
    if info.kind == 20 and info.underlying:
        return _type_display(info.underlying, depth + 1)
    return a.text(info.canonical)


def _union_labels(handle):
    info = _type_info(handle)
    if info.kind == 20 and info.underlying:
        underlying = _type_info(info.underlying)
        if underlying.kind == 23:
            return _union_labels(info.underlying)
    if info.kind == 23:
        labels = []
        for index in range(info.branch_count):
            branch = a.P()
            a.check(a.type_branch(handle, index, __import__("ctypes").byref(branch)),
                    "union branch")
            labels.extend(_union_labels(branch))
        return labels
    return [a.text(info.name)] if info.name.length else []


def _type_branch(handle, index):
    import ctypes as C
    branch = a.P()
    a.check(a.type_branch(handle, index, C.byref(branch)), "union branch")
    return branch


def _value_json(handle, inline=False, include_declared=True, depth=0):
    import ctypes as C
    if depth > 256:
        raise AssertionError("value nesting exceeds semantic record limit")
    wrapper = Value(handle, _ValueOwner())
    info = wrapper._info()
    category = VALUE_CATEGORIES[info.category]
    result = {"category": category}
    if not inline or category in ("null", "array", "object"):
        result["type"] = _type_display(info.resolved_type) if info.resolved_type else category
    declared_kind = _type_info(info.declared_type).kind if info.declared_type else None
    if info.declared_type and not inline and (
            include_declared or declared_kind in {2, *range(6, 22), 23}):
        result["declared_type"] = _type_display(info.declared_type)
    if category == "bool":
        value = a.U8()
        a.check(a.value_bool(handle, C.byref(value)), "value bool")
        result["value"] = bool(value.value)
    elif category == "string":
        value = a.TextView()
        a.check(a.value_string(handle, C.byref(value)), "value string")
        result["value"] = a.text(value)
    elif category == "number":
        lexeme = a.text(info.number_lexeme)
        result.update(lexeme=lexeme, canonical=Number(lexeme).canonical)
    elif category == "object":
        length = a.SZ()
        a.check(a.value_length(handle, C.byref(length)), "value length")
        result["keys"] = []
        for index in range(length.value):
            key = a.TextView()
            a.check(a.value_key_at(handle, index, C.byref(key)), "value key")
            result["keys"].append(a.text(key))
    elif category == "array":
        length = a.SZ()
        a.check(a.value_length(handle, C.byref(length)), "value length")
        result["length"] = length.value
        resolved = _type_info(info.resolved_type) if info.resolved_type else None
        if resolved and resolved.kind in (16, 17):
            result["mixed"] = bool(resolved.flags & 1)
    if info.enum_name.length:
        result.update(enum=a.text(info.enum_name), member=a.text(info.enum_member))
    if info.reference.length:
        result["reference"] = a.text(info.reference)
    if info.origin.length:
        result["origin"] = a.text(info.origin)
    if category == "object" and info.struct_name.length:
        result["struct"] = a.text(info.struct_name)
        if not info.reference.length:
            result["forced"] = bool(info.flags & 4)
            count = a.SZ()
            a.check(a.value_absent_count(handle, C.byref(count)), "absent field count")
            result["absent_fields"] = []
            for index in range(count.value):
                field = a.TextView()
                a.check(a.value_absent_at(handle, index, C.byref(field)), "absent field")
                result["absent_fields"].append(a.text(field))
    elif category == "object" and info.resolved_type:
        resolved = _type_info(info.resolved_type)
        if resolved.kind in (17, 20):
            result["mixed"] = bool(resolved.flags & 1)
    if info.category == 6 and info.union_branch.length:
        result["dynamic_type"] = _type_display(info.dynamic_type)
        result["union_branch"] = a.text(info.union_branch)
        result["keys"] = result.get("keys", [])
        if info.union_discriminator.length:
            result.update(
                selected_branch=_type_name(info.dynamic_type),
                union_path=[],
                discriminator=a.text(info.union_discriminator),
                contract_version="v0.4.0",
                discriminator_key=a.text(info.union_discriminator_key),
                discriminator_position={
                    "line": info.union_discriminator_span.start.line,
                    "column": info.union_discriminator_span.start.column,
                    "offset": info.union_discriminator_span.start.byte_offset,
                },
            )
            for index in range(info.union_path_count):
                branch = a.TextView()
                a.check(a.value_union_path(handle, index, C.byref(branch)),
                        "union path")
                result["union_path"].append(a.text(branch))
    if info.category != 6 and info.dynamic_type and info.union_branch.length:
        result["dynamic_type"] = _type_display(info.dynamic_type)
        result["union_branch"] = a.text(info.union_branch)
    if info.flags & 8:
        result["extra"] = True
    return result


class _ValueOwner:
    def _check(self):
        pass


def semantic_records(document):
    import ctypes as C
    records = []
    names = document.names
    default = a.TextView()
    present = a.U8()
    a.check(a.document_default_name(document._handle, C.byref(default), C.byref(present)),
            "document default")
    records.append(("document", "", {
        "version": "v0.3.0", "root_kind": "object", "constants": names,
        "default": a.text(default) if present.value else None,
    }))
    schema = a.P()
    a.check(a.document_schema(document._handle, C.byref(schema)), "document schema")
    count = a.SZ()
    a.check(a.type_count(schema, C.byref(count)), "schema type count")
    for index in range(count.value):
        handle = a.P()
        a.check(a.type_at(schema, index, C.byref(handle)), "schema type")
        info = _type_info(handle)
        kind = TYPE_KINDS.get(info.kind)
        if kind is None:
            continue
        name = a.text(info.name)
        path = "/types/" + name.replace("~", "~0").replace("/", "~1")
        record = {"kind": kind, "name": name}
        if kind in ("alias", "enum"):
            record["underlying"] = _type_display(info.underlying)
        if kind != "union":
            record["identity"] = a.text(info.identity)
        else:
            record["identity"] = a.text(info.identity)
        if kind == "struct":
            fields_count = a.SZ()
            a.check(a.type_field_count(handle, C.byref(fields_count)), "field count")
            fields = []
            for fi in range(fields_count.value):
                fh, field = a.P(), a.FieldInfo()
                a.check(a.type_field_at(handle, fi, C.byref(fh)), "field")
                field.struct_size = C.sizeof(field)
                a.check(a.field_info(fh, C.byref(field)), "field info")
                fields.append(a.text(field.name))
            record["fields"] = fields
        elif kind == "enum":
            members_count = a.SZ()
            a.check(a.type_enum_count(handle, C.byref(members_count)), "enum count")
            record["members"] = []
            for mi in range(members_count.value):
                mh, member = a.P(), a.EnumMemberInfo()
                a.check(a.type_enum_at(handle, mi, C.byref(mh)), "enum member")
                member.struct_size = C.sizeof(member)
                a.check(a.enum_info(mh, C.byref(member)), "enum member info")
                record["members"].append(a.text(member.name))
        elif kind == "union":
            record["branches"] = []
            for bi in range(info.branch_count):
                branch = a.P()
                a.check(a.type_branch(handle, bi, C.byref(branch)), "union branch")
                record["branches"].append(_type_display(branch))
            union = a.UnionInfo()
            union.struct_size = C.sizeof(union)
            a.check(a.type_union_info(handle, C.byref(union)), "union info")
            if union.flags & 1:
                record.update(
                    contract_version="v0.4.0",
                    discriminator_required=True,
                    discriminator_key=a.text(union.discriminator_key),
                    branch_labels=[
                        label
                        for bi in range(info.branch_count)
                        for label in _union_labels(_type_branch(handle, bi))
                    ],
                )
        records.append(("schema", path, record))
        if kind == "struct":
            for fi in range(fields_count.value):
                fh, field = a.P(), a.FieldInfo()
                a.check(a.type_field_at(handle, fi, C.byref(fh)), "field")
                field.struct_size = C.sizeof(field)
                a.check(a.field_info(fh, C.byref(field)), "field info")
                field_name = a.text(field.name)
                records.append(("field", path + "/fields/" + field_name, {
                    "name": field_name, "type": _type_display(field.type),
                    "required": bool(field.required), "optional": bool(field.optional),
                    "has_default": bool(field.has_default),
                    **({"default": _value_json(field.default_value, inline=True)}
                       if field.has_default else {}),
                }))
        if kind == "enum":
            for mi in range(members_count.value):
                mh, member = a.P(), a.EnumMemberInfo()
                a.check(a.type_enum_at(handle, mi, C.byref(mh)), "enum member")
                member.struct_size = C.sizeof(member)
                a.check(a.enum_info(mh, C.byref(member)), "enum member info")
                records.append(("enum-member", f"{path}/members/{mi}", {
                    "name": a.text(member.name),
                    "value": _value_json(member.value, inline=True),
                }))
    declarations = a.SZ()
    a.check(a.declaration_count(document._handle, C.byref(declarations)),
            "declaration count")
    for index in range(declarations.value):
        dh, info = a.P(), a.DeclarationInfo()
        a.check(a.declaration_at(document._handle, index, C.byref(dh)), "declaration")
        info.struct_size = C.sizeof(info)
        a.check(a.declaration_info(dh, C.byref(info)), "declaration info")
        kind, name = DECLARATION_KINDS[info.kind], a.text(info.name)
        record = {"index": info.index, "kind": kind, "name": name}
        if info.declared_type:
            record["declared_type"] = _type_display(info.declared_type)
        elif kind != "default":
            record["declared_type"] = None
        if info.resolved_type:
            record["inferred_type"] = _type_display(info.resolved_type)
        elif kind != "default":
            record["inferred_type"] = None
        record["dependencies"] = []
        for di in range(info.dependency_count):
            dep = a.TextView()
            a.check(a.declaration_dependency(dh, di, C.byref(dep)), "declaration dependency")
            record["dependencies"].append(a.text(dep))
        if info.reference.length and kind == "const":
            record["reference"] = a.text(info.reference)
        if kind == "const" and info.value:
            path = "/values/" + name.replace("~", "~0").replace("/", "~1")
            record["value_path"] = path
        else:
            path = None
        records.append(("declaration", f"/declarations/{index}", record))
        if path:
            _append_value_records(records, info.value, path)
    return records


def _path_segment(text):
    return "".join("~0" if ch == "~" else "~1" if ch == "/" else
                   f"\\u{ord(ch):04x}" if ord(ch) < 32 else ch for ch in text)


def _append_value_records(records, handle, path, depth=0):
    import ctypes as C
    record = _value_json(handle, include_declared=depth == 0)
    records.append(("value", path, record))
    info = Value(handle, _ValueOwner())._info()
    if info.reference.length and (depth != 0 or info.struct_name.length):
        return
    if info.category not in (5, 6):
        return
    length = a.SZ()
    a.check(a.value_length(handle, C.byref(length)), "value length")
    for index in range(length.value):
        child = a.P()
        if info.category == 5:
            a.check(a.value_at(handle, index, C.byref(child)), "array child")
            child_path = f"{path}/{index}"
        else:
            key = a.TextView()
            a.check(a.value_key_at(handle, index, C.byref(key)), "object key")
            a.check(a.value_at(handle, index, C.byref(child)), "object child")
            segment = _path_segment(a.text(key))
            child_path = f"{path}/{segment}"
        _append_value_records(records, child, child_path, depth + 1)


def read_error_expectation(path):
    result = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line:
            continue
        key, separator, value = line.partition("=")
        if not separator or key in result:
            raise AssertionError(f"malformed error expectation in {path}: {line!r}")
        result[key] = value
    required = {"category", "offset", "line", "column"}
    allowed = required | {
        "code", "severity", "phase", "origin", "end_offset", "end_line",
        "end_column", "path", "cause", "related",
    }
    if not required <= result.keys() or result.keys() - allowed:
        raise AssertionError(f"invalid error expectation keys in {path}")
    if "cause" in result:
        result.pop("cause")
    if "end_offset" in result and not {"end_line", "end_column"} <= result.keys():
        raise AssertionError(f"incomplete error end position in {path}")
    return result


PHASE_NAMES = {
    1: "lexical", 2: "syntax", 3: "resolution", 4: "inference",
    5: "validation", 6: "conversion", 7: "encoding",
}


def assert_diagnostic(test, expected, error):
    test.assertIsInstance(error.status, int)
    test.assertNotEqual(error.status, 0, "parse status")
    test.assertTrue(error.diagnostics, "parse error must retain ABI diagnostics")
    diagnostic = error.diagnostics[0]
    test.assertIsNotNone(diagnostic.code)
    test.assertEqual(diagnostic.severity, 1)
    test.assertIn(diagnostic.phase, PHASE_NAMES)
    span = diagnostic.span
    checks = {
        "code": f"TLPS{diagnostic.code}",
        "severity": "error",
        "phase": PHASE_NAMES[diagnostic.phase],
        "offset": str(span["offset"]),
        "line": str(span["line"]),
        "column": str(span["column"]),
        "end_offset": str(span["end_offset"]),
        "end_line": str(span["end_line"]),
        "end_column": str(span["end_column"]),
        "path": diagnostic.path,
        "origin": diagnostic.origin,
        "related": json.dumps(list(diagnostic.related), separators=(",", ":")),
    }
    for key, actual in checks.items():
        if key in expected:
            if key == "related":
                test.assertEqual(json.loads(expected[key]), list(diagnostic.related))
            else:
                test.assertEqual(expected[key], actual, key)
    test.assertTrue(diagnostic.message)
    category = expected["category"]
    if category not in CATEGORY_CODES:
        test.fail(f"unmapped fixture error category {category!r}")
    symbol = CATEGORY_CODES[category]
    if symbol not in CATEGORY_CODE_VALUES:
        test.fail(f"unmapped diagnostic symbol {symbol!r}")
    codes = {CATEGORY_CODE_VALUES[symbol]}
    if category == "resource-limit":
        codes.update(range(7001, 7009))
    elif category == "invalid-value":
        codes.add(4003)  # An identifier in value position can be an unknown reference.
    test.assertIn(diagnostic.code, codes, "category-to-diagnostic code")
    if "code" in expected:
        test.assertEqual(expected["code"], f"TLPS{diagnostic.code}", "code")


def read_limits(path):
    limits = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line:
            continue
        key, separator, value = line.partition("=")
        if not separator or not key.startswith("max_") or key in limits:
            raise AssertionError(f"malformed limits file {path}: {line!r}")
        limits[key] = int(value)
        if limits[key] < 0:
            raise AssertionError(f"negative limit in {path}: {line!r}")
    if not limits:
        raise AssertionError(f"empty limits file: {path}")
    return limits


class SharedFixtureTests(unittest.TestCase):
    def test_discovery_is_complete(self):
        fixtures = {group: discover(group) for group in GROUPS}
        self.assertEqual(sum(map(len, fixtures.values())), 131)

    def test_valid_and_canonical_semantics(self):
        for group in ("valid", "canonical"):
            for stem in discover(group):
                with self.subTest(group=group, fixture=stem):
                    source = (SPEC / group / f"{stem}.tlps").read_bytes()
                    records = read_semantic_records(
                        SPEC / group / f"{stem}.expected.values")
                    with Context() as context:
                        with context.parse(source) as document:
                            self.assertEqual(semantic_records(document), records)
                            if group == "canonical":
                                expected = (SPEC / group /
                                            f"{stem}.expected.output").read_bytes()
                                encoded = document.encode()
                                self.assertEqual(encoded, expected)
                                with context.parse(encoded) as reparsed:
                                    self.assertEqual(reparsed.encode(), expected)
                                    self.assertEqual(canonical_semantics(semantic_records(reparsed)),
                                                     canonical_semantics(records))

    def test_invalid_and_limits(self):
        for group in ("invalid", "limits"):
            for stem in discover(group):
                with self.subTest(group=group, fixture=stem):
                    directory = SPEC / group
                    source = (directory / f"{stem}.tlps").read_bytes()
                    expected_path = directory / f"{stem}.expected.error"
                    if expected_path.exists():
                        expected = read_error_expectation(expected_path)
                        self.assertTrue(expected["category"])
                        from tlps import ParseError
                        limits = (read_limits(directory / f"{stem}.limits")
                                  if group == "limits" else None)
                        with Context(limits=limits) as context:
                            with self.assertRaises(ParseError) as raised:
                                context.parse(source)
                            assert_diagnostic(self, expected, raised.exception)
                    else:
                        records = read_semantic_records(
                            directory / f"{stem}.expected.values")
                        limits = read_limits(directory / f"{stem}.limits")
                        with Context(limits=limits) as context:
                            with context.parse(source) as document:
                                self.assertEqual(semantic_records(document), records)


if __name__ == "__main__":
    unittest.main()
