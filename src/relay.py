"""Carries TCP bytes from the hotspot to the MQTT broker while the web app is in ESP32 mode.

TLS stays between the board and the broker: this program holds no keys and reads no messages.
It also tells the board the time. With .local/esp32_mac.txt only the board is accepted.
"""

import argparse
import asyncio
import ctypes
import json
import socket
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

POLL = 1.0
RETRY = 2.0  # between attempts to listen
CHECK = 2.0  # between tests of the listener
FIRST_BYTE = 5.0
IDLE = 90.0
MAX_TOTAL = 4
MAX_PER_CLIENT = 2
TLS_HANDSHAKE = b"\x16"
TIME_REQUEST = b"T"  # followed by 16 random bytes, which the answer repeats
MAC_FILE = Path(__file__).resolve().parents[1] / ".local" / "esp32_mac.txt"
MAC_CACHE = 10.0


def arp_mac(address):
    """The MAC address of an IPv4 neighbour as Windows knows it, or None."""
    mac, size = (ctypes.c_ubyte * 6)(), ctypes.c_ulong(6)
    target = ctypes.c_ulong(int.from_bytes(socket.inet_aton(address), sys.byteorder))
    if ctypes.windll.iphlpapi.SendARP(target, 0, mac, ctypes.byref(size)) or size.value != 6:
        return None
    return bytes(mac).hex(":")


