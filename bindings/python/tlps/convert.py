import dataclasses
import types
import typing
from enum import Enum
from .numbers import Number
from .value import ABSENT, Value

_UNION_TYPES = (typing.Union,) + ((types.UnionType,) if hasattr(types, "UnionType") else ())


def to_python(value):
    return value.to_python() if isinstance(value, Value) else value


def decode(value, target_type):
    raw = to_python(value)
    if target_type is typing.Any or target_type is object:
        return raw
    if target_type is Number:
        if not isinstance(raw, Number):
            raise TypeError("expected TLPS number")
        return raw
    origin = typing.get_origin(target_type)
    args = typing.get_args(target_type)
    if origin in _UNION_TYPES:
        if raw is None and type(None) in args:
            return None
        failures = []
        for option in args:
            if option is type(None):
                continue
            try:
                return decode(raw, option)
            except (TypeError, ValueError, OverflowError) as exc:
                failures.append(exc)
        raise TypeError("value does not match any union branch") from (failures[-1] if failures else None)
    if origin in (list, typing.List):
        return [decode(item, args[0] if args else typing.Any) for item in raw]
    if origin in (tuple, typing.Tuple):
        if len(args) == 2 and args[1] is Ellipsis:
            return tuple(decode(x, args[0]) for x in raw)
        return tuple(decode(x, args[i]) for i, x in enumerate(raw))
    if origin in (dict, typing.Dict):
        return {decode(k, args[0] if args else str): decode(v, args[1] if len(args) > 1 else typing.Any)
                for k, v in raw.items()}
    if isinstance(target_type, type) and issubclass(target_type, Enum):
        return target_type(raw)
    if dataclasses.is_dataclass(target_type):
        hints = typing.get_type_hints(target_type)
        values = {}
        for field in dataclasses.fields(target_type):
            if field.name not in raw:
                if field.default is not dataclasses.MISSING or field.default_factory is not dataclasses.MISSING:
                    continue
                if typing.get_origin(hints.get(field.name)) in _UNION_TYPES and type(None) in typing.get_args(hints[field.name]):
                    values[field.name] = None
                    continue
                raise TypeError(f"missing required field {field.name!r}")
            values[field.name] = decode(raw[field.name], hints.get(field.name, typing.Any))
        return target_type(**values)
    if target_type in (int, float) and isinstance(raw, Number):
        return raw.to_int() if target_type is int else raw.to_float64()
    if target_type is bool and type(raw) is not bool:
        raise TypeError("expected bool")
    if target_type is str and type(raw) is not str:
        raise TypeError("expected string")
    return target_type(raw)
