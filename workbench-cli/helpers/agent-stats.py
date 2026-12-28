"""Read managed Claude and Codex transcripts for Workbench Insights."""

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
from collections import defaultdict, deque, namedtuple
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / "bin"
SEARCH = os.pathsep.join(path for path in os.get_exec_path() if os.path.isabs(path)) or os.defpath

CORRECTION = re.compile(
    r"\b(wrong|revert|undo|not what i asked|you didn'?t|you didn’t|why did you|that is not)\b",
    re.IGNORECASE,
)
# A longer prompt is a brief, where words such as "wrong" describe the task.
CORRECTION_LENGTH = 600
FIX = re.compile(r"fix(e[sd])?\b", re.IGNORECASE)
FEAT = re.compile(r"feat(ure)?\b", re.IGNORECASE)
INTERRUPTED = "[Request interrupted by user"
# Claude can repeat the paste id in the closing tag.
PROMPT_PREFIX = re.compile(
    r"(?:<hc\b[^>]*>.*?</hc>|"
    r"<(?P<tag>pasted_content(?:-[\w-]+)?)(?P<attrs>\s[^>]*)?>.*?</(?P=tag)(?P=attrs)?>)\s*",
    re.DOTALL,
)
# herd.py puts the role first and the task line last, with optional rules and context between.
# Older launches end at Mode. A handoff starts its settings directly after the brief.
WORKBENCH_HEADER = re.compile(r"Workbench (?:worker|reviewer) task: [a-z0-9_-]+\.\n\n")
WORKBENCH_TASK = re.compile(
    rf"(?P<tag><hc\b[^>]*>(?:.*\n)*)?{WORKBENCH_HEADER.pattern}"
    r"(?:.*\n)*Brief: .+\. (?:Report: .+\. Coordinator: t[a-z0-9]+\. Mode: (?:quiet|send)\. ?|(?=Workbench depth: |Model: ))"
    r"(?:Workbench depth: \d+\. ?)?(?:Model: (?:template default|\S+)\. Effort: (?:template default|\S+)\.)?"
    r"(?: Owns: (?P<owns>/.*)\.)?(?(tag)</hc>)\s*"
)
# Codex names each file of a session by its start and the id of the session.
ROLLOUT = re.compile(r"rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([^_.]+)")
# The Codex records that scan_codex reads. Most lines hold other data and are not parsed.
CODEX_RECORDS = (
    b'"session_meta"',
    b'"turn_context"',
    b'"token_usage_record"',
    b'"task_started"',
    b'"task_complete"',
    b'"turn_aborted"',
    b'"UserMessage"',
    b'"user_message"',
)
# The items that are one tool call each. Code mode wraps them in calls that are not counted.
CODEX_CALLS = (
    "CommandExecution",
    "FileChange",
    "McpToolCall",
    "DynamicToolCall",
    "CollabAgentToolCall",
    "ImageView",
    "WebSearch",
    "Extension",
)
CODEX_DETAIL = (b'"compacted"', *(f'"{name}"'.encode() for name in CODEX_CALLS))
# The user stopped these calls. A call that a permission rule blocks is a failed call.
USER_DENIALS = ("user-rejected", "interrupted", "cancelled")
# A reply ends a possible mirror pair, even on lines we skip without decoding.
CODEX_REPLY = re.compile(rb'"type"\s*:\s*"(?:agent_message|AgentMessage)"|"role"\s*:\s*"assistant"')
# Old response items mix the user's words with instructions and summaries.
# Match the exclusions in workbench-search/history.rs. human_text handles tags.
CODEX_CONTEXT = (
    "# AGENTS.md instructions",
    "<environment_context",
    "<user_instructions>",
    "<system-reminder",
    "<system_instruction",
    "<codex_internal_context",
    "<task-notification",
    "<subagent_notification",
    "<local-command-",
    "<bash-stdout",
    "<bash-stderr",
    "<command-name>",
    "<user_shell_command",
    "<turn_aborted",
    "<skill>",
    INTERRUPTED,
    "<image>",
    "<image name=",
    "</image>",
    "This session is being continued from a previous conversation",
    "A previous model generated a summary",
    "Another language model started to solve this problem",
)
MAIN = "main session"


