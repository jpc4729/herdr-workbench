"""The counts of Insights: one total for each day, from the logs of the accounts.

store         the saved totals and the cache of sessions, with their lock
days          dates, in the time zone of the first refresh
logs          the logs of an account, and their records
prompts       which text in a log a person wrote
facts         what a scan finds in a log
claude        the sessions of Claude Code
codex         the sessions of Codex
families      the work that forks and copies of a Codex session share
scans         many logs at once
repositories  the project of a folder, and the features in it
totals        what was found, by day
merge         new totals into the saved ones
refresh       all of this, in order
report        the saved totals of a period
"""
