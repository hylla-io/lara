import math

import pytest
import sympy

from fundera.errors import InputError
from fundera.plot import plot_data

x, y = sympy.symbols("x y")


def test_samples_evenly_with_gaps_where_not_real() -> None:
    result = plot_data(sympy.sqrt(x), x, -1.0, 1.0, 5)
    assert [pt[0] for pt in result["points"]] == [-1.0, -0.5, 0.0, 0.5, 1.0]
    assert [pt[1] for pt in result["points"]][:2] == [None, None]
    assert result["points"][4][1] == pytest.approx(1.0)
    assert result["gaps"] == 2


def test_pole_is_a_gap() -> None:
    result = plot_data(1 / x, x, -1.0, 1.0, 3)
    assert result["points"][1][1] is None
    assert result["points"][2][1] == pytest.approx(1.0)


def test_sin_values() -> None:
    result = plot_data(sympy.sin(x), x, 0.0, math.pi, 3)
    assert result["points"][1][1] == pytest.approx(1.0)


def test_rejections() -> None:
    cases = [
        ("reversed range", sympy.sin(x), 1.0, 0.0),
        ("extra symbol", x + y, 0.0, 1.0),
        ("undefined function", sympy.Function("f")(x), 0.0, 1.0),
    ]
    for name, expr, start, end in cases:
        with pytest.raises(InputError):
            plot_data(expr, x, start, end, 3)
        assert name