def managed_homes():
    """The account ID of each tool folder. The launcher checks the install, login markers and
    credentials, including pending logins."""
    home = Path(os.environ["HOME"])
    # The launcher needs a parent HOME when called inside a managed provider.
    env = {"PATH": SEARCH, "HOME": str(ROOT.parent if home.is_relative_to(ROOT) else home)}
    ids = subprocess.check_output(
        [BIN / "workbench", "--recovery-accounts"], cwd=ROOT, env=env, text=True,
        stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10,
    )
    homes = {"claude": {}, "codex": {}}
    for line in ids.splitlines():
        name, _, config = line.partition("\t")
        tool = name.partition("-")[0]
        if tool in homes:
            homes[tool][Path(config)] = name
    return homes


def transcripts(home, folder):
    """Descend only through real directories, including when a session was archived."""
    start = home / folder
    if start.is_symlink():
        return
    for directory, _, files in os.walk(start):
        for name in files:
            if name.endswith((".jsonl", ".jsonl.zst")):
                yield Path(directory) / name


def transcript_file(path):
    path = Path(path)
    if path.is_symlink() or os.path.realpath(path) != str(path):
        raise OSError("unsafe transcript path")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_uid != os.geteuid():
            raise OSError("unsafe transcript file")
        return os.fdopen(fd, "rb")
    except BaseException:
        os.close(fd)
        raise


@lru_cache(maxsize=256)
def local_day(ts):
    """A record and its facts use the same timestamp. A missing zone means UTC."""
    stamp = datetime.fromisoformat(ts.removesuffix("Z"))
    if stamp.tzinfo is None:
        stamp = stamp.replace(tzinfo=timezone.utc)
    return stamp.astimezone().date().isoformat()


def is_correction(text):
    return len(text) <= CORRECTION_LENGTH and bool(CORRECTION.search(text))


def role_name(record, field):
    """Ignore damaged role metadata so a nested record or another copy can supply it."""
    role = record.get(field) if isinstance(record, dict) else None
    return role if isinstance(role, str) and role else None


def prompt_digest(text):
    """Compare repeated records without keeping the text of the prompt."""
    return hashlib.sha256(text.encode("utf-8", errors="surrogatepass")).digest()


def message_text(content, skip_prefixes=()):
    """The text of a user message, else None if it holds the result of a tool."""
    if isinstance(content, str):
        text = content.lstrip()
        return None if text.startswith(skip_prefixes) else text
    if not isinstance(content, list):
        return None
    # A prompt with an image or a skill counts by its text.
    blocks = [b for b in content if isinstance(b, dict)]
    if any(b.get("type") == "tool_result" for b in blocks):
        return None
    texts = (b.get("text") for b in blocks if b.get("type") in ("text", "input_text"))
    return "\n".join(
        text for text in texts if isinstance(text, str) and not text.lstrip().startswith(skip_prefixes)
    ).lstrip()


def human_text(text):
    """The user's words after notices and pasted context, without Esc markers."""
    if not text:
        return None
    pos = 0
    while prefix := PROMPT_PREFIX.match(text, pos):
        pos = prefix.end()
    tail = text[pos:]
    return tail if tail and not tail.startswith(("<", INTERRUPTED)) else None


def is_workbench_task(text):
    """A worker gets one launch. A person can quote several in one prompt."""
    task = WORKBENCH_TASK.fullmatch(text)
    if not task or len(WORKBENCH_HEADER.findall(text)) != 1:
        return False
    if not task["owns"] or task["tag"]:
        return True
    # Owned paths are absolute. A comma in the user's sentence does not
    # start a new path. An untagged list has no explicit end marker.
    last = task["owns"].rsplit(", /", 1)[-1]
    head, period, tail = last.rpartition(". ")
    # Prefer the human prompt unless the period is part of a numbered
    # title or the next word completes a filename such as "Dr. Smith.md".
    if not period or os.path.basename(head).isdigit():
        return True
    return len(tail.split()) == 1 and bool(os.path.splitext(tail)[1])


