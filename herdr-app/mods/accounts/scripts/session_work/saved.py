"""What earlier requests read of each transcript, so that the next one parses only the new lines.

Each transcript has one private file, never with the output of a command. A file goes when its transcript is gone or
nothing was new in it for 14 days, and the oldest ones go when all are too large. A request that adds one looks for
that.
"""

import hashlib
import json
import os
import time
from contextlib import contextmanager, suppress

from search_index.files import go_on, open_file
from workbench.cache import check

from .log import new_log
from .records import add, record_of

VERSION = 3  # Raise it when a log changes. The next request then reads the transcript from the start.
SECONDS = 14 * 24 * 60 * 60
BYTES = 64 * 1024 * 1024


class Saved:
    def __init__(self, folder):
        self.folder = folder  # or None to keep nothing
        self.has_new = False

    def read(self, tool, path, mark, header=dict):
        """The log of a transcript. `mark` is of its files as they were before this.

        `header` gives what another file says of it, and runs only if something changed.
        """
        place = self.folder and f"{self.folder}/{hashlib.sha256(os.fsencode(path)).hexdigest()}"
        saved = place and _load(place)
        if saved and saved["mark"] == mark:
            return saved["log"]
        with open_file(path) as file:
            log, end, digest = new_log(), 0, hashlib.sha256()
            if saved and (same := go_on(file, saved["end"], saved["digest"])):
                log, end, digest = saved["log"], saved["end"], same
            log.update(header())
            # A line without its end waits for the next request.
            while (line := file.readline()).endswith(b"\n"):
                if record := record_of(tool, line):
                    add(log, tool, record, end)
                digest.update(line)
                end += len(line)
        if place:
            with suppress(OSError):
                self._save(place, {"version": VERSION, "path": path, "mark": mark, "end": end,
                                   "digest": digest.hexdigest()}, log)
            self.has_new = self.has_new or not saved
        return log

    def _save(self, place, header, log):
        draft = f"{place}.{os.getpid()}"
        fd = os.open(draft, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with open(fd, "w", encoding="utf-8") as file:
                file.write(json.dumps(header) + "\n" + json.dumps(log, separators=(",", ":")))
            os.replace(draft, place)
        except OSError:
            os.unlink(draft)
            raise

    def sweep(self):
        if not self.has_new:
            return
        size = 0
        # Another request can delete a file at the same time.
        with suppress(OSError):
            with os.scandir(self.folder) as entries:
                files = sorted(((entry.stat(follow_symlinks=False), entry.path) for entry in entries),
                               key=lambda file: file[0].st_mtime, reverse=True)
            for info, place in files:
                size += info.st_size
                if size > BYTES or info.st_mtime < time.time() - SECONDS or _is_gone(place):
                    os.unlink(place)


def _load(place):
    try:
        with _open(place) as file:
            header = json.loads(file.readline())
            if header["version"] != VERSION:
                return None
            log = json.loads(file.read())
            if log.keys() != new_log().keys():
                return None
            return {**header, "digest": bytes.fromhex(header["digest"]), "log": log}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return None


@contextmanager
def _open(place):
    with open(os.open(place, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as file:
        check(os.fstat(file.fileno()))
        yield file


def _is_gone(place):
    try:
        with _open(place) as file:
            return not os.path.lexists(json.loads(file.readline())["path"])
    except (OSError, ValueError, KeyError, TypeError):
        return True
