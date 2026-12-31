from .convert import decode, to_python
from .document import Context, Document
from .encode import dumps, dumps_default
from .errors import ABIError, HandleClosedError, ParseError, TLPSError
from .numbers import Number
from .value import ABSENT, Value


def loads(source):
    with Context() as context, context.parse(source) as document:
        return document.to_python()


__all__ = ["ABSENT", "ABIError", "Context", "Document", "HandleClosedError",
           "Number", "ParseError", "TLPSError", "Value", "decode", "dumps", "dumps_default",
           "loads", "to_python"]
