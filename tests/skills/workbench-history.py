"""Test that only `herd.py clean-history` changes a prompt history, and only the prompts of agents."""

import fcntl
import hashlib
import itertools
import json
import os
import resource
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent / "support"))
from herd_bench import (
    BRIEF,
    DEFAULT,
    check,
    coordinator,
    exited,
    herd_module,
    herd_options,
    refused,
    run_tests,
    terminal,
)


def agent_history(folder):
    """Give an account folder a history with one Workbench prompt. Return its path."""
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = folder / "history.jsonl"
    field = "text" if folder.name.startswith(".codex") else "display"
    row = {field: "<hc>t3 fix-1fcb54 exited (exit 0). Read: hc read t3</hc>"}
    path.write_text(json.dumps(row) + "\n", encoding="utf-8")
    return path


def test_prompt_history(bench):
    """Only explicit maintenance removes Workbench prompts from prompt histories."""
    with patch.dict(os.environ, bench.env(), clear=True):
        herd = herd_module()
    run = f"{bench.tmp}/agents/owner/repo/herd-demo.A1b2c3"
    logs = f"{run}/logs"
    report = f"{logs}/fix.a1.r2.md"
    suffix = hashlib.sha256(run.encode()).hexdigest()[:6]
    terminal_name = f"fix-{suffix}"
    line = f'<hc from="t27 {terminal_name}">Done. Report: {report}</hc>'
    legacy = line.replace("fix.a1.r2.md", "fix.report.md")
    settings = herd.settings_part("m", "low", ["/repo/a.py"])
    brief = f"{logs}/fix.brief.md"
    task = herd.task_line(brief, report, "t1", "quiet", settings)
    handoff = herd.handoff_task_line(brief, settings)
    defaults = "Workbench depth: 2. " + herd.settings_part(DEFAULT, DEFAULT, None)
    plain = herd.task_line(brief, report, "t1", "send", defaults)
    notice = herd.message_notice(1, f"{logs}/fix.msg.1.md", report)
    reach = f'<hc from="t5v" reach="hc send t5v when done or stuck">{notice}</hc>'
    exited = "<hc>t3d fix-1fcb54 exited (exit 3). Last lines:\nboom\nRead: hc read t3d</hc>"
    blocked = "<hc>t9z fix-1fcb54 is blocked (waiting). See: hc read t9z</hc>"
    agent = [
        line,
        reach,
        exited,
        herd.kickoff_message("codex", "worker", "fix", "Rules.", None, task),
        herd.kickoff_message("claude", "reviewer", "fix", "Rules.", None, handoff),
        herd.kickoff_message("codex", "worker", "fix", "Rules.", None, plain),
        notice,
        notice.replace("owner/repo", "owner/other"),
        f'<hc from="t3">{notice}</hc>',
        f'<hc from="t3 lead">{notice}</hc>',
        *(line.replace("Done.", f"{head}.") for head in ("Partly done", "Answer", "Answer:", "Blocked", "P1", "NONE", "NONE:", "VERDICT", "VERDICT:")),
        line.replace("Done.", "test-worker.py:24."),
        line.replace("Done.", "src/app/main.rs:1."),
        line.replace("Done.", "justfile:276."),
        line.replace("Done.", ".github/actions.sh:3."),
        legacy,
        line.replace("fix.a1.r2.md", "fix.a0.r2.md"),
        reach.replace("fix.a1.r2.md", "fix.a0.r10.md"),
        "<hc>t9z fix-1fcb54 hit an error: failed. See: hc read t9z</hc>",
        *(herd.resume_message(tool, notice, mode) for tool in ("claude", "codex") for mode in herd.DELIVERY),
        f"{blocked}\n{exited}",
        f"{line}\n{blocked}\n{reach}",
    ]
    manual = '<hc from="t3">Please check my grammar.</hc>'
    human = [
        "first",
        *(f"{text} Why did this fail?" for text in agent),
        *(f"{text} Fix it." for text in agent),
        "Workbench worker task: fix.\n\nBrief: fix.brief.md. Report: Can you write it?",
        agent[5] + " Owns: this, please.",
        agent[5].replace("depth: 2", "depth: 3"),
        agent[3].replace("Model: m.", "Model: !!."),
        agent[3].replace("Effort: low.", "Effort: low? ."),
        agent[3].replace("Coordinator: t1.", "Coordinator: team1."),
        manual,
        '<hc from="t3 lead">Please check my grammar.</hc>',
        '<hc from="t3 fix-1fcb54">Please check my grammar.</hc>',
        reach.replace(notice, "Check it.\n\nThen stop."),
        line.replace(f" {terminal_name}", ""),
        line.replace(terminal_name, "fix-zzzzzz"),
        line.replace(terminal_name, f"other-{suffix}"),
        line.replace("Done.", "Explain."),
        line.replace("Done.", "Please check test-worker.py:24."),
        line.replace("Done.", "../test-worker.py:24."),
        line.replace("Done.", ".github/../justfile:276."),
        line.replace("Done.", "Please check justfile:276."),
        line.replace("Done.", "test-worker.py:24.").replace(terminal_name, "fix-zzzzzz"),
        legacy.replace(f" {terminal_name}", ""),
        legacy.replace(terminal_name, "fix-zzzzzz"),
        line.replace("fix.a1.r2.md", "fix.a0.r1.md"),
        reach.replace("fix.a1.r2.md", "other.a0.r2.md"),
        line.replace(logs, "/r/logs"),
        line.replace(".md</hc>", ".md Why?</hc>"),
        notice.replace(logs, "/r/logs"),
        notice.replace("fix.msg.1", "fix.msg.2"),
        notice.replace("/fix.a", "/other.a"),
        reach.replace("herd-demo", "other"),
        reach.replace("owner/repo", "owner/.."),
        reach.replace("hc send t5v", "hc send t4"),
        exited.replace(" fix-1fcb54", " fix"),
        blocked.replace(" fix-1fcb54", ""),
        f"{line}\n{manual}",
        f"{exited}\n{manual}\n{line}",
        '<hc data="xml">Please convert this tag.</hc>',
        '<hc from="my database">Convert this.</hc>',
        '<hc from="t3" key="3">Convert this.</hc>',
        '<hc from="test_server">Convert this.</hc>',
        '<hc from="test">Convert this.</hc>',
        '<hc from="team1">Convert this.</hc>',
        '<hc from="t0">Convert this.</hc>',
        '<hc from="t1a">Convert this.</hc>',
        '<hc from="t1l">Convert this.</hc>',
        '<hc from="t1 another table">Convert this.</hc>',
        '<hc from="t1" reach="email">Convert this.</hc>',
        "<hc>Convert this.</hc>",
        "<hc>team1 exited (exit 0). Read: hc read team1</hc>",
        "<hc>t0 exited (exit 0). Read: hc read t0</hc>",
        "<hc>t3 título de la página</hc>",
        "<hc>t3 is a row. Read: hc read t4</hc>",
        "<hc>t3 is a row. Read: hc read t3</hc>",
        f"{blocked}\nWhat happened?\n{line}",
        f"{blocked}\n{line}\n{blocked.replace('t9z', 'team1')}",
        f"{agent[3]}\n\nWhy did these two run?\n\n{agent[4]}",
        f"Delivery in quiet mode: Why did I get this?\n\n{notice}",
        # herd.py cannot tell the text of a context file from a word of the user.
        herd.kickoff_message("claude", "worker", "fix", None, "Context.", task),
        f"why did I get this? {line}",
        f"{line}\nwhat does this mean?",
        "<hc>one</hc> and <hc>two</hc>",
        "Workbench worker task: fix.\n\nMy own words.\n\nBrief: see above",
        "Message 1: ask Ana about it. Report: see /r/logs/fix.a1.r2.md.",
        "último ✓",
        "two\nlines",
        "last",
    ]
    mixed = [text for pair in itertools.zip_longest(human, agent) for text in pair if text]
    accounts = bench.workbench / "accounts"

    def account(name):
        home = accounts / name
        home.mkdir(mode=0o700, exist_ok=True)
        (home / ".ready").touch(mode=0o600)
        folder = home / f".{name.split('-')[0]}"
        folder.mkdir(mode=0o700, exist_ok=True)
        return folder

    claude, codex = account("claude-default"), account("codex-default")
    paths = [
        folder / "history.jsonl"
        for folder in (claude, account("claude-1"), codex, account("codex-2"), account("claude-mode"), account("codex-named"))
    ]

    def entries(folder, texts):
        if folder.name.startswith(".codex"):
            return [{"session_id": "s", "ts": 1, "text": text} for text in texts]
        rows = [{"display": text, "pastedContents": {}} for text in texts]
        # Claude saves a pasted text in the entry or in a file.
        for text in texts:
            lines = text.count("\n")
            if not lines:
                continue
            name = hashlib.sha256(text.encode()).hexdigest()[:16]
            cache = folder / "paste-cache" / f"{name}.txt"
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(text, encoding="utf-8")
            for paste in ({"content": text}, {"contentHash": name}):
                display = f"[Pasted text #2 +{lines} lines]"
                rows.append({"display": display, "pastedContents": {"2": {"id": 2, "type": "text", **paste}}})
        return rows

    def content(folder, texts, blank=()):
        rows = []
        for row in entries(folder, texts):
            line = json.dumps(row, ensure_ascii=False)
            rows.append(" " * len(line.encode()) if row.get("text") in blank else line)
        # Keep a blank line, unreadable lines and an end without a newline.
        lost = {"display": "[Pasted text #1]", "pastedContents": {"1": {"contentHash": "gone"}}}
        return "\n".join(["", "not JSON </hc>", json.dumps(lost), *rows, '{"other": "</hc>"}'])

    def write():
        for path in paths:
            path.parent.mkdir(exist_ok=True)
            path.write_text(content(path.parent, mixed), encoding="utf-8")

    def cleaned(path):
        # Spaces take the place of each agent row, so no other byte moves.
        if path.parent.name.startswith(".codex"):
            return path.read_bytes() == content(path.parent, mixed, blank=agent).encode()
        text = path.read_text(encoding="utf-8")
        rows = [row.strip(" ") for row in text.split("\n")]
        return rows == content(path.parent, human).split("\n") and len(text) == len(content(path.parent, mixed))

    write()
    original = [path.read_bytes() for path in paths]
    marker = bench.workbench / ".workbench-root"
    marker.write_text("invalid")
    code, out, err, _ = bench.herd("clean-history")
    check(
        "cleanup requires a private install marker",
        code == 0 and out["removed"] == 0 and original == [path.read_bytes() for path in paths],
        err or out,
    )
    marker.write_text("")
    refused("a cleanup without the shared config", bench.herd("clean-history", XDG_CONFIG_HOME=None), "XDG_CONFIG_HOME")
    other = str(bench.home)
    refused("a cleanup of another config folder", bench.herd("clean-history", XDG_CONFIG_HOME=other), "XDG_CONFIG_HOME")
    check("a refused cleanup leaves history alone", original == [path.read_bytes() for path in paths])
    code, out, err, calls = bench.herd("clean-history", HC_TERMINAL_ID=None)
    check("explicit cleanup runs without hc", code == 0 and not calls and out["removed"] > 0, err or out)
    for path in paths:
        check("a command removes only the prompts of agents", cleaned(path), path)

    write()
    before = paths[2].read_bytes()
    with paths[2].open("rb") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        code, _, err, _ = bench.herd("clean-history")
    check(
        "a locked Codex history stays as it is, and the command works",
        code == 0 and before == paths[2].read_bytes(),
        err,
    )

    check("a lock on one prompt history does not hold the others", all(map(cleaned, (paths[0], paths[1], paths[3]))))
    bench.herd("clean-history")
    check("the next command cleans a history that was locked", cleaned(paths[2]))

    deep = '{"text": "</hc>", "other": ' + "[" * 100_000 + "]" * 100_000 + "}\n"
    paths[3].write_text(deep, encoding="utf-8")
    pipe = claude / "paste-cache" / "0000000000000000.txt"
    os.mkfifo(pipe)
    pasted = {"display": "[Pasted text #1]", "pastedContents": {"1": {"contentHash": pipe.stem}}}
    paths[0].write_text(json.dumps(pasted) + "\n", encoding="utf-8")
    paths[1].unlink()
    os.mkfifo(paths[1])
    paths[2].unlink()
    paths[2].symlink_to("/dev/zero")
    code, _, err, _ = bench.herd("clean-history")
    check("a pipe, a device or a deep row does not stop a command", code == 0, err)
    check("a row that cannot be read stays", paths[3].read_text(encoding="utf-8") == deep)

    # Keep a human display, malformed rows, and references outside a real paste cache.
    (claude / "escape.txt").write_text(line, encoding="utf-8")
    cache = claude / "paste-cache"
    (cache / "bbbbbbbbbbbbbbbb.txt").write_text(line, encoding="utf-8")
    key = hashlib.sha256(line.encode()).hexdigest()[:16]
    (cache / f"{key}.txt").symlink_to(claude / "escape.txt")
    ambiguous = {"display": "keep this", "text": line}
    invalid = [
        ambiguous,
        {"text": line},
        *(
            {
                "display": "[Pasted text #1]",
                "pastedContents": {"1": {"contentHash": name}},
            }
            for name in ("../escape", "bbbbbbbbbbbbbbbb", key)
        ),
    ]
    paths[2].unlink()
    for path, rows in ((paths[0], invalid), (paths[2], [ambiguous, {"display": line}])):
        path.write_text(
            "".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8"
        )
        saved = path.read_bytes()
        bench.herd("clean-history")
        check("ambiguous history rows stay intact", path.read_bytes() == saved, path)

    paths[0].unlink()
    paths[0].mkdir()
    code, _, err, _ = bench.herd("clean-history")
    check("a prompt history that cannot be read does not stop a command", code == 0, err)
    paths[0].rmdir()
    for path in paths[1:]:
        path.unlink()


