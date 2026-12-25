import json
import unittest
from unittest.mock import patch

from src import simulator


class Info:
    def __init__(self, published):
        self.published = published

    def wait_for_publish(self, timeout=None):
        pass

    def is_published(self):
        return self.published


class Client:
    """Connected for each sample as listed; "slow" means no answer within the timeout."""

    def __init__(self, states):
        self.states, self.sent, self.settings = list(states), 0, {}

    def __getattr__(self, name):
        return lambda *args: self.settings.__setitem__(name, args)

    def is_connected(self):
        return bool(self.states[0])

    def publish(self, topic, payload, qos):
        self.sent += 1
        return Info(self.states[0] != "slow")


class SimulatorTests(unittest.TestCase):
    def test_only_published_readings_are_printed_as_readings(self):
        client = Client([True, False, "slow", True])
        lines = []

        def sleep(seconds):
            client.states.pop(0)
        env = {"LAB1_BASELINE": "1", "MAX_SAMPLES": "4", "DEVICE_ID": "sensor01"}
        with patch.dict("os.environ", env), patch.object(simulator.mqtt, "Client", return_value=client), \
                patch.object(simulator.time, "sleep", sleep), patch("builtins.print", lambda *a, **k: lines.append(" ".join(map(str, a)))):
            simulator.main()
        self.assertEqual(client.sent, 3)
        self.assertEqual([line.startswith("{") for line in lines], [True, False, False, True])
        self.assertEqual(json.loads(lines[0])["device"], "sensor01")
        self.assertEqual(client.settings["reconnect_delay_set"], (1, 15))
        self.assertEqual(client.settings["max_queued_messages_set"], (1,))


if __name__ == "__main__":
    unittest.main()
