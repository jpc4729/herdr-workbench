"""The text that the user typed in a terminal, and the result in its place."""

import re

from .editor import edit
from .failure import Failure
from .request import PROMPT_CHARACTERS, check_draft

# What stands for an image, a long paste, a file or a skill in an input box. Without it, the tool does not send that.
MARK = re.compile(r"\[(?:Image|Audio|(?:\.\.\.)?(?:Pasted|Truncated) text) #\d+[^\]\n]*\]|\[Pasted Content \d+ chars\]"
                  r"|(?<!\S)@[\w~./-]*[./][\w/-]*\w"
                  # A path with a space, and a skill of Codex: lower case, and not a price or code such as $user->name.
                  r'|(?<!\S)@"[^"\n]*[./][^"\n]*"|(?<![\w$\\])\$[a-z][a-z0-9]+(?:[:_-][a-z0-9]+)*(?![\w/=(\[]|->|[:-]\w)')
COMMAND = re.compile(r"/[\w:.-]+")  # and not a path, such as /tmp/a
# A line that Claude Code adds with its option “Show last response in external editor”.
LAST_RESPONSE = re.compile(r"^#.*\(for reference; removed on save\)", re.MULTILINE)


def take(draft):
    check_draft(draft)
    text = edit(draft)["text"].strip()
    if not text:
        raise Failure("The input box of this terminal is empty. Type your rough prompt there first.")
    if text.startswith("!"):
        raise Failure("This input box is in shell mode, so Enter would run its text as a command.")
    if draft["tool"] == "claude" and LAST_RESPONSE.search(text):
        raise Failure("Claude Code adds its last response to your text. Turn off “Show last response in external editor” in /config.")
    if len(text) > PROMPT_CHARACTERS:
        raise Failure(f"Shorten the text to {PROMPT_CHARACTERS:,} characters.")
    return text


def differs(old, new):
    """Why this result would do more or less than the text of the user, or "". The rules ask for this, but a model can fail."""
    lost = next((mark for mark in MARK.findall(old) if mark not in new), "")
    if lost:
        return f"The result has no {lost}, so your text stayed."
    first, was = new.split(None, 1)[0], old.split(None, 1)[0]
    if first != was and COMMAND.fullmatch(was):
        return f"The result does not start with {was}, so your text stayed."
    if first != was and (first.startswith("!") or COMMAND.fullmatch(first)):
        return f"The result starts with “{first[0]}”, so the tool could run it as a command. Your text stayed."
    return ""


def place(draft, old, new):
    """Put the result in the input box. Why the box kept its text, or ""."""
    if why := differs(old, new):
        return why
    try:
        return "" if edit(draft, old=old, new=new)["replaced"] else "The text in the input box is not the same as before, so it stayed."
    except Failure as failure:
        return str(failure)
    except Exception as error:  # noqa: BLE001 # The result must reach the panel in each case.
        return f"Sharpen could not replace the text: {type(error).__name__}."
