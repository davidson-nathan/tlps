import dataclasses
import typing
import unittest

from tlps import Number, decode


class ConversionTests(unittest.TestCase):
    def test_typed_containers_and_dataclass(self):
        self.assertEqual(decode([Number("2")], list[int]), [2])
        self.assertEqual(decode((Number("3"),), tuple[int, ...]), (3,))
        self.assertEqual(decode({"x": Number("4")}, dict[str, int]), {"x": 4})
        @dataclasses.dataclass
        class Record:
            value: int
        self.assertEqual(decode({"value": Number("5")}, Record), Record(5))

    def test_optional_and_union(self):
        self.assertIsNone(decode(None, typing.Optional[int]))  # noqa: UP045
        self.assertEqual(decode(Number("6"), typing.Union[int, str]), 6)  # noqa: UP007


if __name__ == "__main__":
    unittest.main()
