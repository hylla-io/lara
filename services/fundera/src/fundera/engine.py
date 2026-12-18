"""Runs operations in worker processes so a time limit can really stop them.

A SymPy call cannot be interrupted from another thread, so each request goes to
a warm worker process. When the time limit passes, that worker is killed and a
fresh one takes its place.
"""

from __future__ import annotations

import multiprocessing
import queue
import threading
from collections.abc import Mapping
from multiprocessing.connection import Connection
from typing import Any, Protocol

from .errors import Busy, ComputeError, ComputeTimeout, InputError
from .limits import apply_memory_cap


class Engine(Protocol):
    def run(self, operation: str, payload: Mapping[str, Any]) -> dict[str, Any]: ...


def _worker_main(conn: Connection, memory_bytes: int | None) -> None:
    # The cap comes first, before SymPy is imported; the parent learns whether it holds.
    conn.send(("ready", apply_memory_cap(memory_bytes)))
    from .ops import run_operation

    while True:
        try:
            operation, payload = conn.recv()
        except EOFError:
            return
        try:
            conn.send(("ok", run_operation(operation, payload)))
        except InputError as err:
            conn.send(("input", str(err)))
        except Exception as err:  # every failure goes back as a message, never kills the worker
            conn.send(("compute", f"{type(err).__name__}: {err}"))


class _Worker:
    def __init__(self, context: Any, memory_bytes: int | None) -> None:
        self.conn, child = context.Pipe()
        self.process = context.Process(target=_worker_main, args=(child, memory_bytes), daemon=True)
        self.process.start()
        child.close()
        self.memory_cap_enforced = False
        if self.conn.poll(60):
            kind, enforced = self.conn.recv()
            self.memory_cap_enforced = kind == "ready" and bool(enforced)

    def stop(self) -> None:
        self.process.kill()
        self.process.join(timeout=5)
        self.conn.close()


class ProcessEngine:
    """A fixed pool of worker processes with a per-request time limit.

    A request waits at most `wait_seconds` for a free worker (then Busy, HTTP 503).
    `memory_bytes` caps each worker's address space where the platform enforces it
    (Linux); on macOS the cap cannot be set and `memory_cap_enforced` is False.
    """

    def __init__(
        self,
        *,
        workers: int = 2,
        timeout_seconds: float = 10.0,
        wait_seconds: float = 5.0,
        memory_bytes: int | None = None,
    ) -> None:
        self._context = multiprocessing.get_context("spawn")
        self._timeout = timeout_seconds
        self._wait = wait_seconds
        self._memory = memory_bytes
        self._idle: queue.Queue[_Worker] = queue.Queue()
        self._lock = threading.Lock()
        self._closed = False
        self.memory_cap_enforced = False
        for _ in range(workers):
            worker = _Worker(self._context, memory_bytes)
            self.memory_cap_enforced = worker.memory_cap_enforced
            self._idle.put(worker)

    def run(self, operation: str, payload: Mapping[str, Any]) -> dict[str, Any]:
        try:
            worker = self._idle.get(timeout=self._wait)
        except queue.Empty:
            raise Busy(f"no free math worker within {self._wait:g} seconds; try again later") from None
        healthy = False
        try:
            worker.conn.send((operation, dict(payload)))
            if not worker.conn.poll(self._timeout):
                raise ComputeTimeout(f"stopped after the time limit of {self._timeout:g} seconds")
            kind, value = worker.conn.recv()
            healthy = True
        except (EOFError, BrokenPipeError, ConnectionResetError, OSError):
            raise ComputeError("the worker process failed; it was replaced") from None
        finally:
            self._return(worker, healthy)
        if kind == "ok":
            return value
        if kind == "input":
            raise InputError(value)
        raise ComputeError(value)

    def _return(self, worker: _Worker, healthy: bool) -> None:
        with self._lock:
            if self._closed:
                worker.stop()
                return
            if healthy:
                self._idle.put(worker)
                return
        worker.stop()
        self._idle.put(_Worker(self._context, self._memory))

    def close(self) -> None:
        with self._lock:
            self._closed = True
        while True:
            try:
                self._idle.get_nowait().stop()
            except queue.Empty:
                return
