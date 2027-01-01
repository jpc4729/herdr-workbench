# Project folders

Keep your current projects in place. Click `+` in the sidebar header, enter a folder such as `~/work/api`, press Enter and pick an account. The folder needs no Git repository.

## Optional repository tree

For automatic discovery by owner, repository and branch, put new checkouts in the projects folder, `~/.local/share/herdr-workbench/projects`. You can [choose another one](../install.md#choose-your-own-folders). Keep the primary clone on its default branch. Use a separate worktree for each other branch so a running session always has the same working folder.

```text
projects/
  <owner>/                   GitHub user or org, as in the remote URL
    <repo>/                  repo name, as in the remote URL
      main/                  primary clone, always on the default branch
      feat-oauth-refresh/    worktree of the branch feat/oauth-refresh
```

Workbench treats directories three levels below `projects` as checkouts. Replace each `/` in a branch name with `-` for its folder. Choose distinct folder names. For example, `feat/a-b` and `feat-a/b` both map to `feat-a-b`. Workbench shows a warning when the branch and folder names do not match.

## Create a worktree

Choose “New worktree…” in the repository menu. This needs [Worktrunk 0.81 or later](https://worktrunk.dev/switch/#custom-path). Workbench supplies the destination with `wt switch --path`. Leave your global Worktrunk configuration unchanged. See [Git and worktrees](../git.md) for commit reviews, removal and cleanup.

For a repo with `main` as its default branch, this example creates the layout above. Replace `acme` and `api` with your owner and repository.

```sh
repo=~/.local/share/herdr-workbench/projects/acme/api
git clone https://github.com/acme/api.git "$repo/main"
cd "$repo/main"
wt switch -c feat/oauth-refresh --path "$repo/feat-oauth-refresh"
wt list
```

Each worktree has its own untracked files. The example sets only the folder path. Set up dependencies and local settings for each worktree. Check for secrets before copying an `.env` file. Give each development server its own port.

## Use the checkouts

- Start and Files list each repository that has a checkout. A linked or hidden folder is not in the list. A repository opens in its primary clone, or in its first checkout if it has no clone.
- Pin a repository in Start to keep it at the top and in the sidebar of Spaces.
- If you use a VS Code workspace, add each `<owner>/<repo>` folder once. Its worktrees appear together.
- To remove a finished worktree and keep the branch, first check for unsaved work and stop its sessions. Run `wt remove --no-delete-branch` from that worktree. Let Worktrunk remove its folder.
