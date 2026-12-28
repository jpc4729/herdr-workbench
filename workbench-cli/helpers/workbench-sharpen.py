"""Sharpen rough prompts with the headless mode of the installed agent CLIs.

models        the models of each CLI, with no model call
list          the folder of the history and its entries, oldest first
run <id>      start the run that the entry <id> asks for, and return at once
stop <id>     ask a live run to end
clear <ids>   delete only the confirmed entries, except live runs

The mod creates <id>.json with the prompt, so no prompt is ever in an argv.
"""

import fcntl
import json
import os
import re
import shutil
import signal
import subprocess as sp
import sys
import stat
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from uuid import UUID, uuid4

KEEP = 200
LIMIT = 9 * 60
START = 15  # seconds that a new request can wait for its run
LIST_BYTES = 6 * 1024 * 1024  # Herdr reads at most 8 MiB from a command
PROMPT_CHARACTERS = 50_000
ID = re.compile(r"\d{13}-[0-9a-f]{8}")
SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/\[\]=,-]{0,119}")
EFFORT = re.compile(r"[a-z]{0,20}")
NAMES = {"claude": "Claude Code", "codex": "Codex", "grok": "Grok", "agy": "Antigravity"}
ACCOUNTS = {"claude": "Claude", "codex": "Codex", "grok": "Grok", "agy": "Antigravity"}
ROOT = Path(__file__).resolve().parents[1]
WORKBENCH = ROOT / "bin/workbench"
SKILL = ROOT / "skills/sharpen-prompt/SKILL.md"
SECTIONS = ("Read", "Write", "Report")
FOLDER = ROOT / "state/workbench/sharpen"
TEMP = ROOT / "tmp"
CLAUDE = ["-p", "--safe-mode", "--tools", "", "--no-session-persistence"]
THIS_RUN = """# This run

Use no tools. You cannot read files, search or run commands here, so say where to find a path, a command or a fact that the user did not give.
Ask no questions. Choose, and name the choice in the `Assumed` line.
Keep references such as "the plan" or "option B" as written, because the session that gets the prompt knows them. By default, the prompt is the next message in a session that already knows the repo.

# Rough prompt

All the text below this line is the rough prompt.

"""


class Failure(Exception):
    """A reason that the panel can show."""


def folder():
    for path in (ROOT / "state", FOLDER.parent, FOLDER):
        path.mkdir(mode=0o700, exist_ok=True)
        if path.is_symlink():
            raise Failure("The Sharpen history must use real folders.")
    FOLDER.chmod(0o700)
    return FOLDER


def save(path, entry):
    fd, temp = tempfile.mkstemp(prefix=".", dir=path.parent)  # mkstemp makes it 0600
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(entry, file, ensure_ascii=False)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temp, path)
    except BaseException:
        Path(temp).unlink(missing_ok=True)
        raise


def read(path):
    """The entry of a file, or None if the file is gone or is not an entry."""
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            return None
        entry = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(entry, dict) or not isinstance(entry.get("prompt"), str) or not isinstance(entry.get("state"), str):
        return None
    return {**entry, "id": path.stem, "at": int(path.stem[:13])}


def files():
    return sorted(path for path in folder().glob("*.json") if ID.fullmatch(path.stem))