def panel_mode(url):
    """Returns a function that reads the mode from the Control Panel."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def read():
        try:
            with opener.open(url, timeout=2) as response:
                return json.load(response).get("mode")
        except urllib.error.HTTPError as error:
            error.close()
            raise

    return read


async def pipe(reader, writer, seen):
    loop = asyncio.get_running_loop()
    while data := await reader.read(65536):
        seen[0] = loop.time()
        writer.write(data)
        await writer.drain()
        seen[0] = loop.time()
    writer.write_eof()


class Relay:
    def __init__(self, listen, port, broker, broker_port, mode_source, *, poll=POLL, retry=RETRY, check=CHECK,
                 first_byte=FIRST_BYTE, idle=IDLE, max_total=MAX_TOTAL, max_per_client=MAX_PER_CLIENT, out=None,
                 mac_file=None, lookup=arp_mac):
        self.listen, self.port = listen, port
        self.broker, self.broker_port = broker, broker_port
        self.mode_source = mode_source
        self.poll, self.retry, self.check = poll, retry, check
        self.first_byte, self.idle = first_byte, idle
        self.max_total, self.max_per_client = max_total, max_per_client
        self.mac_file, self.lookup = mac_file, lookup
        self.boards = {}  # (address, MAC) that matched -> valid until
        self.out = out or (lambda line: print(line, flush=True))
        self.open = False
        self.server = None
        self.clients = {}  # task -> client address
        self.probe = None  # address of our own test connection
        self.probe_seen = asyncio.Event()
        self.said = {}

    def say(self, line, kind=None, limit=1):
        """Prints a line; lines of one kind are limited to `limit` in 10 seconds."""
        if kind:
            now = time.monotonic()
            start, count = self.said.get(kind, (now - 10, 0))
            if now - start >= 10:
                start, count = now, 0
            self.said[kind] = (start, count + 1)
            if count >= limit:
                return
        self.out(line)

    async def run(self):
        asyncio.get_running_loop().set_exception_handler(
            lambda loop, context: self.say(f'relay error: {context.get("message")}', "error"))
        poller = asyncio.create_task(self.watch_mode())
        try:
            await self.keep_listening()
        finally:
            poller.cancel()
            await asyncio.gather(poller, return_exceptions=True)
            await self.close()

    async def watch_mode(self):
        failures = 0
        while True:
            try:
                async with asyncio.timeout(3):
                    mode = await asyncio.to_thread(self.mode_source)
                failures = 0
                self.open = mode == "esp32"
            except Exception:  # any failed poll counts
                failures += 1
                if failures >= 3:
                    self.open = False
            await asyncio.sleep(self.poll)

    async def keep_listening(self):
        loop = asyncio.get_running_loop()
        next_try = 0.0
        waiting = False
        while True:
            now = loop.time()
            if not self.open:
                if self.server:
                    await self.close()
                next_try, waiting = 0.0, False
            elif not self.server and now >= next_try:
                try:
                    self.server = await self.start_listener()
                    self.port = self.server.sockets[0].getsockname()[1]
                    self.say(f"Relay open on {self.listen}:{self.port}")
                    waiting = False
                    next_try = loop.time() + self.check
                except OSError:
                    if not waiting:
                        self.say(f"Relay cannot listen on {self.listen}:{self.port}, retrying")
                        waiting = True
                    next_try = loop.time() + self.retry
            elif self.server and now >= next_try:
                if not await self.listening():
                    await self.close()
                next_try = loop.time() + (self.check if self.server else 0)
            await asyncio.sleep(min(0.2, self.poll))

    async def start_listener(self):
        # Bind here: asyncio would log a warning on every try for a missing address.
        sock = socket.socket()
        try:
            sock.bind((self.listen, self.port))
            return await asyncio.start_server(self.accept, sock=sock)
        except BaseException:
            sock.close()
            raise

    async def listening(self):
        """Connects to our own listener. Windows keeps a dead one after the hotspot was off."""
        with socket.socket() as probe:
            probe.setblocking(False)
            try:
                probe.bind((self.listen, 0))
                self.probe = probe.getsockname()
                self.probe_seen.clear()
                async with asyncio.timeout(1):
                    await asyncio.get_running_loop().sock_connect(probe, (self.listen, self.port))
                    await self.probe_seen.wait()
                return True
            except OSError:  # includes the timeout
                return False

    async def close(self):
        if self.server:
            self.server.close()
            self.server = None
            self.say("Relay closed")
        tasks = list(self.clients)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def accept(self, reader, writer):
        peer = writer.get_extra_info("peername")
        if peer and peer == self.probe:
            self.probe_seen.set()
            writer.close()
            return
        if not peer or not self.open or not self.server:
            writer.transport.abort()
            return
        address = peer[0]
        if len(self.clients) >= self.max_total or list(self.clients.values()).count(address) >= self.max_per_client:
            self.say("refused: too many connections", "refused")
            writer.transport.abort()
            return
        task = asyncio.create_task(self.serve(reader, writer, address))
        self.clients[task] = address

        def done(task):  # also runs for a task cancelled before it started
            writer.transport.abort()
            self.clients.pop(task, None)

        task.add_done_callback(done)

    async def is_board(self, address):
        """True without a MAC file. A failed lookup counts as another device."""
        if not self.mac_file:
            return True
        try:
            wanted = self.mac_file.read_text("utf-8-sig").strip().lower()
        except FileNotFoundError:
            return True
        except (OSError, ValueError):
            return False
        if time.monotonic() < self.boards.get((address, wanted), 0):
            return True
        try:
            found = await asyncio.to_thread(self.lookup, address)
        except Exception:
            return False
        if found != wanted:
            return False
        self.boards[address, wanted] = time.monotonic() + MAC_CACHE
        return True

    async def serve(self, reader, writer, address):
        broker = None
        pipes = []
        try:
            if not await self.is_board(address):
                self.say("refused: not the board", "stranger")
                return
            async with asyncio.timeout(self.first_byte):
                first = await reader.read(1)
                if first == TIME_REQUEST:
                    nonce = await reader.readexactly(16)
            if first == TIME_REQUEST:
                writer.write(nonce + (time.time_ns() // 1_000_000).to_bytes(8, "big"))
                async with asyncio.timeout(2):
                    writer.close()
                    await writer.wait_closed()
                self.say(f"{address} asked for the time", "time", 10)
                return
            if first != TLS_HANDSHAKE:
                return
            try:
                async with asyncio.timeout(5):
                    broker_reader, broker = await asyncio.open_connection(self.broker, self.broker_port)
            except OSError:
                self.say("broker not reachable", "broker")
                return
            self.say(f"{address} connected", "connected", 10)
            broker.write(first)
            loop = asyncio.get_running_loop()
            seen = [loop.time()]
            pipes = [asyncio.create_task(pipe(reader, broker, seen)),
                     asyncio.create_task(pipe(broker_reader, writer, seen))]
            waiting = set(pipes)
            while waiting and (left := seen[0] + self.idle - loop.time()) > 0:
                done, waiting = await asyncio.wait(waiting, timeout=left, return_when=asyncio.FIRST_COMPLETED)
                if any(task.exception() for task in done):
                    break
            if not waiting:  # both sides finished: let the last bytes leave
                async with asyncio.timeout(2):
                    for stream in (broker, writer):
                        stream.close()
                        await stream.wait_closed()
        except (OSError, EOFError):  # EOFError: a time request cut short
            pass
        finally:
            for task in pipes:
                task.cancel()
            if broker:
                broker.transport.abort()
                self.say(f"{address} disconnected", "disconnected", 10)
            await asyncio.gather(*pipes, return_exceptions=True)


def main():
    parser = argparse.ArgumentParser(description="Relay from the hotspot to the MQTT broker")
    parser.add_argument("--listen", default="192.168.137.1")
    parser.add_argument("--port", type=int, default=18883)
    parser.add_argument("--broker", default="192.168.56.1")
    parser.add_argument("--broker-port", type=int, default=8883)
    parser.add_argument("--panel", default="http://127.0.0.1:8788/api/state")
    args = parser.parse_args()

    async def start():
        await Relay(args.listen, args.port, args.broker, args.broker_port, panel_mode(args.panel),
                    mac_file=MAC_FILE).run()

    try:
        asyncio.run(start())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
