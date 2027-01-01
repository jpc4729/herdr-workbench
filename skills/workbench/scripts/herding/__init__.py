"""The parts of herd.py.

failure         how a command says that it failed, what it changed and what to do next
names           the tools, the roles, and what the name of a worker, a run and a choice can be
hc              each call to hc, with a time limit
terminals       what hc says of the terminals, and the checks of it
caller          the session that runs a command, which must be a main session, and how it hears of news
run_files       the files of a run: its rounds, turns and messages
slots           how many workers can be open at once
owns            the files that each worker owns
failed_starts   the starts of a task that failed, which stop the next one
accounts        the account of a worker, and what Accounts says of it
templates       the template and the role of a worker
launch          the command that starts a worker
words           what a worker reads: its rules, its task and each message
prompt_history  the command clean-history, for the prompt histories of Claude Code and Codex
start           the command start
reports         the report file of a round
next_steps      the next step for each state of a worker
status          the command status: a row for each worker of a run
send            the commands send and ack
wait            the command wait
stop            the command stop
runs            the command runs
view            the command view
keep            the command keep
sessions        the saved session of a worker that ended
resume          the command resume
clean           the command clean
"""
