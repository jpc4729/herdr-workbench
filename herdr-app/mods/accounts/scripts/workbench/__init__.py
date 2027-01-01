"""The place of Workbench, its accounts, and the sessions that it starts in them.

root           where Workbench is, and the check that its folder is safe to use
records        read, save and lock its private files
cache          the cache that only the user can read, and the compiled modules in it
shell          what the terminal of the user gave this program
questions      ask the user in the terminal

account        one account: its private folder, its markers and its lock
creation       make the folder of a new account
template       the settings that it can start with
login          connect a new account, and sign in again
plugins        install the plugins of a new Claude account
existing       the tool folders that the user already has
status         what Workbench knows of an account without asking its tool
projects       the accounts of a project
in_use         who has an account open
logout         log out of an account
removal        remove an account

lists          all accounts for the window
choices        the accounts that can start, and the one to start first
readings       what the last answer of a tool says of an account
saved_usage    the files of that answer
refresh        ask all tools whose answer is old
ask            ask the tool of one account
limits         the questions to each tool
replies        what the tools say
app_server     the server of Codex, which takes its questions

tools          what is different for each tool
tool_files     the files of the tools, for the mods that show what is in them
claude         the state file of Claude Code
codex          the login, the plugin and the rules of Codex
codex_config   the strings at the top of its config.toml
toml           read TOML with the Python of macOS
agy            who is signed in to Antigravity

start          start a session of an account
environment    the environment of its tool
setup          the rules, skills and options, which the Sources mod builds
started        the records of the sessions that Workbench started
recovery       start a session again after Herdr Core lost its terminal
terminal       the terminal of this process, and where Herdr Core is
helper         the actions for the other parts of Workbench

history        which files are transcripts, and a copy of them
transcripts    the transcript of a Claude session in two accounts
fork           go on from a saved session
agy_fork       a copy of an Antigravity session
hand_over      start a session that reads what earlier ones said
handoff        the private folders for that
handoff_text   what their files say
handoff_start  the start of that session
session_text   the newest part of a session as text
summary        the summary that the account of a session writes
sharpen        what a handoff uses of the Sharpen mod
"""
