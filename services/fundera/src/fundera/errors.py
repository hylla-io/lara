"""Errors that map to HTTP answers."""


class InputError(ValueError):
    """The request is malformed or its math text is not allowed (HTTP 422)."""


class ComputeError(RuntimeError):
    """SymPy could not compute the answer (HTTP 422)."""


class ComputeTimeout(RuntimeError):
    """The computation ran past its time limit and was stopped (HTTP 504)."""


class Busy(RuntimeError):
    """Every slot is taken and the wait limit or the queue limit was reached (HTTP 503)."""
