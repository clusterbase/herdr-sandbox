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

Choose **Clusterbase → Open Sandbox** in Herdr or run `herdr plugin action invoke open --plugin clusterbase.sandbox`. The pane fills the current tab. Closing it returns you to the original pane.

With a CCP build that includes the launcher, these work inside Herdr or in a standalone terminal with the plugin enabled.

```sh
ccp sbx open
ccp sbx open codex
ccp sbx open claude
ccp sbx open shell
```

`sbx` is short for `sandbox`. Naming a harness skips the picker. When there’s a matching Sandbox for this worktree, choose **Resume** or **Start new Sandbox**. **Resume session** in the picker opens the full saved list.

Use **↑↓** to choose a harness, **←→** to select a model or effort cell and **Enter** to edit or select. On narrow terminals, use **Configure** on the launch screen. Settings are saved by worktree and CCP organization. **Esc** backs out.

Review the workspace and sign-in method before starting. Production runtime is billed per second. Default Sandboxes auto-pause after 15 idle minutes and have no expiry. Paused storage is billed separately.

**Sandbox agents skip command approvals by default.** The launcher passes `--dangerously-bypass-approvals-and-sandbox` to Codex and `--dangerously-skip-permissions` to Claude Code. This applies to new processes, including restarts. Attaching keeps the running process’s settings. Only launch trusted worktrees. Agents can execute commands and access guest credentials and network resources without asking. Sign-in, onboarding and workspace trust prompts are separate.

Claude Code and its follow-up shell run as `cluster-codex` on the default image. A custom image starting as root must provide that user and group and `/usr/bin/setpriv`.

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

On the launch screen, select **Copy current worktree** (the default) or **Start from scratch** for an empty `/workspace`. The filled circle marks your choice. **Review upload** shows the tracked files before you start. Login is a separate choice. Outside Git, the Sandbox starts empty. The snapshot captures the saved contents of tracked files, including staged and unstaged edits, when you review or start. The guest starts in `/workspace/project` with a new Git history. Local remotes, untracked files, ignored paths, symlinks, submodules and common credential paths are excluded. Review the list for secrets in other tracked files. Git is required locally and in the guest. Limits are 256 MiB of tracked content and a 64 MiB compressed bundle.

Exiting Codex or Claude Code drops you into an interactive shell in the same Sandbox and directory. Run `codex` or `claude` to start another agent. A borrowed Codex login ends with the original agent, so a new Codex process may need to sign in.

Type `exit` or press **Ctrl+D** at the empty shell prompt to open the Sandbox menu. **Ctrl+]** opens the same menu by detaching from the agent or shell without stopping it.

- **Leave running** is selected after detaching. Esc also leaves the Sandbox running.
- **Pause Sandbox** is selected after shell exit. Press Enter to pause and retain the workspace.
- **Pull changes** appears for copied worktrees, including in Resume session. Review the file summary and confirm to apply a Git patch to the original worktree. This includes new non-ignored files, edits and deletions since the snapshot or last successful pull. The local index stays untouched. Check `git status` and `git diff` before committing. Pulling can wake a paused guest. A changed branch or HEAD, conflicts, protected paths or patches over 1 MiB block the pull. The Sandbox stays available.
- **Delete Sandbox** requires separate confirmation. Pull any work you want to keep first.

Closing the pane directly skips the menu. Use **Resume session** to manage the Sandbox later.

## Agent sign-in

For a new default coding Sandbox in a Git worktree, **Start with local login** appears when a usable file-based Codex ChatGPT login or a Claude Code `CLAUDE_CODE_OAUTH_TOKEN` is available. Choose **Start with guest sign-in** to keep credentials local. Change the remembered choice under **Configure → Login**. Existing Sandboxes and named templates never receive a new local credential.

Without a shared credential, Codex uses an existing guest login or starts device sign-in. Claude Code handles its own sign-in. The plugin does not read Claude’s keychain.

Only share with a Sandbox you trust. The plugin sends the Claude OAuth token or the Codex access and identity tokens and account ID over the terminal connection with echo disabled. Guest programs with access to the same account can use these credentials. The temporary Codex home lives in guest shared memory outside the project. Detaching keeps it alive. It is removed on normal exit, but abrupt termination or VM snapshots can retain data. The local refresh token and API keys stay on the host. A borrowed session cannot renew itself. Use device sign-in for longer sessions.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. **Resume session** lists only launches recorded since version 0.4 in this Herdr profile and CCP organization, by agent, workspace and start time. It saves the creation key in plugin state before launch for recovery. Older and unrelated Sandboxes remain accessible through CCP.

Choose **Resume** to attach or start the same program again if no terminal remains. **Stop terminal** ends a process and keeps the Sandbox. Both actions can wake a guest and resume runtime billing. Deletion requires separate confirmation. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

See the [development guide](docs/development.md) for the source layout, tests and local setup.
