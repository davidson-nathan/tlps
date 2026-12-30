import unittest
from unittest.mock import patch

import marketplace as m


class MarketplaceTests(unittest.TestCase):
    def setUp(self):
        self.files = {t: t for t in m.TARGETS}
        for method in ("available", "upload", "time"):
            mock = patch.object(m, method)
            setattr(self, method, mock.start())
            self.addCleanup(mock.stop)

    def run_release(self):
        m.publish("sample", "1.2.3", self.files)

    def test_sequential(self):
        self.available.side_effect = [True] + [False, False, True] * 4 + [True] * 5
        self.run_release()
        self.assertEqual(
            [call.args[0] for call in self.upload.call_args_list], list(m.TARGETS[1:])
        )

    def test_never_visible(self):
        self.available.return_value = False
        with self.assertRaises(RuntimeError):
            self.run_release()
        self.upload.assert_called_once()
        self.assertEqual(self.time.sleep.call_count, len(m.DELAYS))

    def test_retry_checks_availability(self):
        self.upload.side_effect = ConnectionError
        self.available.side_effect = [False] + [True] * 10
        self.run_release()
        self.upload.assert_called_once()

    def test_transient_limit(self):
        self.available.return_value = False
        self.upload.side_effect = ConnectionError
        with self.assertRaises(ConnectionError):
            self.run_release()
        self.assertEqual(self.upload.call_count, 3)

    def test_final_inventory(self):
        self.available.side_effect = [True] * 9 + [False]
        with self.assertRaises(RuntimeError):
            self.run_release()

    def test_wrong_architecture(self):
        with self.assertRaises(ValueError):
            m.check_binary(b"\x7fELF\x02\x01" + bytes(12) + b"\xb7\0", "linux-x64")


class GalleryTests(unittest.TestCase):
    def gallery(self, version="1.2.3", target="linux-x64"):
        extension = {
            "publisher": {"publisherName": "nathansan"},
            "extensionName": "cfx",
            "versions": [{"version": version, "targetPlatform": target}],
        }
        return m.json.dumps({"results": [{"extensions": [extension]}]}).encode()

    def vsix(self, target="linux-x64"):
        package = m.io.BytesIO()
        with m.zipfile.ZipFile(package, "w") as archive:
            archive.writestr(
                "extension.vsixmanifest",
                f'<Metadata><Identity Publisher="nathansan" Id="cfx" Version="1.2.3" TargetPlatform="{target}"/></Metadata>',
            )
            archive.writestr(
                "extension/package.json",
                '{"name":"cfx","publisher":"nathansan","version":"1.2.3"}',
            )
            archive.writestr(
                "extension/bin/cfx", b"\x7fELF\x02\x01" + bytes(12) + b"\x3e\0"
            )
        return package.getvalue()

    def test_exact_public_download(self):
        with patch.object(
            m, "fetch", side_effect=[self.gallery(), self.vsix()]
        ) as fetch:
            self.assertTrue(m.available("cfx", "1.2.3", "linux-x64"))
            self.assertTrue(
                fetch.call_args.args[0].endswith(
                    "/1.2.3/vspackage?targetPlatform=linux-x64"
                )
            )

    def test_other_versions_and_platforms_are_not_available(self):
        for listing in [self.gallery("1.2.2"), self.gallery(target="linux-arm64")]:
            with patch.object(m, "fetch", return_value=listing):
                self.assertFalse(m.available("cfx", "1.2.3", "linux-x64"))

    def test_wrong_download_target(self):
        with (
            patch.object(
                m, "fetch", side_effect=[self.gallery(), self.vsix("darwin-x64")]
            ),
            self.assertRaisesRegex(ValueError, "identity"),
        ):
            m.available("cfx", "1.2.3", "linux-x64")

    def test_retry_http_errors(self):
        for code, attempts in [(401, 1), (429, 4), (503, 4)]:
            error = m.urllib.error.HTTPError(m.GALLERY, code, "failed", {}, None)
            with (
                patch.object(m.urllib.request, "urlopen", side_effect=error) as request,
                patch.object(m.time, "sleep"),
            ):
                with self.assertRaises(m.urllib.error.HTTPError):
                    m.fetch(m.GALLERY)
                self.assertEqual(request.call_count, attempts)


if __name__ == "__main__":
    unittest.main()
