"""What a worker reads: its rules, its task and each message."""

import re
from pathlib import Path

from .failure import fail
from .launch import SYSTEM_PROMPT_ARGS

# These tools keep the rules of the start when a resume passes other rules.
KEEPS_START_RULES = ("codex", "grok", "agy")
# The task line's model or effort when the start gives none.
DEFAULT_SETTING = "template default"
# A handoff worker gets the template body without its report steps, and this rule.
HANDOFF_RULE = (
    "The coordinator handed you off to the user. Write no report file and send"
    " nothing to the coordinator. It does not wait for you or send you messages."
    " Work with the user in this terminal."
)
# The report steps of a template body lie between these lines.
REPORT_STEPS = re.compile(
    r"^<!-- report steps -->\n+(.*?)^<!-- end report steps -->\n*", re.DOTALL | re.MULTILINE
)
# The report step of each mode. herd.py knows the mode at the start.
DELIVERY = {
    "quiet": (
        "Delivery in quiet mode: send nothing to the coordinator and do not use"
        " `hc send`: `hc` tells the coordinator that your turn ended, and it reads"
        " the report file."
    ),
    "send": (
        "Delivery in send mode: send one line with only the head word of your"
        ' report and the report file, in single quotes: `XDG_CONFIG_HOME="$WORKBENCH_HERD_CONFIG"'
        ' XDG_STATE_HOME="$WORKBENCH_HERD_STATE" hc send <coordinator>'
        " '<head>. Report: <report file>'`. The head word starts your report"
        " in the format of your role, such as `Blocked`. If the path has a single"
        " quote, write it as `'\\''`. Send no other text, and send nothing for a"
        " `Waiting:` report. Never use `--if` or `--force`. If"
        " delivery fails, show the error and tell the user in this terminal to"
        " type `check worker reports` in the coordinator's terminal."
    ),
}
# A compaction replaces the first message, so the rules of a session end with the task line.
TASK_LINE_LEAD = "Your task line, also after a compaction:"


def context_text(path):
    """The text of a context file, or None without one. Refuse a blank file."""
    if path is None:
        return None
    try:
        text = Path(path).read_text(encoding="utf-8")
    except OSError as error:
        fail(f"cannot read the context file: {error}")
    if not text.strip():
        fail(f"the context file is empty: {path}", "Write the context, then start again.")
    return text.strip()


def task_head(brief, report):
    """The start of a worker's task line. Only the first message of that
    worker's session starts the session with it, which a resume looks for."""
    return f"Brief: {brief}. Report: {report}."


def settings_part(model, effort, owns):
    """The end of a task line, from the labels and the owned paths of a worker."""
    part = f"Model: {model or DEFAULT_SETTING}. Effort: {effort or DEFAULT_SETTING}."
    return f"{part} Owns: {', '.join(owns)}." if owns else part


def task_line(brief, report, address, mode, settings):
    return f"{task_head(brief, report)} Coordinator: {address}. Mode: {mode}. {settings}"


def handoff_task_line(brief, settings):
    """A handoff worker owes no report and sends nothing, so its task line has
    no report file, coordinator or mode."""
    return f"Brief: {brief}. {settings}"


def worker_rules(tool, body, mode, task, handoff=False):
    """The rules of a worker: the template body, then what only herd.py knows.
    No report step marker stays in them."""
    if handoff:
        parts = [REPORT_STEPS.sub("", body).strip(), HANDOFF_RULE]
    else:
        parts = [REPORT_STEPS.sub(r"\1", body).strip(), DELIVERY[mode]]
    if tool in SYSTEM_PROMPT_ARGS:
        parts += [TASK_LINE_LEAD, task]
    return "\n\n".join(parts)


def kickoff_message(tool, role, name, rules, context, task):
    """The first message, which ends with the task line on its own line. It
    holds the rules if the tool has no system prompt flag."""
    head = f"Workbench {role} task: {name}."
    parts = (head, None if tool in SYSTEM_PROMPT_ARGS else rules, context, task)
    return "\n\n".join(part for part in parts if part)


def message_notice(number, path, report):
    """The line that send and resume type. It must match the worker text."""
    return f"Message {number}: {path}. Report: {report}."


def resume_message(tool, notice, mode):
    """The first message of a resumed worker. The coordinator's terminal can run
    another tool now, and so have another mode than the rules that the session keeps."""
    line = f"{notice} Mode: {mode}."
    return f"{DELIVERY[mode]}\n\n{line}" if tool in KEEPS_START_RULES else line
