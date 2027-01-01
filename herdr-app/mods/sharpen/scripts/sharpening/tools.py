"""How each CLI is asked for one answer, and what its output says."""

import json
import re

from workbench.tools import NAMES

from .transcripts import objects

SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\[\]=,-]{0,119}")  # the ID of a model, which is an argument
CLAUDE = ["-p", "--safe-mode", "--tools", "", "--no-session-persistence"]
# Not a request that "took too long", or a "context deadline exceeded".
TOO_LONG = re.compile(
    r"\b(prompt|input|context)\b.{0,40}\b(?<!took )(?<!taking )too (long|large)|\brequest\b.{0,20}\btoo large|request_too_large"
    r"|context.?(window|length|limit).{0,40}exceed|exceed.{0,40}context.?(window|length|limit)|maximum context length", re.IGNORECASE)


def command(tool, model, effort, session):
    """The arguments of a run. The prompt and the rules go to stdin. With no model, the tool takes its default."""
    level = ["--effort", effort] if effort else []
    chosen = ["-m" if tool in ("codex", "grok") else "--model", model] if model else []
    if tool == "claude":
        return [*CLAUDE, "--output-format", "json", *chosen, *level]
    if tool == "codex":
        off = ("shell_tool", "hooks", "plugins", "apps", "view_image", "image_generation")
        return ["exec", "--ephemeral", "--ignore-user-config", "-s", "read-only", "--skip-git-repo-check",
                *(word for name in off for word in ("--disable", name)), "--no-subagents", "--web-search", "disabled",
                "--json", *chosen, *level, "-"]
    if tool == "grok":
        tools = "run_terminal_cmd,read_file,grep,list_dir,search_replace,write,web_search,web_fetch,Agent"
        return ["-s", session, "--output-format", "json", "--permission-mode", "dontAsk", "--disallowed-tools", tools,
                "--disable-web-search", "--no-subagents", "--no-plan", "--no-memory", *chosen, *level, "-p", "-"]
    # Its own server, so that a stop also ends the turn. No paid credits after the quota.
    settings = {"agentMode": "", "toolPermission": "strict", "allowNonWorkspaceAccess": False, "useG1Credits": False}
    return ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server", "--sandbox",
            "--disable-slash-commands", "--settings", json.dumps(settings), *chosen, *level]


def answer(tool, output):
    """The text and the error of a run, each "" if there is none."""
    try:
        found = [json.loads(output)]  # one object, which can take more than one line
    except ValueError:
        found = list(objects(output))
    if tool == "codex":
        text = error = ""
        for row in found:
            if row.get("type") == "item.completed" and row["item"].get("type") == "agent_message":
                text = row["item"]["text"]
            elif row.get("type") == "turn.failed":
                error = row["error"]["message"]
            elif row.get("type") == "error":
                error = row["message"]
            elif row.get("type") == "turn.completed":
                error = ""  # An earlier error was only a retry.
        return text, error
    if tool == "agy":
        result = next((row["result"] for row in reversed(found) if row.get("event") == "result"), {})
        if result.get("status") == "SUCCESS":
            return result.get("response") or "", ""
        return "", result.get("error") or result.get("status") or ""
    result = next((row for row in reversed(found) if row.get("type") in ("result", "error")), {})
    text = result.get("result") or ""
    if result.get("type") == "error" or result.get("is_error"):
        return "", text or result.get("error") or result.get("message") or "The run failed."
    return text, ""


def reason(tool, error, private=False):
    """A plain sentence for the error of a CLI. The history keeps it, so with `private` it holds no text of the CLI."""
    if re.search(r"usage limit|rate.?limit|hit your .*limit|limit reached|quota|RESOURCE_EXHAUSTED|\b429\b|out of credits", error, re.IGNORECASE):
        return f"This {NAMES[tool].replace(' Code', '')} account is at its limit."
    if re.search(r"\blog ?in\b|\bsign ?in\b|logged out|unauthori[sz]ed|authenticat|\b401\b", error, re.IGNORECASE):
        return f"{NAMES[tool]} is not signed in. Reconnect the account in Workbench."
    if TOO_LONG.search(error):
        return "The text is too long for this model."
    line = next((line.strip() for line in error.splitlines() if line.strip()), "")
    line = re.sub(r"^(error|fatal)\s*:\s*", "", line, flags=re.IGNORECASE)
    if private and line:
        return f"{NAMES[tool]} failed. Its error can repeat the session, so it is not shown."
    return f"{NAMES[tool]} failed: {line[:300]}" if line else f"{NAMES[tool]} gave no result."
