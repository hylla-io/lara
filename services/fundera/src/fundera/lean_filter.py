"""The seat belt: a text filter for Lean source that names a way to run code.

It is easy to get around and is never the protection on its own; the sandbox is.
It also refuses harmless text, such as these words in a comment.
"""

from __future__ import annotations

import re

_PATTERNS = (
    # Commands that run code while the file is checked.
    r"#eval",
    r"#exit",
    r"\brun_cmd\b",
    r"\brun_elab\b",
    r"\brun_meta\b",
    r"\brun_tac\b",
    r"\bbuiltin_initialize\b",
    r"\binitialize\b",
    # New syntax and the code behind it: an elaborator or macro runs when its syntax is used.
    r"\belab_rules\b",
    r"\belab\b",
    r"\bmacro_rules\b",
    r"\bmacro\b",
    r"\bsyntax\b",
    r"\bdeclare_syntax_cat\b",
    r"@\[[^\]]*\b(?:tactic|macro|init|command_elab|term_elab|delab|builtin_\w+)\b",
    # The IO monads, by any path: IO.FS, IO.Process, "open IO in", «IO».
    r"\bIO\b",
    r"\bEIO\b",
    r"\bBaseIO\b",
    # Escapes from the type system and links to native code.
    r"\bunsafe\w*",
    r"\bextern\b",
    r"\bimplemented_by\b",
)
_CODE_WORDS = re.compile("|".join(_PATTERNS))


def code_words(source: str) -> list[str]:
    """The filter's words found in the source, each once, in order."""
    found: list[str] = []
    for match in _CODE_WORDS.finditer(source):
        if match.group(0) not in found:
            found.append(match.group(0))
    return found
