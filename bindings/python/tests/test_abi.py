import ctypes
import unittest

from tlps import _abi


class ABITests(unittest.TestCase):
    def test_layout_and_negotiation(self):
        self.assertEqual(ctypes.sizeof(_abi.Version), 8)
        self.assertEqual(_abi.info.abi_version.major, 1)
        self.assertEqual(_abi.negotiated.capabilities.bits & 0x1FF, 0x1FF)
        for name in ("allocator_default", "status_success", "parse_memory",
                     "document_encode", "value_encode"):
            self.assertIsNotNone(getattr(_abi, name).argtypes)


if __name__ == "__main__":
    unittest.main()
