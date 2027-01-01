"""Answer one request about the work of the session that a terminal shows, as one JSON value.

    python3 -ISB work.py [REQUEST]

REQUEST is JSON, or stdin has it, because other programs can see an argument. "live" is the terminal, as in search.py.
With nothing else, the answer has what the session did, and with "reports": true also what its reviewers said.
"since" leaves out commands that ended by this time. Each command has the names from its whole text.
"command" asks for the newest finished run of exactly this text in "folder", and "output" for the output of the step
with this ID. Times are ms since the epoch.
A failure is always {"status": "unknown", "reason": …}, so nobody reads it as a session without work.
"""

import sys

sys.path.append(__file__.rpartition("/")[0])

from workbench import cache as private

REQUEST_BYTES = 1024 * 1024


def work(root, request):
    live = request["live"]
    if live.get("tool") not in ("claude", "codex"):
        return unknown("tool")
    from search_index import accounts
    from search_index.live import identify

    before = accounts.markers(root)
    ready = accounts.ready(root)
    identify(ready, [live], verify=True)
    if not live["profile"]:
        return unknown("session")

    from session_work import answer, transcripts
    from session_work.saved import Saved

    saved = Saved(cache(root))
    found = transcripts.read(live["tool"], ready[live["profile"]], live["id"], saved)
    saved.sweep()
    session = answer.Session(live, found)
    if "command" in request:
        reply = session.command(request["command"], request.get("folder", ""))
    elif "output" in request:
        # The record can have changed since the client got the ID.
        reply = session.output(request["output"]) or unknown("missing")
    else:
        reply = session.work(request.get("reports") is True, request.get("since", 0))
    # An account can be removed while this reads its sessions.
    return reply if accounts.markers(root) == before else unknown("session")


def unknown(reason):
    return {"status": "unknown", "reason": reason}


def cache(root):
    """The folder of what earlier requests read, or None. It only saves time, so a request works without it."""
    try:
        return private.make_folder(private.folder(root) + "/session-work")
    except OSError:
        return None


def main(request=None):
    private.use_bytecode()
    import json

    if request is None:
        request = sys.stdin.buffer.read(REQUEST_BYTES)  # A longer one is cut, and then no JSON.
    reply = work(private.ROOT, json.loads(request))
    # The output of a command can have half a character.
    return json.dumps(reply, ensure_ascii=False, separators=(",", ":")).encode(errors="replace")


if __name__ == "__main__":
    try:
        output = main(*sys.argv[1:])
    except Exception:  # noqa: BLE001  An error can quote a prompt or a path, so never show it.
        output = b'{"status":"unknown","reason":"unreadable"}'
    sys.stdout.buffer.write(output)
