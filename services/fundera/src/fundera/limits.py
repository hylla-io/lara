"""Admission limits: a fixed number of slots, a bounded queue and a wait limit."""

from __future__ import annotations

import resource
import threading
from collections.abc import Iterator
from contextlib import contextmanager

from .errors import Busy


class Gate:
    """At most `slots` holders at once; at most `queue_limit` waiting; each waits at most `wait_seconds`.

    A full queue is refused at once (Busy). A waiter that passes its wait limit is refused (Busy).
    """

    def __init__(self, *, slots: int, queue_limit: int, wait_seconds: float, name: str) -> None:
        if slots < 1 or queue_limit < 0 or wait_seconds < 0:
            raise ValueError("slots must be at least 1; queue_limit and wait_seconds at least 0")
        self._slots = threading.Semaphore(slots)
        self._lock = threading.Lock()
        self._waiting = 0
        self._queue_limit = queue_limit
        self._wait = wait_seconds
        self._name = name
        self.queued = threading.Condition(self._lock)

    @property
    def waiting(self) -> int:
        with self._lock:
            return self._waiting

    @contextmanager
    def enter(self) -> Iterator[None]:
        if not self._slots.acquire(blocking=False):
            with self._lock:
                if self._waiting >= self._queue_limit:
                    raise Busy(f"{self._name} is busy and its queue is full; try again later")
                self._waiting += 1
                self.queued.notify_all()
            try:
                got = self._slots.acquire(timeout=self._wait) if self._wait > 0 else self._slots.acquire(blocking=False)
            finally:
                with self._lock:
                    self._waiting -= 1
            if not got:
                raise Busy(f"{self._name} is busy: no free slot within {self._wait:g} seconds; try again later")
        try:
            yield
        finally:
            self._slots.release()


def apply_memory_cap(limit_bytes: int | None) -> bool:
    """Caps this process's address space. Returns True when the platform enforces the cap.

    Linux enforces RLIMIT_AS. macOS refuses to set it (ValueError) and has no other
    per-process memory cap, so there the answer is False and the cap is not applied.
    """
    if not limit_bytes:
        return False
    try:
        _soft, hard = resource.getrlimit(resource.RLIMIT_AS)
        cap = limit_bytes if hard == resource.RLIM_INFINITY else min(limit_bytes, hard)
        resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    except (ValueError, OSError):
        return False
    return resource.getrlimit(resource.RLIMIT_AS)[0] == cap
