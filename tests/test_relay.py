import asyncio
import json
import socket
import unittest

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
            await asyncio.sleep(0.02)


class RelayTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.mode = "esp32"
        self.lines = []
        self.connections = 0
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
        if self.task:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
        for writer in self.writers:
            writer.transport.abort()
        self.broker.close()

    def source(self):
        if isinstance(self.mode, Exception):
            raise self.mode
        return self.mode

    async def start(self, listen="127.0.0.1", **options):
        options = {"poll": 0.05, "retry": 0.1, "check": 0.1, "first_byte": 0.3, **options}
        self.relay = Relay(listen, free_port(), "127.0.0.1", self.broker.sockets[0].getsockname()[1],
                           self.source, out=self.lines.append, **options)
        self.task = asyncio.create_task(self.relay.run())
        if listen == "127.0.0.1" and self.mode == "esp32":
            await until(lambda: self.relay.server)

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

    async def test_bytes_pass_unchanged_both_ways(self):
        await self.start()
        reader, writer = await self.client()
        block = bytes(range(256)) * 4096
        writer.write(block)
        writer.write_eof()
        received = await asyncio.wait_for(reader.read(), 10)
        self.assertEqual(received, HELLO + block)
        await until(lambda: not self.relay.clients)
        self.assertEqual(self.lines[-2:], ["127.0.0.1 connected", "127.0.0.1 disconnected"])

    async def test_broker_closing_closes_client(self):
        await self.start()
        reader, _ = await self.echoed()
        port = self.broker.sockets[0].getsockname()[1]
        for writer in self.writers:
            if writer.get_extra_info("sockname")[1] == port:
                writer.close()
        await self.assert_dropped(reader)

    async def test_closed_mode_does_not_listen(self):
        self.mode = "virtual"
        await self.start()
        await asyncio.sleep(0.3)
        self.assertIsNone(self.relay.server)
        self.assertTrue(can_bind(self.relay.port))
        for value in ("ESP32", "esp32 ", None, True):
            self.mode = value
            await asyncio.sleep(0.15)
            self.assertIsNone(self.relay.server, value)

    async def test_switch_to_closed_drops_connection(self):
        await self.start()
        reader, _ = await self.echoed()
        self.mode = "virtual"
        await self.assert_dropped(reader)
        await until(lambda: not self.relay.clients)
        self.assertIsNone(self.relay.server)
        self.assertTrue(can_bind(self.relay.port))
        self.assertIn("Relay closed", self.lines)

    async def test_no_broker_connection_without_tls_byte(self):
        await self.start()
        silent, _ = await self.client(b"")
        plain, _ = await self.client(b"GET / HTTP/1.1\r\n")
        await self.assert_dropped(plain)
        await self.assert_dropped(silent)
        await asyncio.sleep(0.3)  # the listener tests must not reach the broker either
        self.assertEqual(self.connections, 0)

    async def test_idle_connection_is_closed(self):
        await self.start(idle=0.3)
        reader, _ = await self.echoed()
        await self.assert_dropped(reader)

    async def test_limit_per_client(self):
        await self.start()
        await self.echoed()
        await self.echoed()
        for _ in range(3):
            reader, _ = await self.client()
            await self.assert_dropped(reader)
        self.assertEqual(self.connections, 2)
        self.assertEqual(self.lines.count("refused: too many connections"), 1)

    async def test_limit_in_total(self):
        await self.start(max_per_client=10)
        for _ in range(4):
            await self.echoed()
        reader, _ = await self.client()
        await self.assert_dropped(reader)
        self.assertEqual(self.connections, 4)

    async def test_three_failed_polls_close(self):
        await self.start(poll=0.2)
        reader, writer = await self.echoed()
        self.mode = OSError("panel down")
        await asyncio.sleep(0.25)  # one or two failures
        writer.write(b"x")
        self.assertEqual(await asyncio.wait_for(reader.readexactly(1), 5), b"x")
        await self.assert_dropped(reader)
        self.assertIsNone(self.relay.server)
        self.mode = "esp32"
        await until(lambda: self.relay.server)

    async def test_listener_comes_back_after_missing_address(self):
        await self.start(listen="192.0.2.1")  # documentation address, never local
        await asyncio.sleep(0.5)
        self.assertIsNone(self.relay.server)
        self.assertEqual(len(self.lines), 1)
        self.relay.listen = "127.0.0.1"
        await until(lambda: self.relay.server)
        await self.echoed()

    async def test_dead_listener_is_replaced(self):
        await self.start()
        dead = self.relay.server
        dead.close()
        await until(lambda: self.relay.server not in (None, dead))
        await self.echoed()
        self.assertEqual(self.connections, 1)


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

    async def test_mode_is_read(self):
        self.assertEqual(await self.answer("200 OK", json.dumps({"mode": "esp32"})), "esp32")
        self.assertIsNone(await self.answer("200 OK", "{}"))

    async def test_bad_answers_raise(self):
        for status, body in (("500 Error", "{}"), ("200 OK", "not json"), ("200 OK", "[]")):
            with self.subTest(body=body, status=status), self.assertRaises(Exception):
                await self.answer(status, body)


if __name__ == "__main__":
    unittest.main()
