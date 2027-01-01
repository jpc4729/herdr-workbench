"""The models that each CLI offers. None of this calls a model."""

import json
import re
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

from .accounts import environment, program
from .call import work_folder
from .failure import Failure
from .tools import CLAUDE, SLUG
from .transcripts import objects


def ask(tool, args, text=""):
    with tempfile.TemporaryDirectory(prefix="sharpen-", dir=work_folder()) as cwd:
        return subprocess.run([*program(tool), *args], input=text, cwd=cwd, env=environment(), check=True,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="utf-8", timeout=20).stdout


def claude_models():
    # The control request that an SDK host sends first. It is not a prompt.
    request = json.dumps({"type": "control_request", "request_id": "models", "request": {"subtype": "initialize"}})
    text = ask("claude", [*CLAUDE, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"], request + "\n")
    (reply,) = (row["response"]["response"] for row in objects(text) if row.get("type") == "control_response")
    # "default" is another name of a listed model. "Opus 5.6 · For complex work" has the version.
    return [{"id": model["value"], "name": model["description"].split(" · ")[0] or model["displayName"],
             "efforts": model.get("supportedEffortLevels") or []}
            for model in reply["models"] if model["value"] != "default"]


def codex_models():
    return [{"id": model["slug"], "name": model["display_name"],
             "efforts": [level["effort"] for level in model["supported_reasoning_levels"]]}
            for model in json.loads(ask("codex", ["debug", "models"]))["models"] if model["visibility"] == "list"]


def grok_models():
    ids = re.findall(r"^\s+[-*]\s+(\S+)", ask("grok", ["models"]).partition("Available models:")[2], re.MULTILINE)
    # The list does not say which models take an effort, so "" leaves the choice to Grok.
    return [{"id": name, "name": name, "efforts": ["low", "medium", "high", ""]} for name in ids if name != "default"]


def agy_models():
    # The effort is part of each ID.
    lines = (line.split("\t") for line in ask("agy", ["models"]).splitlines())
    return [{"id": line[0].strip(), "name": line[1].strip(), "efforts": []} for line in lines if len(line) == 2]


READERS = {"claude": claude_models, "codex": codex_models, "grok": grok_models, "agy": agy_models}


def group(tool):
    try:
        return {"tool": tool, "models": [model for model in READERS[tool]() if SLUG.fullmatch(model["id"])]}
    except (Failure, OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        return {"models": []}  # A broken CLI hides only its own group.


def models():
    with ThreadPoolExecutor(len(READERS)) as pool:
        return [found for found in pool.map(group, READERS) if found["models"]]
