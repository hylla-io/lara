"""HTTP/1.1 on a socket, read against a total deadline rather than a per-read timeout.

A per-read timeout lets a client that sends one byte just inside each timeout hold a
connection for ever. Here every read gets only the time left until one deadline, so
a connection costs at most that long, however the client paces its bytes.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from http import HTTPStatus
from typing import Protocol

MAX_HEAD_BYTES = 16_384
_CHUNK = 4096
# Headers a request may carry once: two copies could tell two readers different things.
_SINGLE = frozenset({"host", "content-length", "content-type", "origin", "x-fundera-secret", "transfer-encoding"})


class Clock(Protocol):
    def monotonic(self) -> float: ...


class SystemClock:
    def monotonic(self) -> float:
        return time.monotonic()


class Conn(Protocol):
    """The part of a socket the server uses; tests use a hand-written fake."""

    def recv(self, size: int) -> bytes: ...

    def sendall(self, data: bytes) -> None: ...

    def settimeout(self, value: float | None) -> None: ...


class TooSlow(Exception):
    """The deadline passed before the client sent what it had to."""


class ClosedEarly(Exception):
    """The client closed the connection before the request was complete."""


class BadRequest(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


@dataclass(frozen=True)
class Head:
    method: str
    path: str
    headers: dict[str, str]


def recv_before(conn: Conn, deadline: float, clock: Clock, size: int = _CHUNK) -> bytes:
    left = deadline - clock.monotonic()
    if left <= 0:
        raise TooSlow()
    conn.settimeout(left)
    try:
        return conn.recv(size)
    except TimeoutError:
        raise TooSlow() from None


def read_head(conn: Conn, *, deadline: float, clock: Clock) -> tuple[bytes, bytes]:
    """The bytes before the blank line that ends the headers, and any bytes after it."""
    buffer = bytearray()
    while True:
        end = buffer.find(b"\r\n\r\n")
        if end >= 0:
            if end > MAX_HEAD_BYTES:
                break
            return bytes(buffer[:end]), bytes(buffer[end + 4 :])
        if len(buffer) > MAX_HEAD_BYTES:
            break
        chunk = recv_before(conn, deadline, clock)
        if not chunk:
            raise ClosedEarly()
        buffer += chunk
    raise BadRequest(431, f"the request line and headers must be at most {MAX_HEAD_BYTES} bytes")


def parse_head(raw: bytes) -> Head:
    lines = raw.decode("latin-1").split("\r\n")
    parts = lines[0].split(" ")
    if len(parts) != 3 or not parts[0].isalpha() or not parts[1].startswith("/") or parts[2] not in ("HTTP/1.0", "HTTP/1.1"):
        raise BadRequest(400, "malformed request line")
    headers: dict[str, str] = {}
    names: dict[str, str] = {}
    for line in lines[1:]:
        name, colon, value = line.partition(":")
        if not colon or not name or name != name.strip() or " " in name or "\t" in name:
            raise BadRequest(400, "malformed header line")
        key = name.lower()
        if key in names:
            if key in _SINGLE:
                raise BadRequest(400, f"the {name} header is given twice")
            headers[names[key]] += ", " + value.strip()
        else:
            names[key] = name
            headers[name] = value.strip()
    if "transfer-encoding" in names:
        raise BadRequest(411, "send the body with Content-Length; chunked bodies are not accepted")
    return Head(parts[0], parts[1], headers)


def content_length(headers: dict[str, str], limit: int) -> int:
    value = next((v for k, v in headers.items() if k.lower() == "content-length"), "0")
    if not value.isdigit():
        raise BadRequest(400, "Content-Length must be a number")
    length = int(value)
    if length > limit:
        raise BadRequest(413, f"body must be 0 to {limit} bytes")
    return length


def read_body(conn: Conn, start: bytes, length: int, *, deadline: float, clock: Clock) -> bytes:
    body = bytearray(start[:length])
    while len(body) < length:
        chunk = recv_before(conn, deadline, clock, min(_CHUNK * 16, length - len(body)))
        if not chunk:
            raise ClosedEarly()
        body += chunk
    return bytes(body)


def response_bytes(status: int, body: bytes, extra: tuple[tuple[str, str], ...] = ()) -> bytes:
    try:
        reason = HTTPStatus(status).phrase
    except ValueError:
        reason = "Status"
    lines = [f"HTTP/1.1 {status} {reason}", "Content-Type: application/json", f"Content-Length: {len(body)}", "Connection: close"]
    lines += [f"{name}: {value}" for name, value in extra]
    return ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1") + body
