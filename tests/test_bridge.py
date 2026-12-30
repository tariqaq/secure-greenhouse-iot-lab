import json
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from src.bridge import Freshness, RateLimiter, validate_payload, watch_connection

class RateLimitTests(unittest.TestCase):
    def test_bucket_and_one_line_in_ten_seconds(self):
        now = [0.0]
        limiter = RateLimiter(clock=lambda: now[0])
        with patch("builtins.print") as out:
            self.assertEqual(sum(limiter.allow("sensor01") for _ in range(25)), 10)
            self.assertTrue(limiter.allow("sensor02"))
            out.assert_called_once_with("rejected or failed: rate limit exceeded, 1 dropped (device sensor01)", flush=True)
            now[0] = 10.0
            self.assertTrue(limiter.allow("sensor01"))
            out.assert_called_with("rejected or failed: rate limit exceeded, 14 dropped (device sensor01)", flush=True)
            self.assertEqual(out.call_count, 2)
            for _ in range(100):  # a normal load is not limited
                now[0] += 5
                self.assertTrue(limiter.allow("sensor03"))

class ValidationTests(unittest.TestCase):
    def test_only_a_valid_reading_of_its_own_topic_passes(self):
        data = {"device":"sensor01", "temperature":25, "hum":60, "unit":"C", "ts":1700000000}
        topic = "greenhouse/sensor01/telemetry"
        self.assertEqual(validate_payload(topic, json.dumps(dict(data, unexpected="ignored")), {"sensor01"}), data)
        cases = [("spoofed device", dict(data, device="sensor02")),
                 ("missing field", {k: v for k, v in data.items() if k != "hum"}),
                 ("humidity low", dict(data, hum=-1)), ("humidity high", dict(data, hum=101))]
        cases += [(f"{field} {value}", dict(data, **{field: value}))
                  for field in ("temperature", "hum", "ts") for value in (True, float("nan"), float("inf"))]
        cases = [(name, topic, json.dumps(case)) for name, case in cases]
        cases += [("other topic", "greenhouse/sensor02/telemetry", json.dumps(data)),
                  ("deep nesting", topic, "[" * 100000),
                  ("huge integer", topic, json.dumps(data).replace("25", "9" * 400, 1))]
        for name, where, raw in cases:
            with self.subTest(name), self.assertRaises(ValueError):
                validate_payload(where, raw, {"sensor01"})

class FreshnessTests(unittest.TestCase):
    def test_only_a_current_and_newer_reading_passes(self):
        freshness = Freshness(clock=lambda: 1000.0)
        reading = lambda ts, device="sensor01": {"device": device, "ts": ts}
        freshness.check(reading(990))
        freshness.check(reading(990))  # not stored, so it may be sent again
        freshness.stored(reading(990))
        for ts, device in ((990.5, "sensor01"), (940, "sensor02b"), (1010, "sensor02b")):
            with self.subTest(ts=ts):
                freshness.check(reading(ts, device))
        for ts, reason in ((990, "repeated"), (989, "repeated"), (939, "old"), (1011, "future")):
            with self.subTest(ts=ts), self.assertRaisesRegex(ValueError, reason):
                freshness.check(reading(ts))

class ConnectionTests(unittest.TestCase):
    def test_one_line_when_lost_back_or_refused(self):
        client = MagicMock()
        watch_connection(client)
        client.reconnect_delay_set.assert_called_once_with(1, 15)
        granted, refused = SimpleNamespace(is_failure=False), SimpleNamespace(is_failure=True)
        with patch("builtins.print") as out:
            client.on_connect(client, None, None, 0, None)
            client.subscribe.assert_called_once_with("greenhouse/+/telemetry", qos=1)
            client.on_subscribe(client, None, 1, [granted], None)
            out.assert_not_called()
            for _ in range(2):
                client.on_disconnect(client, None, None, 7, None)
                client.on_connect(client, None, None, 5, None)
            client.on_subscribe(client, None, 2, [refused], None)
            client.on_subscribe(client, None, 3, [granted], None)
            client.on_subscribe(client, None, 4, [refused], None)
        lines = [call.args[0] for call in out.call_args_list]
        self.assertEqual([line.split(":")[0] for line in lines],
                         ["MQTT connection lost", "MQTT connected", "MQTT subscribe failed"])
        self.assertFalse([line for line in lines if line.startswith(("forwarded ", "rejected or failed:"))])
        client = MagicMock()
        watch_connection(client)
        with patch("builtins.print") as out:
            client.on_connect(client, None, None, "Not authorized", None)
            out.assert_called_once_with("MQTT connection refused: Not authorized", flush=True)

if __name__ == "__main__": unittest.main()