def test_history_rewrite(bench):
    """Nothing that happens during a cleanup changes a prompt of the user."""
    herd = herd_module()

    def clean():
        # Without `clear`, a variable of this terminal would lead to the user's own install and histories.
        with patch.dict(os.environ, bench.env(), clear=True):
            herd.clean_histories(None)

    def during(name, step):
        """Run a step just before the first call of an os function by the cleanup."""
        real, steps = getattr(os, name), [step]

        def call(*args):
            if steps:
                steps.pop()()
            return real(*args)

        return patch.object(os, name, call)

    def exercise_rewrite(folder):
        def row(text):
            field = "display" if folder == ".claude" else "text"
            return json.dumps({field: text}) + "\n"

        agent = row("<hc>t3 fix-1fcb54 exited (exit 0). Read: hc read t3</hc>")
        start = agent * 2 + row("first") + agent * 2 + row("second") + agent
        late = row("typed late")
        path = bench.workbench / "accounts" / f"{folder[1:]}-default" / folder / "history.jsonl"
        if folder == ".codex":
            blank = " " * (len(agent) - 1) + "\n"
            expected = start.replace(agent, blank)
        else:
            blank = " " * len(agent)
            expected = blank * 2 + row("first")[:-1] + blank * 2 + "\n" + row("second")[:-1] + blank + "\n"

        def append():
            with path.open("a", encoding="utf-8") as other:
                other.write(late)

        for name in ("pread", "pwrite"):
            path.write_text(start, encoding="utf-8")
            with during(name, append):
                clean()
            check(
                f"{folder}: a prompt typed before a {name} stays", path.read_bytes() == (expected + late).encode()
            )
        before = path.read_bytes()
        clean()
        check(f"{folder}: a second cleanup changes nothing", path.read_bytes() == before)

        path.write_text(agent, encoding="utf-8")
        clean()
        with path.open("a", encoding="utf-8") as other:
            other.write(agent)
        clean()
        append()
        check(f"{folder}: a prompt after only agent rows stays intact", path.read_bytes() == (blank * 2 + late).encode())

        path.write_text(start, encoding="utf-8")
        with during("pread", lambda: path.write_text(late * 9, encoding="utf-8")):
            clean()
        check(f"{folder}: a history that changed stays as it is", path.read_text(encoding="utf-8") == late * 9)

        # A file size limit makes the system write only the first part of a row.
        path.write_text(row("first") + agent + row("second"), encoding="utf-8")
        limits = resource.getrlimit(resource.RLIMIT_FSIZE)
        resource.setrlimit(resource.RLIMIT_FSIZE, (len(row("first")) + 9, limits[1]))
        try:
            clean()
        finally:
            resource.setrlimit(resource.RLIMIT_FSIZE, limits)
        rows = path.read_text(encoding="utf-8").splitlines(keepends=True)
        check(
            f"{folder}: a write that stops halfway changes no prompt of the user",
            [rows[0], rows[2]] == [row("first"), row("second")] and rows[1].startswith(" " * 9 + agent[9:20]),
            rows,
        )

        return path, start, expected

    exercise_rewrite(".claude")
    path, start, expected = exercise_rewrite(".codex")
    path.write_text(start, encoding="utf-8")
    with path.open("rb") as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        herd.time = SimpleNamespace(sleep=lambda _: fcntl.flock(held, fcntl.LOCK_UN))
        clean()
    check("a cleanup tries again after a short Codex lock", path.read_bytes() == expected.encode())


