"""The parts of a reply: the prompt, the note and the title."""

import re

TITLE_CHARACTERS = 80


def titled(text):
    """A reply without its `Title:` line, and the title. The line is after the last code block, or with none, the last line."""
    lines = text.strip().split("\n")
    fences = [i for i, line in enumerate(lines) if re.match(r" {0,3}(`{3,}|~{3,})", line)]
    for i in range(len(lines) - 1, fences[-1] if fences else len(lines) - 2, -1):
        found = re.fullmatch(r"[\s*_`>-]*title[*_`]*\s*:(.*)", lines[i], re.IGNORECASE)
        if found:
            title = " ".join(found[1].split()).strip("*_`\"'“” ").rstrip(".")
            return "\n".join(lines[:i] + lines[i + 1:]).strip(), title[:TITLE_CHARACTERS].strip()
    return text, ""


def split(text):
    """The prompt in the one code block of a reply, and the note after it.

    With no block, with more than one, or with text before the block, the whole reply is the prompt,
    so that nothing is lost. Only a line such as "Here is the prompt:" can go."""
    lines = text.strip().split("\n")
    fences = []
    for i, line in enumerate(lines):
        mark = re.match(r" {0,3}(`{3,}|~{3,})(.*)$", line)
        if not mark:
            continue
        fence, rest = mark[1], mark[2].strip()
        if len(fences) % 2 == 0 or (not rest and fence[0] == fences[-1][1][0] and len(fence) >= len(fences[-1][1])):
            fences.append((i, fence))
    if len(fences) != 2:
        return text.strip(), ""
    (start, _), (end, _) = fences
    before = "\n".join(lines[:start]).strip()
    if before and not re.fullmatch(r"\W*(here( it is)?|(here|(the |this )?sharpened)\b.*\b(prompt|version)\b.*):\W*", before, re.IGNORECASE):
        return text.strip(), ""
    note = "\n".join(line.strip() for line in lines[end + 1:] if line.strip())
    return "\n".join(lines[start + 1:end]).strip("\n"), note