def claude_tokens(usage):
    """The tokens of one request: input, cache read, 5-minute write, 1-hour write and output."""

    def n(key, d=usage):
        return d.get(key) or 0

    split = usage.get("cache_creation")
    if isinstance(split, dict):
        write_5m = n("ephemeral_5m_input_tokens", split)
        write_1h = n("ephemeral_1h_input_tokens", split)
    else:
        write_5m, write_1h = n("cache_creation_input_tokens"), 0
    return n("input_tokens"), n("cache_read_input_tokens"), write_5m, write_1h, n("output_tokens")


ClaudeJob = namedtuple("ClaudeJob", "path main session copies")


def transcript_record(line):
    """Ignore damaged rows and unfinished appends in either tool's transcript."""
    try:
        record = json.loads(line)
        if not isinstance(record, dict):
            return None
        # Titles and other metadata can have no timestamp.
        if "timestamp" in record:
            ts = record["timestamp"]
            if not isinstance(ts, str) or len(ts) < 16:
                return None
            local_day(ts)
    except (ValueError, OverflowError, OSError):
        return None
    return record


def claude_records(path, unread):
    try:
        with transcript_file(path) as f:
            for line in f:
                if record := transcript_record(line):
                    yield record
    except OSError:
        # A profile move can remove a copy after the scan was scheduled.
        unread.append(path)


def failed_calls(content, calls):
    """The keys of the calls whose results in a user message are errors."""
    for block in content if isinstance(content, list) else ():
        if isinstance(block, dict) and block.get("type") == "tool_result" and block.get("is_error"):
            if block.get("tool_use_id") in calls:
                yield calls[block["tool_use_id"]]


class Facts:
    """The local day and the model of each request, prompt, call and stop, for daily totals.

    Each one has a key, so that a caller can count a copy once. The keys and
    values hold no text of the transcript.
    """

    def __init__(self):
        self.found = {}
        self.tokens = {}
        self.cwd = self.last = None
        self.days = set()
        self.begin_file()

    def begin_file(self):
        self.model = None
        self.waiting = []

    def end_file(self):
        """A prompt with no reply belongs to the model before it."""
        for fact in self.waiting:
            fact[1] = fact[1] or self.model

    def active(self, ts):
        self.last = max(self.last or ts, ts)
        self.days.add(local_day(ts))

    def use(self, model):
        self.model = model
        for fact in self.waiting:
            fact[1] = fact[1] or model
        self.waiting.clear()

    def add(self, kind, key, ts):
        day = local_day(ts)
        fact = self.found.setdefault((kind, key), [day, None])
        fact[0] = min(fact[0], day)
        # The next request answers a prompt, perhaps with another model.
        if kind == "prompt" or not self.model:
            self.waiting.append(fact)
        else:
            fact[1] = fact[1] or self.model

    def result(self, prompts, **more):
        """Keep only the prompts that the scan kept as separate ones."""
        found = {key: fact for key, fact in self.found.items() if key[0] != "prompt" or key[1] in prompts}
        return {"facts": found, "tokens": self.tokens, "cwd": self.cwd, "last": self.last, "days": self.days, **more}


def title_of(titles, openings):
    """The name of a session, or None if it only repeats the start of a prompt."""
    title = " ".join((titles.get("custom-title") or titles.get("ai-title") or "").split())
    start = title.casefold().rstrip(" .…")
    return title[:120] if start and not any(text.startswith(start) for text in openings) else None


