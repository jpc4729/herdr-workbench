"""The answers about a session. herdr-app/shared/sessions/record.js describes them."""

import json
import os

from . import codex, places, shell
from .agents import agents_of, output_of, record_at
from .log import OUTPUT, finish, script

# The most bytes of each part of an answer. A window asks for it every few seconds.
STEPS, FILES, AGENTS = 128 * 1024, 64 * 1024, 64 * 1024


class Session:
    def __init__(self, live, transcripts):
        self.live = live
        self.transcripts = transcripts
        self.notices = {}
        for transcript in transcripts:
            for sid, notice in transcript.log["notices"].items():
                self.notices.setdefault(sid, notice)
        # A fork and an agent can have copies of earlier steps, so the first one counts.
        self.steps = {}
        for transcript in transcripts:
            for sid, step in transcript.log["steps"].items():
                if self.steps.setdefault(sid, (step, transcript))[0] is step and sid in self.notices:
                    finish(step, self.notices[sid])
        self.newest = sorted(self.steps, key=lambda sid: self.steps[sid][0]["at"])[::-1]

    def answer(self, **parts):
        logs = [transcript.log for transcript in self.transcripts]
        return {"status": "ok", "session": {
            **{name: self.live[name] for name in ("tool", "profile", "id")},
            "start": min((log["start"] for log in logs if log["start"]), default=None)}, **parts}

    def work(self, reports, since=0):
        """What can have changed since the oldest proof, what still runs, the edited files and the agents."""
        files = _fitting(self._files(), FILES)
        agents, cut = _ranked(agents_of(self.live["id"], self.transcripts, self.notices, reports))
        recent = [step for step, _ in map(self.steps.get, self.newest)
                  if step["state"] == "running" or step["kind"] == "command" and step["end"] > since]
        steps = _fitting(({name: step[name] for name in ("kind", "at", "end", "state", "names") if name in step}
                          for step in recent), STEPS)
        return self.answer(steps=steps[::-1], files=files, agents=agents,
                           cut={"agents": cut, "steps": len(recent) - len(steps)})

    def _files(self):
        """Each file that an edit names, the last edited first. It looks at the disk only for each one that is taken."""
        edited = {}
        for step, _ in self.steps.values():
            if step["kind"] == "edit" and step["state"] == "done":
                for path in step["files"]:
                    edited[path] = max(edited.get(path, 0), step["end"])
        found = set()
        for name, end in sorted(edited.items(), key=lambda file: (-file[1], file[0])):
            path = os.path.realpath(name)
            if path not in found:
                found.add(path)
                yield {"path": path, "checkout": places.checkout(os.path.dirname(path)), "last": end}

    def command(self, text, folder):
        """The newest finished run of a command in this checkout, else elsewhere.

        `later` is the state of a newer run without a result. `mixed`: it passed last in one folder of the checkout and
        failed last in another one.
        """
        masked = shell.is_masked(text)
        guess_masked = masked or shell.can_find_nothing(text)
        place = None if masked else shell.places(text)
        wanted = script(text)
        found = later = later_elsewhere = None
        here = False
        results = {}
        for sid in self.newest:
            step, transcript = self.steps[sid]
            if step["kind"] != "command":
                continue
            if step["script"] != wanted:
                if step.get("sent") != wanted:
                    continue
                if not place or not step["cwd"] or place[0].rstrip("/") != step["cwd"].rstrip("/"):
                    # The tool changed the command and the folder does not explain why.
                    if not here:
                        later = later or "stopped"
                    if not found:
                        later_elsewhere = later_elsewhere or "stopped"
                    continue
            ran = place and places.ran_in(step["cwd"], *place)
            near = bool(ran) and places.is_in_checkout(ran, folder)
            if step["state"] != "done":
                if not found:
                    later_elsewhere = later_elsewhere or step["state"]
                if (near or not ran) and not here:
                    later = later or step["state"]
                continue
            # With 126 and 127, the shell could not start it there.
            if near and step["exit"] not in (126, 127):
                results.setdefault(ran, step["exit"] == 0)
            if not found or near and not here:
                here = near
                found = {"id": sid, "agent": transcript.agent, "at": step["at"], "end": step["end"], "folder": ran,
                         "exit": step["exit"], "masked": guess_masked if step.get("guessed") else masked}
        if any((not found or at >= found["at"]) and codex.mentions(record_at(transcript, position), text.strip())
               for transcript in self.transcripts for at, position in transcript.log["going"].values()):
            later = later_elsewhere = "running"
        return self.answer(step=found, here=here, mixed=len(set(results.values())) == 2,
                           later=later if here else later_elsewhere)

    def output(self, sid):
        """The end of the output of a command, or None if there is no such step."""
        step, transcript = self.steps.get(sid, (None, None))
        if not step:
            return None
        if step["kind"] != "command" or "record" not in step:
            return self.answer(output=None)
        text = output_of(transcript, sid)
        return self.answer(output={"text": text[-OUTPUT:], "cut": len(text) > OUTPUT})


def _ranked(agents):
    """The agents that fit, and how many do not.

    A check needs the last finished run of each type, so these agents and those at work stay longest.
    """
    def newest(agent, state):
        return max((run["start"] for run in agent["runs"] if run["state"] == state), default=-1)

    last = {}
    for agent in agents:
        if newest(agent, "done") >= newest(last.get(agent["type"], agent), "done") >= 0:
            last[agent["type"]] = agent
    ranked = sorted(agents, key=lambda agent: (last.get(agent["type"]) is not agent, newest(agent, "running") < 0,
                                               -agent["runs"][-1]["start"]))
    kept = _fitting(ranked, AGENTS)
    return sorted(kept, key=lambda agent: agent["runs"][0]["start"]), len(agents) - len(kept)


def _fitting(items, most):
    """The first items that fit in so many bytes."""
    kept = []
    for item in items:
        most -= len(json.dumps(item, ensure_ascii=False).encode(errors="replace")) + 1
        if most < 0:
            break
        kept.append(item)
    return kept