def test_history_accounts(bench):
    """The cleanup finds each connected account at its own path and leaves every other one as it is."""
    accounts = bench.workbench / "accounts"

    def link_history(home, link):
        """Leave a link in place of the history, whose text goes to a file outside."""
        (history,) = home.glob(".c*/history.jsonl")
        outside = bench.root / f"{home.name}.jsonl"
        history.rename(outside)
        link(history, outside)

    def link_marker(home):
        (home / ".ready").unlink()
        (home / ".ready").symlink_to(accounts / "claude-default/.ready")

    changes = {
        "connected": lambda home: None,
        # A copy of an account keeps its marker.
        "backup": lambda home: None,
        "saved-bak": lambda home: None,
        "linked-marker": link_marker,
        "soft": lambda home: link_history(home, Path.symlink_to),
        "hard": lambda home: link_history(home, Path.hardlink_to),
        "removed": lambda home: (home / ".ready").unlink(),
        "pending": lambda home: (home / ".pending").touch(mode=0o600),
        "filled": lambda home: (home / ".ready").write_text("yes"),
        "public-marker": lambda home: (home / ".ready").chmod(0o644),
        "public-home": lambda home: home.chmod(0o755),
        "public-folder": lambda home: next(home.glob(".c*")).chmod(0o755),
    }
    cases = {}
    for tool in ("claude", "codex"):
        cases[agent_history(accounts / f"{tool}-default" / f".{tool}")] = True
        for name, change in changes.items():
            home = accounts / f"{tool}-{name}"
            home.mkdir(mode=0o700)
            (home / ".ready").touch(mode=0o600)
            path = agent_history(home / f".{tool}")
            change(home)
            cases[path] = name == "connected"
        real = bench.root / f"elsewhere-{tool}"
        real.mkdir(mode=0o700)
        (real / ".ready").touch(mode=0o600)
        cases[agent_history(real / f".{tool}")] = False
        (accounts / f"{tool}-linked").symlink_to(real)
        # An existing folder of the user, only while Workbench uses it.
        for name, mode in (("own", 0o755), ("shared", 0o777)):
            home = accounts / f"{tool}-{name}"
            home.mkdir(mode=0o700)
            (home / ".ready").touch(mode=0o600)
            folder = bench.home / f".{tool}-{name}"
            (home / ".linked").write_text(f"{folder}\n")
            cases[agent_history(folder)] = name == "own"
            folder.chmod(mode)
        cases[agent_history(bench.home / f".{tool}")] = False
        cases[agent_history(bench.home / f".{tool}-work")] = False
        cases[agent_history(bench.home / f".agent-accounts/{tool}-work/home")] = False
    # Workbench cleans no history of Grok.
    cases[agent_history(accounts / "grok-default/.grok")] = False

    def cleaned():
        return {path: not path.read_text(encoding="utf-8").strip() for path in cases}

    accounts.chmod(0o755)
    code, out, err, _ = bench.herd("clean-history")
    check("a cleanup skips accounts that others can read", code == 0 and out["removed"] == 0 and not any(cleaned().values()), err or out)
    check("a cleanup that changed nothing has no effects", out["effects"] == "none", out)
    accounts.chmod(0o700)
    code, out, err, _ = bench.herd("clean-history")
    check("a cleanup counts the prompts that it removed", code == 0 and (out["removed"], out["effects"]) == (6, "applied"), err or out)
    found = cleaned()
    check("a cleanup changes only connected accounts", found == cases, [path for path in cases if found[path] != cases[path]])


