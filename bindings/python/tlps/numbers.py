from decimal import Decimal, InvalidOperation
import math
import re


_LEXEME = re.compile(
    r"-?[0-9](?:_?[0-9])*(?:\.[0-9](?:_?[0-9])*)?"
    r"(?:[eE][+-]?[0-9](?:_?[0-9])*)?\Z"
)


class Number:
    def __init__(self, lexeme):
        self.lexeme = str(lexeme)
        if not _LEXEME.fullmatch(self.lexeme):
            raise ValueError(f"invalid TLPS number lexeme: {self.lexeme!r}")
        self._decimal = Decimal(self.lexeme)

    @property
    def canonical(self):
        if self._decimal.is_zero():
            return "0"
        sign, digits, exponent = self._decimal.as_tuple()
        digits = list(digits)
        while digits and digits[-1] == 0:
            digits.pop()
            exponent += 1
        if not digits:
            return "0"
        coefficient = "".join(map(str, digits))
        adjusted = len(coefficient) + exponent - 1
        prefix = "-" if sign else ""
        if -6 <= adjusted < 21:
            point = len(coefficient) + exponent
            if point <= 0:
                return prefix + "0." + "0" * -point + coefficient
            if point >= len(coefficient):
                return prefix + coefficient + "0" * (point - len(coefficient))
            return prefix + coefficient[:point] + "." + coefficient[point:]
        mantissa = coefficient[0]
        if len(coefficient) > 1:
            mantissa += "." + coefficient[1:]
        return f"{prefix}{mantissa}e{adjusted}"

    def to_decimal(self):
        return self._decimal

    def to_int(self):
        if not self._decimal.is_finite() or self._decimal != self._decimal.to_integral_value():
            raise ValueError("number is not an integer")
        return int(self._decimal)

    def _bounded(self, bits, signed):
        value = self.to_int()
        low, high = (-(1 << (bits - 1)), (1 << (bits - 1)) - 1) if signed else (0, (1 << bits) - 1)
        if not low <= value <= high:
            raise OverflowError(f"value is outside {'int' if signed else 'uint'}{bits}")
        return value

    def to_int8(self): return self._bounded(8, True)
    def to_int16(self): return self._bounded(16, True)
    def to_int32(self): return self._bounded(32, True)
    def to_int64(self): return self._bounded(64, True)
    def to_uint8(self): return self._bounded(8, False)
    def to_uint16(self): return self._bounded(16, False)
    def to_uint32(self): return self._bounded(32, False)
    def to_uint64(self): return self._bounded(64, False)

    def to_float64(self):
        value = float(self._decimal)
        if not math.isfinite(value):
            raise OverflowError("number is outside float64")
        return value

    def to_float32(self):
        import struct
        try:
            value = struct.unpack("f", struct.pack("f", self.to_float64()))[0]
        except OverflowError as exc:
            raise OverflowError("number is outside float32") from exc
        if not math.isfinite(value):
            raise OverflowError("number is outside float32")
        return value

    def __repr__(self):
        return f"Number({self.lexeme!r})"

    def __eq__(self, other):
        return self._decimal == (other._decimal if isinstance(other, Number) else other)
