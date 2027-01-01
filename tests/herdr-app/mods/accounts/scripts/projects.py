"""accounts.py project: which account comes first in a project, and that no other one does before the user agrees."""

import json
import os
import shutil
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.append(str(Path(__file__).parent / "support"))
from answers import ask, claude_state, git, install, repository, signed_in
from home import Fixture

sys.path.append(str(Path(__file__).resolve().parents[5] / "herdr-app/mods/accounts/scripts"))
from workbench import records

LOW, HIGH = "claude-default", "claude-2"
SOMEBODY = "Another person or team is signed in to it"


def write(f, name, used, user, **login):
    (f.accounts / name / ".claude/.claude.json").write_text(claude_state(user, used, 1, **login))


def world(base):
    f = Fixture(base, True)
    install(f)
    for name, used in ((LOW, 20), (HIGH, 60)):
        signed_in(f, name)
        write(f, name, used, name)
    f.repo, f.tree, f.plain = f.home / "code/api", f.home / "code/fix", f.home / "plain folder"
    repository(f.repo)
    git(f.repo, "worktree", "add", "-q", f.tree)
    f.plain.mkdir()
    f.broken = f.home / "broken"
    f.broken.mkdir()
    (f.broken / ".git").write_text("gitdir: /missing/worktree\n")
    f.store = f.root / "project-accounts.json"
    return f


def ready(*names):
    return [{"tool": name.partition("-")[0], "id": name, "problem": None} for name in names]


def picked(f, folder):
    found = ask(f, "profiles", str(folder))
    assert {row["id"] for row in found["rows"] if row["project"]} == {row["id"] for row in found["project"] if not row["problem"]}
    return found["picked"]


def places(f):
    # Without a setting, the lowest usage counts, also where Git fails.
    assert ask(f, "project", str(f.repo)) == ask(f, "project", str(f.broken)) == [] and picked(f, f.repo) == LOW
    assert not f.store.exists()
    # The setting counts in each worktree, and in a hook of another repository.
    assert ask(f, "project", str(f.repo), "use", HIGH) == ready(HIGH)
    assert f.store.stat().st_mode & 0o777 == 0o600
    for folder in (f.repo, f.tree):
        assert ask(f, "project", str(folder)) == ready(HIGH) and picked(f, folder) == HIGH
    assert ask(f, "project", str(f.repo), GIT_DIR=str(f.broken), GIT_WORK_TREE=str(f.plain)) == ready(HIGH)
    assert ask(f, "project", str(f.plain)) == [] and picked(f, f.plain) == LOW

    # A folder without Git, and accounts of two tools: the one with less usage is first.
    signed_in(f, "codex-default")
    ask(f, "project", str(f.plain), "use", "codex-default")
    assert picked(f, f.plain) == "codex-default"
    assert ask(f, "project", str(f.plain), "use", HIGH) == ready(HIGH, "codex-default") and picked(f, f.plain) == HIGH
    assert ask(f, "project", str(f.plain), "clear", "codex") == ready(HIGH)

    # The folder above the checkouts of a repository takes their setting.
    above = f.root / "projects/acme/api"
    main = repository(above / "main")
    git(main, "worktree", "add", "-q", above / "fix")
    ask(f, "project", str(main), "use", HIGH)
    assert ask(f, "project", str(above)) == ask(f, "project", str(above / "fix")) == ready(HIGH)
    ask(f, "project", str(above), "use", LOW)
    assert ask(f, "project", str(main)) == ready(LOW)
    # A link and a hidden folder there are no checkouts, so they keep their own account.
    hidden, away = repository(above / ".hidden"), repository(f.root / "away")
    (above / "link").symlink_to(away)
    ask(f, "project", str(above), "use", HIGH)
    assert ask(f, "project", str(hidden)) == ask(f, "project", str(away)) == []
    ask(f, "project", str(above), "use", LOW)
    shutil.rmtree(hidden)
    (above / "link").unlink()
    repository(above / "clone")
    assert "separate clones" in ask(f, "project", str(above), code=1)
    found = ask(f, "profiles", str(above))
    # The window says the problem and asks, so nothing is hidden.
    assert "separate clones" in found["problem"] and found["project"] == [] and len(found["rows"]) == 3
    # With a checkout in that place, a repository inside it is another project.
    alone = repository(f.root / "projects/acme/alone")
    ask(f, "project", str(alone), "use", HIGH)
    assert ask(f, "project", str(repository(alone / "vendor"))) == []


