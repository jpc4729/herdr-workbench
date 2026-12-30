# Git and worktrees

In Spaces, `↑1 ↓3` means one commit to push and three to pull, based on local Git references. A pencil means tracked files have changed. Choose Fetch to update the references. Spaces scans two checkouts at a time in the background and gives Git actions priority. If a scan of tracked files takes at least one second, automatic checks of the pencil pause for two minutes. Branch counts continue to update. Git actions check the checkout again.

Open `…` on a checkout to pull, push, sync, stash, pop a stash or abort a stopped merge or rebase. Sync pulls first and checks the branch, upstream and outgoing commits again before pushing. Review the confirmation if agents are working or waiting. An abort always needs confirmation.

“Copy path” and “Copy name” use the root of the selected worktree, even when the session is in a subfolder. Git commands in the palette use the selected session’s local folder, including a nested worker’s folder. They skip remote workers.

## Stage, discard and commit in the Git panel

The Git panel shows the branch of the checkout at the top, and its [pull request](#see-the-pull-request) if there is one. Below them are the staged files first, then the other changes. Click a file to see its diff in the panel.

- The row of the branch shows `↓3` for commits to pull. “Push ↑1” pushes the commits that are not on the remote, also with no changed file. It is off while there are commits to pull, or if the upstream has a different branch name, such as `origin/main` for a new branch. A branch without an upstream has no Push: use “Commit and push…”, or push it once in a terminal. On another machine, the row only shows the counts.
- Point at a row to stage, unstage or discard the file, or to open its diff in a tab. Each group has a title, “Staged” or “Not staged”. Point at it to stage or unstage all its files.
- Right-click a file, or press `Shift F10`, for a menu that can also open the file itself and copy its path.
- If `git status` fails, the panel keeps the last list, says that it can be out of date, and commits nothing until “Try again” or a later refresh works.
- Discard asks first, because Git cannot bring the changes back. It moves a new file to the Trash. If a new file has a staged version and later edits, only the version in the folder goes to the Trash, and the staged version is lost. If the file changed after the question, Workbench discards nothing. Discard on a staged file also removes its later changes. It does not offer to discard a conflict or a submodule.
- The tab shows the diff with two sides if it is at least 900 pixels wide. `Option F5` goes to the next change and `Shift Option F5` to the one before.
- The buttons above the diff stage, unstage or discard only the change that you are at. If the change is not on the screen, the first press only shows it. If the file changed since the diff was read, Workbench changes nothing. This works for a file that Git already had. Discard of one change works only on this Mac, and not if Git stores the file in another form, such as with other line ends, or has a version that is not UTF-8 text.
- Enter in the message adds a line, and `Cmd Enter` commits. The first line is the subject. In an empty message, Up brings back earlier messages of the repository.
- “Commit all” stops if a folder is a Git repository or a worktree of its own. Stage the other files one by one.
- If a commit fails, the panel shows the last lines of the output. Point at them to see more. After a failed “Commit all”, the files are not staged, so repair them and commit again. If you were in another space, the output and your message show when you come back. A commit hook can run for ten minutes.
- “History” shows the last commits. Click one to see its diff. Undo takes back the last commit and keeps its changes staged. Amend puts the staged changes, and your new message if there is one, in the last commit. Both are off when a remote already has the commit.

If an agent works in the checkout, the panel says so. A commit, a discard, Undo and Amend then name the agents in their question. Stage and unstage do not ask.

### See the pull request

If the branch has an open pull request on GitHub, its number and title show below the branch. “Open PR” opens its page.

- A line gives the state of the CI. If checks failed, the panel shows the names of the first five. Click a name to open the page of that check.
- The panel tells you if the pull request does not have your last commit, or if it is on another commit than your checkout.
- If there is no open pull request, the panel shows nothing. The same goes for one from a fork, and for a branch whose upstream has another name, such as a new branch that follows `origin/main`.

This needs the GitHub CLI (`gh`), signed in on this Mac, also for a checkout on another machine. If `gh` cannot read GitHub, one line gives the reason. The panel reads GitHub at most once a minute while you can see it, and again a few seconds after a push from the panel. New checks can take a minute to show.

### A folder with several repositories

If the folder of the terminal is no repository but has some below it, the Git panel lists them with their number of changed files. So you can follow one task that changes several repositories. Click one, or press Enter on it, to stage, commit and push there as usual. The row with its name, or Escape in the list, goes back. Each repository gets its own commit.

The list has the first 100 repositories, at most three folders deep. It leaves out hidden folders, `node_modules`, other disks and repositories inside another one. It refreshes when you return to the window and every 10 seconds. Workbench never searches your home folder or a folder above it.

An agent that works in the parent folder can change each repository below it. So the panel asks before a commit, and “Commit and push…” waits until the agent is done.

### Keyboard

Use the arrow keys in the list. Space stages or unstages a file and goes to the next one of its group, `Shift Space` does it for its whole group, Enter opens its diff in a tab and Delete discards it. In the tab, Space and Delete act on one change.

## Review, push and open a pull request

Click “Commit and push…” at the top of the Git panel, or choose “Git: Commit changes…” in the palette. Review the files and destination, choose an action and enter a message. The first line is the subject, and the title of a pull request. The rest is the body of both. Enter adds a line, and `Cmd Enter` confirms the action. A working or blocked agent in that checkout stops the commit.

- “Commit staged” saves only staged changes locally.
- “Commit all and push” includes new files Git does not ignore. It pushes earlier outgoing commits too. On `main` it pushes directly to `main`. If the push fails, the commit stays local.
- “Move to a new worktree and open a PR” backs up changes in a stash and moves them to a new branch. It pushes the new branch and opens a pull request against the original branch. Publish the original branch on GitHub first. This action needs Worktrunk and a signed-in GitHub CLI (`gh`).

In a small window, scroll the file list and the form separately. A commit review expires after ten minutes. Actions in commit and worktree notifications are available once for one minute. Choose “Git: Show git output” for errors and recovery steps. For two minutes after a failure this opens the last failed checkout’s log, even if you select another session. The log is at `<root>/herdr-app/git.log`.

## Manage worktrees

Open `…` on a repository in Spaces. See [Project folders](projects.md) for the optional repository tree and Worktrunk setup.

- Choose “New session in a checkout…” to search local and remote branches. Fetch first to refresh the list. A dot marks an open checkout. Press `Cmd K` or right-click a branch for actions. In a short window, scroll to the end of the list or press Up on the first row to reach the last action.
- Choose “New worktree…”, enter a branch name such as `fix/login-timeout` and select a profile. Each name that Git takes works, up to 200 characters. Workbench refuses `@`, names that start with `refs/` and names with braces, because other commands read them in another way. The dialog also says if the branch or its folder already exists. Your profile can have [its own rule](#a-rule-for-branch-names). Review any Worktrunk hook prompts in the terminal.
- “Clean up merged…” skips worktrees with changes or open sessions and branches merged less than a day ago. Press Space to uncheck a row and `Cmd Enter` to remove the checked items. Skipped worktrees can appear later and stay unchecked.

### A rule for branch names

To keep the names of new branches in one form, put a `branches.json` in your [profile](../README.md#rules-skills-and-roles) and run `"$workbench" --setup`:

```json
{
  "pattern": "(feat|fix|docs|chore)/[a-z0-9]+(-[a-z0-9]+){1,4}",
  "help": "Use feat, fix, docs or chore, one slash and two to five lowercase words, as in fix/login-timeout"
}
```

“New worktree…” and “Move to a new worktree and open a PR” then accept only names that match the whole `pattern`, a JavaScript regular expression, and show `help` for all others. If Workbench cannot read the rule or the pattern, both say so and create no branch. The rule does not apply to branches that exist, or to a branch that you or an agent makes in a terminal.

Worktrunk hints can be up to five seconds old. GitHub hints can be up to one minute old. Workbench uses `gh` to check pull requests on GitHub before deleting a remote branch.

To remove one linked worktree, choose “Remove worktree…” on its checkout row. Removal closes idle sessions. Workbench checks the branch, commit, file status and submodule commits again after it checks for active agents. If any of these change, review the checkout again.

Review warnings about discarded files, unmerged commits and unpushed submodule commits. Git can keep a submodule’s history after you remove its files. Removing the worktree can delete that history. Push any submodule commits you need first. The Worktrunk backup under `refs/wt-backup/<branch>` covers discarded changes in the parent checkout.

If a worktree folder is missing, Workbench checks its Git records before it reopens or removes the branch. If Git still has submodule repositories there, recover them first. Workbench also stops if it cannot read the records.

## Git settings

Auto-fetch starts off and runs only while the window is visible. Workbench saves the setting and interval in its private app home by the absolute path of the common Git directory. All worktrees of that repository share the settings. Turn auto-fetch off before reusing that path for another repository.

Selecting a pull strategy or changing prune on fetch updates the selected repository’s local Git configuration. These settings affect other Git clients and persist after you remove Workbench.
