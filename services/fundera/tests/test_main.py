import argparse

import pytest

from fundera.__main__ import StartupError, is_loopback, parser, settings

GOOD = {"FUNDERA_SECRET": "k" * 32}


def parse(*argv: str) -> argparse.Namespace:
    return parser().parse_args(list(argv))


def test_secret_is_required() -> None:
    with pytest.raises(StartupError, match="FUNDERA_SECRET is not set"):
        settings(parse(), {})
    with pytest.raises(StartupError, match="shorter than 32"):
        settings(parse(), {"FUNDERA_SECRET": "k" * 31})
    chosen = settings(parse(), GOOD)
    assert chosen.secret == "k" * 32
    assert chosen.lean_enabled is True


def test_secret_never_in_the_message() -> None:
    short = "my-short-but-private-value"
    with pytest.raises(StartupError) as caught:
        settings(parse(), {"FUNDERA_SECRET": short})
    assert short not in str(caught.value)


def test_insecure_no_secret_turns_lean_off() -> None:
    chosen = settings(parse("--insecure-no-secret"), {})
    assert chosen.secret is None
    assert chosen.lean_enabled is False
    # The flag wins over a secret in the environment.
    assert settings(parse("--insecure-no-secret"), GOOD).lean_enabled is False


@pytest.mark.parametrize("host", ["127.0.0.1", "127.0.0.2", "::1", "[::1]", "localhost"])
def test_loopback_hosts(host: str) -> None:
    assert is_loopback(host)
    assert settings(parse("--host", host), GOOD).warning is None


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.5", "example.com", ""])
def test_non_loopback_host_is_refused(host: str) -> None:
    assert not is_loopback(host)
    with pytest.raises(StartupError, match="--allow-non-loopback"):
        settings(parse("--host", host), GOOD)


def test_non_loopback_needs_flag_and_secret() -> None:
    with pytest.raises(StartupError, match="needs FUNDERA_SECRET"):
        settings(parse("--host", "0.0.0.0", "--allow-non-loopback", "--insecure-no-secret"), {})
    chosen = settings(parse("--host", "192.168.1.5", "--allow-non-loopback", "--port", "9000"), GOOD)
    assert chosen.warning is not None and "192.168.1.5" in chosen.warning
    assert "192.168.1.5:9000" in chosen.allowed_hosts
    assert "127.0.0.1:9000" in chosen.allowed_hosts


def test_origins_default_to_none() -> None:
    assert settings(parse(), GOOD).allowed_origins == frozenset()
    chosen = settings(parse("--allow-origin", "http://localhost:5173", "--allow-origin", "app://lara"), GOOD)
    assert chosen.allowed_origins == {"http://localhost:5173", "app://lara"}
