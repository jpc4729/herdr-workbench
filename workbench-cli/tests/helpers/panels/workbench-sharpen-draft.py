"""“Sharpen what I typed”: a run takes the draft of a terminal through the editor, and the result takes its place."""

import fcntl
import json
import os
import shutil
import signal
import subprocess as sp
import sys
import time
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parents[2] / "support"))
from install import CLI, PYTHON, program
from sharpen import SECRET, json_result, test
from wait import until

# The core with one terminal. A tool in it opens its draft in the editor on Ctrl+G, or Grok on a line of its palette.
CORE = r'''
import json, os, subprocess, sys, time
from pathlib import Path
home, (action, terminal, *keys) = Path(sys.argv[0]).parents[1], sys.argv[1:]
box = json.loads((home / "box").read_text())
def edit():
    if box.get("slow"):
        request = home / "state/workbench/drafts" / f"{terminal}.json"
        deadline = json.loads(request.read_text())["until"]
        time.sleep(max(0, deadline - time.time()))
    if not box.get("deaf"):
        env = {**os.environ, "HC_TERMINAL_ID": terminal, "EDITOR": "wrong", "VISUAL": str(home / "bin/workbench-editor"), "WORKBENCH_USER_VISUAL": "touch '%s'; true" % (home / "own editor")}
        subprocess.run([home / "bin/workbench-editor", home / box.get("file", "draft.md")], env=env, check=True)
if action == "get":
    print(json.dumps({"foreground": {"pid": box["pid"]}, "status": {"state": box.get("state", "idle")}}))
elif action == "read":
    row = "  ◆ My session  2d │    │  ◆ %s     /edit-prompt  │"
    print({"": box.get("screen", "❯ draft"), "open": row % "New Session", "found": "search: external editor\n" + row % box.get("row", "Edit Prompt in External Editor")}[box.get("palette", "")]
          + ("\nEnter select | Esc close" if box.get("palette") else ""))
else:
    with (home / "keys").open("a") as log:
        log.write(" ".join(keys) + "\n")
    if keys == ["ctrl+g"] and box.get("drops"):
        (home / "box").write_text(json.dumps({**box, "drops": box["drops"] - 1}))
    elif keys == ["ctrl+g"] and box.get("queue"):  # a slow tool opens an editor for each press, one right after the other
        waits = box.get("waits", 0) + 1
        for _ in range(waits if waits == box["queue"] else 0):
            edit()
        (home / "box").write_text(json.dumps({**box, "waits": waits % box["queue"]}))
    elif keys == ["ctrl+g"]:
        for _ in range(1 + box.get("late", 0)):
            edit()
        (home / "box").write_text(json.dumps({**box, "late": 0}))
    else:
        now = {"ctrl+p": "" if box.get("deaf") else "open", "esc": "open" if box.get("palette") == "found" else "", "enter": ""}.get(keys[0], "found")
        if keys == ["enter"] and box["palette"] == "found":
            edit()
        (home / "box").write_text(json.dumps({**box, "palette": now}))
'''


