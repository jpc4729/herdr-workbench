"""What a scan finds in a log."""

from .days import local_day


class Facts:
    """The local day and the model of each request, prompt, call and stop, for daily totals.

    Each one has a key, so that a caller can count a copy once. The keys and
    values hold no text of the log.
    """

    def __init__(self):
        self.found = {}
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

    def fail(self, call):
        self.found["failed", call] = self.found["call", call]

    def result(self, prompts, **more):
        """Only with the prompts that the scan kept as separate ones."""
        found = {key: fact for key, fact in self.found.items() if key[0] != "prompt" or key[1] in prompts}
        return {"facts": found, "prompts": prompts, "cwd": self.cwd, "last": self.last, "days": self.days, **more}


def keep_final(requests, key, request):
    """The lines of a request, and its copies, record different stages of it. The final one has the most output."""
    if key not in requests or request[-1][-1] > requests[key][-1][-1]:
        requests[key] = request
