"""The runs of Sharpen, and the reader of the sessions that they continue.

failure      a reason that the user can read
history      the entries: one file for each run, with its lock
run          one run, from the request of the mod to its result
request      what a request of the mod can hold
rules        what the model gets before the rough prompt
repository   what a new session would first see of a repo
call         one run of a CLI, with its limit and its cleanup
tools        how each CLI is asked, and what its output says
reply        the prompt, the note and the title in a reply
models       the models of each CLI
accounts     the command and the environment of an account
draft        the text that the user typed in a terminal, and the result in its place
editor       the request that workbench-editor answers
terminal     what a terminal shows and runs

The Sharpen skill and the handoffs of Accounts use these too:
session      a saved session as one text
turns        its turns: masked, clipped and marked
transcripts  the files of the sessions
claude       the transcripts of Claude Code
codex        the transcripts of Codex
"""
