import ctypes as C

from . import _abi as a

ABSENT = object()


class Value:
    def __init__(self, handle, owner):
        self._handle, self._owner = handle, owner

    def _check(self):
        self._owner._check()

    def _info(self):
        info = a.ValueInfo()
        info.struct_size = C.sizeof(info)
        a.check(a.value_info(self._handle, C.byref(info)), "value info")
        return info

    @property
    def category(self):
        self._check()
        return self._info().category

    def to_python(self):
        self._check()
        info = self._info()
        if info.category == 1:
            return None
        if info.category == 2:
            out = a.U8()
            a.check(a.value_bool(self._handle, C.byref(out)), "read bool")
            return bool(out.value)
        if info.category == 3:
            out = a.TextView()
            a.check(a.value_string(self._handle, C.byref(out)), "read string")
            return a.text(out)
        if info.category == 4:
            from .numbers import Number
            return Number(a.text(info.number_lexeme))
        length = a.SZ()
        a.check(a.value_length(self._handle, C.byref(length)), "value length")
        if info.category == 5:
            values = []
            for i in range(length.value):
                child = a.P()
                a.check(a.value_at(self._handle, i, C.byref(child)), "array item")
                values.append(Value(child, self._owner).to_python())
            return values
        result = {}
        for i in range(length.value):
            key = a.TextView()
            a.check(a.value_key_at(self._handle, i, C.byref(key)), "object key")
            child = a.P()
            a.check(a.value_field(self._handle, key, C.byref(child)), "object field")
            result[a.text(key)] = Value(child, self._owner).to_python()
        return result
