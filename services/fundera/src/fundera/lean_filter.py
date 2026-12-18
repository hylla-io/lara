"""The seat belt on /lean/check and /lean/goal: a filter that names a way to run code.

It refuses, unless the request sets "allow_eval" (and the server --lean-allow-eval),
every way we know to run code while Lean elaborates the file:
- the words of lean_lex.ELABORATION_WORDS, the same list the statement routes refuse:
  elab, elab_rules, macro, macro_rules, syntax, declare_syntax_cat, initialize,
  run_cmd, run_elab, run_meta, run_tac, simproc, include_str, include_bytes, by_elab,
  IO, extern, implemented_by, native_decide, ..., and names starting unsafe or builtin_;
- commands glued to "#" that run code: #eval (and #eval!), #exit, #guard, #test, ...;
- eval%, and "decide +native";
- an attribute (@[...] or attribute [...]) that hands a definition to the elaborator,
  the parser, the pretty-printer, simp or a tactic: command_elab, term_elab, macro,
  tactic, init, delab, simproc, norm_num, ..., any *_elab, *_parser, builtin_*.
  Harmless ones pass: attribute [simp] f, local attribute [simp] f, @[elab_as_elim].
- an invisible character anywhere, and a letter Lean does not read as one (Cyrillic,
  fullwidth, ...) outside a comment.

Words count as whole tokens in every view of lean_lex.views: the text and its
comment-free form, with «» dropped, invisible characters dropped and NFKC folded. The
text itself is scanned too, so these words in a comment are refused as well: a filter
that errs, it errs towards refusing. The sandbox stays the wall.
"""

from __future__ import annotations

import re

from .lean_lex import blank_comments, elaboration_word, invisible, look_alike, views, words

# Attributes that make Lean run a definition while it elaborates (or prints) later text.
CODE_ATTRIBUTES = frozenset({
    "command_elab", "term_elab", "tactic", "macro", "init", "delab", "app_unexpander",
    "simproc", "dsimproc", "simprocs", "sevalprocs", "norm_num", "positivity",
    "linter", "env_linter", "code_action_provider", "command_code_action",
    "hole_code_action", "tactic_code_action", "widget", "widget_module",
    "formatter", "parenthesizer", "combinator_formatter", "combinator_parenthesizer",
    "run_builtin_parser_attribute_hooks", "run_parser_attribute_hooks", "extern", "implemented_by",
})
_CODE_ATTRIBUTE_SUFFIXES = ("_elab", "_parser", "_formatter", "_parenthesizer", "_code_action", "_linter")
# Commands glued to "#" that run code; #eval and #exit with any ending (#eval!, #exit).
CODE_HASH_COMMANDS = frozenset({"#guard", "#test", "#sample", "#html", "#widget", "#leansearch", "#loogle", "#moogle"})
_CODE_PERCENT = frozenset({"eval"})
_ATTRIBUTE_OPEN = re.compile(r"@\s*\[|\battribute\s*\[")
_NATIVE = re.compile(r"\+\s*native\b|\bnative\s*:=")


def _code_attribute(word: str) -> bool:
    return word in CODE_ATTRIBUTES or elaboration_word(word) or word.endswith(_CODE_ATTRIBUTE_SUFFIXES)


def _attribute_lists(view: str) -> list[tuple[int, str]]:
    """The inside of each @[...] and attribute [...], up to its matching bracket."""
    found: list[tuple[int, str]] = []
    for match in _ATTRIBUTE_OPEN.finditer(view):
        depth, j = 1, match.end()
        while j < len(view) and depth:
            depth += {"[": 1, "]": -1}.get(view[j], 0)
            j += 1
        found.append((match.start(), view[match.end() : j]))
    return found


def _hits(view: str) -> list[tuple[int, str]]:
    hits = [(m.start(), m.group(0)) for m in re.finditer(r"[A-Za-z0-9_]+", view) if elaboration_word(m.group(0))]
    for m in re.finditer(r"#[A-Za-z_][\w!?]*", view):
        if m.group(0).startswith(("#eval", "#exit")) or m.group(0) in CODE_HASH_COMMANDS:
            hits.append((m.start(), m.group(0)))
    for m in re.finditer(r"([\w'!?]+)%", view):
        if m.group(1) in _CODE_PERCENT:
            hits.append((m.start(), m.group(0)))
    for m in _NATIVE.finditer(view):
        hits.append((m.start(), "native code (decide +native)"))
    for start, inside in _attribute_lists(view):
        hits += [(start, f"attribute [{word}]") for word in words(inside) if _code_attribute(word)]
    return sorted(hits)


def code_words(source: str) -> list[str]:
    """The reasons the source can run code, each once, in order; empty when none is found."""
    found: list[str] = []

    def add(reason: str) -> None:
        if reason not in found:
            found.append(reason)

    for view in views(source):
        for _, reason in _hits(view):
            add(reason)
    for char in source:
        if invisible(char):
            add(f"U+{ord(char):04X} (an invisible character)")
    for char in blank_comments(source, strict=False):
        if look_alike(char):
            add(f"U+{ord(char):04X} (a letter Lean does not read as one)")
    return found
