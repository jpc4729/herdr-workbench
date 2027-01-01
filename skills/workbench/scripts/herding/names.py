"""The tools, the roles, and what the name of a worker, a run and a choice can be."""

import os
import re
from pathlib import Path

TOOLS = ("claude", "codex", "grok", "agy")
ROLES = ("worker", "reviewer")
# hc allows 32 characters in a name, and the hc name adds `-` and the run hash.
RUN_HASH_LENGTH = 6
NAME_LENGTH = 32 - 1 - RUN_HASH_LENGTH
NAME = re.compile(rf"[a-z0-9_-]{{1,{NAME_LENGTH}}}")
RUN_ID = re.compile(r"[A-Za-z0-9._-]+")
# A model or an effort goes into a label.
CHOICE = re.compile(r"[A-Za-z0-9._:/\[\]-]{1,64}")
# bin/scratch uses the caller's TMPDIR. /tmp resolves to /private/tmp on macOS.
TEMP_ROOT = Path(os.environ.get("TMPDIR") or "/tmp")
RUN_ROOTS = (TEMP_ROOT / "agents", TEMP_ROOT.resolve() / "agents")
# The name of a run folder that `scratch herd-<slug>` makes.
RUN_NAME = re.compile(r"herd-[A-Za-z0-9._-]+\.[A-Za-z0-9]{6}")