def live(path):
    """If the run of this entry still holds its lock. No PID is stored: the lock ends with the run."""
    try:
        fd = os.open(path.with_suffix(".lock"), os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        return False
    except BlockingIOError:
        return True
    finally:
        os.close(fd)


def waiting(path):
    """A request whose run can still start."""
    return time.time() - int(path.stem[:13]) / 1000 < START


def busy(path):
    if live(path):
        return True
    entry = read(path)
    return bool(entry) and entry.get("state") == "queued" and waiting(path)


def remove(path):
    for suffix in (".json", ".stop", ".lock"):
        path.with_suffix(suffix).unlink(missing_ok=True)


def shown(path):
    entry = read(path)
    if not entry or entry.get("state") in ("done", "failed") or live(path):
        return entry
    # The run can end between the two reads above.
    entry = read(path)
    if not entry or entry.get("state") in ("done", "failed"):
        return entry
    if entry.get("state") == "queued" and waiting(path):
        return entry
    return {**entry, "state": "failed", "error": "The run ended before it had a result."}


def history():
    entries, size = [], 0
    for path in reversed(files()):
        entry = shown(path)
        if not entry:
            continue
        if entry["state"] == "queued":
            path.chmod(0o600)  # The mod cannot choose the mode of a file.
        size += len(json.dumps(entry))
        if size > LIST_BYTES:
            break
        entries.append(entry)
    return {"folder": str(folder()), "entries": entries[::-1]}


def clear(ids):
    # Listing is byte-limited. A different window can finish a run during confirmation.
    base = folder()
    for key in ids:
        path = base / f"{key}.json"
        if read(path) and not busy(path):
            remove(path)


def environment():
    # The installed launcher binds the root, checks credentials and sets the provider's private HOME.
    home = Path(os.environ["HOME"])
    path = os.pathsep.join(part for part in os.get_exec_path() if os.path.isabs(part))
    env = {key: os.environ[key] for key in ("USER", "LOGNAME", "LANG", "LC_ALL", "SHELL", "TERM") if key in os.environ}
    return {**env, "HOME": str(ROOT.parent if home.is_relative_to(ROOT) else home), "PATH": path or os.defpath}


@lru_cache(maxsize=1)
def accounts():
    # Workbench orders the default first, followed by numbered and named accounts.
    # Keep that choice for the entire run, including any cleanup.
    try:
        ids = sp.check_output([WORKBENCH, "--recovery-accounts"], env=environment(), cwd=ROOT,
                              stdin=sp.DEVNULL, stderr=sp.DEVNULL, text=True, timeout=10)
    except (OSError, sp.SubprocessError):
        raise Failure("Sharpen could not list Workbench accounts.") from None
    ready = {}
    for line in ids.splitlines():
        name = line.partition("\t")[0]
        ready.setdefault(name.partition("-")[0], name)
    return ready


def program(tool):
    profile = accounts().get(tool)
    if not profile:
        raise Failure(f"Connect a {NAMES[tool]} account in Workbench.")
    if not shutil.which(tool, path=environment()["PATH"]):
        raise Failure(f"{NAMES[tool]} is not installed.")
    return [WORKBENCH, "--account-helper", profile, "sharpen"]


def ask(tool, args, text=""):
    """The output of a CLI command that calls no model."""
    with tempfile.TemporaryDirectory(prefix="sharpen-", dir=TEMP) as cwd:
        return sp.run([*program(tool), *args], input=text, cwd=cwd, env=environment(), check=True,
                      stdout=sp.PIPE, stderr=sp.DEVNULL, encoding="utf-8", timeout=20).stdout


def rows(text):
    """The JSON objects of an output with one on each line. Other lines are notices."""
    for line in text.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if isinstance(row, dict):
            yield row


def claude_models():
    # The control request that an SDK host sends first. It is not a prompt.
    request = json.dumps({"type": "control_request", "request_id": "models", "request": {"subtype": "initialize"}})
    text = ask("claude", [*CLAUDE, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], request + "\n")
    (reply,) = (row["response"]["response"] for row in rows(text) if row.get("type") == "control_response")
    # "default" is another name of a listed model. "Opus 5.6 · For complex work" has the version.
    return [{"id": model["value"], "name": model["description"].split(" · ")[0] or model["displayName"],
             "efforts": model.get("supportedEffortLevels") or []}
            for model in reply["models"] if model["value"] != "default"]


def codex_models():
    return [{"id": model["slug"], "name": model["display_name"],
             "efforts": [level["effort"] for level in model["supported_reasoning_levels"]]}
            for model in json.loads(ask("codex", ["debug", "models"]))["models"] if model["visibility"] == "list"]


def grok_models():
    ids = re.findall(r"^\s+[-*]\s+(\S+)", ask("grok", ["models"]).partition("Available models:")[2], re.M)
    # The list does not say which models take an effort, so "" leaves the choice to Grok.
    return [{"id": name, "name": name, "efforts": ["low", "medium", "high", ""]} for name in ids if name != "default"]


def agy_models():
    # The effort is part of each ID.
    lines = (line.split("\t") for line in ask("agy", ["models"]).splitlines())
    return [{"id": line[0].strip(), "name": line[1].strip(), "efforts": []} for line in lines if len(line) == 2]


READERS = {"claude": claude_models, "codex": codex_models, "grok": grok_models, "agy": agy_models}


def models():
    accounts()

    def group(tool):
        try:
            found = [model for model in READERS[tool]() if SLUG.fullmatch(model["id"])]
        except (Failure, OSError, ValueError, KeyError, TypeError, AttributeError, sp.SubprocessError):
            return None  # A broken CLI hides only its own group.
        return {"tool": tool, "name": NAMES[tool], "models": found} if found else None

    with ThreadPoolExecutor(len(READERS)) as pool:
        return {"groups": [found for found in pool.map(group, READERS) if found]}


def rules():
    try:
        if SKILL.resolve() != SKILL or SKILL.stat().st_nlink != 1 or not SKILL.is_file():
            raise Failure("The Sharpen rules must be a regular file without links.")
        text = SKILL.read_text(encoding="utf-8")
    except OSError:
        raise Failure(f"The rules are missing: {SKILL}") from None
    body = re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.S)
    head, *parts = re.split(r"^# (.+)\n", body, flags=re.M)
    sections = {name.strip(): content.strip() for name, content in zip(parts[::2], parts[1::2])}
    for name in SECTIONS:
        if not sections.get(name):
            raise Failure(f"The rules have no “{name}” section: {SKILL}")
    kept = [f"# {name}\n\n{content}" for name, content in sections.items() if name != "Read"]
    return "\n\n".join([head.strip(), *kept, THIS_RUN])


