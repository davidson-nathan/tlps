from .convert import decode, to_python
from .document import Context, Document
from .errors import ABIError, HandleClosedError, ParseError, TLPSError
from .numbers import Number
from .value import ABSENT, Value


def loads(source):
    with Context() as context, context.parse(source) as document:
        return document.to_python()


__all__ = ["ABSENT", "ABIError", "Context", "Document", "HandleClosedError",
           "Number", "ParseError", "TLPSError", "Value", "decode", "loads", "to_python"]
