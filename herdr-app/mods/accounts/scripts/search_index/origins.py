"""What names a message in a request, and the session that it was first written in."""


def turn_name(turn, revision, at):
    """A tool can give no ID. Then the message has a name only as long as its session does not change."""
    return f"id:{turn}" if turn else f"{revision}:{at}"


def origin(db, key, turn, anchor):
    """The session that a message was first written in, or None if that is not known.

    A fork begins with a copy of its parent. Only an ID proves that, because the user can write a prompt twice.
    """
    seen = set()
    while key not in seen:
        seen.add(key)
        parent = db.execute("SELECT parent FROM sessions WHERE key=?", (key,)).fetchone()
        if parent == (key,):
            return key
        if not turn or not parent or not db.execute(
                "SELECT 1 FROM messages JOIN texts USING(id) WHERE key=? AND anchor=? AND turn=?",
                (parent[0], anchor, turn)).fetchone():
            return None
        key = parent[0]
    return None
