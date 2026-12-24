"""Offline tests. Every HTTPS connection is replaced before running the CLI."""
import contextlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import estimate


class EstimateTest(unittest.TestCase):
    def setUp(self):
        patcher = patch("estimate.http.client.HTTPSConnection")
        self.server = patcher.start()
        self.addCleanup(patcher.stop)
        self.client = self.server.return_value
        self.response = self.client.getresponse.return_value
        self.response.status = 200
        self.response.getheader.return_value = "2"
        self.data = {
            "requested": 10, "in_index": 4, "previously_checked_empty": 3,
            "never_checked": 3, "would_bill_estimate": {"low": 3, "high": 4},
        }
        self.sample = Path(__file__).with_name("sample.csv")

    def run_cli(self, *args, key="offline-placeholder"):
        self.response.read.return_value = json.dumps({"data": self.data}).encode()
        output = io.StringIO()
        with patch.dict(os.environ, {"WALLETLINK_API_KEY": key}, clear=True), \
                patch("sys.argv", ["estimate.py", *map(str, args)]), \
                contextlib.redirect_stdout(output):
            estimate.main()
        return output.getvalue()

    def test_local_by_default_and_exclusive_export(self):
        self.assertIn("12 rows. 10 distinct wallets. 2 duplicates.", self.run_cli(self.sample))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "wallets.json"
            self.run_cli(self.sample, "--write-json", path)
            payload = json.loads(path.read_text())
            self.assertEqual(list(payload), ["wallets"])
            self.assertEqual(len(set(payload["wallets"])), 10)
            with self.assertRaises(FileExistsError):
                self.run_cli(self.sample, "--write-json", path)
        self.server.assert_not_called()

    def test_limits_and_columns(self):
        def rows(n):
            return io.StringIO("note,address\n" + "".join(
                f'"keep, private",0x{i:040x}\n' for i in range(n)
            ))
        for n in [10, 50]:
            wallets, count = estimate.read_wallets(rows(n), "address")
            self.assertEqual(len(wallets), count)
            self.assertEqual(count, n)
        for stream in [rows(9), rows(51), io.StringIO("address,address\n"),
                       io.StringIO("address\n0xbad\n"), io.StringIO("address\n\"oops")]:
            with self.assertRaises((ValueError, estimate.csv.Error)):
                estimate.read_wallets(stream, "address")
        self.server.assert_not_called()

    def test_send_requires_a_key_and_full_flag(self):
        for key in ("", "two words", "bad\r\nkey"):
            with self.assertRaisesRegex(ValueError, "WALLETLINK_API_KEY"):
                self.run_cli(self.sample, "--send", key=key)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.run_cli(self.sample, "--s")
        self.server.assert_not_called()

    def test_estimate_only_and_balance_warning(self):
        text = self.run_cli(self.sample, "--send")
        self.assertIn("3 of 10", text)
        self.assertIn("Stop here", text)
        self.assertNotIn("offline-placeholder", text)
        self.server.assert_called_once_with("walletlink.social", timeout=20)
        self.client.request.assert_called_once()
        method, path, body, headers = self.client.request.call_args.args
        self.assertEqual((method, path), ("POST", "/api/v1/estimate"))
        self.assertEqual(headers["Authorization"], "Bearer offline-placeholder")
        self.assertEqual(list(json.loads(body)), ["wallets"])
        self.assertEqual(len(json.loads(body)["wallets"]), 10)
        self.client.close.assert_called_once()

    def test_refuse_inconsistent_counts(self):
        for field, value in (("in_index", 1), ("requested", 11),
                             ("would_bill_estimate", {"low": 5})):
            with patch.dict(self.data, {field: value}), self.assertRaisesRegex(ValueError, "counts"):
                self.run_cli(self.sample, "--send")

    def test_no_redirect_or_automatic_retry(self):
        for status in (302, 401, 429, 503):
            self.response.status = status
            with self.assertRaises(ValueError):
                self.run_cli(self.sample, "--send")
        self.assertEqual(self.client.request.call_count, 4)


if __name__ == "__main__":
    unittest.main()
