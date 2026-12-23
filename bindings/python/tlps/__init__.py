from .document import Context, Document
from .numbers import Number
from .convert import decode, to_python
from .value import ABSENT, Value
from .errors import ABIError, HandleClosedError, ParseError, TLPSError


def loads(source):
    with Context() as context:
        with context.parse(source) as document:
            return document.to_python()


__all__ = ["ABSENT", "ABIError", "Context", "Document", "HandleClosedError",
           "Number", "ParseError", "TLPSError", "Value", "decode", "loads", "to_python"]