def scan(path, main, copies=()):
    """Summarise one Claude transcript across the homes and forks that continued it."""
    facts = Facts()
    titles, openings, forked = {}, set(), False
    unread = []
    first = None
    requests = {}
    prompts = {}
    deliveries = set()
    cwds = set()
    workbench = asked = False
    for copy in (path, *copies):
        pending = defaultdict(deque)
        calls = {}
        facts.begin_file()
        for o in claude_records(copy, unread):
            kind = o.get("type")
            if main and kind in ("custom-title", "ai-title"):
                title = o.get("customTitle" if kind == "custom-title" else "aiTitle")
                titles[kind] = title if isinstance(title, str) else ""
            if not facts.cwd and isinstance(o.get("cwd"), str):
                facts.cwd = o["cwd"]
            msg = o.get("message")
            queued = o.get("attachment")
            if main and kind == "attachment" and isinstance(queued, dict):
                # A prompt that the user typed while the agent worked.
                sender = queued.get("origin")
                if isinstance(sender, dict) and sender.get("kind") == "human":
                    msg = {"content": queued.get("prompt")}
            text = None
            if kind in ("user", "attachment") and isinstance(msg, dict):
                text = message_text(msg.get("content"))
            ended = kind == "user" and text and text.startswith(INTERRUPTED)
            if not main or o.get("isMeta") or o.get("isCompactSummary"):
                text = None
            human = human_text(text)
            ts = o.get("timestamp")
            if human:
                digest = prompt_digest(text)
                key = o.get("uuid") or (ts, digest)
            # Claude can queue several messages before it delivers the batch
            # with new UUIDs. Each delivery consumes one matching queue entry.
            if kind == "assistant" or ended:
                pending.clear()
            elif kind == "attachment" and human:
                pending[digest].append(key)
            elif kind == "user" and human and pending:
                if pending.get(digest):
                    if pending[digest].popleft() != key:
                        deliveries.add(key)
                    human = None
                else:
                    pending.clear()
            # A later prompt might quote a worker brief.
            if text and not asked:
                workbench = workbench or is_workbench_task(text)
                asked = bool(human)
            if not isinstance(ts, str):
                continue
            if first is None or ts < first:
                first = ts
            # A fork starts with copies of the records of its parent.
            if o.get("forkedFrom"):
                forked = True
            else:
                facts.active(ts)
            place = o.get("uuid") or (path, ts)
            if main and ended and kind == "user":
                facts.add("interruption", place, ts)
            elif main and kind == "system" and o.get("subtype") == "compact_boundary":
                facts.add("compaction", place, ts)
            if main and human:
                openings.add(" ".join(human[:400].split()).casefold())
            if not isinstance(msg, dict):
                continue
            if kind == "assistant":
                model = msg.get("model")
                rid = o.get("requestId") or msg.get("id")
                if rid and model and model != "<synthetic>":
                    # One request spans several lines; the one with the most
                    # output tokens holds its final usage.
                    usage = msg.get("usage")
                    usage = usage if isinstance(usage, dict) else {}
                    out = usage.get("output_tokens") or 0
                    facts.use(model)
                    facts.add("request", rid, ts)
                    if rid not in requests or out > requests[rid][2]:
                        fresh, read, write_5m, write_1h, _ = claude_tokens(usage)
                        facts.tokens[rid] = fresh, read, write_5m + write_1h, out
                        requests[rid] = model, o.get("effort") or "none", out
                for block in msg.get("content") or []:
                    if not isinstance(block, dict):
                        continue
                    if block.get("type") == "tool_use":
                        calls[block.get("id")] = call = (rid or path, block.get("id"))
                        facts.add("call", call, ts)
            else:
                if kind == "user" and o.get("toolDenialKind") not in USER_DENIALS:
                    for call in failed_calls(msg.get("content"), calls):
                        facts.found["failed", call] = facts.found["call", call]
                if main and isinstance(o.get("cwd"), str):
                    cwds.add(o["cwd"])
                if main and human:
                    prompts[key] = is_correction(human)
                    facts.add("prompt", key, ts)
        facts.end_file()
    # Another copy can start at the delivery, without its queue entry.
    for key in deliveries:
        prompts.pop(key, None)
    return {
        "detail": facts.result(
            {} if workbench else prompts, unread=unread, forked=forked, title=title_of(titles, openings)
        ),
        "first": first,
        "requests": requests,
        "prompts": {} if workbench else prompts,
        "workbench": workbench,
        "cwds": cwds,
    }


@contextmanager
def rollout_lines(path):
    """Feed a checked file to zstd, so it never reopens a transcript by path."""
    with transcript_file(path) as file:
        if not path.endswith(".zst"):
            yield file
            return
        with subprocess.Popen(
            ["zstd", "-dcq"], stdin=file, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={"PATH": SEARCH}
        ) as done:
            yield done.stdout
        if done.returncode:
            raise OSError("zstd could not read the transcript")


