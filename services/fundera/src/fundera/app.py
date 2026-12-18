"""HTTP-free request handling: a request in, a status and a JSON body out."""

from __future__ import annotations

import hmac
import json
import platform
from collections.abc import Mapping
from dataclasses import dataclass, field
from importlib.metadata import version
from typing import Any

from . import __version__
from .engine import Engine
from .errors import Busy, ComputeError, ComputeTimeout, InputError
from .lean import LeanService, LeanUnavailable
from .parsing import MAX_EXPR_LENGTH

SECRET_HEADER = "x-fundera-secret"
MAX_BODY_BYTES = 256_000
MAX_STEPS = 50
LEAN_ROUTES = ("/lean/check", "/lean/goal", "/lean/check-statement", "/lean/try")
MATH_ROUTES = {
    "/simplify": "simplify",
    "/expand": "expand",
    "/factor": "factor",
    "/diff": "diff",
    "/integrate": "integrate",
    "/solve": "solve",
    "/limit": "limit",
    "/series": "series",
    "/evaluate": "evaluate",
    "/equal": "equal",
    "/check-steps": "check-steps",
    "/plot-data": "plot-data",
    # Builds a Lean statement by rule; it runs no Lean, so it is a math route.
    "/lean/skeleton": "lean-skeleton",
}


@dataclass(frozen=True)
class Request:
    method: str
    path: str
    headers: Mapping[str, str] = field(default_factory=dict)
    body: bytes = b""


@dataclass(frozen=True)
class Response:
    status: int
    body: dict[str, Any]


def _error(status: int, message: str) -> Response:
    return Response(status, {"error": message})


MIN_SECRET_LENGTH = 32
LOOPBACK_NAMES = ("127.0.0.1", "localhost", "[::1]")


def loopback_hosts(port: int) -> frozenset[str]:
    """The Host header values a loopback client sends to this port."""
    return frozenset(f"{name}:{port}" for name in LOOPBACK_NAMES)


def _header(headers: Mapping[str, str], name: str) -> str | None:
    return next((v for k, v in headers.items() if k.lower() == name), None)


class App:
    """Request handling with the browser defences in front.

    A web page can make a browser send a request to 127.0.0.1. So: the Host header
    must name this service (against DNS rebinding), a request with an Origin header
    is refused unless that origin is allowed, preflight is refused, and a POST must
    say Content-Type application/json (a page cannot send that without preflight).
    Without a secret (--insecure-no-secret) there is no Lean at all.
    """

    def __init__(
        self,
        *,
        engine: Engine,
        lean: LeanService | None,
        secret: str | None,
        allowed_hosts: frozenset[str],
        allowed_origins: frozenset[str] = frozenset(),
    ) -> None:
        if secret is not None and len(secret) < MIN_SECRET_LENGTH:
            raise ValueError(f"the secret must be at least {MIN_SECRET_LENGTH} characters")
        if secret is None and lean is not None:
            raise ValueError("Lean checks need a secret")
        self._engine = engine
        self._lean = lean
        self._secret = secret
        self._hosts = frozenset(h.lower() for h in allowed_hosts)
        self._origins = allowed_origins

    def refusal(self, request: Request) -> Response | None:
        """The answer to a request that fails the Host, Origin, preflight or secret check, else None.

        It reads only the method and headers, so the server can run it before it reads
        a body or gives the connection a served slot.
        """
        host = (_header(request.headers, "host") or "").strip().lower()
        if host not in self._hosts:
            return _error(421, "the Host header does not name this service")
        origin = _header(request.headers, "origin")
        if origin is not None and origin not in self._origins:
            return _error(403, "requests from this origin are not allowed")
        if request.method == "OPTIONS":
            return _error(403, "cross-origin requests are not allowed")
        if not self._authorised(request.headers):
            return _error(401, f"missing or wrong {SECRET_HEADER} header")
        return None

    def handle(self, request: Request) -> Response:
        refused = self.refusal(request)
        if refused is not None:
            return refused
        path = request.path.split("?", 1)[0]
        if path == "/health":
            return self._health() if request.method == "GET" else _error(405, "use GET")
        if path not in MATH_ROUTES and path not in LEAN_ROUTES:
            return _error(404, f"no such endpoint: {path}")
        if request.method != "POST":
            return _error(405, "use POST")
        content_type = (_header(request.headers, "content-type") or "").split(";", 1)[0].strip().lower()
        if content_type != "application/json":
            return _error(415, "Content-Type must be application/json")
        if path in LEAN_ROUTES and self._lean is None:
            return _error(403, "Lean checks are off: the service runs without a secret")
        if len(request.body) > MAX_BODY_BYTES:
            return _error(413, f"body is larger than {MAX_BODY_BYTES} bytes")
        try:
            payload = json.loads(request.body or b"null")
        except (json.JSONDecodeError, UnicodeDecodeError):
            return _error(400, "body must be JSON")
        if not isinstance(payload, dict):
            return _error(400, "body must be a JSON object")
        try:
            if path in LEAN_ROUTES:
                assert self._lean is not None
                if path == "/lean/check-statement":
                    return Response(200, self._lean.check_statement(payload))
                if path == "/lean/try":
                    return Response(200, self._lean.try_tactics(payload))
                allow_eval = payload.get("allow_eval") is True
                run = self._lean.check if path == "/lean/check" else self._lean.goal
                return Response(200, run(payload.get("source"), allow_eval=allow_eval))
            _check_sizes(payload)
            return Response(200, self._engine.run(MATH_ROUTES[path], payload))
        except InputError as err:
            return _error(422, str(err))
        except ComputeError as err:
            return _error(422, f"could not compute: {err}")
        except ComputeTimeout as err:
            return _error(504, str(err))
        except LeanUnavailable as err:
            return _error(501, str(err))
        except Busy as err:
            return _error(503, str(err))

    def _authorised(self, headers: Mapping[str, str]) -> bool:
        if self._secret is None:
            return True
        given = _header(headers, SECRET_HEADER) or ""
        return hmac.compare_digest(given.encode(), self._secret.encode())

    def _health(self) -> Response:
        return Response(200, {
            "status": "ok",
            "fundera": __version__,
            "python": platform.python_version(),
            "sympy": version("sympy"),
            "lean": self._lean.tools() if self._lean is not None else "off (no secret)",
        })


def _check_sizes(payload: Mapping[str, Any]) -> None:
    """Rejects oversized text before it reaches a worker."""
    steps = payload.get("steps")
    if isinstance(steps, list) and len(steps) > MAX_STEPS:
        raise InputError(f"at most {MAX_STEPS} steps")
    values: list[Any] = list(payload.values())
    while values:
        value = values.pop()
        if isinstance(value, str) and len(value) > MAX_EXPR_LENGTH:
            raise InputError(f"a field is {len(value)} characters; the limit is {MAX_EXPR_LENGTH}")
        if isinstance(value, list):
            values.extend(value)
        elif isinstance(value, dict):
            values.extend(value.keys())
            values.extend(value.values())
