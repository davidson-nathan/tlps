class TLPSError(Exception):
    def __init__(self, message, status=None, diagnostics=()):
        super().__init__(message)
        self.status = status
        self.diagnostics = tuple(diagnostics)


class Diagnostic:
    def __init__(self, status, code, severity, phase, span, path, origin, message,
                 related=()):
        self.status = status
        self.code = code
        self.severity = severity
        self.phase = phase
        self.span = span
        self.path = path
        self.origin = origin
        self.message = message
        self.related = tuple(related)


class ABIError(TLPSError):
    pass


class ParseError(TLPSError):
    pass


class HandleClosedError(TLPSError):
    pass