def main(w):
    home, state, folder, script, env, module = w.home, w.state, w.folder, w.script, w.env, w.module
    helper, plan, calls, entries, request, ended = w.helper, w.plan, w.calls, w.entries, w.request, w.ended
    bin_ = w.bin
    # “Sharpen what I typed”: the run takes the draft through the editor, and the result takes its place.
    shutil.copy(CLI / "helpers/setup/workbench-editor", bin_ / "workbench-editor")
    program(bin_ / "hc", CORE)
    # A session has the path of the editor, also through a link, or only its name if the path has a space.
    link, draft, keys, own = home.parent / "link", home / "draft.md", home / "keys", home / "own editor"
    link.symlink_to(home)
    waits = "import time; time.sleep(600)"
    editor = f"{link}/bin/workbench-editor"
    ours = sp.Popen([sys.executable, "-c", waits], env={**env, "VISUAL": editor, "EDITOR": editor})
    plain = sp.Popen([sys.executable, "-c", waits], env={**env, "VISUAL": "vim", "EDITOR": editor})
    # The user has the draft of this one open in an editor.
    editing = sp.Popen([sys.executable, "-c", "import subprocess, sys; subprocess.run(sys.argv[1:])", editor, str(draft)], start_new_session=True,
                       env={**env, "VISUAL": editor, "WORKBENCH_USER_VISUAL": "echo > '%s'; sleep 600; true" % (home / "opened")})

    def typed(text, tool="claude", pid=ours.pid, check=True, draft_pid=ours.pid, limits=None, **box):
        draft.write_text(text)
        keys.unlink(missing_ok=True)
        (home / "box").write_text(json.dumps({"pid": pid, **box}))
        key = request(prompt="", draft={"terminal": "t1", "tool": tool, "pid": draft_pid}, session=None, repo=None)
        # Shorten only deliberate timeouts. Validation errors still need a working editor.
        if limits is None and (box.get("deaf") or box.get("slow") or "row" in box):
            limits = {"DRAFT_SECONDS": 1, "PALETTE_SECONDS": 0.5}
        return key, helper("run", key, check=check, limit=limits)

    try:
        kept = "```\nFind the cause in [Image #1].\n\nFix it.\n```"
        for tool in ("claude", "codex", "agy", "grok"):
            plan(out=json_result(kept))
            key, _ = typed(f"  {SECRET}\n\nsee [Image #1]\n", tool)
            entry = ended(key)
            assert (entry["prompt"], entry["result"], entry["kept"]) == (f"{SECRET}\n\nsee [Image #1]", "Find the cause in [Image #1].\n\nFix it.", ""), entry
            assert draft.read_text() == entry["result"] and "draft" not in entry, "the result takes the place of the text"
            opens = "ctrl+p\ne x t e r n a l space e d i t o r\nenter\n" if tool == "grok" else "ctrl+g\n"
            assert keys.read_text() == opens * 2, "no key sends the draft"
            (call,) = calls()
            assert SECRET not in " ".join(call["args"]) and "input box of an open session" in call["stdin"]
            assert "`[Image #1]`" in call["stdin"] and "`$skill`" in call["stdin"]
            assert "This replaces what is said above" in call["stdin"]
            assert json.loads(helper("state", key).stdout) == {"state": "done", "error": "", "kept": ""}
            assert list((state / "workbench/drafts").iterdir()) == [], "no copy of the draft stays"
        # A run that was killed while it read the draft leaves an entry with no prompt, which is no use to the user.
        drafts = {name: request(age=age, prompt="", draft={}) for name, age in (("waits", 0), ("killed", 60_000), ("reads", 60_000))}
        with (folder / f"{drafts['reads']}.lock").open("w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            assert not set(drafts.values()) & {entry["id"] for entry in entries()}
        assert {name for name, key in drafts.items() if (folder / f"{key}.json").exists()} == {"waits", "reads"}
        for name in ("waits", "reads"):
            (folder / f"{drafts[name]}.json").unlink()
        (folder / f"{drafts['reads']}.lock").unlink()
        # Without its mark, the image would be gone, so the text stays and the result waits in the panel.
        plan(out=json_result())
        key, _ = typed("see [Image #1]")
        entry = ended(key)
        assert entry["state"] == "done" and "has no [Image #1]" in entry["kept"] and draft.read_text() == "see [Image #1]" and keys.read_text() == "ctrl+g\n", entry
        # The user changes the text during the run.
        plan(out=json_result(), hang=True)
        key, _ = typed("first idea")
        until((home / "ready").exists, "the run starts")
        draft.write_text("another idea")
        (home / "plan").write_text(json.dumps({"out": json_result()}))
        os.kill(int((home / "child").read_text()), signal.SIGTERM)
        helper("stop", key)
        assert ended(key)["error"] == "You stopped this run." and draft.read_text() == "another idea"
        plan(out=json_result())
        change = "import json, runpy, sys; m = runpy.run_path(sys.argv[1]); d = json.loads(sys.argv[2]); print(m['place'](d, 'first idea', 'new'))"
        placed = sp.run([*PYTHON, "-c", change, str(script), json.dumps({"terminal": "t1", "tool": "claude", "pid": ours.pid})],
                        env=env, capture_output=True, text=True, check=True).stdout
        assert "is not the same as before" in placed and draft.read_text() == "another idea"
        # A crash while the result goes to the input box, and an error there, keep the result.
        key = request(state="running", result="Fix it.", note="", title="")
        (entry,) = (entry for entry in entries() if entry["id"] == key)
        assert entry["state"] == "done" and "ended before" in entry["kept"], entry
        broken = change.replace("print(", "m['place'].__globals__['edit'] = lambda *a, **k: 1 / 0; print(")
        assert "ZeroDivisionError" in sp.run([*PYTHON, "-c", broken, str(script), "{}"], env=env, capture_output=True, text=True, check=True).stdout
        # Nothing starts, no key is pressed and no entry stays if the terminal cannot give its text.
        before = {entry["id"] for entry in entries()}
        for box, why in (({"state": "blocked"}, "waits for your answer"), ({"pid": 1}, "another program now")):
            _, done = typed("text", check=False, **box)
            assert done.returncode == 1 and why in done.stderr and not keys.exists(), done
        (home / "box").write_text(json.dumps({"pid": plain.pid}))
        key = request(prompt="", draft={"terminal": "t1", "tool": "claude", "pid": plain.pid})
        done = helper("run", key, check=False)
        assert "resume it from Workbench once" in done.stderr and not keys.exists(), "its editor would open in front of the user"
        named = sp.Popen([sys.executable, "-c", waits], env={**env, "VISUAL": "workbench-editor", "EDITOR": "vim"})
        try:
            plan(out=json_result("```\nFix it.\n```"))
            key, _ = typed("fix it", pid=named.pid, draft_pid=named.pid)
            entry = ended(key)
            assert draft.read_text() == "Fix it.", entry  # a root with a space works too
            helper("clear", key)
            keys.unlink()
        finally:
            named.kill()
            named.wait()
        # Another root has an editor of the same name, which would open the user's own editor.
        other = home.parent / "Other Workbench/bin"
        other.mkdir(parents=True)
        shutil.copy(bin_ / "workbench-editor", other)
        named = sp.Popen([sys.executable, "-c", waits], env={**env, "VISUAL": "workbench-editor", "PATH": f"{other}:/usr/bin:/bin"})
        try:
            done = typed("fix it", pid=named.pid, draft_pid=named.pid, check=False)[1]
            assert "resume it from Workbench once" in done.stderr and not keys.exists(), done
        finally:
            named.kill()
            named.wait()
        until((home / "opened").exists, "the user's editor opens")
        (home / "box").write_text(json.dumps({"pid": editing.pid}))
        done = helper("run", request(prompt="", draft={"terminal": "t1", "tool": "claude", "pid": editing.pid}), check=False)
        assert "is open in your editor" in done.stderr and not keys.exists(), "the keys would go to the user's editor"
        # In shell mode, Enter would run the result. Only Codex gives the "!" to an editor.
        rule = "─" * 40
        for screen in (f"{rule}\n!\u00a0ls\n{rule}", f"     │  ╭{rule}╮\n     │  │ ! ls   │", f"── Fix it ─{rule}\n! ls"):
            assert "shell mode" in typed("ls", check=False, screen=screen)[1].stderr and not keys.exists()
        above = f"┌{rule}┐\n│ ! old │\n└{rule}┘\n{rule}\n❯ ls\n{rule}\n  status"
        assert not module["shell_mode"](above.splitlines()) and module["shell_mode"](above.replace("❯", "!").splitlines())
        # The rules ask the model to keep these. If it does not, the text of the user stays.
        pairs = (("see [Image #1] and [Image #2]", "See [Image #2]."), ("[Pasted text #1 +20 lines]", "Fix it."), ("/plan-work fix it", "Fix it."), ("ls", "!ls"), ("fix", "/compact"),
                 ("/plan-work [Image #1]", "/plan-work the bug in [Image #1]"), ("[x] a", "Fix a."), ("/tmp/a is wrong", "Fix /tmp/a."), ("fix a", "/tmp/a is wrong."),
                 ("![Image](a.png) [Image decode failed] @me", "Fix it."), ("fix @src/a.ts, now", "Fix @src/a.ts."), ("fix @src/a.ts, now", "Fix a.ts."),
                 ("[Audio #1]", "Fix it."), ("[...Truncated text #2 +9 lines...]", "Fix it."), ("[Pasted Content 2000 chars]", "Fix it."),
                 ("use $workbench:plan-work, then", "Plan it."), ("($triage) it", "Rate it."), ('read @"my docs/a b.md" now', "Read a b.md."),
                 ("use $workbench:plan-work.", "Use $workbench:plan-work first."), ('read @"my docs/a b.md"', 'Read @"my docs/a b.md".'),
                 ("pay $20 or $1.5k, not US$ago", "Pay less."), ("$HOME ${name} $1 $my_dir/bin $my-dir/bin $user->name $rows[0] $run(1) \\$name $x", "Fix the path."), ('NSLog(@"done") or @"done"', "Log it."))
        said = [module["differs"](*pair) for pair in pairs]
        assert [why.split(", so")[0] for why in said] == ["The result has no [Image #1]", "The result has no [Pasted text #1 +20 lines]", "The result does not start with /plan-work",
                                                          "The result starts with “!”", "The result starts with “/”", "", "", "", "", "", "",
                                                          "The result has no @src/a.ts", "The result has no [Audio #1]", "The result has no [...Truncated text #2 +9 lines...]",
                                                          "The result has no [Pasted Content 2000 chars]",
                                                          "The result has no $workbench:plan-work", "The result has no $triage", 'The result has no @"my docs/a b.md"', "", "", "", "", ""], said
        assert "shell mode" in typed("!ls", "codex", check=False)[1].stderr
        last = "# ─── Claude's last response (for reference; removed on save) ───\n# Done."
        assert "last response" in typed(f"text\n{last}", check=False)[1].stderr
        assert "is empty" in typed(" \n", check=False)[1].stderr
        assert "50,000 characters" in typed("x" * 50_001, check=False)[1].stderr
        assert "no valid draft" in helper("run", request(prompt="", draft={"terminal": "t1; rm", "tool": "claude", "pid": 5}), check=False).stderr
        # Grok: another line in the palette, and a palette that does not open. Esc comes only while the palette shows.
        assert "did not show the command" in typed("text", "grok", check=False, row="Delete This Session")[1].stderr
        assert keys.read_text().splitlines()[2:] == ["esc", "esc"]
        assert "did not open its command palette" in typed("text", "grok", check=False, deaf=True)[1].stderr
        assert keys.read_text() == "ctrl+p\n" and draft.read_text() == "text"
        # Only one run at a time uses the keys and the editor. The next one says so and changes nothing, and then its turn comes.
        slow = request(prompt="", draft={"terminal": "t1", "tool": "claude", "pid": ours.pid})
        (home / "box").write_text(json.dumps({"pid": ours.pid, "deaf": True}))
        keys.unlink()
        code = "import runpy, sys; m = runpy.run_path(sys.argv[1]); m['main'].__globals__['DRAFT_SECONDS'] = 4; m['main'](sys.argv[2:])"
        with sp.Popen([*PYTHON, "-c", code, str(script), "run", slow], env=env, stderr=sp.PIPE, text=True) as first:
            until(lambda: keys.exists() and keys.read_text() == "ctrl+g\n", "the first run waits for its editor")
            key = request(prompt="", draft={"terminal": "t1", "tool": "claude", "pid": ours.pid})
            done = helper("run", key, check=False, limit={"DRAFT_SECONDS": 0.2, "PALETTE_SECONDS": 0.1})
            assert (done.returncode, done.stderr) == (1, "Sharpen is busy with another terminal. Try again.\n"), done
            assert first.poll() is None and keys.read_text() == "ctrl+g\n"
            assert "did not give the text" in first.communicate(timeout=20)[1]
        plan(out=json_result())
        key, _ = typed("text")
        assert ended(key)["kept"] == ""
        helper("clear", key)
        draft.write_text("text")
        # A slow tool opens its editor after Sharpen gave up: it ends at once and changes nothing.
        assert "did not give the text" in typed("text", check=False, deaf=True)[1].stderr
        assert {entry["id"] for entry in entries()} == before
        (home / "box").write_text(json.dumps({"pid": ours.pid}))
        sp.run([bin_ / "hc", "keys", "t1", "ctrl+g"], env=env, check=True)
        assert draft.read_text() == "text" and not own.exists()
        # Codex can ignore the key while it starts, so it is pressed once more. Each late editor of the two ends at once.
        plan(out=json_result("```\nFix it.\n```"))
        key, _ = typed("fix it", "codex", limits={"DRAFT_SECONDS": 10, "AGAIN_SECONDS": 0.3}, drops=1)
        assert ended(key)["kept"] == "" and draft.read_text() == "Fix it." and keys.read_text() == "ctrl+g\n" * 3
        assert not (state / "workbench/drafts/t1.json").exists(), "the ignored key does not count in the next edit"
        helper("clear", key)
        assert "did not give the text" in typed("text", "codex", check=False, limits={"DRAFT_SECONDS": 1, "AGAIN_SECONDS": 0.3}, deaf=True)[1].stderr
        assert keys.read_text() == "ctrl+g\n" * 2
        (home / "box").write_text(json.dumps({"pid": ours.pid}))
        request_file = state / "workbench/drafts/t1.json"
        for _ in range(2):
            sp.run([bin_ / "hc", "keys", "t1", "ctrl+g"], env=env, check=True)
            assert draft.read_text() == "text" and not own.exists()
        assert not request_file.exists()
        # The editors of both presses open one right after the other: the first one serves, and the second one ends.
        key, _ = typed("fix it", "codex", limits={"DRAFT_SECONDS": 10, "AGAIN_SECONDS": 0.3}, queue=2)
        assert ended(key)["kept"] == "" and draft.read_text() == "Fix it." and keys.read_text() == "ctrl+g\n" * 4
        assert not own.exists() and not request_file.exists()
        helper("clear", key)
        # Try again while the tool still has the keys of the run before.
        for tool, presses in (("codex", 2), ("claude", 1)):
            typed("fix it", tool, check=False, limits={"DRAFT_SECONDS": 1, "AGAIN_SECONDS": 0.3}, deaf=True)
            assert keys.read_text() == "ctrl+g\n" * presses, "only Codex gets a second press"
            key, _ = typed("fix it", tool, late=presses)
            assert ended(key)["kept"] == "" and draft.read_text() == "Fix it." and not own.exists() and not request_file.exists()
            helper("clear", key)
        # An editor that opens after the limit changes nothing, and the reason stays without the text.
        failures = folder / "failures.json"
        failures.unlink()
        assert "too late" in typed(SECRET, "codex", check=False, slow=True)[1].stderr and draft.read_text() == SECRET
        (failure,) = json.loads(failures.read_text())
        assert failure["tool"] == "codex" and "too late" in failure["error"] and failure["seconds"] >= 1, failure
        assert SECRET not in failures.read_text() and failures.stat().st_mode & 0o777 == 0o600
        failures.write_text(json.dumps([failure] * 60))
        typed("text", check=False, state="blocked")
        assert len(json.loads(failures.read_text())) == 50 and "waits for your answer" in json.loads(failures.read_text())[-1]["error"]
        failures.write_text("broken")
        assert "waits for your answer" in typed("text", check=False, state="blocked")[1].stderr
        assert {entry["id"] for entry in entries()} == before
        # A wait for another run and then the slowest edit end before the app stops the helper.
        draft_, palette = module["DRAFT_SECONDS"], module["PALETTE_SECONDS"]
        assert draft_ >= 15 and 2 * (draft_ + 2 * palette) < 45
        draft.write_text("text")
        (home / "box").write_text(json.dumps({"pid": ours.pid}))
        # Without a request, and for a commit message during one, it is the user's own editor.
        sp.run([bin_ / "hc", "keys", "t1", "ctrl+g"], env=env, check=True)
        assert own.exists()
        own.unlink()
        waiting = state / "workbench/drafts/t1.json"
        waiting.write_text(json.dumps({"key": "k", "until": time.time() + 60}))
        (home / "COMMIT_EDITMSG").write_text("fix: a")
        (home / "box").write_text(json.dumps({"pid": ours.pid, "file": "COMMIT_EDITMSG"}))
        sp.run([bin_ / "hc", "keys", "t1", "ctrl+g"], env=env, check=True)
        assert own.exists() and waiting.exists()
        # What a crash left goes when the list loads.
        os.utime(waiting, (time.time() - 90,) * 2)
        entries()
        assert not waiting.exists()

        def opens(file="draft.md", **vars):
            base = {name: value for name, value in env.items() if name not in ("VISUAL", "EDITOR", "TERM")}
            return sp.run([bin_ / "workbench-editor", home / file], env={**base, **vars}, capture_output=True, text=True, check=False, timeout=20)

        # Claude Code adds the flag that makes a window editor wait, but it sees only the editor of Workbench.
        (bin_ / "code").write_text('#!/bin/sh\necho "$1"\n')
        (bin_ / "code").chmod(0o700)
        assert opens(VISUAL=editor, WORKBENCH_USER_VISUAL="code").stdout == "--wait\n"
        assert opens(VISUAL="workbench-editor", WORKBENCH_USER_VISUAL="code").stdout == "--wait\n", "it must not start itself"
        assert opens(EDITOR=editor, VISUAL="echo visual", WORKBENCH_USER_EDITOR="echo editor").stdout.startswith("editor ")
        assert opens(EDITOR=editor, VISUAL="echo visual").stdout.startswith("visual ")
        assert opens("COMMIT_EDITMSG", VISUAL=editor, EDITOR="echo own", TERM="dumb").stdout.startswith("own ")
        done = opens("COMMIT_EDITMSG", EDITOR=editor, TERM="dumb")
        assert (done.returncode, done.stderr) == (1, "Terminal is dumb, but EDITOR unset\n"), "Git must not wait for vi"
    finally:
        os.killpg(editing.pid, signal.SIGKILL)
        for process in (ours, plain, editing):
            process.kill()
            process.wait()


if __name__ == "__main__":
    test(main, "ok: Sharpen a draft")
