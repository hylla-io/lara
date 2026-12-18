"""One reading of Lean text, shared by both Lean filters so that they cannot drift.

lean_term.py (the statement routes' allow-list) and lean_filter.py (the seat belt on
/lean/check and /lean/goal) read text only through here: comments as Lean's lexer finds
them (strings, raw strings and character literals open no comment), «quoted» names,
whole-word tokens, look-alike letters and invisible characters, and one list of the
words that run code while a file is elaborated.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator

from .errors import InputError

# Words that run code (or read files, or trust the compiler) while Lean elaborates a file.
# Both filters refuse each as a whole token.
ELABORATION_WORDS = frozenset({
    "macro", "macro_rules", "syntax", "elab", "elab_rules", "declare_syntax_cat",
    "initialize", "builtin_initialize", "run_cmd", "run_elab", "run_meta", "run_tac",
    "simproc", "dsimproc", "simproc_decl", "dsimproc_decl",
    "include_str", "include_bytes", "by_elab",
    "IO", "EIO", "BaseIO", "extern", "implemented_by",
    "native_decide", "reduceBool", "reduceNat", "ofReduceBool", "ofReduceNat", "trustCompiler",
})
# Names that start with one of these are refused too: unsafeBaseIO, builtin_command_elab, ...
ELABORATION_PREFIXES = ("unsafe", "builtin_")

WORD = re.compile(r"[A-Za-z0-9_]+")
# A command glued to "#": #eval, #eval!, #exit, #check. "#[1, 2]" is an array, not a command.
HASH_WORD = re.compile(r"#[A-Za-z_][\w!?]*")
# A name glued to "%" is a term elaborator: eval%, decl_name%, type_of%. "a % b" is not.
PERCENT_WORD = re.compile(r"([\w'!?»]+)%")
_RAW_STRING = re.compile(r'r(#*)"')
_CHAR = re.compile(r"'(?:\\(?:x[0-9a-fA-F]{2}|u\{?[0-9a-fA-F]{1,6}\}?|.)|[^\\'\n])'")
_QUOTED = re.compile(r"«([^»]*)»")


def _in_name(text: str, i: int) -> bool:
    """Whether text[i] continues a name (as the ' of x' or the r of bar does)."""
    return i > 0 and (text[i - 1].isalnum() or text[i - 1] in "_'!?")


def blank_comments(text: str, *, strict: bool = True) -> str:
    """The text with every comment turned into spaces (newlines kept), as Lean's lexer reads them.

    Line comments ("--" to the end of the line) and nested block comments ("/-" ... "-/",
    doc comments too). Strings, raw strings (r"..", r#".."#) and character literals are
    kept as they are and open no comment, so a quote in one cannot hide code. An unclosed
    block comment raises InputError, or with strict=False runs to the end, as in Lean.
    """
    out: list[str] = []
    i, n = 0, len(text)
    while i < n:
        raw = _RAW_STRING.match(text, i) if text[i] == "r" and not _in_name(text, i) else None
        char = _CHAR.match(text, i) if text[i] == "'" and not _in_name(text, i) else None
        if text.startswith("--", i):
            end = text.find("\n", i)
            end = n if end < 0 else end
            out.append(" " * (end - i))
            i = end
        elif text.startswith("/-", i):
            depth, j = 1, i + 2
            while j < n and depth:
                if text.startswith("/-", j):
                    depth, j = depth + 1, j + 2
                elif text.startswith("-/", j):
                    depth, j = depth - 1, j + 2
                else:
                    j += 1
            if depth and strict:
                raise InputError('a block comment ("/-") is never closed')
            out.append("".join("\n" if c == "\n" else " " for c in text[i:j]))
            i = j
        elif text[i] == '"':
            end = i + 1
            while end < n and text[end] != '"':
                end += 2 if text[end] == "\\" else 1
            out.append(text[i : end + 1])
            i = end + 1
        elif raw:
            close = '"' + raw.group(1)
            end = text.find(close, raw.end())
            end = n if end < 0 else end + len(close)
            out.append(text[i:end])
            i = end
        elif char:
            out.append(char.group(0))
            i = char.end()
        else:
            out.append(text[i])
            i += 1
    return "".join(out)


def quoted_names(text: str) -> tuple[str, list[str]]:
    """«quoted» names taken out (as spaces) and returned, since Lean reads «x y» as one name."""
    names: list[str] = []

    def take(match: re.Match[str]) -> str:
        names.append(match.group(1))
        return " " * len(match.group(0))

    return _QUOTED.sub(take, text), names


def fold(text: str) -> str:
    """NFKC: fullwidth and mathematical letters become the ASCII letters they look like."""
    return unicodedata.normalize("NFKC", text)


def invisible(char: str) -> bool:
    """A character that shows nothing or turns the text around: zero-width, direction marks, BOM."""
    return unicodedata.category(char) == "Cf"


def look_alike(char: str) -> bool:
    """A letter Lean does not read as one: Cyrillic, fullwidth, Armenian, Hangul fillers, ...

    Lean's names take ASCII letters and its letter-like blocks (Greek, letterlike symbols,
    mathematical letters, sub- and superscripts); any other letter only looks like a word.
    """
    code = ord(char)
    if code < 0x80 or not unicodedata.category(char).startswith("L"):
        return False
    lean_letters = ((0x0370, 0x03FF), (0x1D00, 0x1DBF), (0x1F00, 0x1FFE), (0x2070, 0x209F), (0x2100, 0x214F), (0x1D400, 0x1D7FF))
    return not any(low <= code <= high for low, high in lean_letters)


def views(text: str) -> list[str]:
    """Every reading of the text a filter must scan, the text itself first.

    The text and its comment-free form; each also with «» dropped (so «run_cmd» reads as
    run_cmd), with invisible characters dropped, and NFKC-folded. A word found in any view
    counts, so a comment between tokens, a quote, a look-alike or a zero-width character
    hides nothing.
    """
    out: list[str] = []
    for base in (text, blank_comments(text, strict=False)):
        plain = "".join(c for c in base.replace("«", "").replace("»", "") if not invisible(c))
        for view in (base, plain, fold(plain)):
            if view not in out:
                out.append(view)
    return out


def words(view: str) -> Iterator[str]:
    """The whole-word tokens of one view: "Polynomial.eval" gives Polynomial and eval."""
    return (match.group(0) for match in WORD.finditer(view))


def elaboration_word(word: str) -> bool:
    return word in ELABORATION_WORDS or word.startswith(ELABORATION_PREFIXES)