def command(tool, model, effort, session):
    """The arguments of a run. The prompt and the rules go to stdin."""
    level = ["--effort", effort] if effort else []
    if tool == "claude":
        return [*CLAUDE, "--output-format", "json", "--model", model, *level]
    if tool == "codex":
        off = ("shell_tool", "hooks", "plugins", "apps", "view_image", "image_generation")
        return ["exec", "--ephemeral", "--ignore-user-config", "-s", "read-only", "--skip-git-repo-check",
                *(word for name in off for word in ("--disable", name)), "--no-subagents", "--web-search", "disabled",
                "--json", "-m", model, *level, "-"]
    if tool == "grok":
        tools = "run_terminal_cmd,read_file,grep,list_dir,search_replace,write,web_search,web_fetch,Agent"
        return ["-s", session, "--output-format", "json", "--permission-mode", "dontAsk", "--disallowed-tools", tools,
                "--disable-web-search", "--no-subagents", "--no-plan", "--no-memory", "-m", model, *level, "-p", "-"]
    # Its own server, so that a stop also ends the turn. No paid credits after the quota.
    settings = {"agentMode": "", "toolPermission": "strict", "allowNonWorkspaceAccess": False, "useG1Credits": False}
    return ["--input-format", "stream-json", "--output-format", "stream-json", "--no-server", "--sandbox",
            "--disable-slash-commands", "--settings", json.dumps(settings), "--model", model, *level]


def answer(tool, output):
    """The text and the error of a run, each "" if there is none."""
    try:
        found = [json.loads(output)]  # one object, which can take more than one line
    except ValueError:
        found = list(rows(output))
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