def test_history_commands(bench):
    """No command except clean-history changes a prompt history, also when it is refused."""
    paths = [
        agent_history(home / f".{tool}")
        for tool in ("claude", "codex")
        for home in (bench.workbench / f"accounts/{tool}-default", bench.home)
    ]
    # An old change time shows a write that leaves the same bytes.
    for path in paths:
        os.utime(path, ns=(0, 0))

    def state():
        return [(path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns) for path in paths]

    before = state()
    run = str(bench.run_folder)
    scratch = bench.tmp / "agents/owner/repo/herd-demo.A1b2c3"
    (scratch / "logs").mkdir(parents=True)
    (scratch / "logs/run.md").touch()
    context = bench.root / "context.md"
    context.write_text("Known facts.\n")
    (bench.logs / "build.brief.md").write_text(BRIEF)
    bench.report("done").write_text("Done: it works.\n")
    done = terminal("t5", "done", run, status={"app": "claude-code", "state": "done"})
    old = exited(bench, "t6", "again", "claude", session="56565656-80cd-469f-b8b1-8b2f455c8582")
    bench.can("get", coordinator("claude-code"))
    bench.can("run", {"address": "t9"})
    bench.can("send", {"started": True, "turn": 2})
    bench.can("label", {**done, "labels": {**done["labels"], "keep": "1"}})
    bench.can("wait", {"reason": "timeout", "children": []})
    bench.can("kill")
    bench.can("rm")
    commands = {
        "start": ([], ["--run", run, "--name", "build", "--template", "claude-worker", "--context-file", str(context)]),
        "slots": ([done], []),
        "runs": ([done], []),
        "status": ([done, old], ["--run", run, "--full"]),
        "wait": ([done], ["--run", run, "--timeout", "1"]),
        "ack": ([done], ["--run", run, "done"]),
        "send": ([done], ["--run", run, "done", "Go on."]),
        "keep": ([done], ["--run", run, "done"]),
        "resume": ([old], ["--run", run, "again", "Go on."]),
        "stop": ([done], ["--run", run, "--force"]),
        "clean": ([], ["--run", str(scratch)]),
    }
    check("this test knows each command", {*commands, "clean-history"} == set(herd_options()))
    for command, (terminals, args) in commands.items():
        bench.can("events", {"terminals": terminals})
        code, _, err, _ = bench.herd(command, *args)
        check(f"{command} works and leaves each prompt history alone", code == 0 and state() == before, err)
        code, *_ = bench.herd(command, *args, HC_TERMINAL_ID=None, XDG_CONFIG_HOME=None)
        check(f"{command} without its environment leaves each prompt history alone", state() == before, code)
    code, out, err, _ = bench.herd("clean-history")
    after = state()
    check("only clean-history removes the prompts", code == 0 and out["removed"] == 2, err or out)
    check(
        "clean-history changes only the managed accounts",
        [now == then for now, then in zip(after, before, strict=True)] == [False, True, False, True],
    )


if __name__ == "__main__":
    run_tests(globals())
