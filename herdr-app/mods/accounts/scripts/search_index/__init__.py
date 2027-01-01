"""The index of the saved sessions, and the answers from it.

accounts     which accounts are ready, and which were removed
fields       values that a tool or the window wrote
files        files of the tools, read without following a link
messages     which text of a session is a message
logs         the sessions of Claude Code and Codex
antigravity  the sessions of Antigravity
grok         the sessions of Grok
exports      the replies of Grok, which only `grok export` can give
database     the tables, and how to open them
old_index    the replies of Grok that only the index of an earlier version has
store        write one session to the tables, and index its words
scan         bring them up to date with the files
query        find sessions
insights     list the prompts and the sessions, with their totals
origins      what names a message, and the session that it was first written in
pages        read one session, and prove that it is still the one of a list
live         which session a terminal shows
resume       whether a saved session is closed and safe to resume
"""
