"""The allow-list for the statement routes: the caller's text must be one term.

/lean/check-statement and /lean/try take a proposition (or a declaration header:
binders, a colon and a type) and nothing else. fundera writes the file around it, so
the caller never needs a command, an option, an attribute, a tactic block or a string.
This module reads the text through lean_lex, as Lean's lexer does (comments, «quoted names»,
strings) and refuses it when any token could do more than state something:

- a command or a word that starts one: #eval, #print, #check, run_cmd, initialize,
  macro, syntax, elab, open ... in, set_option, attribute, import, theorem, ...;
- an elaboration-time escape: include_str, include_bytes, by_elab, eval%,
  decl_name% (any name glued to "%"), quotations (`), antiquotations ($);
- a way to code with side effects: IO, System, FilePath, unsafe..., extern,
  implemented_by, Lean (the metaprogramming namespace), reduceBool, native_decide;
- a tactic block ("by"): /lean/try runs only the service's own tactics, each under
  its heartbeat cap, so a caller's "set_option maxHeartbeats 0 in" never runs;
- string and character literals, so no string's content can come back in a reply;
- a character outside ASCII and the mathematical Unicode blocks (no Cyrillic or
  fullwidth look-alikes, no zero-width or direction marks).

Words are matched as whole tokens (IsOpen and Polynomial.eval pass; open and eval%
do not), on the text with comments blanked out and also after NFKC folding, so a
comment between tokens or a look-alike letter changes nothing. This is a filter in
front of the sandbox, not instead of it: the sandbox stays the wall.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from .errors import InputError
from .lean_lex import ELABORATION_PREFIXES, ELABORATION_WORDS, WORD, blank_comments, fold, quoted_names

# Whole words a statement may not hold, as Lean tokens or name components: the words that run
# code at elaboration (lean_lex, shared with the seat belt on /lean/check) and more.
REFUSED_WORDS = ELABORATION_WORDS | frozenset({
    # Commands, and the words that start one.
    "import", "open", "set_option", "attribute", "namespace", "section", "end", "variable", "universe",
    "theorem", "lemma", "def", "example", "instance", "axiom", "abbrev", "structure", "class", "inductive",
    "mutual", "deriving", "noncomputable", "private", "protected", "partial", "opaque", "export", "local",
    "scoped", "omit", "include", "where", "termination_by", "decreasing_by", "notation", "notation3",
    "infix", "infixl", "infixr", "prefix", "postfix", "macro", "macro_rules", "syntax", "elab", "elab_rules",
    "declare_syntax_cat", "initialize", "builtin_initialize", "run_cmd", "run_elab", "run_meta", "run_tac",
    # Elaboration-time escapes and tactic blocks.
    "include_str", "include_bytes", "by_elab", "by", "do", "native_decide",
    # Code with side effects, or the compiler trusted by the kernel.
    "IO", "EIO", "BaseIO", "ST", "System", "FilePath", "Lean", "Meta", "Elab", "MetaM", "CoreM", "TermElabM",
    "CommandElabM", "TacticM", "extern", "implemented_by", "reduceBool", "reduceNat", "ofReduceBool",
    "ofReduceNat", "trustCompiler",
})
# Names that start with one of these are refused too: unsafeIO, unsafeBaseIO, builtin_..., ...
REFUSED_PREFIXES = ELABORATION_PREFIXES

# The Unicode a mathematical statement uses, beyond printable ASCII, tab and newline.
_ALLOWED_RANGES = (
    (0x00AB, 0x00AB), (0x00AC, 0x00AC), (0x00B0, 0x00B3), (0x00B7, 0x00B7), (0x00B9, 0x00B9),
    (0x00BB, 0x00BB), (0x00D7, 0x00D7), (0x00F7, 0x00F7),
    (0x0391, 0x03C9), (0x03D0, 0x03D6), (0x03F0, 0x03F5),  # Greek letters and their variants
    (0x1D00, 0x1DBF),  # small capitals and modifier letters: ᵀ ᶜ ᵒᵈ
    (0x2016, 0x2016), (0x2020, 0x2021), (0x2032, 0x2037),  # ‖ † ′
    (0x2070, 0x209F),  # superscripts and subscripts
    (0x2100, 0x214F),  # letterlike: ℝ ℕ ℤ ℚ ℂ
    (0x2190, 0x23FF),  # arrows, mathematical operators, technical: ⌊ ⌋
    (0x25A0, 0x25FF),  # geometric shapes: ▸ ◁
    (0x27C0, 0x27FF),  # ⟨ ⟩ ⟦ ⟧ ⟶
    (0x2900, 0x2AFF),  # arrows, ⦃ ⦄ and more operators
    (0x1D400, 0x1D7FF),  # mathematical letters: 𝓝 𝔼
)
_BRACKETS = {"(": ")", "[": "]", "{": "}", "⟨": "⟩", "⦃": "⦄", "⟦": "⟧", "⁅": "⁆"}
_CLOSERS = {close: open_ for open_, close in _BRACKETS.items()}
# A name glued to "%" is an elaborator such as eval%, decl_name% or type_of%; "a % b" stays.
_PERCENT = re.compile(r"[\w'!?»]%")
# "#" glued to a letter starts a command (#eval, #print, #check, #exit); "#[1, 2]" and "#s" with
# Finset's notation written "# s" are not commands.
_HASH = re.compile(r"#[^\s\[({][\w!?]*")


def _allowed(char: str) -> bool:
    code = ord(char)
    if char in "\n\t" or 0x20 <= code <= 0x7E:
        return True
    return any(low <= code <= high for low, high in _ALLOWED_RANGES)


def refusals(text: str) -> list[str]:
    """Why the text is not a plain term, each reason once; empty when it is one."""
    reasons: list[str] = []

    def add(reason: str) -> None:
        if reason not in reasons:
            reasons.append(reason)

    for char in text:
        if not _allowed(char):
            add(f"the character U+{ord(char):04X} is not accepted in a statement")
    try:
        code = blank_comments(text)
    except InputError as err:
        return [*reasons, str(err)]
    code, quoted = quoted_names(code)
    if "«" in code or "»" in code:
        add("an unmatched « or »")
    if '"' in code:
        add("string literals are not accepted in a statement")
    if re.search(r"(?<![\w'!?₀-₉ᵢ-ᵪ])'", code):
        add("character literals are not accepted in a statement")
    for mark, what in (("`", "quotations (`)"), ("$", "antiquotations ($); write <| instead"), ("@[", "attributes (@[...])")):
        if mark in code:
            add(f"{what} are not accepted in a statement")
    for match in _HASH.finditer(code):
        add(f"commands starting with # ({match.group(0)}...) are not accepted in a statement")
    for match in _PERCENT.finditer(code):
        add('a name glued to "%" (such as eval% or decl_name%) is not accepted; write "a % b" with spaces')
    words = WORD.findall(code) + WORD.findall(fold(code))
    for name in quoted:
        words += WORD.findall(name) + WORD.findall(fold(name))
    for word in words:
        if word in REFUSED_WORDS or word.startswith(REFUSED_PREFIXES):
            add(f"{word!r} is not accepted in a statement")
    _check_brackets(code, add)
    return reasons


def _check_brackets(code: str, add: Callable[[str], None]) -> None:
    stack: list[str] = []
    for char in code:
        if char in _BRACKETS:
            stack.append(char)
        elif char in _CLOSERS:
            if not stack or stack[-1] != _CLOSERS[char]:
                add(f"the bracket {char!r} closes nothing open")
                return
            stack.pop()
    if stack:
        add(f"the bracket {stack[-1]!r} is never closed")


def admit_term(text: str, *, what: str = "the statement") -> str:
    """The text with comments blanked out, or InputError naming every reason it is refused."""
    reasons = refusals(text)
    if reasons:
        raise InputError(
            f"{what} must be one Lean term (a proposition, or binders and a type) and nothing else: "
            + "; ".join(reasons)
        )
    return blank_comments(text)
