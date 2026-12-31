import unittest
from dataclasses import dataclass

from tlps import Context, dumps, dumps_default


@dataclass
class Config:
    allow: list[str]
    dependencies: dict[str, str]


class EncodeTests(unittest.TestCase):
    def test_default_and_nested_empty(self):
        source = dumps_default("config", Config([], {}))
        with Context() as context, context.parse(source) as doc:
            self.assertEqual(doc.value("config").to_python(), {"allow": [], "dependencies": {}})
            self.assertTrue(doc.encode(default_name="config").endswith(b"default config;\n"))
        self.assertIn("array<string>", source)
        self.assertIn("map<string>", source)
        self.assertEqual(source, dumps_default("config", Config([], {})))

    def test_keys_cycles_and_limits(self):
        source = dumps_default("_tlpsEmpty1", {"default": [], "bad key": None})
        self.assertIn('"default":', source)
        self.assertIn("const _tlpsEmpty2:", source)
        with Context() as context, context.parse(source) as doc:
            self.assertEqual(doc.default_name if hasattr(doc, "default_name") else doc.names[-1], "_tlpsEmpty1")
        self.assertNotIn("default ", dumps({"x": 1}))
        cycle = []
        cycle.append(cycle)
        with self.assertRaises(ValueError):
            dumps(cycle)
        with self.assertRaises(ValueError):
            dumps("too long", max_output_bytes=2)
