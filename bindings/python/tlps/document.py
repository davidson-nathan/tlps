import ctypes as C

from . import _abi as a
from .errors import Diagnostic, HandleClosedError, ParseError
from .value import Value


class Context:
    def __init__(self, limits=None):
        self._handle = a.P()
        a.check(a.context_create(None, C.byref(self._handle)), "create context")
        self._closed = False
        self._limits = limits
        self._documents = 0

    def _check(self):
        if self._closed:
            raise HandleClosedError("context is closed")

    def close(self):
        if not self._closed:
            if self._documents:
                raise RuntimeError("close documents before their context")
            a.check(a.context_release(self._handle), "release context")
            self._closed = True

    def __enter__(self):
        self._check()
        return self

    def __exit__(self, *_):
        self.close()

    def _parse_options(self):
        options = a.ParseOptions()
        a.check(a.parse_options_init(C.byref(options)), "initialize parse options")
        limits = None
        if self._limits is not None:
            limits = a.Limits()
            a.check(a.limits_init(C.byref(limits)), "initialize limits")
            aliases = {
                "max_reference_work": "max_const_reference_work",
                "max_const_reference_work": "max_reference_work",
                "max_diagnostics": "max_diagnostic_records",
                "max_diagnostic_records": "max_diagnostics",
            }
            for key, value in self._limits.items():
                if not hasattr(limits, key) or key in ("struct_size", "reserved"):
                    raise ValueError(f"unsupported limit {key!r}")
                if type(value) is not int or not 0 <= value <= (1 << 63 if key == "max_number_exponent" else 1 << 64) - 1:
                    raise ValueError(f"invalid limit {key!r}")
                setattr(limits, key, value)
                if key in aliases:
                    setattr(limits, aliases[key], value)
            options.limits = C.pointer(limits)
        return options, limits

    def parse(self, source):
        self._check()
        data = source.encode("utf-8") if isinstance(source, str) else bytes(source)
        buf = (a.U8 * len(data)).from_buffer_copy(data)
        view = a.ByteView(C.cast(buf, C.POINTER(a.U8)), len(data))
        options, limits = self._parse_options()
        doc, diagnostics = a.P(), a.P()
        status = a.parse_memory(self._handle, view, C.byref(options), C.byref(doc), C.byref(diagnostics))
        if status:
            try:
                records = _diagnostics(status, diagnostics)
                raise ParseError(f"TLPS parse failed with status {status}", status, records)
            finally:
                if diagnostics:
                    a.check(a.diagnostic_release(diagnostics), "release diagnostics")
        self._documents += 1
        return Document(doc, self, limits if self._limits is not None else None)

    def parse_reader(self, reader):
        self._check()
        options, limits = self._parse_options()
        callback_error = []

        @a.InputRead
        def read_chunk(_user, destination, capacity, out_length, out_end):
            try:
                chunk = reader.read(capacity)
                if chunk is None:
                    raise TypeError("reader.read() must return bytes")
                chunk = bytes(chunk)
                if len(chunk) > capacity:
                    raise ValueError("reader returned more bytes than requested")
                if chunk:
                    C.memmove(destination, chunk, len(chunk))
                out_length[0] = len(chunk)
                out_end[0] = int(not chunk)
                return 0
            except BaseException as exc:  # noqa: BLE001 - exceptions cannot cross the C callback boundary
                callback_error.append(exc)
                out_length[0] = 0
                out_end[0] = 0
                return 14

        doc, diagnostics = a.P(), a.P()
        status = a.parse_callback(self._handle, read_chunk, None, C.byref(options),
                                  C.byref(doc), C.byref(diagnostics))
        if status:
            if callback_error:
                if diagnostics:
                    a.diagnostic_release(diagnostics)
                raise callback_error[0]
            try:
                records = _diagnostics(status, diagnostics)
                raise ParseError(f"TLPS parse failed with status {status}", status, records)
            finally:
                if diagnostics:
                    a.check(a.diagnostic_release(diagnostics), "release diagnostics")
        self._documents += 1
        return Document(doc, self, limits)


def _diagnostics(status, handle):
    if not handle:
        return ()
    count = a.SZ()
    a.check(a.diagnostic_count(handle, C.byref(count)), "diagnostic count")
    result = []
    for index in range(count.value):
        item = a.P()
        a.check(a.diagnostic_at(handle, index, C.byref(item)), "diagnostic")
        info = a.DiagnosticInfo()
        info.struct_size = C.sizeof(info)
        a.check(a.diagnostic_info(item, C.byref(info)), "diagnostic info")
        start, end = info.primary_span.start, info.primary_span.end
        related = []
        for related_index in range(info.related_count):
            detail = a.RelatedSpan()
            detail.struct_size = C.sizeof(detail)
            a.check(a.diagnostic_related(item, related_index, C.byref(detail)),
                    "related diagnostic span")
            related.append({
                "offset": detail.span.start.byte_offset,
                "end_offset": detail.span.end.byte_offset,
                "line": detail.span.start.line,
                "column": detail.span.start.column,
                "end_line": detail.span.end.line,
                "end_column": detail.span.end.column,
                "label": a.text(detail.label),
            })
        result.append(Diagnostic(
            status, info.code, info.severity, info.phase,
            {"offset": start.byte_offset, "line": start.line, "column": start.column,
             "end_offset": end.byte_offset, "end_line": end.line, "end_column": end.column},
            a.text(info.path), a.text(info.origin), a.text(info.message), related))
    return result


class Document:
    def __init__(self, handle, context, limits=None):
        self._handle, self._context = handle, context
        self._closed = False
        self._limits = limits

    def _check(self):
        self._context._check()
        if self._closed:
            raise HandleClosedError("document is closed")

    def close(self):
        if not self._closed:
            a.check(a.document_release(self._handle), "release document")
            self._closed = True
            self._context._documents -= 1

    def __enter__(self):
        self._check()
        return self

    def __exit__(self, *_):
        self.close()

    def value(self, name):
        self._check()
        handle = a.P()
        encoded = name.encode("utf-8")
        storage = C.create_string_buffer(encoded)
        view = a.TextView(C.cast(storage, C.c_void_p), len(encoded))
        a.check(a.document_value(self._handle, view, C.byref(handle)), "document value")
        result = Value(handle, self)
        result._name_storage = storage
        return result

    @property
    def names(self):
        self._check()
        count = a.SZ()
        a.check(a.document_name_count(self._handle, C.byref(count)), "document names")
        result = []
        for index in range(count.value):
            view = a.TextView()
            a.check(a.document_name_at(self._handle, index, C.byref(view)), "document name")
            result.append(a.text(view))
        return result

    def to_python(self):
        return {name: self.value(name).to_python() for name in self.names}

    def encode(self, *, default_name=None):
        self._check()
        if default_name is not None:
            encoded = default_name.encode("utf-8")
            storage = C.create_string_buffer(encoded)
            name = a.TextView(C.cast(storage, C.c_void_p), len(encoded))
            required = a.SZ()
            a.check(a.document_encode_default(self._handle, name, None, None, 0, C.byref(required)),
                    "encode document with default")
            buffer = (a.U8 * required.value)()
            a.check(a.document_encode_default(self._handle, name, None, buffer, len(buffer), C.byref(required)),
                    "encode document with default")
            return bytes(buffer)
        output = a.P()
        a.check(a.document_encode(self._handle, None, C.byref(output)), "encode document")
        try:
            view = a.ByteView()
            a.check(a.encoded_data(output, C.byref(view)), "encoded data")
            return C.string_at(view.data, view.length)
        finally:
            a.encoded_release(output)