def problems(f):
    """Each case where the account of the project cannot start."""
    ask(f, "project", str(f.repo), "use", HIGH)

    def blocked(reason):
        chosen, = ask(f, "project", str(f.repo))
        assert chosen["id"] == HIGH and reason in chosen["problem"], chosen
        found = ask(f, "profiles", str(f.repo))
        assert found["project"] == [chosen] and found["picked"] == LOW and not any(row["project"] for row in found["rows"])

    home = f.accounts / HIGH
    (home / ".pending").touch()
    blocked("Sign in to")
    (home / ".pending").unlink()
    write(f, HIGH, 60, "somebody")
    blocked(SOMEBODY)
    write(f, HIGH, 60, HIGH, organizationUuid="team-2")
    blocked(SOMEBODY)
    (home / ".claude/.claude.json").write_text("{}")
    blocked("who is signed in")
    ask(f, "project", str(f.repo), "use", HIGH, code=1)
    # The ID of an account that is gone can go to the next login.
    shutil.move(home, f.home / "away")
    blocked(HIGH)
    signed_in(f, HIGH)
    write(f, HIGH, 60, "next")
    blocked(SOMEBODY)
    shutil.rmtree(home)
    shutil.move(f.home / "away", home)
    write(f, HIGH, 60, HIGH)
    assert ask(f, "project", str(f.repo)) == ready(HIGH)

    # The same for the login of each other tool, which has no secret in the store.
    for name, login in (("codex-default", '{"tokens": {"account_id": "workspace-2", "secret": 1}}'), ("grok-default", '{"x": {"user_id": "u3"}}')):
        config = signed_in(f, name) / f".{name.partition('-')[0]}"
        ask(f, "project", str(f.tree), "use", name)
        (config / "auth.json").write_text(login)
    signed_in(f, "agy-default")
    ask(f, "project", str(f.tree), "use", "agy-default")
    (f.accounts / "agy-default/.ready").write_text("next@example.org")
    found = {row["tool"]: row["problem"] for row in ask(f, "project", str(f.repo))}
    assert found == {"agy": SOMEBODY, "claude": None, "codex": SOMEBODY, "grok": SOMEBODY}, found
    assert "secret" not in f.store.read_text()


def stores(f):
    """A store that cannot be read stays as it is."""
    ask(f, "project", str(f.repo), "use", HIGH)
    good = f.store.read_bytes()
    for bad in (b"{", b"\xff", b'{"projects": {"/x": {"claude": {"id": "codex-default", "login": "x"}}}}', b'{"projects": {}, "more": 1}',
                b'{"projects": {}, "projects": {}}', b'{"projects": {"/x": []}}',
                b'{"projects": {"/x": {}, "/x": {}}}', b'{"projects": {"/x": {"claude": {}, "claude": {}}}}'):
        f.store.write_bytes(bad)
        assert f.store.name in ask(f, "project", str(f.repo), code=1)
        ask(f, "project", str(f.repo), "use", LOW, code=1)
        assert f.store.read_bytes() == bad and f.store.name in ask(f, "profiles", str(f.repo))["problem"]
    f.store.unlink()
    other = f.home / "other"
    other.write_bytes(good)
    for link in (f.store.symlink_to, lambda path: os.link(path, f.store)):
        link(other)
        ask(f, "project", str(f.repo), code=1)
        ask(f, "project", str(f.repo), "use", LOW, code=1)
        assert other.read_bytes() == good
        f.store.unlink()
    f.store.write_bytes(good)
    # Nor does a save write through a link that has the name of its part.
    (f.root / f"{f.store.name}-part").symlink_to(other)
    ask(f, "project", str(f.repo), "use", HIGH)
    assert other.read_bytes() == good and not f.store.is_symlink()
    assert "Git cannot read" in ask(f, "project", str(f.broken), code=1)
    lock = f.root / "project-accounts.json.lock"
    lock.unlink()
    lock.symlink_to(f.home / "new")
    ask(f, "project", str(f.repo), "use", LOW, code=1)
    assert not (f.home / "new").exists() and f.store.read_bytes() == good
    lock.unlink()

    # Programs at the same time keep the changes of each other.
    folders = [f.home / f"many/{number}" for number in range(12)]
    for folder in folders:
        folder.mkdir(parents=True)
    with ThreadPoolExecutor() as pool:
        list(pool.map(lambda folder: ask(f, "project", str(folder), "use", LOW), folders))
    assert len(json.loads(f.store.read_text())["projects"]) == 13
    assert all(ask(f, "project", str(folder)) == ready(LOW) for folder in folders) and ask(f, "project", str(f.repo)) == ready(HIGH)
    assert not list(f.root.glob(".project-accounts*"))
    for folder in (*folders, f.tree):
        ask(f, "project", str(folder), "clear", "claude")
    assert json.loads(f.store.read_text()) == {"projects": {}} and picked(f, f.repo) == LOW
    for wrong in (("use", "claude-absent"), ("use", "../x"), ("clear", "vim"), ("clear", HIGH), ("take", HIGH)):
        ask(f, "project", str(f.repo), *wrong, code=1)
    ask(f, "project", str(f.home / "missing"), "use", LOW, code=1)


def replaced(f):
    """A record that another program saves again while this one opens it is no invalid one."""
    path = f.home / "record"
    path.write_text("old")
    real = os.open

    def saved_again(name, *args):
        fd = real(name, *args)
        if name == path and path.read_text() == "old":
            (f.home / "new").write_text("new")
            os.replace(f.home / "new", path)
        return fd

    with patch.object(os, "open", saved_again):
        assert records.record(path) == b"new"


if __name__ == "__main__":
    os.umask(0o077)
    with tempfile.TemporaryDirectory() as tmp:
        for check in (places, problems, stores, replaced):
            check(world(Path(tmp).resolve() / check.__name__))
