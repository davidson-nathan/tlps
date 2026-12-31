"""Test the VSIX engine allowlist checks."""

import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "verify_vsix", Path(__file__).resolve().parents[1] / "editors/vscode/scripts/verify-vsix.py"
)
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class EngineModulesTests(unittest.TestCase):
    def test_matching_modules(self):
        verifier.check_engine_modules(set(verifier.ENGINE_MODULES), "test")

    def test_missing_and_unexpected_modules(self):
        modules = (verifier.ENGINE_MODULES - {"encode.mjs"}) | {"unexpected.mjs"}
        with self.assertRaisesRegex(ValueError, r"missing: \['encode.mjs'\].*unexpected: \['unexpected.mjs'\]"):
            verifier.check_engine_modules(modules, "test")


if __name__ == "__main__":
    unittest.main()
