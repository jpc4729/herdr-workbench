"""Bring the index up to date with the files of the accounts.

A refresh is one transaction, and a second one for new replies of Grok, so a search never sees half of it. What cannot
be read now stays as it was, because a failed read is no proof that a session is gone.
"""

import json
import os
from contextlib import closing

from workbench.account import tool_of

from . import accounts, antigravity, database, exports, grok, logs, old_index, store

# How to read each tool, with the functions inventory, update, stale and warning.
READERS = {"claude": logs, "codex": logs, "agy": antigravity, "grok": grok}


def refresh(root, cache, ready, stage):
    """Read what changed. The stage `main` leaves the replies of Grok, which take long, for the stage `exports`."""
    warnings = set()
    with closing(database.writer(cache)) as db:
        with database.writing(db):
            new = database.prepare(db)
            old_index.bring(db, cache, warnings)
            changed = scan(db, root, ready, warnings, only="grok" if stage == "exports" and not new else None)
        waiting = exports.waiting(db, ready, warnings)
        if waiting and stage != "main":
            replies = exports.run(root, cache, waiting)
            with database.writing(db):
                changed |= scan(db, root, ready, warnings, "grok", waiting, replies)
    return {"changed": changed, "more": bool(waiting) and stage == "main", "warnings": sorted(warnings)}


def scan(db, root, ready, warnings, only=None, states=None, replies=None):
    """Compare the files of all accounts with the index, or of one tool, and write what differs."""
    changed = False
    before = store.message_ids(db)
    known = dict(db.execute("SELECT profile, root FROM profiles"))
    folders = accounts.markers(root)
    removed = accounts.removed(folders)
    for profile in sorted(known.keys() | ready.keys()):
        if only and tool_of(profile) != only:
            continue
        account = Account(db, root, profile, known.get(profile, ""), warnings)
        db.execute("SAVEPOINT account")
        try:
            if profile in ready and profile not in removed:
                found = account.update(ready[profile])
                exports.accept(account, states, replies or {})
                account.publish()
                account.mark_stale(account.reader.stale(account, found))
            elif profile in folders:
                account.keep(profile in removed)
            else:
                account.clear()
        except OSError:
            db.execute("ROLLBACK TO account")
            account.changed = False
            account.mark_stale()
            warnings.add(account.reader.warning(profile, "/"))
        db.execute("RELEASE account")
        changed |= account.changed
    if changed:
        store.index_words(db, before)
    return changed


class Account:
    """One account during a scan. `config` is its folder, at first that of the last scan, or empty if not known."""

    def __init__(self, db, root, profile, config, warnings):
        self.db = db
        self.root = root
        self.profile = profile
        self.config = config
        self.warnings = warnings
        self.tool = tool_of(profile)
        self.reader = READERS[self.tool]
        self.marks = dict(db.execute("SELECT path, mark FROM marks WHERE profile=?", (profile,)))
        self.dirty = set()  # The sessions to make again. The profile alone stands for the titles of Codex.
        self.changed = False

    def update(self, config):
        """Read the files that changed, and give all that were found."""
        known = self.config == config
        if self.config and not known:
            self.clear()
        self.config = config
        found = self.reader.inventory(self.tool, config)
        if not known or found.state() != self.marks:
            self.reader.update(self, found)
            self._keep_marks(found.state())
        self.warnings.update(self.reader.warning(self.profile, path) for path in found.unread)
        if not known:
            self.db.execute("INSERT OR REPLACE INTO profiles VALUES(?,?)", (self.profile, config))
            self.dirty.update(self.sources().values())
        return found

    def keep(self, removed):
        """Forget of an account that cannot be used now only what is gone. No search shows the rest."""
        if not removed and not os.path.isdir(self.config):
            return  # The folder of a linked account can be on a disk that is away.
        paths = self.marks.keys() | {source for source in self.sources() if source.startswith("/")}
        gone = {path for path in paths if not os.path.lexists(path)}
        if gone and gone == paths:
            self.clear()
            return
        # Their marks stay. Those make the first scan after the return of the account read it again.
        for path in gone:
            self.drop(path)
        self.publish()

    def publish(self):
        """Make the sessions again whose parts changed."""
        if not self.dirty:
            return
        self.changed = True
        titles = {}
        for data, in self.db.execute("SELECT data FROM parts WHERE key=?", (self.profile,)):
            titles = json.loads(data)["names"]
        if self.profile in self.dirty:
            self.dirty.update(self.sources().values())
        for key in sorted(self.dirty):
            if ":" in key:
                store.rebuild(self.db, key, titles)

    def mark_stale(self, keys=None):
        """Say in the index which sessions can be older than their files. Without `keys`, all of them can."""
        for key, stale in self.db.execute("SELECT key, stale FROM sessions WHERE profile=?",
                                          (self.profile,)).fetchall():
            now = keys is None or key in keys or self.profile in keys
            if now != stale:
                self.db.execute("UPDATE sessions SET stale=? WHERE key=?", (now, key))
                self.changed = True

    def key(self, sid):
        return f"{self.profile}:{sid}"

    def sources(self):
        """The session of each part."""
        return dict(self.db.execute("SELECT source, key FROM parts WHERE profile=?", (self.profile,)))

    def saved(self, source):
        """A part as JSON, how many bytes of its log are final, and their digest. None if there is no such part."""
        return self.db.execute("SELECT data, end, digest FROM parts WHERE profile=? AND source=?",
                               (self.profile, source)).fetchone()

    def part(self, source):
        return json.loads(self.saved(source)[0])

    def store(self, source, key, time, part, end=0, digest=b""):
        data = json.dumps(part, ensure_ascii=False, separators=(",", ":")).encode()
        new = key, time, data, end, digest
        old = self.db.execute("SELECT key, time, data, end, digest FROM parts WHERE profile=? AND source=?",
                              (self.profile, source)).fetchone()
        if old == new:
            return
        self.dirty.update({key, old[0]} if old else {key})
        self.db.execute("INSERT OR REPLACE INTO parts(profile, source, key, time, data, end, digest) "
                        "VALUES(?,?,?,?,?,?,?)", (self.profile, source, *new))

    def drop(self, source):
        self.dirty.update(key for key, in self.db.execute(
            "SELECT key FROM parts WHERE profile=? AND source=?", (self.profile, source)))
        self.db.execute("DELETE FROM parts WHERE profile=? AND source=?", (self.profile, source))
        self.db.execute("DELETE FROM exports WHERE key=?", (source,))

    def clear(self):
        """Forget all of the account, also what only the index still has."""
        for key, in self.db.execute("SELECT key FROM sessions WHERE profile=?", (self.profile,)).fetchall():
            store.remove(self.db, key)
            self.changed = True
        self.db.execute("DELETE FROM exports WHERE key IN (SELECT key FROM parts WHERE profile=?)", (self.profile,))
        for table in ("parts", "marks", "profiles"):
            self.db.execute(f"DELETE FROM {table} WHERE profile=?", (self.profile,))
        self.marks = {}

    def _keep_marks(self, marks):
        self.db.executemany("DELETE FROM marks WHERE profile=? AND path=?",
                            [(self.profile, path) for path in self.marks.keys() - marks.keys()])
        self.db.executemany("INSERT OR REPLACE INTO marks VALUES(?,?,?)",
                            [(self.profile, path, mark) for path, mark in marks.items()
                             if self.marks.get(path) != mark])
        self.marks = marks
