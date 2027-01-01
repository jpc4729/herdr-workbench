"""Ask the user in the terminal."""

import sys


def ask(question):
    """The answer without the spaces around it, or None at the end of the input."""
    print(question, end="", file=sys.stderr, flush=True)
    answer = sys.stdin.readline()
    return answer.strip() if answer else None


def wait_for_enter():
    """Keep a message on screen in a terminal that closes with this program."""
    if sys.stdin.isatty():
        ask("\nPress Enter to close.\n")


def accepts(question):
    """Yes or no. Without a terminal, nobody can answer."""
    if not sys.stdin.isatty():
        return False
    drop_keys()
    return (ask(f"{question} [y/N] ") or "").lower() in ("y", "yes")


def drop_keys():
    """A key from before a question does not answer it."""
    import termios

    if sys.stdin.isatty():
        termios.tcflush(sys.stdin, termios.TCIFLUSH)