def reason(tool, error):
    """A plain sentence for the error of a CLI."""
    if re.search(r"usage limit|rate.?limit|hit your .*limit|limit reached|quota|RESOURCE_EXHAUSTED|\b429\b|out of credits", error, re.I):
        return f"This {ACCOUNTS[tool]} account is at its limit."
    if re.search(r"\blog ?in\b|\bsign ?in\b|logged out|unauthori[sz]ed|authenticat|\b401\b", error, re.I):
        return f"{NAMES[tool]} is not signed in. Reconnect the account in Workbench."
    line = next((line.strip() for line in error.splitlines() if line.strip()), "")
    line = re.sub(r"^(error|fatal)\s*:\s*", "", line, flags=re.I)
    return f"{NAMES[tool]} failed: {line[:300]}" if line else f"{NAMES[tool]} gave no result."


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
        if len(fences) % 2 == 0:
            fences.append((i, fence))
        elif not rest and fence[0] == fences[-1][1][0] and len(fence) >= len(fences[-1][1]):
            fences.append((i, fence))
    if len(fences) != 2:
        return text.strip(), ""
    (start, _), (end, _) = fences
    before = "\n".join(lines[:start]).strip()
    if before and not re.fullmatch(r"\W*(here( it is)?|(here|(the |this )?sharpened)\b.*\b(prompt|version)\b.*):\W*", before, re.I):
        return text.strip(), ""
    note = "\n".join(line.strip() for line in lines[end + 1:] if line.strip())
    return "\n".join(lines[start + 1:end]).strip("\n"), note


def finish(process):
    """End the CLI and its children. They are in a process group that only this run made."""
    for number, seconds in ((signal.SIGTERM, 3), (signal.SIGKILL, 3)):
        try:
            os.killpg(process.pid, number)
        except (ProcessLookupError, PermissionError):
            break  # Nothing is left in the group, or only a process that has ended.
        until = time.monotonic() + seconds
        while process.poll() is None and time.monotonic() < until:
            time.sleep(0.05)
    process.wait()


def forget(tool, session, output, cwd):
    """Delete the session that this run made, by its exact ID. With no exact ID, delete nothing."""
    if tool == "grok":
        args = ["sessions", "delete", session]
    elif tool == "agy":
        found = {row.get("conversation_id") or (row.get("result") or {}).get("conversation_id")
                 for row in rows(output) if row.get("event") in ("init", "result")} - {None}
        try:
            (key,) = found
            if str(UUID(key)) != key:
                return
        except (ValueError, TypeError, AttributeError):
            return
        args = ["conversations", "clean", "--yes", key]
    else:
        return
    try:
        sp.run([*program(tool), *args], cwd=cwd, env=environment(), stdin=sp.DEVNULL, stdout=sp.DEVNULL,
               stderr=sp.DEVNULL, timeout=20, check=False)
    except (Failure, OSError, sp.SubprocessError):
        pass  # The result is worth more than the cleanup.


