# Clusterbase Sandbox for Herdr

Run a shell, Codex or Claude Code in a remote Clusterbase Sandbox. Detach from a pane and reconnect to the same process from Herdr.

## Install

Use Herdr 0.9.5 or later, Node.js 22 or later and npm on Linux or macOS. Install the Clusterbase CLI (`ccp`) on your PATH.

```sh
ccp auth login
herdr plugin install clusterbase/herdr-sandbox
```

Already signed in? Skip the login step. To upgrade an existing installation, run `herdr plugin update clusterbase.sandbox`.

The plugin asks CCP for your current organization and requests credentials on demand. If setup is incomplete, the pane offers to run `ccp auth login` or `ccp org use`. Choosing an organization saves your CCP default. No token export or Herdr restart is needed. The SDK connects to production.

## Open a terminal

Choose **Clusterbase → Open Sandbox** in Herdr or run `herdr plugin action invoke open --plugin clusterbase.sandbox`. Pick **Codex**, **Claude Code**, **Shell** or **Resume session**. The selected harness appears in the pane title. The pane fills the current tab and closes back to your original pane. Direct actions such as `herdr plugin action invoke codex` skip the picker.

Choose **Model** to enter a model name supported by your account or **Effort** to set low, medium or high. Both start at the CLI default. Restarting an agent through Resume session reuses those choices.

Use the arrow keys and **Enter** to start a new Sandbox. **Esc** cancels. Launch never lists your organization's Sandboxes. Runtime is billed per second and paused storage is billed separately. Default Sandboxes have no expiry. Use **Resume session → Delete Sandbox and its files** to end the Sandbox. Closing a pane leaves it intact.

Codex and Claude Code use the shared `coding-agents` image. Shell uses `development`. The optional `CLUSTERBASE_SANDBOX_TEMPLATE` override selects a named template with a 24-hour deadline and requires the CLI to be installed there.

To bind the picker, add an unused shortcut in your Herdr configuration.

```toml
[[keys.command]]
key = "prefix+shift+s"
type = "plugin_action"
command = "clusterbase.sandbox.open"
description = "Open a Clusterbase Sandbox"
```

## Copy a worktree and pull changes

A new Sandbox starts empty in `/workspace`. From a Git worktree choose **Copy tracked files**, review the file list and choose **Include snapshot on launch** before starting. The snapshot captures the saved contents of tracked files, including staged and unstaged edits, at selection time. The guest starts in `/workspace/project` with a new Git history. Local remotes, untracked files, ignored paths, symlinks, submodules and common credential paths are excluded. Review the list for secrets in other tracked files. Git is required locally and in the guest. Limits are 256 MiB of tracked content and a 64 MiB compressed bundle.

When the program exits or you press **Ctrl+]**, choose an action.

- **Leave running** keeps the Sandbox and is the default on Enter or Esc. Detaching keeps the program running too.
- **Pull changes** appears for copied worktrees, including in Resume session. Review the file summary and confirm to apply a Git patch to the original worktree. This includes new non-ignored files, edits and deletions since the snapshot or last successful pull. The local index stays untouched. Check `git status` and `git diff` before committing. Pulling can wake a paused guest. A changed branch or HEAD, conflicts, protected paths or patches over 1 MiB block the pull. The Sandbox stays available.
- **Delete Sandbox and its files** requires separate confirmation. Pull any work you want to keep first.

Closing the pane directly skips the menu. Use **Resume session** to manage the Sandbox later.

## Agent sign-in

Claude Code uses its own sign-in inside the Sandbox. Codex uses an existing guest login or starts device sign-in.

For Codex on a **new default `coding-agents` Sandbox**, choose **Start with local Codex login** to use the local file-based ChatGPT login. The default uses device sign-in and keeps your local credentials on this machine. A missing, expired or keychain-only login leads to device sign-in. Existing Sandboxes and named templates never receive local credentials.

Only share with a Sandbox you trust. The plugin sends the access and identity tokens and account ID over the terminal connection with echo disabled. Guest programs with access to the same account can use these credentials. The temporary Codex home lives in guest shared memory outside the project. Detaching keeps it alive. It is removed on normal exit, but abrupt termination or VM snapshots can retain data. The local refresh token and API keys stay on the host. A borrowed session cannot renew itself. Use device sign-in for longer sessions.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. **Resume session** lists only launches recorded since version 0.4 in this Herdr profile and CCP organization, by agent, workspace and start time. It saves the creation key in plugin state before launch for recovery. Older and unrelated Sandboxes remain accessible through CCP.

Choose **Resume** to attach or start the same program again if no terminal remains. **Stop terminal** ends a process and keeps the Sandbox. Both actions can wake a guest and resume runtime billing. Deletion requires separate confirmation. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

Run `npm ci --ignore-scripts` and `npm test`. The tests run locally without cloud credentials. To try a checkout in a separate Herdr profile, run `herdr plugin link "$PWD" --enabled`.
