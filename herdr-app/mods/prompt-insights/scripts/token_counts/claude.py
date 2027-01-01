"""The sessions of Claude Code: one scan for each, with the copies of it in other accounts and forks."""

from collections import defaultdict, deque

from search_index.fields import field, mapping, number
from search_index.files import lines

from .facts import Facts, keep_final
from .logs import Job, file_at, find, record
from .prompts import INTERRUPTED, digest, human_text, is_correction, is_worker_task, text_of

TITLES = {"custom-title": "customTitle", "ai-title": "aiTitle"}  # each kind of record and its field, the user's own first
# The user stopped these calls. A call that a permission rule blocks is a failed call.
USER_DENIALS = ("user-rejected", "interrupted", "cancelled")


def jobs(homes, since):
    """The sessions and subagents with a file that changed since then, in nanoseconds since 1970."""
    copies = defaultdict(dict)
    for home in homes:
        for path in find(home, "projects", ".jsonl"):
            _, *inside, name = path[len(f"{home}/projects/"):].split("/") or [""]
            main = not inside
            if main or len(inside) >= 2 and inside[1] == "subagents" and name.startswith("agent-"):
                file = file_at(path)
                if file.changed >= since:
                    copies[main, name][file.identity] = file
    # Both copies can continue after they split.
    return [Job("claude", main, tuple(sorted(found.values(), key=lambda file: (file.size, file.path), reverse=True)))
            for (main, _), found in copies.items()]


def scan(main, paths):
    """`main` is false for a subagent."""
    session = Session(main, paths[0])
    for path in paths:
        session.read(path)
    return session.result()


class Session:
    def __init__(self, main, path):
        self.main, self.path = main, path
        self.facts = Facts()
        self.titles, self.openings, self.cwds = {}, set(), set()
        self.requests, self.prompts, self.deliveries = {}, {}, set()
        self.first = None
        self.forked = self.worker = self.asked = False
        self.unread = []

    def read(self, path):
        self.queued = defaultdict(deque)
        self.calls = {}
        self.facts.begin_file()
        try:
            with lines(path) as rows:
                for line in rows:
                    if row := record(line):
                        self.add(row)
        except OSError:
            # A move of an account can remove a copy after the jobs were listed.
            self.unread.append(path)
        self.facts.end_file()

    def add(self, row):
        kind, ts, message = field(row, "type"), row.get("timestamp"), row.get("message")
        cwd = field(row, "cwd")
        self.facts.cwd = self.facts.cwd or cwd
        human = key = None
        if self.main:
            if kind in TITLES:
                title = row.get(TITLES[kind])
                self.titles[kind] = title if isinstance(title, str) else ""
            if kind == "attachment":
                message = typed_meanwhile(row.get("attachment")) or message
            human, key = self.prompt(row, kind, ts, message)
        if not isinstance(ts, str):
            return
        self.first = min(self.first or ts, ts)
        # A fork starts with copies of the records of its parent.
        if row.get("forkedFrom"):
            self.forked = True
        else:
            self.facts.active(ts)
        if self.main and kind == "system" and row.get("subtype") == "compact_boundary":
            self.facts.add("compaction", self.place(row), ts)
        if not isinstance(message, dict):
            return
        if kind == "assistant":
            self.reply(row, message, ts)
            return
        if kind == "user" and row.get("toolDenialKind") not in USER_DENIALS:
            self.results(message.get("content"))
        if self.main and cwd:
            self.cwds.add(cwd)
        if human:
            self.openings.add(" ".join(human[:400].split()).casefold())
            self.prompts[key] = is_correction(human)
            self.facts.add("prompt", key, ts)

    def place(self, row):
        return field(row, "uuid") or (self.path, row["timestamp"])

    def prompt(self, row, kind, ts, message):
        """The words of the user in this record and the key of the prompt, or None twice."""
        text = text_of(message.get("content")) if kind in ("user", "attachment") and isinstance(message, dict) else None
        ended = kind == "user" and text and text.startswith(INTERRUPTED)
        if ended and isinstance(ts, str):
            self.facts.add("interruption", self.place(row), ts)
        if kind == "assistant" or ended:
            self.queued.clear()
        if row.get("isMeta") or row.get("isCompactSummary"):
            return None, None
        human, key = human_text(text), None
        if human:
            said = digest(text)
            key = field(row, "uuid") or (ts, said)
            if kind == "attachment":
                self.queued[said].append(key)
            elif self.is_delivery(said, key):
                human = None
        # A later prompt might quote the brief of a worker.
        if text and not self.asked:
            self.worker = self.worker or is_worker_task(text)
            self.asked = bool(human)
        return human, key

    def is_delivery(self, said, key):
        """Claude can queue several messages before it delivers the batch with new UUIDs. Each delivery takes one of the queue."""
        if self.queued.get(said):
            if self.queued[said].popleft() != key:
                self.deliveries.add(key)
            return True
        self.queued.clear()
        return False

    def reply(self, row, message, ts):
        """One request spans several lines."""
        model = field(message, "model")
        request = field(row, "requestId") or field(message, "id")
        if request and model and model != "<synthetic>":
            self.facts.use(model)
            self.facts.add("request", request, ts)
            keep_final(self.requests, request, (field(row, "effort") or "none", tokens(mapping(message.get("usage")))))
        content = message.get("content")
        for block in content if isinstance(content, list) else ():
            if isinstance(block, dict) and block.get("type") == "tool_use":
                key = field(block, "id")
                self.calls[key] = call = request or self.path, key
                self.facts.add("call", call, ts)

    def results(self, content):
        for block in content if isinstance(content, list) else ():
            if (isinstance(block, dict) and block.get("type") == "tool_result"
                    and block.get("is_error") and field(block, "tool_use_id") in self.calls):
                self.facts.fail(self.calls[block["tool_use_id"]])

    def result(self):
        # Another copy can start at the delivery, without its queue entry.
        prompts = {} if self.worker else {key: known for key, known in self.prompts.items() if key not in self.deliveries}
        return self.facts.result(prompts, requests=self.requests, unread=self.unread, cwds=self.cwds, first=self.first,
                                 forked=self.forked, worker=self.worker, title=self.title())

    def title(self):
        """The name of the session, or None if it only repeats the start of a prompt."""
        title = " ".join(next(filter(None, map(self.titles.get, TITLES)), "").split())
        start = title.casefold().rstrip(" .…")
        return title[:120] if start and not any(text.startswith(start) for text in self.openings) else None


def typed_meanwhile(queued):
    """A prompt that the user typed while the agent worked."""
    sender = queued.get("origin") if isinstance(queued, dict) else None
    return {"content": queued.get("prompt")} if isinstance(sender, dict) and sender.get("kind") == "human" else None


def tokens(usage):
    """Input, cache read, cache write and output."""
    split = usage.get("cache_creation")
    if isinstance(split, dict):
        write = number(split.get("ephemeral_5m_input_tokens"), 0) + number(split.get("ephemeral_1h_input_tokens"), 0)
    else:
        write = number(usage.get("cache_creation_input_tokens"), 0)
    whole, read, out = (number(usage.get(key), 0) for key in ("input_tokens", "cache_read_input_tokens", "output_tokens"))
    return whole, read, write, out
