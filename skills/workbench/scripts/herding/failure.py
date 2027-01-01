"""How a command says that it failed, what it changed and what to do next."""

import argparse
import json
import sys

FIX_AND_RETRY = "Correct the cause that the error gives, then run the command again."
TELL_BAD_RECORD = "Tell the user that hc gave an unexpected record, with this error."
BAD_RECORD = f"{TELL_BAD_RECORD} The command changed no worker or run. Run it again only when hc works again."
UNCERTAIN = (
    "Do not retry. Read the worker's screen with hc read and run herd.py status"
    " before a new request."
)


def fail(message, next_step=FIX_AND_RETRY, effects="none", **details):
    error = {"error": message, **details, "next": next_step, "effects": effects}
    print(json.dumps(error), file=sys.stderr)
    sys.exit(1)


def outcome(next_step, effects, **fields):
    """A result with the next step and what the command changed."""
    return {**fields, "next": next_step, "effects": effects}


class Parser(argparse.ArgumentParser):
    def error(self, message):
        fail(message, "Correct the arguments as the usage gives, then run the command again.")
