# Git and worktrees

In Spaces, `↑1 ↓3` means one commit to push and three to pull, based on local Git references. A pencil means tracked files have changed. Choose Fetch to update the references. Spaces scans two checkouts at a time in the background and gives Git actions priority. If a scan of tracked files takes at least one second, automatic checks of the pencil pause for two minutes. Branch counts continue to update. Git actions check the checkout again.

Open `…` on a checkout to pull, push, sync, stash, pop a stash or abort a stopped merge or rebase. Sync pulls first and checks the branch, upstream and outgoing commits again before pushing. Review the confirmation if agents are working or waiting. An abort always needs confirmation.

“Copy path” and “Copy name” use the root of the selected worktree, even when the session is in a subfolder. Git commands in the palette use the selected session’s local folder, including a nested worker’s folder. They skip remote workers.

## Commit changes

Click the branch beside Changes or choose “Git: Commit changes…” in the palette. Review the files and destination, choose an action and enter a one-line message. A working or blocked agent in that checkout stops the commit.

- “Commit staged” saves only staged changes locally.
- “Commit all and push” includes new files Git does not ignore. It pushes earlier outgoing commits too. On `main` it pushes directly to `main`. If the push fails, the commit stays local.
- “Move to a new worktree and open a PR” backs up changes in a stash and moves them to a new branch. It pushes the new branch and opens a pull request against the original branch. Publish the original branch on GitHub first. This action needs Worktrunk and a signed-in GitHub CLI (`gh`).

In a small window, scroll the file list and the form separately. A commit review expires after ten minutes. Actions in commit and worktree notifications are available once for one minute. Choose “Git: Show git output” for errors and recovery steps. For two minutes after a failure this opens the last failed checkout’s log, even if you select another session. The log is at `<root>/herdr-app/git.log`.

## Manage worktrees

Open `…` on a repository in Spaces. See [Project folders](local-src.md) for the optional repository tree and Worktrunk setup.

- Choose “New session in a checkout…” to search local and remote branches. Fetch first to refresh the list. A dot marks an open checkout. Press `Cmd K` or right-click a branch for actions. In a short window, scroll to the end of the list or press Up on the first row to reach the last action.
- Choose “New worktree…”, enter a branch name such as `fix/login-timeout` and select a profile. Use one slash and two to five lowercase words separated by hyphens after it, up to 40 characters. Review any Worktrunk hook prompts in the terminal.
- “Clean up merged…” skips worktrees with changes or open sessions and branches merged less than a day ago. Press Space to uncheck a row and `Cmd Enter` to remove the checked items. Skipped worktrees can appear later and stay unchecked.

Worktrunk hints can be up to five seconds old. GitHub hints can be up to one minute old. Workbench uses `gh` to check pull requests on GitHub before deleting a remote branch.

To remove one linked worktree, choose “Remove worktree…” on its checkout row. Removal closes idle sessions. Workbench checks the branch, commit, file status and submodule commits again after it checks for active agents. If any of these change, review the checkout again.

Review warnings about discarded files, unmerged commits and unpushed submodule commits. Git can keep a submodule’s history after you remove its files. Removing the worktree can delete that history. Push any submodule commits you need first. The Worktrunk backup under `refs/wt-backup/<branch>` covers discarded changes in the parent checkout.

If a worktree folder is missing, Workbench checks its Git records before it reopens or removes the branch. If Git still has submodule repositories there, recover them first. Workbench also stops if it cannot read the records.

## Git settings

Auto-fetch starts off and runs only while the window is visible. Workbench saves the setting and interval in its private app home by the absolute path of the common Git directory. All worktrees of that repository share the settings. Turn auto-fetch off before reusing that path for another repository.

Selecting a pull strategy or changing prune on fetch updates the selected repository’s local Git configuration. These settings affect other Git clients and persist after you remove Workbench.