def codex_prompt(payload):
    """The id and text of a user event or an older user response item."""
    if payload.get("type") == "message" and payload.get("role") == "user":
        return payload.get("id"), message_text(payload.get("content"), CODEX_CONTEXT)
    if payload.get("type") == "user_message":
        return payload.get("id"), message_text(payload.get("message"), CODEX_CONTEXT)
    item = payload.get("item")
    if payload.get("type") == "item_completed" and isinstance(item, dict) and item.get("type") == "UserMessage":
        return item.get("id"), message_text(item.get("content"), CODEX_CONTEXT)
    return None, None


class CodexPrompts:
    """Group adjacent copies of one prompt, up to one record per format."""

    def __init__(self):
        self.records = {}
        self.group = {}
        self.digest = None

    def add(self, kind, uid, timestamp, text, aliases):
        digest = prompt_digest(text.strip())
        if digest != self.digest or kind in self.group:
            self.group.clear()
        self.digest = digest
        self.group[kind] = uid or (timestamp, digest)
        # A copy with fewer formats may have only one of these identifiers.
        key = self.group.get("item_completed") or self.group.get("user_message") or self.group[kind]
        for other in self.group.values():
            if other != key:
                aliases["prompts", other] = key
                self.records.pop(other, None)
        self.records[key] = is_correction(text)
        return key


def record_usage(requests, key, usage):
    """Copies of a response can record different stages of its output."""
    if key not in requests or usage[2] > requests[key][2]:
        requests[key] = usage


def rollout_session(path):
    """Codex names the thread in the file name even when a header is missing."""
    name = os.path.basename(path).removesuffix(".zst")
    known = ROLLOUT.match(name)
    return known[1] if known else name


def codex_tokens(usage):
    """Input, cache read, cache write and output. Codex counts both cache parts in its input."""
    whole, read, write, out = (
        usage.get(key) or 0
        for key in ("input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens")
    )
    return max(0, whole - read - write), read, write, out


def scan_codex(path):
    """Summarise one Codex rollout, or None if it cannot be read."""
    try:
        return scan_rollout(path)
    except OSError:
        return None


def scan_rollout(path):
    facts = Facts()
    records = CODEX_RECORDS + CODEX_DETAIL
    thread = None
    parents = set()
    role = None
    effort = "none"
    asked = False
    requests = {}
    prompts = CodexPrompts()
    aliases = {}
    with rollout_lines(path) as lines:
        for line in lines:
            if prompts.group and CODEX_REPLY.search(line):
                prompts.group.clear()
            # Skip long tool outputs. Only user messages can add a prompt.
            if b'"response_item"' in line[:100]:
                if b'"user"' not in line:
                    continue
            elif not any(kind in line for kind in records):
                continue
            o = transcript_record(line)
            if not o:
                continue
            kind, p = o.get("type"), o.get("payload")
            if not isinstance(p, dict):
                continue
            if kind == "session_meta":
                # A fork starts with its own header, then copies its parent's records.
                if thread is not None:
                    if p.get("id") and p["id"] != thread:
                        parents.add(p["id"])
                    continue
                thread = p.get("id") or rollout_session(path)
                if isinstance(p.get("cwd"), str):
                    facts.cwd = p["cwd"]
                source = p.get("source")
                agent = source.get("subagent") if isinstance(source, dict) else None
                role = role_name(p, "agent_role")
                if not role and agent is not None:
                    spawn = agent.get("thread_spawn") if isinstance(agent, dict) else None
                    role = role_name(spawn, "agent_role") or "unknown"
                continue
            if kind == "turn_context":
                effort = p.get("effort") or "none"
                if p.get("model"):
                    facts.use(p["model"])
            uid, text = codex_prompt(p) if kind in ("event_msg", "response_item") else (None, None)
            human = human_text(text)
            # A later prompt might quote a worker brief.
            if text and not asked:
                if is_workbench_task(text):
                    role = role or "workbench"
                asked = bool(human)
            ts = o.get("timestamp")
            if not isinstance(ts, str):
                continue
            ended = p.get("type") in ("task_complete", "turn_aborted")
            if ended or p.get("type") == "task_started" or kind == "token_usage_record":
                prompts.group.clear()
            facts.active(ts)
            item = p.get("item")
            if kind == "compacted":
                facts.add("compaction", p.get("window_id") or ts, ts)
            elif p.get("type") == "turn_aborted" and p.get("reason", "interrupted") == "interrupted":
                facts.add("interruption", p.get("turn_id") or ts, ts)
            elif p.get("type") == "item_completed" and isinstance(item, dict) and item.get("type") in CODEX_CALLS:
                call = item.get("id") or ts
                facts.add("call", call, ts)
                if item.get("status") == "failed":
                    facts.found["failed", call] = facts.found["call", call]
            if kind == "token_usage_record" and p.get("response_id"):
                out = (p.get("usage") or {}).get("output_tokens") or 0
                rid = p["response_id"]
                facts.use(p.get("model") or "unknown")
                facts.add("request", rid, ts)
                if rid not in requests or out > requests[rid][2]:
                    facts.tokens[rid] = codex_tokens(p.get("usage") or {})
                record_usage(requests, rid, (p.get("model") or "unknown", effort, out))
            elif human:
                key = prompts.add(p["type"], uid, ts, human, aliases)
                facts.add("prompt", key, ts)
    facts.end_file()
    return {
        "detail": facts.result(prompts.records),
        "thread": thread or rollout_session(path),
        "parents": parents,
        "role": role,
        "asked": asked,
        "requests": requests,
        "prompts": prompts.records,
        "aliases": aliases,
    }


