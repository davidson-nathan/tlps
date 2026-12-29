import unittest

from tlps import Number


class NumberTests(unittest.TestCase):
    def test_exact_and_integer_bounds(self):
        n = Number("9007199254740993")
        self.assertEqual(n.to_int(), 9007199254740993)
        self.assertEqual(Number("-0").canonical, "0")
        self.assertEqual(Number("1.20e2").to_int(), 120)
        with self.assertRaises(ValueError):
            Number("1.1").to_int()
        with self.assertRaises(OverflowError):
            Number("256").to_uint8()
        with self.assertRaises(OverflowError):
            Number("-1").to_uint8()


if __name__ == "__main__":
    unittest.main()
