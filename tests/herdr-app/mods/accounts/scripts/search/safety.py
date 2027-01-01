"""The cache and the program are private files, and no answer says too much."""

import json
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent / "support"))
from home import ID, SCRIPTS, accounts, install

sys.dont_write_bytecode = True
sys.path.insert(0, str(SCRIPTS))
import search
from search_index import accounts as marks
from workbench import cache as private


@accounts("claude-default")
def an_account_removed_during_a_request_gives_no_answer(home):
    home.claude("claude-default", ID, "Private")
    home.refresh()
    marker = home.config("claude-default").parent / ".removing"
    look_up = search.look_up

    def late(*arguments):
        result = look_up(*arguments)
        assert result.get("rows") or result.get("messages")
        home.private(marker, "")
        return result

    for request in {"op": "query", "q": "private"}, {"op": "read", "key": "claude-default:" + ID}:
        with patch.object(search, "look_up", late), patch.object(marks, "ready", lambda root: home.ready()):
            try:
                search.answer(str(home.root), str(home.cache), request)
            except PermissionError:
                marker.unlink()
            else:
                raise AssertionError("It answered from a removed account")


@accounts("claude-default")
def nothing_in_the_cache_can_be_another_file(home):
    home.claude("claude-default", ID, "Kept")
    home.refresh()
    outside = home.write("outside", "x")
    outside.chmod(0o600)
    for path in home.db, Path(f"{home.db}-wal"), Path(f"{home.db}-shm"):
        kept = home.root / "kept"
        existed = path.exists()
        if existed:
            path.rename(kept)
        for link in path.symlink_to, lambda target, path=path: os.link(target, path):
            link(outside)
            assert "error" in home.ask("query") and "error" in home.ask("refresh"), path
            path.unlink()
        if existed:
            kept.rename(path)
        assert len(home.query("kept")) == 1
        if path.exists():
            path.chmod(0o644)
            assert "error" in home.ask("query"), path
            path.chmod(0o600)
    assert outside.read_text() == "x"
    # An earlier version has its own index, and none of its files are touched.
    assert not (home.cache / "index.sqlite3").exists()


@accounts("claude-default")
def a_compiled_module_that_is_not_private_does_not_run(home):
    home.refresh()
    home.query()
    path = next((home.root / "cache/python").rglob("query*.pyc"))
    outside = home.root / "outside"
    # Python would run each of these.
    for spoil in (lambda: path.symlink_to(outside), lambda: os.link(outside, path),
                  lambda: shutil.copy(outside, path) and path.chmod(0o644)):
        path.replace(outside)
        spoil()
        # It takes only one search to make a good cache again.
        assert home.query() == []
        info = path.lstat()
        assert info.st_mode & 0o7777 == 0o600 and stat.S_ISREG(info.st_mode) and info.st_nlink == 1
        assert outside.exists()


@accounts("claude-default")
def old_bytecode_does_not_stay_for_ever(home):
    home.refresh()
    old = home.root / "cache/python/old"
    for sizes in [0] * private.BYTECODE_FILES, [private.BYTECODE_BYTES]:
        home.query()
        old.mkdir(mode=0o700)
        for number, size in enumerate(sizes):
            (old / str(number)).touch(0o600)
            os.truncate(old / str(number), size)
        home.query()
        assert not old.exists() and list(old.parent.rglob("*.pyc"))


@accounts("claude-default")
def an_error_quotes_nothing(home):
    def ask(*arguments, root=home.root):
        program = root / home.scripts.relative_to(home.root) / "search.py"
        done = subprocess.run([sys.executable, "-ISB", program, *arguments], env=home.environment,
                              capture_output=True, check=True, timeout=30)
        assert not done.stderr
        return done.stdout

    refused = search.UNAVAILABLE.encode()
    good = '{"op":"query"}'
    for arguments in ("",), ("{secret",), ("[]",), ('{"op":"insight-feedback"}',), (), (good, good):
        assert ask(*arguments) == refused, arguments
    link = home.root / "link"
    link.symlink_to(home.root)
    marker = home.root / ".workbench-root"
    marker.chmod(0o644)
    assert ask(good) == refused
    marker.chmod(0o600)
    assert ask(good, root=link) == refused
    assert json.loads(ask(good))["rows"] == []


if __name__ == "__main__":
    os.umask(0o077)
    for scenario in (
        an_account_removed_during_a_request_gives_no_answer, nothing_in_the_cache_can_be_another_file,
        a_compiled_module_that_is_not_private_does_not_run, old_bytecode_does_not_stay_for_ever,
        an_error_quotes_nothing,
    ):
        folder, home = install(scenario)
        with folder:
            scenario(home)