def file_stat(path):
    """The change time, size and identity of a file. Keep missing paths distinct."""
    try:
        found = os.stat(path, follow_symlinks=False)
    except OSError:
        return 0, 0, path
    return found.st_mtime, found.st_size, (found.st_dev, found.st_ino)


def collect_codex(start_dt, homes):
    """Each Codex rollout of the sessions touched since start, and the
    compressed ones that need the missing zstd."""
    sessions = defaultdict(dict)
    touched = set()
    for home in homes:
        for folder in ("sessions", "archived_sessions"):
            for file in transcripts(home, folder):
                if not file.name.startswith("rollout-"):
                    continue
                path = str(file)
                session = rollout_session(path)
                changed, _, identity = file_stat(path)
                sessions[session][identity] = path
                # A file that is gone goes on to the count of unread files.
                if not changed or changed >= start_dt.timestamp():
                    touched.add(session)
    # The first file of a session names its role, and can be older than the window.
    found = [path for session in touched for path in sessions[session].values()]
    if shutil.which("zstd", path=SEARCH):
        return found, []
    plain = [path for path in found if not path.endswith(".zst")]
    return plain, [path for path in found if path.endswith(".zst")]


def collect(start_dt, homes):
    """One job per Claude transcript, including copies in other homes or forks."""
    cutoff = start_dt.timestamp()
    copies = defaultdict(dict)
    for home in homes:
        for file in transcripts(home, "projects"):
            parts = file.relative_to(home / "projects").parts
            if not file.name.endswith(".jsonl"):
                continue
            if len(parts) != 2 and not (len(parts) >= 4 and parts[2] == "subagents" and file.name.startswith("agent-")):
                continue
            path = str(file)
            changed, size, identity = file_stat(path)
            if changed >= cutoff:
                copies[len(parts) == 2, file.name][identity] = (size, path)
    jobs = []
    for (main, _), found in copies.items():
        # Both copies can continue after they split.
        path, *others = [copy for _, copy in sorted(found.values(), reverse=True)]
        jobs.append(ClaudeJob(path, main, Path(path).stem, others))
    return jobs