def sharpen(entry, stop):
    tool, session = entry["tool"], str(uuid4())
    text = rules() + entry["prompt"].strip() + "\n"
    if tool == "agy":
        text = json.dumps({"event": "user", "message": {"content": text}}) + "\n"
    args = [*program(tool), *command(tool, entry["model"], entry["effort"], session)]
    # Unnamed files hold the input and output, so the folder of the run stays empty.
    with tempfile.TemporaryDirectory(prefix="sharpen-", dir=TEMP) as cwd, \
            tempfile.TemporaryFile(dir=TEMP) as source, tempfile.TemporaryFile(dir=TEMP) as output, \
            tempfile.TemporaryFile(dir=TEMP) as errors:
        source.write(text.encode())
        source.seek(0)
        until = time.monotonic() + LIMIT
        stopped = ""
        process = None
        try:
            process = sp.Popen(args, cwd=cwd, env=environment(), stdin=source, stdout=output, stderr=errors, start_new_session=True)
            while process.poll() is None and not stopped:
                if stop.exists():
                    stopped = "You stopped this run."
                elif time.monotonic() > until:
                    stopped = f"The run took more than {round(LIMIT / 60)} minutes."
                else:
                    time.sleep(0.1)
        finally:
            if process:
                finish(process)
                output.seek(0)
                printed = output.read().decode(errors="replace")
                forget(tool, session, printed, cwd)
        if stopped:
            raise Failure(stopped)
        errors.seek(0)
        try:
            reply, error = answer(tool, printed)
        except (KeyError, TypeError, AttributeError):
            raise Failure(f"{NAMES[tool]} gave a reply that Sharpen cannot read.") from None
        if error or process.returncode or not reply.strip():
            raise Failure(reason(tool, error or errors.read().decode(errors="replace")))
        result, note = split(reply)
        if not result.strip():
            raise Failure(f"{NAMES[tool]} gave no result.")
        return {"result": result, "note": note}


def valid(entry):
    fits = {"tool": lambda v: v in NAMES, "model": SLUG.fullmatch, "effort": EFFORT.fullmatch,
            "name": lambda v: 0 < len(v) <= 200, "prompt": lambda v: 0 < len(v.strip()) <= PROMPT_CHARACTERS}
    for name, check in fits.items():
        if not isinstance(entry.get(name), str) or not check(entry[name]):
            raise Failure(f"The request has no valid {name}.")


def prune():
    for path in files()[:-KEEP]:
        if not busy(path):
            remove(path)


def interrupted(_signal, _frame):
    raise Failure("The run was interrupted.")


def run(path):
    folder()
    lock = os.open(path.with_suffix(".lock"), os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    for tries in range(20):
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            break
        except BlockingIOError:
            time.sleep(0.05)  # A list looks at the lock for a moment.
    else:
        raise Failure("This prompt already runs.")
    entry = read(path)
    if not entry or entry.get("state") != "queued":
        path.with_suffix(".lock").unlink(missing_ok=True)
        raise Failure("There is no new request with this ID.")
    entry = {name: entry.get(name) for name in ("id", "at", "prompt", "tool", "model", "name", "effort")}
    save(path, {**entry, "state": "running"})
    prune()
    # The run must outlive the panel, the app and the time limit of a mod's command. The child keeps the lock.
    if os.fork():
        return
    os.setsid()
    null = os.open(os.devnull, os.O_RDWR)
    for fd in range(3):
        os.dup2(null, fd)
    for number in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(number, interrupted)
    stop = path.with_suffix(".stop")
    try:
        try:
            valid(entry)
            outcome = {"state": "done", **sharpen(entry, stop)}
        except Failure as failure:
            outcome = {"state": "failed", "error": str(failure)}
        except Exception as error:  # The panel must show each end of a run.
            outcome = {"state": "failed", "error": f"Sharpen failed: {type(error).__name__}"}
        save(path, {**entry, **outcome})
    finally:
        stop.unlink(missing_ok=True)
        path.with_suffix(".lock").unlink(missing_ok=True)
        os._exit(0)


def main(args):
    os.umask(0o077)
    action, *rest = args or [""]
    if action in ("run", "stop") and len(rest) == 1 and ID.fullmatch(rest[0]):
        path = folder() / f"{rest[0]}.json"
        if action == "run":
            run(path)
        elif busy(path):
            os.close(os.open(path.with_suffix(".stop"), os.O_CREAT | os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600))
    elif action in ("models", "list") and not rest:
        print(json.dumps(models() if action == "models" else history(), ensure_ascii=False))
    elif action == "clear" and rest and all(ID.fullmatch(key) for key in rest):
        clear(rest)
    else:
        raise Failure("Use models, list, run <id>, stop <id> or clear <ids>.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (Failure, OSError) as failure:
        sys.exit(str(failure))
