"""The command that starts a worker."""

import hashlib
import json

from .accounts import account_script
from .names import RUN_HASH_LENGTH

MODEL_ARGS = {
    "codex": ("-m", "{}"),
    "claude": ("--model", "{}"),
    "grok": ("-m", "{}"),
    "agy": ("--model", "{}"),
}
EFFORT_ARGS = {
    "claude": ("--effort", "{}"),
    "codex": ("-c", "model_reasoning_effort={}"),
    "grok": ("--reasoning-effort", "{}"),
    "agy": ("--effort", "{}"),
}
# agy reads a first prompt only from `-i`. The other tools take it as an argument.
PROMPT_ARGS = {"agy": ("-i", "{}")}
# Claude, Codex and Grok take the Workbench rules as instructions of the
# session, where a compaction keeps them. agy has no safe flag for that, so it
# gets the rules in its first message. A resume passes the rules again: Claude
# then uses the new text, and Codex uses it after its next compaction.
SYSTEM_PROMPT_ARGS = {
    "claude": ("--append-system-prompt", "{}"),
    "codex": ("-c", "developer_instructions={}"),
    "grok": ("--rules", "{}"),
}
# Claude and Grok take a session id at start. Codex and agy choose their own.
SESSION_START_ARGS = {"claude": ("--session-id", "{}"), "grok": ("--session-id", "{}")}


def fill(pattern, value):
    return [part.format(value) for part in pattern]


def system_prompt_args(tool, rules):
    """The flag that gives a tool its rules, if it has one. Codex reads the
    value as TOML, where a JSON string is also a string."""
    value = json.dumps(rules, ensure_ascii=False) if tool == "codex" else rules
    return fill(SYSTEM_PROMPT_ARGS.get(tool, ()), value)


def worker_argv(tool, account, flags, model, effort, rules, message, session=()):
    """The start of the account with the template's flags, a model, an effort, the session arguments,
    the rules for a tool with a system prompt flag, and the first message.

    Pass the prompt directly to the start of the session. A trust screen can
    consume a message pasted by hc.
    """
    words = [*account_script("session.py"), "herd", account, *flags]
    if model:
        words += fill(MODEL_ARGS[tool], model)
    if effort:
        words += fill(EFFORT_ARGS[tool], effort)
    words += [*session, *system_prompt_args(tool, rules)]
    return words + fill(PROMPT_ARGS.get(tool, ("{}",)), message)


def resume_flags(tool, flags):
    """The template's flags for a resume. Codex resumes with a subcommand."""
    return ["resume", *flags] if tool == "codex" else flags


def run_options(folder, name, cwd, mode, labels, *more):
    """The options of hc run for a worker."""
    quiet = ["--no-notify"] if mode == "quiet" else []
    named = [part for label in labels for part in ("--label", label)]
    return ["--bg", "--json", *quiet, "--name", hc_name(folder, name), "--cwd", cwd, *more, *named, "--"]


def hc_name(folder, name):
    """The task name and a hash of the run, unique among the runs' workers."""
    run_hash = hashlib.sha256(str(folder).encode()).hexdigest()[:RUN_HASH_LENGTH]
    return f"{name}-{run_hash}"
