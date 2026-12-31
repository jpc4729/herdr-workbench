# Use the picker

The picker starts and resumes sessions in a terminal. Set `workbench` to your installed launcher path as in the [install page](../install.md#install-on-macos). In a project folder, run these commands to connect another account and choose a session.

```sh
"$workbench" --connect codex
"$workbench" --list accounts
"$workbench" --list profiles
"$workbench" --here
```

Use `"$workbench" --connect codex team` to create `codex-team` or `"$workbench" --relogin codex-team` to sign in again. Use `"$workbench" --list accounts --refresh` to update usage for accounts that are due.

With the optional repository tree, run `"$workbench"` to search by repository, branch, tool or title. A single match for `"$workbench" <query>` opens directly. Use `--account ID` to preselect a connected account. For example, after connecting `codex-team`, run one of these commands.

```sh
"$workbench" --account codex-team
"$workbench" api --account codex-team
"$workbench" --here --account codex-team
```

To put one account first in a project, run `"$workbench" --project-account codex-team` in its folder. See [the account of a project](../accounts.md#choose-the-account-of-a-project).

The picker shows tool logos in Herdr Desktop on macOS. In another terminal it shows symbols, or the logos of the font [HerdrTools](../../workbench-cli/assets/HerdrTools.ttf) if you install it. Use `WORKBENCH_LOGOS=text` for text symbols. Set `WORKBENCH_LAYOUT` to `tree` (default) or `flat` and `WORKBENCH_BRANCH_INFO` to a space-separated selection of `base`, `merged` and `pr`.

- Right expands a row. Left closes it. Ctrl-S changes its pin. Ctrl-/ toggles the preview. Clear the search and press Ctrl-O to select the next waiting agent.
- On a repository or checkout, press Enter to start the selected account or Ctrl-G for the Codex account of the project, else `codex-default`. In `--here`, select an account and press Enter.
- On other rows, Enter starts the selected profile, resumes a saved session or focuses a live Herdr pane. Ctrl-T opens a shell in the folder. Run `exit` to return. With the [Zsh integration](../sessions.md#use-the-zsh-integration), Ctrl-T changes your current folder. Esc cancels.
- Tab and Shift-Tab cycle profiles. For a saved Claude session, they select only Claude profiles. Switching profiles copies the transcript, subagents and tool results to the other home. The original stays. A newer copy wins and conflicting histories stop the resume. If another transfer to the same account is in progress, Workbench waits up to two seconds for it to finish.

To resume a session, use its folder and copy the target from column 2 and the account ID from column 4 of the same row. Different accounts can have a session with the same target. Saved history is available for Claude, Codex and Antigravity.

```sh
"$workbench" --list repos
"$workbench" --list sessions
"$workbench" --here --session '<target>' --account '<account-id>'
```

Codex starts and resumes with `--ask-for-approval=on-request`, unless you set [start options](../accounts.md#set-start-options), and adds `--no-daemon` inside Herdr. Focusing a live pane keeps its current settings.
