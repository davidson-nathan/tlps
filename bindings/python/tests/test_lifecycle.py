import io
import unittest

from tlps import Context, HandleClosedError, ParseError


class LifecycleTests(unittest.TestCase):
    def test_reader_respects_limits(self):
        with Context(limits={"max_input_bytes": 3}) as context:
            with self.assertRaises(ParseError) as raised:
                context.parse_reader(io.BytesIO(b"const a = 1;"))
            self.assertEqual(raised.exception.diagnostics[0].code, 7002)

    def test_reference_limit_alias_is_applied(self):
        with Context(limits={"max_reference_work": 1}) as context:
            with self.assertRaises(ParseError) as raised:
                context.parse(b"const base = 1; const first = base; const second = base;")
            self.assertEqual(raised.exception.diagnostics[0].code, 7008)

    def test_context_and_document_lifecycle(self):
        context = Context()
        document = context.parse(b'const a = 2')
        self.assertEqual(document.value("a").to_python().to_int(), 2)
        document.close()
        with self.assertRaises(HandleClosedError):
            document.to_python()
        context.close()
        with self.assertRaises(HandleClosedError):
            context.parse(b'const b = 1')

    def test_embedded_nul_bytes_are_passed_with_length(self):
        with Context() as context:
            with self.assertRaises(ParseError):
                context.parse(b'const a = "x\x00y"')
            with context.parse(b'const a = "x\\x00y"') as document:
                self.assertEqual(document.value("a").to_python(), "x\x00y")


if __name__ == "__main__":
    unittest.main()
