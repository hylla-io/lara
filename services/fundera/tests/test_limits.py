import threading

import pytest

from fundera.engine import ProcessEngine
from fundera.errors import Busy
from fundera.limits import Gate, apply_memory_cap


def test_gate_refuses_at_once_when_the_queue_is_full() -> None:
    gate = Gate(slots=1, queue_limit=0, wait_seconds=60, name="Lean")
    with gate.enter():
        with pytest.raises(Busy, match="queue is full"):
            with gate.enter():
                pass
    with gate.enter():  # the slot is free again
        pass


def test_gate_wait_limit() -> None:
    gate = Gate(slots=1, queue_limit=1, wait_seconds=0, name="Lean")
    with gate.enter():
        with pytest.raises(Busy, match="no free slot within 0 seconds"):
            with gate.enter():
                pass
        assert gate.waiting == 0


def test_gate_queues_one_and_refuses_the_next() -> None:
    gate = Gate(slots=1, queue_limit=1, wait_seconds=600, name="Lean")
    order: list[str] = []
    with gate.enter():
        def waiter() -> None:
            with gate.enter():
                order.append("waiter ran")

        thread = threading.Thread(target=waiter)
        thread.start()
        with gate.queued:
            gate.queued.wait_for(lambda: gate._waiting == 1)
        with pytest.raises(Busy, match="queue is full"):
            with gate.enter():
                pass
        order.append("holder done")
    thread.join()
    assert order == ["holder done", "waiter ran"]


def test_engine_waits_only_so_long_for_a_worker() -> None:
    engine = ProcessEngine(workers=0, wait_seconds=0)
    try:
        with pytest.raises(Busy, match="no free math worker"):
            engine.run("simplify", {"expr": "x"})
    finally:
        engine.close()


def test_memory_cap_off_is_not_enforced() -> None:
    assert apply_memory_cap(None) is False
    assert apply_memory_cap(0) is False
