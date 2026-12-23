import unittest
from tlps import Context, ParseError


class ErrorTests(unittest.TestCase):
    def test_parse_error_is_structured(self):
        with Context() as context:
            with self.assertRaises(ParseError) as raised:
                context.parse(b"const =")
        self.assertIsNotNone(raised.exception.status)


if __name__ == "__main__":
    unittest.main()
