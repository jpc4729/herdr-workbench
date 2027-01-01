"""The sessions of Codex: one scan for each file. families.py joins the files of one session, and its forks."""

import os
import re
from collections import defaultdict

from search_index.fields import field, mapping, number
from search_index.files import lines
from search_index.messages import CODEX_INJECTED

from .facts import Facts, keep_final
from .logs import Job, file_at, find, record
from .prompts import digest, human_text, is_correction, is_worker_task, text_of

# Codex names each file of a session by its start and the id of the session.
ROLLOUT = re.compile(r"rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([^_.]+)")
# The items that are one tool call each. Code mode wraps them in calls that are not counted.
CALLS = ("CommandExecution", "FileChange", "McpToolCall", "DynamicToolCall", "CollabAgentToolCall", "ImageView", "WebSearch", "Extension")
# The records that count, beside the response items of the user. Most lines hold other data and are not parsed.
RECORDS = [f'"{name}"'.encode() for name in (
    "session_meta", "turn_context", "token_usage_record", "task_started", "task_complete", "turn_aborted",
    "UserMessage", "user_message", "compacted", *CALLS)]
# A reply ends a possible mirror pair, even on lines we skip without decoding.
REPLY = re.compile(rb'"type"\s*:\s*"(?:agent_message|AgentMessage)"|"role"\s*:\s*"assistant"')


def jobs(homes, since):
    """Each file of the sessions that changed since then, in nanoseconds since 1970."""
    sessions = defaultdict(dict)
    touched = set()
    for home in homes:
        for folder in ("sessions", "archived_sessions"):
            for path in find(home, folder, (".jsonl", ".jsonl.zst")):
                if os.path.basename(path).startswith("rollout-"):
                    file, session = file_at(path), session_of(path)
                    sessions[session][file.identity] = file
                    if not file.changed or file.changed >= since:
                        touched.add(session)
    # The first file of a session names its role, and can be older than the days to count.
    files = [file for session in touched for file in sessions[session].values()]
    # The start time in the name orders the first messages that decide roles.
    files.sort(key=lambda file: (os.path.basename(file.path), -file.size, file.path))
    return [Job("codex", True, (file,)) for file in files]


def session_of(path):
    """The name of a file has the thread, even when a header is missing."""
    name = os.path.basename(path)
    known = ROLLOUT.match(name)
    return known[1] if known else name[:-len(".zst")] if name.endswith(".zst") else name


def scan(path):
    """None if the file cannot be read."""
    rollout = Rollout(session_of(path))
    try:
        with lines(path) as rows:
            for line in rows:
                rollout.read(line)
    except OSError:
        return None
    return rollout.result()


class Rollout:
    def __init__(self, session):
        self.session = session
        self.facts, self.prompts = Facts(), Prompts()
        self.requests = {}
        self.thread = self.role = None
        self.parents = set()
        self.effort = "none"
        self.asked = False

    def read(self, line):
        if self.prompts.group and REPLY.search(line):
            self.prompts.group.clear()
        # Skip long tool outputs. Only user messages can add a prompt.
        wanted = b'"user"' in line if b'"response_item"' in line[:100] else any(name in line for name in RECORDS)
        row = record(line) if wanted else None
        if row and isinstance(row.get("payload"), dict):
            self.add(row.get("type"), row["payload"], row.get("timestamp"))

    def add(self, kind, payload, ts):
        if kind == "session_meta":
            self.header(payload)
            return
        if kind == "turn_context":
            self.effort = field(payload, "effort") or "none"
            if model := field(payload, "model"):
                self.facts.use(model)
        uid, text = said(payload) if kind in ("event_msg", "response_item") else ("", None)
        human = human_text(text)
        # A later prompt might quote the brief of a worker.
        if text and not self.asked:
            if is_worker_task(text):
                self.role = self.role or "workbench"
            self.asked = bool(human)
        if not isinstance(ts, str):
            return
        self.facts.active(ts)
        event = payload.get("type")
        if kind == "token_usage_record" or event in ("task_started", "task_complete", "turn_aborted"):
            self.prompts.group.clear()
        if kind == "compacted":
            self.facts.add("compaction", str(payload.get("window_id") or ts), ts)
        elif event == "turn_aborted" and payload.get("reason", "interrupted") == "interrupted":
            self.facts.add("interruption", field(payload, "turn_id") or ts, ts)
        elif event == "item_completed":
            self.call(payload.get("item"), ts)
        if kind == "token_usage_record" and (request := field(payload, "response_id")):
            self.request(request, payload, ts)
        elif human:
            self.facts.add("prompt", self.prompts.add(event, uid, ts, human), ts)

    def header(self, payload):
        thread = field(payload, "id")
        if self.thread is not None:
            # A fork starts with its own header, then copies its parent's records.
            if thread and thread != self.thread:
                self.parents.add(thread)
            return
        self.thread = thread or self.session
        self.facts.cwd = field(payload, "cwd")
        source = payload.get("source")
        agent = source.get("subagent") if isinstance(source, dict) else None
        self.role = field(payload, "agent_role") or None
        if not self.role and agent is not None:
            self.role = field(mapping(agent).get("thread_spawn"), "agent_role") or "unknown"

    def call(self, item, ts):
        if isinstance(item, dict) and item.get("type") in CALLS:
            call = field(item, "id") or ts
            self.facts.add("call", call, ts)
            if item.get("status") == "failed":
                self.facts.fail(call)

    def request(self, request, payload, ts):
        model = field(payload, "model") or "unknown"
        self.facts.use(model)
        self.facts.add("request", request, ts)
        keep_final(self.requests, request, (model, self.effort, tokens(mapping(payload.get("usage")))))

    def result(self):
        self.facts.end_file()
        return self.facts.result(self.prompts.records, requests=self.requests, thread=self.thread or self.session, parents=self.parents,
                                 role=self.role, asked=self.asked, aliases=self.prompts.aliases)


class Prompts:
    """Groups adjacent copies of one prompt, up to one record per format."""

    def __init__(self):
        self.records, self.aliases, self.group = {}, {}, {}
        self.digest = None

    def add(self, kind, uid, ts, text):
        known = digest(text.strip())
        if known != self.digest or kind in self.group:
            self.group.clear()
        self.digest = known
        self.group[kind] = uid or (ts, known)
        # A copy with fewer formats may have only one of these identifiers.
        key = self.group.get("item_completed") or self.group.get("user_message") or self.group[kind]
        for other in self.group.values():
            if other != key:
                self.aliases[other] = key
                self.records.pop(other, None)
        self.records[key] = is_correction(text)
        return key


def said(payload):
    """The id and the text of a user event or an older user response item."""
    kind, item = payload.get("type"), payload.get("item")
    if kind == "message" and payload.get("role") == "user":
        return field(payload, "id"), text_of(payload.get("content"), CODEX_INJECTED)
    if kind == "user_message":
        return field(payload, "id"), text_of(payload.get("message"), CODEX_INJECTED)
    if kind == "item_completed" and isinstance(item, dict) and item.get("type") == "UserMessage":
        return field(item, "id"), text_of(item.get("content"), CODEX_INJECTED)
    return "", None


def tokens(usage):
    """Input, cache read, cache write and output. Codex counts both cache parts in its input."""
    whole, read, write, out = (
        number(usage.get(key), 0) for key in ("input_tokens", "cached_input_tokens", "cache_write_input_tokens", "output_tokens"))
    return max(0, whole - read - write), read, write, out
