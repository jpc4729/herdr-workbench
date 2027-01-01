"""What the text of a command proves. This is no parser of the shell: in doubt, a command proves nothing."""

import re
from shlex import shlex, split

# A word with its quotes, but not with quotes in which the shell runs something.
WORD = re.compile(r"""(?:[^\s\\'"`|;&()<>]|\\.|'[^']*'|"(?:[^"\\$`]|\\.|\$(?!\())*")+""", re.DOTALL)
QUOTES = re.compile(r"[\\'\"]")
CODE, TEXT = "\0", "\1"  # What replaces a word with quotes: whether it can hide a failure if a shell runs it.
OPERATOR = re.compile(r"[|;&\n()`]")
# With one of these words, a command can end well and not run or not show a failure of the next one.
ANYWHERE = {"exit", "bye", "logout", "trap", "!"}
FIRST = {"set", "setopt", "unsetopt", "shopt", "emulate", "eval", "exec", "return", "alias", "function", "{", "if",
         "while", "until", "repeat", "coproc", "ssh"}  # ssh joins its words to a command, for another computer.
BEFORE_PROGRAM = re.compile(r"\w+=|(?:time|command|builtin|noglob|nocorrect|-\S*)$")
PROGRAM = re.compile(r"(?:(?:~|\$\w+|\$\{\w+\})/)?[\w./@:+-]+|\[\[?")
# No text that these get is code for a shell. Each other program can be one that gives it to a shell.
TAKES_TEXT = re.compile(r"(?:/\S*/)?(?:cd|echo|printf|test|\[\[?|[ef]?grep|rg|sed|awk|jq|git (?:commit|log|grep)"
                        r"|(?:python[\d.]*|node|ruby|perl) -\S+) ")
# For Claude Code it is no error if one of these ends with 1.
CAN_FIND_NOTHING = re.compile(r"(?:/\S*/)?(?:test|\[\[?|[ef]?grep|rg|find|diff|cmp|git (?:diff|grep))(?: |$)")
# After this, a pipe fails with each of its commands. A shell that a command starts does not get it.
PIPEFAIL = re.compile(r"\s*set -[eu]*o pipefail\s*(?:;|&&)\s*")
CHANGES_FOLDER = {"cd", "chdir", "pushd", "popd"}


def is_masked(text):
    """Whether exit code 0 can hide a failure. Only commands with `&&` between them are sure to have all passed, and
    those of a pipe after `set -o pipefail;`."""
    return "$'" in text or any(map(_hides, _commands(text)))  # `$'` has rules of its own for quotes.


def can_find_nothing(text):
    """Whether one of the commands can end with a 1 that is no error for Claude Code."""
    return any(CAN_FIND_NOTHING.match(" ".join(_from_program(command.split()))) for command in _commands(text))


def _commands(text):
    """The commands that all have to pass, without the text in quotes."""
    text = _lines_joined(text).strip()
    between = "&&"
    if start := PIPEFAIL.match(text):
        text = text[start.end():]
        between = r"&&|(?<!\|)\|(?!\|)"
    return re.split(between, re.sub("[<>]&", "> ", WORD.sub(_without_quotes, text)))


def _lines_joined(text):
    """The text without each end of a line that has a backslash, which is no escaped backslash."""
    return re.sub(r"(\\[^\n])|\\\n", r"\1", text)


def _without_quotes(word):
    if not QUOTES.search(word[0]):
        return word[0]
    (text,) = split(word[0])
    parts = map(str.split, QUOTES.split(text))  # The text for a shell can have the text for another one.
    hides = OPERATOR.search(text) or any(
        ANYWHERE.intersection(words) or _is_unsure(_from_program(words)[0]) for words in parts)
    return re.match(r"(?:\w+=)?", word[0])[0] + (CODE if hides else TEXT)


def _hides(command):
    words = command.split()
    if QUOTES.search(command) or OPERATOR.search(command) or ANYWHERE.intersection(words) or any(
            word.startswith("#") for word in words):
        return True
    program, *given = _from_program(words)
    if program in (".", "source"):
        return not given or not re.fullmatch("(?:.*/)?activate", given[0])
    return (_is_unsure(program) or not PROGRAM.fullmatch(program)
            or CODE in command and not TAKES_TEXT.match(" ".join((program, *given))))


def _is_unsure(program):
    return program in FIRST or program.startswith("#")


def _from_program(words):
    return words[_start(words):] or [":"]  # Only variables, which is no failure.


def _start(words):
    """The place of the program, which can come after variables and words such as `time`."""
    return next((n for n, word in enumerate(words) if not BEFORE_PROGRAM.match(word)), len(words))


def places(text):
    """The folder that a command goes to first, or "", and its words as `ran_in` wants them. None if it is not sure.

    The command is not masked.
    """
    tokens = shlex(PIPEFAIL.sub("", _lines_joined(text), count=1).strip(), posix=True, punctuation_chars="&|<>")
    tokens.whitespace_split = True
    tokens.commenters = ""
    first, words = "", []
    skip = False
    commands, between = [[]], []
    for token in tokens:
        if skip:
            skip = False  # Where the output goes says nothing of the work.
        elif token in ("&&", "|"):
            commands.append([])
            between.append(token)
        elif re.fullmatch("[&<>]+", token):
            skip = True
        else:
            commands[-1].append(token)
    if commands[0][:1] == ["cd"] and between[:1] != ["|"]:
        target = commands.pop(0)[1:]
        if len(target) != 1 or re.search(r"[$*?\[]|^[-+]", target[0]):
            return None
        first = target[0]
    for command in commands:
        program = _start(command)
        for n, word in enumerate(command):
            # The text for a shell has words of its own.
            parts = {word, *re.split(r"[\s'\"]+", word)}
            if CHANGES_FOLDER & parts:
                return None
            words += [(part, n == program) for part in parts]
    return first, words
