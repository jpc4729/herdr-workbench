"""The newest part of a saved session as text, for another session: masked, clipped, and with a mark on each content line."""

import re
import subprocess

from .account import account
from .environment import environment
from .sharpen import reader, sharpen, tool_name
from .tools import find

NO_REPLY = "This session has no reply to continue yet"
REQUEST = re.compile(r"\s*<USER_REQUEST>\r?\n?(.*?)\r?\n?</USER_REQUEST>", re.DOTALL)
GROK_USER = "USER (not verified):"
GROK = {"## User": GROK_USER, "## Assistant": "ASSISTANT:", "## Tool": "RESULT:", "## Tools": "RESULT:",
        **dict.fromkeys(("## System", "## Developer", "## Reasoning", "## Thinking"))}


def read_session(name, key, folder):
    tool = name.partition("-")[0]
    reader()  # Its own error says which part of the install is missing.
    unreadable = f"The saved session of {tool_name(name)} cannot be read"
    try:
        if tool in ("claude", "codex"):
            return sharpen().context(name, key, folder)
        with account(name) as found:
            return (read_agy if tool == "agy" else read_grok)(found, key)
    except (OSError, subprocess.SubprocessError):
        raise ValueError(unreadable) from None
    except sharpen().Failure as failure:
        raise ValueError(str(failure).rstrip(".")) from None


def newest_turns(turns):
    return "\n\n".join(reader().newest(turns.body))


def read_agy(found, key):
    path = found.config / "antigravity-cli/brain" / key / ".system_generated/logs/transcript_full.jsonl"
    if path.is_symlink() or not path.is_file():
        raise ValueError("Antigravity saved no transcript for this session")
    read = reader()
    turns, replied = read.Turns(whole=False), False
    for row in sharpen().objects(path.read_text("utf-8", "replace")):
        kind, status, text = (row.get("type"), row.get("source")), row.get("status"), row.get("content")
        text = text if isinstance(text, str) else ""
        if kind == ("USER_INPUT", "USER_EXPLICIT") and status == "DONE":
            request = REQUEST.match(text)
            turns.add_prompt("USER:", request[1] if request else text)
        elif kind == ("PLANNER_RESPONSE", "MODEL") and status == "DONE":
            replied = True
            if text.strip():
                turns.add("ASSISTANT:", text)
            calls = row.get("tool_calls")
            for call in calls if isinstance(calls, list) else []:
                if isinstance(call, dict):
                    turns.add(f"TOOL {read.one_line(call.get('name'))}:", read.as_json(call.get("args")), read.TOOL_CLIP)
        elif kind[0] == "CHECKPOINT":
            turns.mark("[context compacted here]")
        elif kind == ("GENERIC", "MODEL") and status == "ERROR":
            turns.add("ERROR:", text, read.LONG_CLIP)
        elif kind == ("GENERIC", "MODEL") and status != "RUNNING":
            turns.add("RESULT:", text, read.TOOL_CLIP)
    if not replied:
        raise ValueError(NO_REPLY)
    return newest_turns(turns)


def read_grok(found, key):
    env = {**environment(found), "PWD": str(found.home)}
    export = subprocess.run([find("grok", env.get("PATH", "")), "export", key], cwd=found.home, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="utf-8", errors="replace", timeout=120, check=True)
    parts = grok_parts(export.stdout)
    if not any(label == "ASSISTANT:" and text for label, text in parts):
        raise ValueError(f"{NO_REPLY}, or Grok changed its format")
    turns = reader().Turns(whole=False)
    for label, text in parts:
        if label == GROK_USER and text:
            turns.add_prompt(label, text)
        elif label and text:
            # A cut output can close its fence at a later one, and then it has the turns between them.
            output = label == "RESULT:" and not any(line.rstrip() in GROK for line in text.split("\n"))
            turns.add(label, text, reader().TOOL_CLIP if output else 0)
    return newest_turns(turns)


def grok_parts(markdown):
    """The label and the text of each part. The export has a heading for each turn.

    The output of a tool can have such a heading too, so no label proves who wrote the text.
    """
    lines = markdown.split("\n")
    marks = [re.match(r"\s*(`{3,}|~{3,})(.*)", line) for line in lines]
    # The last line that can close each fence. A cut output can open one that nothing closes: that line is plain text.
    ends = {mark[1]: at for at, mark in enumerate(marks) if mark and not mark[2].strip()}
    parts, fence = [], ""
    for at, (line, mark) in enumerate(zip(lines, marks)):
        if fence:
            if mark and mark[1].startswith(fence) and not mark[2].strip():
                fence = ""
        elif mark and any(end > at and closer.startswith(mark[1]) for closer, end in ends.items()):
            fence = mark[1]
        elif line.rstrip() in GROK:
            parts.append((GROK[line.rstrip()], []))
            continue
        if parts:
            parts[-1][1].append(line)
    return [(label, "\n".join(content).strip()) for label, content in parts]
