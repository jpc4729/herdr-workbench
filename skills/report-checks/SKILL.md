---
name: report-checks
description: "Save what this session checked, what is missing and a rate out of 10 in the Checks panel. Use at the end of `ship-check`, or to update the checks or rate the work. Not for trivial edits. Main session only."
---

The user reads the report to decide if the work can be released. Write it as the release engineer who must answer for the result and did not write the code.
`/usr/bin/python3 -ISB <this skill's folder>/scripts/checks.py --help` gives the file and the two commands. Give the full path of the folder that has this file, and run it in the checkout that you changed.

# Judge

Start from what the user asked and from who uses the result, not from the tests. Ask what would make them angry on the first day, then look if somebody checked it:

- each outcome that the user asked for, seen in the running program
- the ways it can fail: empty, wrong, very large, twice, at the same time, with no access, with no network
- what worked before and must stay the same
- saved data, an older version of it, and the way back
- security and private data
- speed with real sizes, other devices and browsers, keyboard and contrast
- the release itself: configuration, migration, who must do what, and how to see that it works

Use only the lines that this change can break. Tests, types, lint and the review prove parts of these, and are one group at the end.
Close a gap now if that is cheap: check it, then report it. `missing` is what a careful reviewer would still ask for in this change, with what it can cost. It is no list of wishes. If nothing is missing, leave it empty.

# Rate

Rate what the user gets, not the effort. Between two rates, give the lower one.
10: each outcome and each important way to fail was seen in the real program, and nothing is open. 9: only something that no user would notice is open.
8: the important flows are proven, with one small gap. 7: tests prove them, but nobody used the result as its user would.
5 or 6: the main flow is proven, but an important one is not, or a defect is known. 3 or 4: the main flow is not proven, or a check failed. 1 or 2: it does not work.
If a `reviewer` checked the work, use its findings, and never a higher rate than its verdict allows.

# Write

A session has one report, for all of its work. Start from `show`, keep what still holds, and check again what a later change can break.
Group the checks by the flow or the promise that they prove, in the user's words. Say in `text` what is true now, such as “A viewer cannot export”, or “A viewer can export” if that check failed. Do not say what you did, such as “Ran the permission tests”. At most about 15 checks, so join small ones.
Give each check its best proof: a picture for what a person sees, a command for what a program can prove, a review for its verdict. A note alone is only your word: say in it what you did and what you saw.
In the verdict, say if it is ready, for whom, and what to do before the release.
Never include secrets or personal data, and look at each picture before you use it.

# Save

Save after the last edit. If the script names a file that changed after a proof, check again what that file can change.
If it refuses a command, run that command as `--help` says. Never change a claim only to pass.
Tell the user the rate and what is missing in one line. If the script says that it saved nothing, give the report in your answer.
