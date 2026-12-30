import asyncio
import json
import socket
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from src.relay import Relay, panel_mode

HELLO = b"\x16hello"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def can_bind(port):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


async def until(check, seconds=5):
    async with asyncio.timeout(seconds):
        while not check():
            await asyncio.sleep(0.005)


class RelayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.mode = "esp32"
        self.lines = []
        self.connections = 0
        self.polls = 0
        self.writers = []

        async def echo(reader, writer):
            self.connections += 1
            self.writers.append(writer)
            try:
                while data := await reader.read(65536):
                    writer.write(data)
                    await writer.drain()
            except OSError:
                pass
            writer.close()

        self.broker = await asyncio.start_server(echo, "127.0.0.1", 0)
        self.task = None

    async def asyncTearDown(self):
        await self.stop()
        for writer in self.writers:
            writer.transport.abort()
        self.broker.close()

    def source(self):
        self.polls += 1
        if isinstance(self.mode, Exception):
            raise self.mode
        return self.mode

    async def start(self, listen="127.0.0.1", **options):
        options = {"poll": 0.02, "retry": 0.02, "check": 0.02, "first_byte": 0.1, **options}
        self.relay = Relay(listen, free_port(), "127.0.0.1", self.broker.sockets[0].getsockname()[1],
                           self.source, out=self.lines.append, **options)
        self.task = asyncio.create_task(self.relay.run())
        if listen == "127.0.0.1" and self.mode == "esp32":
            await until(lambda: self.relay.server)

    async def stop(self):
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)

    async def polled(self, count=2):
        """Waits until the mode was read "count" more times, so the relay has acted on it."""
        target = self.polls + count
        await until(lambda: self.polls >= target)

    async def client(self, first=HELLO):
        reader, writer = await asyncio.open_connection("127.0.0.1", self.relay.port)
        self.writers.append(writer)
        writer.write(first)
        return reader, writer

    async def echoed(self):
        reader, writer = await self.client()
        self.assertEqual(await asyncio.wait_for(reader.readexactly(len(HELLO)), 5), HELLO)
        return reader, writer

    async def assert_dropped(self, reader):
        try:
            self.assertEqual(await asyncio.wait_for(reader.read(), 5), b"")
        except ConnectionError:
            pass

    async def test_bytes_pass_unchanged_and_each_end_closes_the_other(self):
        await self.start()
        reader, writer = await self.client()
        block = bytes(range(256)) * 4096
        writer.write(block)
        writer.write_eof()
        received = await asyncio.wait_for(reader.read(), 10)
        self.assertEqual(received, HELLO + block)
        await until(lambda: not self.relay.clients)
        self.assertEqual(self.lines[-2:], ["127.0.0.1 connected", "127.0.0.1 disconnected"])

        reader, _ = await self.echoed()  # now the broker closes first
        port = self.broker.sockets[0].getsockname()[1]
        for writer in self.writers:
            if writer.get_extra_info("sockname")[1] == port:
                writer.close()
        await self.assert_dropped(reader)

    async def test_listens_only_in_esp32_mode(self):
        self.mode = "virtual"
        await self.start()
        await self.polled()
        self.assertIsNone(self.relay.server)
        self.mode = "esp32"
        await until(lambda: self.relay.server)
        reader, _ = await self.echoed()
        self.mode = "virtual"
        await self.assert_dropped(reader)
        await until(lambda: not self.relay.clients)
        self.assertIn("Relay closed", self.lines)
        for value in ("virtual", "ESP32", "esp32 ", None, True):
            self.mode = value
            await self.polled()
            self.assertIsNone(self.relay.server, value)
        self.assertTrue(can_bind(self.relay.port))

    async def test_no_tls_byte_and_idle_connections_are_closed(self):
        await self.start()
        probes, listening = [], self.relay.listening

        async def counted():
            probes.append(None)
            return await listening()

        self.relay.listening = counted
        silent, _ = await self.client(b"")
        plain, _ = await self.client(b"GET / HTTP/1.1\r\n")
        await self.assert_dropped(plain)
        await self.assert_dropped(silent)
        seen = len(probes)
        await until(lambda: len(probes) >= seen + 2)  # the listener tests must not reach the broker either
        self.assertEqual(self.connections, 0)
        self.relay.idle = 0.1
        reader, _ = await self.echoed()
        await self.assert_dropped(reader)

    async def test_time_request(self):
        await self.start()
        nonce = bytes(range(16))
        before = time.time_ns() // 1_000_000
        reader, _ = await self.client(b"T" + nonce)
        answer = await asyncio.wait_for(reader.read(), 5)
        self.assertEqual((answer[:16], len(answer)), (nonce, 24))
        self.assertTrue(before - 50 <= int.from_bytes(answer[16:], "big") <= time.time_ns() // 1_000_000 + 50)
        reader, _ = await self.client(b"T" + nonce[:15])  # never completed
        await self.assert_dropped(reader)
        self.assertEqual(self.connections, 0)
        self.assertEqual(self.lines.count("127.0.0.1 asked for the time"), 1)

    async def test_only_the_board_is_accepted(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path, found = Path(folder.name) / "esp32_mac.txt", [None]

        def lookup(address):
            if isinstance(found[0], Exception):
                raise found[0]
            return found[0]

        await self.start(mac_file=path, lookup=lookup)

        async def accepted_and_closed():
            _, writer = await self.echoed()
            writer.close()
            await until(lambda: not self.relay.clients)

        await accepted_and_closed()  # no file: everybody
        board, other = "02:00:00:00:00:0a", "02:00:00:00:00:0b"
        for text, mac, accepted in ((board, other, False), (board, None, False), (board, OSError(), False),
                                    ("", None, False), (board.upper() + "\n", board, True),
                                    (other, board, False)):  # the changed file counts at once
            with self.subTest(text=text, mac=mac):
                path.write_text(text)
                found[0] = mac
                if accepted:
                    await accepted_and_closed()
                else:
                    reader, _ = await self.client()
                    await self.assert_dropped(reader)
                    await until(lambda: not self.relay.clients)
        self.assertEqual(self.connections, 2)
        self.assertEqual(self.lines.count("refused: not the board"), 1)

    async def test_connection_limits(self):
        for name, options, accepted in (("per client", {}, 2), ("in total", {"max_per_client": 10}, 4)):
            with self.subTest(name):
                await self.stop()
                self.connections = 0
                self.lines.clear()
                await self.start(**options)
                for _ in range(accepted):
                    await self.echoed()
                for _ in range(3):
                    reader, _ = await self.client()
                    await self.assert_dropped(reader)
                self.assertEqual(self.connections, accepted)
                self.assertEqual(self.lines.count("refused: too many connections"), 1)

    async def test_three_failed_polls_close(self):
        await self.start()
        reader, writer = await self.echoed()
        third, failures = threading.Event(), []
        self.addCleanup(third.set)

        def failing():
            if len(failures) == 2:
                third.wait(2)  # holds the third poll while two failures are checked
            failures.append(None)
            raise OSError("panel down")

        self.relay.mode_source = failing
        await until(lambda: len(failures) == 2)
        writer.write(b"x")
        self.assertEqual(await asyncio.wait_for(reader.readexactly(1), 5), b"x")
        third.set()
        await self.assert_dropped(reader)
        self.assertIsNone(self.relay.server)
        self.relay.mode_source = self.source
        await until(lambda: self.relay.server)

    async def test_listener_comes_back_after_a_missing_address_and_when_dead(self):
        await self.start(listen="192.0.2.1")  # documentation address, never local
        await self.polled(5)
        self.assertIsNone(self.relay.server)
        self.assertEqual(len(self.lines), 1)
        self.relay.listen = "127.0.0.1"
        await until(lambda: self.relay.server)
        await self.echoed()

        loop = asyncio.get_running_loop()
        connect, dead = loop.sock_connect, self.relay.server

        async def refused_at_once(sock, address):  # Windows retries a refused connect until the 1 s limit
            if not dead.is_serving():
                raise ConnectionRefusedError
            await connect(sock, address)

        with patch.object(loop, "sock_connect", refused_at_once):
            dead.close()
            await until(lambda: self.relay.server not in (None, dead))
        await self.echoed()
        self.assertEqual(self.connections, 2)


class PanelTests(unittest.IsolatedAsyncioTestCase):
    async def answer(self, status, body):
        async def serve(reader, writer):
            await reader.readuntil(b"\r\n\r\n")
            writer.write(f"HTTP/1.1 {status}\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n{body}".encode())
            await writer.drain()
            writer.close()

        server = await asyncio.start_server(serve, "127.0.0.1", 0)
        read = panel_mode(f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/api/state")
        try:
            return await asyncio.to_thread(read)
        finally:
            server.close()

    async def test_mode_is_read_and_bad_answers_raise(self):
        self.assertEqual(await self.answer("200 OK", json.dumps({"mode": "esp32"})), "esp32")
        self.assertIsNone(await self.answer("200 OK", "{}"))
        for status, body in (("500 Error", "{}"), ("200 OK", "not json"), ("200 OK", "[]")):
            with self.subTest(body=body, status=status), self.assertRaises(Exception):
                await self.answer(status, body)


if __name__ == "__main__":
    unittest.main()
