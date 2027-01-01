"""The work in the records of Claude Code. It writes a call and its result as two records."""

import os
import re
from contextlib import suppress

from search_index.fields import field, mapping
from search_index.files import open_file

from .log import OUTPUT, close, finish, last, launch, new_command, new_edit, new_run, new_step, script

# How a result says that its command goes on in the background, also if the time or the user moved it there.
IN_BACKGROUND = re.compile(r"\bCommand [^\n]*?\bbackground[^\n]*?\bID: ([\w-]+)")
EDITS = {"Edit": "file_path", "Write": "file_path", "NotebookEdit": "notebook_path"}


def read(log, record, at, position):
    message = mapping(record.get("message"))
    kind = record.get("type")
    if kind == "assistant":
        log["complete"] = message.get("stop_reason") in ("end_turn", "stop_sequence")
        if log["complete"]:
            log["answer"] = [at, position]
        for block in blocks(message, "tool_use"):
            _call(log, block, record, at)
    elif kind == "user":
        log["complete"] = False
        for block in blocks(message, "tool_result"):
            _result(log, block, record.get("toolUseResult"), at, position)
            for sid in log["waiting"]:
                # A call has the folder from before its turn, and the commands of a turn run one after the other.
                if field(record, "cwd") != log["steps"][sid]["cwd"]:
                    log["steps"][sid]["cwd"] = ""
        if field(record.get("origin"), "kind") == "task-notification":
            _notice(log, field(message, "content"), at)
    elif kind == "attachment":
        if field(record.get("attachment"), "commandMode") == "task-notification":
            _notice(log, field(record["attachment"], "prompt"), at)
    elif kind == "queue-operation" and record.get("operation") == "enqueue":
        text = field(record, "content")
        if text.startswith("<task-notification>"):
            _notice(log, text, at)


def blocks(message, kind):
    content = message.get("content")
    return [block for block in content if mapping(block).get("type") == kind] if isinstance(content, list) else []


def output(record, sid, transcript):
    """What the step printed. An image is no text."""
    found = next((block for block in blocks(mapping(record.get("message")), "tool_result")
                  if block.get("tool_use_id") == sid), {})
    # The transcript has only a preview of a long output. Read only the files of this session.
    path = field(record.get("toolUseResult"), "persistedOutputPath")
    folder, name = os.path.split(path)
    session, results = os.path.split(folder)
    if results == "tool-results" and name and "\0" not in path and (
            transcript == session + ".jsonl" or transcript.startswith(session + "/subagents/")):
        with suppress(OSError), open_file(path) as file:
            size = 4 * (OUTPUT + 1)  # enough bytes also for a cut before the last character
            file.seek(max(0, os.fstat(file.fileno()).st_size - size))
            return file.read(size).decode(errors="replace")
    return text_of(found)


def text_of(message):
    if isinstance(message.get("content"), str):
        return message["content"]
    return "\n".join(block["text"] for block in blocks(message, "text") if isinstance(block.get("text"), str))


def _call(log, call, record, at):
    sid, name, given = field(call, "id"), field(call, "name"), mapping(call.get("input"))
    # A resumed session and a fork repeat records.
    if not sid or sid in log["steps"] or last(log["launches"], "id", sid):
        return
    if name in ("Agent", "Task"):
        # Its result names the agent.
        log["launches"].append({**new_run(sid, at), "agent": "", "type": field(given, "subagent_type"),
                                "name": field(given, "description")})
        return
    if name == "Bash":
        text = field(given, "command").strip()
        step = new_command(text, field(record, "cwd"), at)
        # Claude Code can leave out the first cd if it is already in that folder.
        sent = field(mapping(record.get("wireToolInputs")).get(sid), "command").strip()
        if sent.startswith("cd ") and sent.partition("&&")[2].strip() == text and text:
            step["sent"] = script(sent)
        log["waiting"].append(sid)
    elif name in EDITS:
        step = new_edit([field(given, EDITS[name])], at)
    else:
        step = new_step("tool", at)
        if name == "TaskStop":
            step["stops"] = field(given, "task_id")
        elif name == "SendMessage":
            step["to"] = field(given, "to")
    log["steps"][sid] = step


def _result(log, block, details, at, position):
    """`details` is what Claude Code knows of the result beside its text. Many records have only the text."""
    sid, result = field(block, "tool_use_id"), mapping(details)
    failed = block.get("is_error") is True
    if agent := last(log["launches"], "id", sid):
        agent["agent"] = field(result, "agentId")
        if failed:
            close(agent, at, "stopped")
        elif result.get("status") != "async_launched":
            close(agent, at, "done")
        return
    step = log["steps"].get(sid)
    if not step or step["state"] != "running":
        return
    state = "stopped" if failed else "done"
    if step["kind"] == "command":
        if sid not in log["waiting"]:
            return  # A second result cannot end a background command.
        log["waiting"].remove(sid)
        text = text_of(block)
        task = field(result, "backgroundTaskId")
        if not result and not failed and (started := IN_BACKGROUND.search(text, 0, 500)):
            task = started[1]
        if task:
            log["tasks"][task] = sid  # This says only that it started.
            return
        if failed:
            step["exit"] = _number("Exit code ", text) if text.startswith("Exit") else None
        elif result.get("interrupted") is True:
            state = "stopped"
        else:
            # Claude Code does not call it an error if grep finds nothing or files differ. Both exit with 1.
            step["exit"] = int(isinstance(result.get("returnCodeInterpretation"), str))
            if not isinstance(details, dict):
                step["guessed"] = True  # Only the details tell of such a 1.
        if step["exit"] is not None:
            state = "done"
    step["record"] = position
    close(step, at, state)
    if "stops" in step and not failed:
        # The session stopped its own background work, and no other record says so.
        for agent in log["launches"]:
            if agent["agent"] == step["stops"]:
                close(agent, at, "stopped")
        close(log["steps"].get(log["tasks"].pop(step["stops"], "")), at, "stopped")
    agent = field(result, "resumedAgentId")
    if not failed and not isinstance(details, dict) and last(log["launches"], "agent", step.get("to")):
        agent = step["to"]  # Without the details, an earlier verdict is no longer sure.
    if agent:
        launch(log, agent, sid, step["at"])


def _notice(log, text, at):
    """The end of background work, which Claude Code writes as text: first in its queue, then as a message."""
    # A system message can have a frame before the first tag.
    _, tag, text = text.partition("<task-notification>")
    if not tag:
        return
    text = text.partition("</task-notification>")[0]
    status, summary, task = _tag(text, "status"), _tag(text, "summary"), _tag(text, "task-id")
    sid = _tag(text, "tool-use-id") or task
    # An agent goes on after its own background work ends.
    if not sid or not status or summary.endswith("is waiting on its own background work"):
        return
    # The description of the command, in quotes, can have these words too.
    code = _number("exit code ", summary.rpartition('"')[2])
    notice = {"at": at, "state": "done" if status == "completed" or code is not None else "stopped", "exit": code}
    # A message to an agent is a step too, so look for the agent first.
    if agent := last(log["launches"], "id", sid) or last(log["launches"], "agent", task or sid):
        finish(agent, notice)
    else:
        log["notices"].setdefault(sid, notice)


def _tag(text, name):
    found = re.search(f"<{name}>(.*?)</{name}>", text, re.DOTALL)
    return found[1].strip() if found else ""


def _number(label, text):
    found = re.search(label + r"(\d{1,9})(?!\d)", text)
    return int(found[1]) if found else None
