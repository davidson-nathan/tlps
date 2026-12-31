"""Encode Python values as self-contained TLPS documents."""

import dataclasses
import json
import math
import re
import types
import typing
from enum import Enum

from .document import Context
from .numbers import Number

_RESERVED = {
    "const", "struct", "type", "enum", "default", "true", "false", "null",
    "any", "number", "string", "bool", "int8", "int16", "int32", "int64",
    "uint8", "uint16", "uint32", "uint64", "float32", "float64",
    "array", "map", "tuple", "optional",
}
_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z_0-9]*\Z")
_UNIONS = (typing.Union,) + ((types.UnionType,) if hasattr(types, "UnionType") else ())


def _type_name(hint):
    if hint is str:
        return "string"
    if hint is bool:
        return "bool"
    if hint in (int, float, Number):
        return "number"
    origin, args = typing.get_origin(hint), typing.get_args(hint)
    if origin in _UNIONS:
        return "any"
    if origin is list or hint is list:
        return "array<" + _type_name(args[0] if args else typing.Any) + ">"
    if origin is dict or hint is dict:
        return "map<" + _type_name(args[1] if len(args) > 1 else typing.Any) + ">"
    return "any"


def dumps(value, *, name="value", default=False, type_hint=None,
          max_depth=128, max_output_bytes=10 * 1024 * 1024):
    """Encode one named value, optionally selecting it as the default.

    Supply a list or dict type hint to preserve element types for empty values.
    Untyped empty collections use array<any> or map<any>.
    """
    if not isinstance(name, str) or not _IDENTIFIER.fullmatch(name) or name in _RESERVED:
        raise ValueError("invalid constant name")
    if type(max_depth) is not int or max_depth < 1 or type(max_output_bytes) is not int or max_output_bytes < 1:
        raise ValueError("invalid encoding limits")
    helpers, active = [], set()
    counter = nodes = 0

    def quoted(text):
        text.encode("utf-8", "strict")
        return json.dumps(text, ensure_ascii=False)

    def encode(item, hint, depth, root=False):
        nonlocal counter, nodes
        nodes += 1
        if depth > max_depth or nodes > 1_000_000:
            raise ValueError("encoding limit exceeded")
        if item is None:
            return "null"
        if isinstance(item, Enum):
            return encode(item.value, None, depth, root)
        if isinstance(item, str):
            return quoted(item)
        if isinstance(item, bool):
            return "true" if item else "false"
        if isinstance(item, Number):
            return item.lexeme
        if isinstance(item, int):
            return str(item)
        if isinstance(item, float):
            if not math.isfinite(item):
                raise ValueError("non-finite float")
            return repr(item)
        if dataclasses.is_dataclass(item) and not isinstance(item, type):
            fields = dataclasses.fields(item)
            hints = typing.get_type_hints(type(item))
            entries = [(field.name, getattr(item, field.name), hints.get(field.name)) for field in fields]
            kind = "object"
        elif isinstance(item, (list, tuple)):
            args = typing.get_args(hint)
            entries = [(str(i), v, args[0] if args else None) for i, v in enumerate(item)]
            kind = "array"
        elif isinstance(item, dict):
            if any(not isinstance(k, str) for k in item):
                raise TypeError("map keys must be strings")
            args = typing.get_args(hint)
            entries = [(k, item[k], args[1] if len(args) > 1 else None) for k in sorted(item)]
            kind = "object"
        else:
            raise TypeError(f"unsupported value type {type(item).__name__}")
        if len(entries) > 100_000:
            raise ValueError("collection limit exceeded")
        identity = id(item)
        if identity in active:
            raise ValueError("cannot encode cyclic value")
        active.add(identity)
        try:
            if not entries:
                literal = "[]" if kind == "array" else "{}"
                typ = _type_name(hint)
                if not typ.startswith("array<" if kind == "array" else "map<"):
                    typ = "array<any>" if kind == "array" else "map<any>"
                if root:
                    return literal, typ
                while True:
                    counter += 1
                    helper = f"_tlpsEmpty{counter}"
                    if helper != name:
                        break
                if len(helpers) >= 9998:
                    raise ValueError("declaration limit exceeded")
                helpers.append(f"const {helper}: {typ} = {literal};\n")
                return helper
            if kind == "array":
                return "[" + ", ".join(encode(v, h, depth + 1) for _, v, h in entries) + "]"
            return "{" + ", ".join(
                (k if _IDENTIFIER.fullmatch(k) and k not in _RESERVED else quoted(k))
                + ": " + encode(v, h, depth + 1) for k, v, h in entries
            ) + "}"
        finally:
            active.remove(identity)

    body = encode(value, type_hint, 0, True)
    annotation = ""
    if isinstance(body, tuple):
        body, typ = body
        annotation = ": " + typ
    source = "".join(helpers) + f"const {name}{annotation} = {body};\n"
    if default:
        source += f"default {name};\n"
    if len(source.encode("utf-8")) > max_output_bytes:
        raise ValueError("output byte limit exceeded")
    with Context() as context, context.parse(source):
        pass
    return source


def dumps_default(name, value, **options):
    """Encode a named value and select it as the document default."""
    return dumps(value, name=name, default=True, **options)
