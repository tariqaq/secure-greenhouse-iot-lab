import json
import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from src.bridge import RateLimiter, validate_payload, watch_connection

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
    def test_normal_load_is_not_limited(self):
        now = [0.0]
        limiter = RateLimiter(clock=lambda: now[0])
        for _ in range(100):
            now[0] += 5
            self.assertTrue(limiter.allow("sensor01"))

class ValidationTests(unittest.TestCase):
    def setUp(self):
        self.data = {"device":"sensor01", "temperature":25, "hum":60, "unit":"C", "ts":1700000000}
    def validate(self, data, topic="greenhouse/sensor01/telemetry"):
        return validate_payload(topic, json.dumps(data), {"sensor01"})
    def test_extra_stripped(self):
        self.data["unexpected"] = "ignored"
        self.assertNotIn("unexpected", self.validate(self.data))
    def test_spoof_rejected(self):
        self.data["device"] = "sensor02"
        with self.assertRaises(ValueError): self.validate(self.data)
    def test_bad_numeric_values(self):
        for field in ("temperature", "hum", "ts"):
            for value in (True, float("nan"), float("inf")):
                with self.subTest(field=field, value=value):
                    data = dict(self.data, **{field:value})
                    with self.assertRaises(ValueError): self.validate(data)
    def test_hostile_json_is_rejected_not_raised(self):
        for raw in ("[" * 100000, json.dumps(self.data).replace("25", "9" * 400, 1)):
            with self.assertRaises(ValueError): validate_payload("greenhouse/sensor01/telemetry", raw, {"sensor01"})
    def test_humidity_bounds(self):
        for value in (-1, 101):
            with self.assertRaises(ValueError): self.validate(dict(self.data, hum=value))
    def test_missing_and_wrong_topic(self):
        del self.data["hum"]
        with self.assertRaises(ValueError): self.validate(self.data)
        with self.assertRaises(ValueError): self.validate(self.data, "greenhouse/sensor02/telemetry")

class ConnectionTests(unittest.TestCase):
    def test_one_line_when_lost_and_one_when_back(self):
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
    def test_refused_is_reported(self):
        client = MagicMock()
        watch_connection(client)
        with patch("builtins.print") as out:
            client.on_connect(client, None, None, "Not authorized", None)
            out.assert_called_once_with("MQTT connection refused: Not authorized", flush=True)

if __name__ == "__main__": unittest.main()
