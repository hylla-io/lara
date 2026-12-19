"""Command line: python -m fundera [--host 127.0.0.1] [--port 8791].

FUNDERA_SECRET (at least 32 characters) is required. --insecure-no-secret runs
without one, with /lean/check off.
"""

from __future__ import annotations

import argparse
import ipaddress
import logging
import os
import signal
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import FrameType

from .app import MIN_SECRET_LENGTH, App, loopback_hosts
from .engine import ProcessEngine
from .lean import LeanConfig, LeanService, SubprocessRunner
from .server import HEAD_SECONDS, MAX_CONNECTIONS, PENDING_CONNECTIONS, REQUEST_SECONDS, Limits, serve


class StartupError(ValueError):
    """The settings are not safe to start with; the message says why."""


@dataclass(frozen=True)
class Settings:
    host: str
    port: int
    secret: str | None
    allowed_hosts: frozenset[str]
    allowed_origins: frozenset[str]
    lean_enabled: bool
    warning: str | None


def is_loopback(host: str) -> bool:
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="fundera", description="Local math service.")
    p.add_argument("--host", default="127.0.0.1", help="address to bind (default 127.0.0.1; loopback only)")
    p.add_argument("--port", type=int, default=8791)
    p.add_argument("--workers", type=int, default=int(os.environ.get("FUNDERA_WORKERS", "2")))
    p.add_argument("--timeout", type=float, default=float(os.environ.get("FUNDERA_TIMEOUT", "10")))
    p.add_argument("--wait", type=float, default=5.0, help="seconds a math request waits for a free worker")
    p.add_argument("--max-connections", type=int, default=MAX_CONNECTIONS, help="requests with the secret served at once")
    p.add_argument("--pending-connections", type=int, default=PENDING_CONNECTIONS,
                   help="connections still sending their headers; when full, the oldest is dropped")
    p.add_argument("--head-timeout", type=float, default=HEAD_SECONDS,
                   help="seconds, in total, for the request line and headers")
    p.add_argument("--request-timeout", "--socket-timeout", dest="request_timeout", type=float, default=REQUEST_SECONDS,
                   help="seconds, in total, for the body of a request with the secret")
    p.add_argument("--worker-memory-mb", type=int, default=2048, help="address-space cap per math worker (Linux only)")
    p.add_argument("--allow-origin", action="append", default=[], help="a browser origin allowed to call (repeatable)")
    p.add_argument("--allow-non-loopback", action="store_true", help="bind a non-loopback --host (needs a secret)")
    p.add_argument("--insecure-no-secret", action="store_true", help="run without FUNDERA_SECRET; turns /lean/check off")
    p.add_argument("--lean-allow-eval", action="store_true", help='let requests with "allow_eval": true run #eval and the like')
    p.add_argument("--lean-unsandboxed", action="store_true", help="run Lean with no sandbox where sandbox-exec is missing")
    p.add_argument("--lean-queue", type=int, default=4, help="Lean checks that may wait for the one running")
    return p


def settings(args: argparse.Namespace, env: Mapping[str, str]) -> Settings:
    """Checks the safety settings. Raises StartupError; never puts the secret in a message."""
    secret = env.get("FUNDERA_SECRET") or None
    if args.insecure_no_secret:
        secret = None
    elif secret is None:
        raise StartupError(
            f"FUNDERA_SECRET is not set. Set it to a random value of at least {MIN_SECRET_LENGTH} characters, "
            "or pass --insecure-no-secret (which also turns /lean/check off)."
        )
    elif len(secret) < MIN_SECRET_LENGTH:
        raise StartupError(f"FUNDERA_SECRET is shorter than {MIN_SECRET_LENGTH} characters.")
    hosts = set(loopback_hosts(args.port))
    warning = None
    if not is_loopback(args.host):
        if not args.allow_non_loopback:
            raise StartupError(f"--host {args.host} is not a loopback address; pass --allow-non-loopback to bind it.")
        if secret is None:
            raise StartupError("a non-loopback --host needs FUNDERA_SECRET; --insecure-no-secret is refused there.")
        name = f"[{args.host}]" if ":" in args.host else args.host
        hosts.add(f"{name.lower()}:{args.port}")
        warning = f"warning: fundera listens on {args.host}, which other machines can reach."
    return Settings(
        host=args.host,
        port=args.port,
        secret=secret,
        allowed_hosts=frozenset(hosts),
        allowed_origins=frozenset(args.allow_origin),
        lean_enabled=secret is not None,
        warning=warning,
    )


def main(argv: list[str] | None = None) -> None:
    args = parser().parse_args(argv)
    try:
        chosen = settings(args, os.environ)
    except StartupError as err:
        print(f"fundera: {err}", file=sys.stderr)
        raise SystemExit(2) from None
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    if chosen.warning:
        print(chosen.warning, file=sys.stderr)
    signal.signal(signal.SIGTERM, _stop)

    lean = None
    if chosen.lean_enabled:
        project = os.environ.get("FUNDERA_LEAN_PROJECT")
        lean_timeout = float(os.environ.get("FUNDERA_LEAN_TIMEOUT", "60"))
        lean = LeanService(
            runner=SubprocessRunner(),
            config=LeanConfig(
                project_dir=Path(project) if project else None,
                timeout_seconds=lean_timeout,
                unsandboxed=args.lean_unsandboxed,
                allow_eval=args.lean_allow_eval,
                queue_limit=args.lean_queue,
                wait_seconds=lean_timeout * 2,
            ),
        )
        # Found once: /health shows these and must not start programs on every call.
        tools = lean.tools()
        # Mathlib is loaded once now, in the background, so the first real check is not the slow
        # one; /health says "warm": "warming" until it is done.
        if tools.get("lean", {}).get("found"):
            lean.warm_in_background()
    engine = ProcessEngine(
        workers=args.workers,
        timeout_seconds=args.timeout,
        wait_seconds=args.wait,
        memory_bytes=args.worker_memory_mb * 1024 * 1024 if args.worker_memory_mb > 0 else None,
    )
    if not engine.memory_cap_enforced:
        logging.getLogger("fundera").info("note: this platform does not enforce the worker memory cap")
    app = App(
        engine=engine,
        lean=lean,
        secret=chosen.secret,
        allowed_hosts=chosen.allowed_hosts,
        allowed_origins=chosen.allowed_origins,
    )
    try:
        limits = Limits(
            head_seconds=args.head_timeout,
            request_seconds=args.request_timeout,
            pending=args.pending_connections,
            max_connections=args.max_connections,
        )
        serve(app, host=chosen.host, port=chosen.port, limits=limits)
    except KeyboardInterrupt:
        pass
    finally:
        engine.close()


def _stop(_signum: int, _frame: FrameType | None) -> None:
    # Unwinds to the finally in main so the worker processes are stopped too.
    raise SystemExit(0)


if __name__ == "__main__":
    main()