def git(args):
    # Transcript paths can refer to untrusted projects. Read local metadata only.
    env = {"PATH": SEARCH, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull,
           "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": ""}
    try:
        out = subprocess.run(
            ["git", "--no-pager", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false",
             "-c", "log.showSignature=false", *args],
            env=env, cwd=ROOT, capture_output=True, text=True, errors="replace", timeout=30, check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return out.stdout if out.returncode == 0 else None


def repo_at(cwd):
    """The shared Git folder and the name of the repo of a folder, or None."""
    if not os.path.isabs(cwd) or not os.path.isdir(cwd):
        return None
    common = git(
        ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"]
    )
    if not common:
        return None
    common = os.path.realpath(common.strip())
    top = os.path.dirname(common) if common.endswith(".git") else common
    parent, name = os.path.split(top)
    if name == "main":
        # The <owner>/<repo>/main worktree layout.
        parent, repo = os.path.split(parent)
        name = f"{os.path.basename(parent)}/{repo}"
    return common, name


def linked_records(pairs):
    """Join overlapping pairs, even when no file contains every record format."""
    links = {}

    def root(key):
        while key in links:
            key = links[key]
        return key

    for (field, old), new in pairs:
        left, right = root((field, old)), root((field, new))
        if left != right:
            links[left] = right
    return {key: root(key)[1] for key in links}


def identify_copies(results, ancestors):
    """A full copy connects records that another part or fork can store separately."""
    aliases = defaultdict(list)
    for part in results:
        if part["aliases"]:
            for owner in ancestors[part["thread"]] | {part["thread"]}:
                aliases[owner].extend(part["aliases"].items())
    by_thread = {}
    for part in results:
        thread = part["thread"]
        if thread not in by_thread:
            family = ancestors[thread] | {thread}
            by_thread[thread] = linked_records(pair for owner in sorted(family) for pair in aliases[owner])
        links = by_thread[thread]
        if links:
            part = part.copy()
            facts = {
                (kind, links.get(("prompts", key), key) if kind == "prompt" else key): fact
                for (kind, key), fact in part["detail"]["facts"].items()
            }
            part["detail"] = {**part["detail"], "facts": facts}
        yield part


def codex_work(results):
    """Credit shared work to the first thread in a family that recorded it."""
    # The first message of a session decides its role. Its file can be older than the window.
    roles = {}
    ancestors = defaultdict(set)
    for r in results:
        ancestors[r["thread"]].update(r["parents"])
        # A subagent header is stronger evidence than a prompt in a headerless copy.
        if r["role"] and r["role"] != "workbench":
            roles[r["thread"]] = r["role"]
        elif r["role"] or r["asked"]:
            roles.setdefault(r["thread"], r["role"] or MAIN)
    # Copies include every ancestor's header. Count parents before children and
    # use the thread id to break ties when only siblings have the shared work.
    results.sort(key=lambda r: (len(ancestors[r["thread"]]), r["thread"]))

    rollouts = defaultdict(list)
    requests, facts = {}, {}
    for r in identify_copies(results, ancestors):
        family = ancestors[r["thread"]]
        # The parent index also contains earlier parts of this same child.
        related = [part for parent in sorted(family) for part in rollouts[parent] if part["thread"] != r["thread"]]
        for rid, req in r["requests"].items():
            owner = next((part["thread"] for part in related if (part["thread"], rid) in requests), r["thread"])
            record_usage(requests, (owner, rid), req)
        for key, (day, model) in r["detail"]["facts"].items():
            owner = next((part["thread"] for part in related if (part["thread"], key) in facts), r["thread"])
            known = facts.setdefault((owner, key), (day, model))
            facts[owner, key] = min(known[0], day), known[1] or model
        rollouts[r["thread"]].append(r)
        for parent in family:
            rollouts[parent].append(r)
    return roles, requests, facts


def read_transcripts(start_dt, homes):
    """Read all records of touched sessions, including earlier copies."""
    jobs = collect(start_dt, homes["claude"])
    jobs.sort(key=lambda job: file_stat(job.path)[1], reverse=True)
    codex_paths, skipped = collect_codex(start_dt, homes["codex"])
    codex_paths.sort(key=lambda path: file_stat(path)[1], reverse=True)
    with ProcessPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as pool:
        results = list(pool.map(scan, [job.path for job in jobs], [job.main for job in jobs],
                                [job.copies for job in jobs], chunksize=4))
        codex = list(pool.map(scan_codex, codex_paths, chunksize=4))
    # The start time in the file name orders the first messages that decide roles.
    ordered = sorted(zip(codex_paths, codex), key=lambda pair: os.path.basename(pair[0]))
    return list(zip(jobs, results)), ordered, skipped
