"""The work in the records of Codex. Only a finished command has an item."""

import json
import re

from search_index.fields import decoded_folder, field, is_text, mapping, number

from .log import close, last, launch, new_command, new_edit, new_run, new_step

PROCESS = re.compile(r"(?m)^Process running with session ID (\d+)\s*$")


def read(log, record, at, position):
    data = mapping(record.get("payload"))
    kind = field(data, "type")
    if record.get("type") == "session_meta":
        # A fork copies the header of its parent after its own.
        if not log["thread"]:
            _header(log, data)
    elif record.get("type") == "response_item":
        _call(log["going"], data, at, position)
    elif record.get("type") != "event_msg":
        return
    elif kind == "task_started":
        log["complete"] = False
        log["turns"].append(new_run(field(data, "turn_id"), at))
    elif kind in ("task_complete", "turn_aborted"):
        log["complete"] = kind == "task_complete"
        if log["complete"]:
            log["answer"] = [at, position]
        if log["turns"]:
            close(log["turns"][-1], at, "done" if log["complete"] else "stopped")
    elif kind == "item_completed":
        item = mapping(data.get("item"))
        if field(item, "id"):
            _item(log, item, number(data.get("started_at_ms"), at), number(data.get("completed_at_ms"), at), position)


def _call(going, data, at, position):
    """A call can return before its commands end. Keep only the place of the call, never its output."""
    sid = field(data, "call_id")
    if not sid:
        return
    if data.get("type") in ("function_call", "custom_tool_call"):
        if data.get("name") in ("exec_command", "exec"):
            going[sid] = [at, position]
    elif data.get("type") in ("function_call_output", "custom_tool_call_output") and (call := going.pop(sid, None)):
        output = data.get("output")
        for part in output if isinstance(output, list) else [output]:
            text = part if isinstance(part, str) else field(part, "text")
            if data["type"] == "function_call_output" and (found := PROCESS.search(text.partition("Output:")[0])):
                going.setdefault(found[1], call)
            elif "session_id" in text or "session_id" in mapping(part):
                try:
                    result = json.loads(text) if text else part
                except (ValueError, RecursionError):
                    continue
                process = str(mapping(result).get("session_id"))
                if process.isdigit():
                    going.setdefault(process, call)


def mentions(record, text):
    """Whether a call that has no result yet names the command."""
    data = mapping(record.get("payload"))
    if data.get("type") == "function_call":
        try:
            return field(json.loads(field(data, "arguments")), "cmd").strip() == text
        except (ValueError, RecursionError):
            return False
    # A cell can run several commands, also through a helper.
    code = field(data, "input")
    return any(value in code for value in (json.dumps(text, ensure_ascii=False), f"'{text}'", f"`{text}`"))


def _header(log, data):
    spawn = mapping(mapping(mapping(data.get("source")).get("subagent")).get("thread_spawn"))

    def agent(name):
        return field(data if isinstance(data.get(name), str) else spawn, name)

    log.update(thread=field(data, "id"), parent=agent("parent_thread_id"), type=agent("agent_role"),
               name=agent("agent_path").rpartition("/")[2])


def _item(log, item, start, end, position):
    sid, kind = item["id"], field(item, "type")
    state = "done" if field(item, "status") in ("", "completed", "failed") else "stopped"
    if kind == "SubAgentActivity":
        _agent(log, item, start, end)
        return
    if kind == "CommandExecution":
        # The words are a shell, its options and the script.
        log["going"].pop(str(item.get("process_id")), None)
        words, cwd = item.get("command"), field(item, "cwd")
        text = words[-1] if isinstance(words, list) and words else ""
        step = new_command(field({"text": text}, "text"),
                           decoded_folder(cwd[len("file://"):]) if cwd.startswith("file://") else cwd, start)
        if state == "done":
            step["exit"] = number(item.get("exit_code"), least=-1 << 63)
            state = "stopped" if step["exit"] is None else state
    elif kind == "FileChange":
        state = "stopped" if item.get("status") == "failed" else state
        step = new_edit(_files(item), start)
    elif kind in ("ImageView", "McpToolCall", "Extension"):
        step = new_step("tool", start)
    else:
        return
    step["record"] = position
    if sid in log["steps"]:
        step["at"] = log["steps"][sid]["at"]  # A fork can repeat earlier items.
    log["steps"][sid] = step
    close(step, end, state)


def _files(item):
    """The paths that the change names. A moved file has two."""
    changes = mapping(item.get("changes"))
    moved = [field(change, "move_path") for change in changes.values()]
    return [path for path in (*changes, *moved) if is_text(path)]


def _agent(log, item, start, end):
    agent = field(item, "agent_thread_id")
    if item.get("kind") == "completed":
        close(last(log["launches"], "agent", agent), end, "done")
    else:
        launch(log, agent, item["id"], start)


def output(record):
    found = mapping(mapping(record.get("payload")).get("item")).get("aggregated_output")
    return found if isinstance(found, str) else ""
