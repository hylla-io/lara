"""Hand-written fakes for the network edge: a socket that plays a script, and a clock."""

from __future__ import annotations

from collections.abc import Sequence


class FakeClock:
    def __init__(self, now: float = 1000.0) -> None:
        self.now = now

    def monotonic(self) -> float:
        return self.now


class ScriptedConn:
    """Plays a script: bytes arrive at once; a float is that many seconds of silence.

    A silence longer than the timeout the reader set raises TimeoutError after the
    timeout, as a socket does. After the script the peer is closed (recv gives b""),
    or, with hang=True, silent for ever.
    """

    def __init__(self, clock: FakeClock, script: Sequence[bytes | float], *, hang: bool = False) -> None:
        self.clock = clock
        self.script: list[bytes | float] = list(script)
        self.hang = hang
        self.timeout: float | None = None
        self.timeouts: list[float | None] = []
        self.sent = bytearray()
        self.shut_down = False
        self.recv_calls = 0

    def settimeout(self, value: float | None) -> None:
        self.timeout = value
        self.timeouts.append(value)

    def recv(self, size: int) -> bytes:
        self.recv_calls += 1
        while True:
            if self.shut_down:
                return b""
            if not self.script:
                if not self.hang:
                    return b""
                assert self.timeout is not None, "a reader with no timeout would wait for ever"
                self.script.append(float("inf"))
            step = self.script[0]
            if isinstance(step, float):
                self.script.pop(0)
                self._wait(step)
                continue
            data, rest = step[:size], step[size:]
            if rest:
                self.script[0] = rest
            else:
                self.script.pop(0)
            return data

    def _wait(self, seconds: float) -> None:
        if self.timeout is not None and seconds >= self.timeout:
            self.clock.now += self.timeout
            self.script.insert(0, seconds - self.timeout)
            raise TimeoutError("timed out")
        self.clock.now += seconds

    def sendall(self, data: bytes) -> None:
        self.sent.extend(data)

    def shutdown(self, _how: object) -> None:
        self.shut_down = True

    def close(self) -> None:
        pass

    def status(self) -> int:
        return int(bytes(self.sent).split(b" ", 2)[1])
