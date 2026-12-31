# Clusterbase Sandbox for Herdr

Run a shell, Cluster Build, Codex, Claude Code, OpenCode, Grok Build, Pi or Amp in a remote Clusterbase Sandbox. Detach from a pane and reconnect to the same process from Herdr.

## Install

The launcher ships with the Clusterbase CLI (`ccp`). Run `ccp sbx open` directly in a terminal on Linux or macOS. CCP uses Node.js 22 or later if available and otherwise caches a verified runtime on first use.

For focused panes and hotkeys, install Herdr 0.9.5 or later. Update CCP before updating this plugin and make sure `ccp` is on the Herdr server’s PATH.

```sh
ccp update
ccp auth login
herdr plugin install clusterbase/herdr-sandbox
```

Already signed in? Skip the login step. To upgrade an existing installation, run `herdr plugin update clusterbase.sandbox`.

Herdr checks whether CCP supports the built-in launcher before replacing your plugin. If your CCP release is older, keep your existing plugin or install the previous version with `herdr plugin install --ref v0.11.0 clusterbase/herdr-sandbox` (requires Node.js 22+ and npm). After upgrading CCP, run `herdr plugin install clusterbase/herdr-sandbox` again without `--ref` to leave the pinned version.

## Open a Sandbox

Run one of these commands from your project directory, inside Herdr or in a standalone terminal. Inside Herdr, the enabled plugin opens a zoomed pane. Otherwise CCP runs the launcher in the current terminal.

| To open | Run |
| --- | --- |
| The sandbox picker | `ccp sbx open` |
| Codex | `ccp sbx open codex` |
| Claude Code | `ccp sbx open claude` |
| OpenCode | `ccp sbx open opencode` |
| Grok Build | `ccp sbx open grok` |
| Pi | `ccp sbx open pi` |
| Amp | `ccp sbx open amp` |
| Cluster Build | `ccp sbx open cluster` |
| Saved sessions | `ccp sbx open sessions` |
| A shell | `ccp sbx open shell` |

`sbx` is short for `sandbox`. Naming a harness skips the picker. You can still review files and sign-in options before starting.

The following agents use their own sign-in inside the Sandbox. The launcher leaves their local credentials on your machine.

- **OpenCode** uses `/connect` to add a provider and `/models` to choose a model.
- **Grok Build** shows a sign-in prompt on first launch. For device sign-in from the Sandbox shell, run `grok login --device-auth`.
- **Pi** uses `/login` to connect a provider and `/model` to choose a model.
- **Amp** prompts you to sign in on first launch. You can also run `amp login` in the Sandbox shell.

For **Cluster Build**, run `ccp sbx open cluster`. You can also run `herdr plugin action invoke cluster --plugin clusterbase.sandbox` inside Herdr. Follow the device sign-in prompt on first launch. Build keeps its login inside the sandbox and handles model selection in its own UI. The launcher leaves your local Build credentials on your machine.

In Herdr, you can also choose **Clusterbase: Open Sandbox** or run `herdr plugin action invoke open --plugin clusterbase.sandbox`. The pane fills the current tab. Closing it returns you to the original pane.

## Set up a keyboard shortcut

**Installing the plugin does not bind a shortcut.** On macOS or Linux, add this block once to `~/.config/herdr/config.toml`. Create the file if needed.

```toml
[[keys.command]]
key = "prefix+shift+s"
type = "plugin_action"
command = "clusterbase.sandbox.open"
description = "Open a Clusterbase Sandbox"
```

With Herdr running, check and reload the configuration.

```sh
herdr config check && herdr server reload-config
```

Press **Ctrl+B**, release both keys, then press **Shift+S**. If you changed your Herdr prefix to **Ctrl+A**, press **Ctrl+A**, release, then **Shift+S**.

To skip the picker, replace `clusterbase.sandbox.open` in the block with `clusterbase.sandbox.cluster`, `clusterbase.sandbox.codex`, `clusterbase.sandbox.claude`, `clusterbase.sandbox.grok`, `clusterbase.sandbox.pi`, `clusterbase.sandbox.amp`, `clusterbase.sandbox.opencode` or `clusterbase.sandbox.shell`, then reload. Use `clusterbase.sandbox.sessions` for saved sessions.

If the shortcut does nothing, run `herdr plugin action invoke open --plugin clusterbase.sandbox` in Herdr. If the picker opens, check your prefix and look for a conflicting shortcut. Otherwise, run `herdr plugin list` and check that `clusterbase.sandbox` is enabled.

## Start or resume a session

When there’s a matching Sandbox for this worktree, choose **Resume** or **Start new Sandbox**. **Resume session** in the picker opens the full saved list.

Use **↑↓** to choose a harness and **Enter** to select it. For Codex and Claude Code, use **Configure** on the launch screen to set the model and reasoning effort. Settings are saved by worktree and CCP organization. **Esc** backs out.

The launcher uses your current organization and requests credentials on demand. If setup is incomplete, the pane offers to run `ccp auth login` or `ccp org use`. Choosing an organization saves your CCP default. No token export or Herdr restart is needed. The SDK connects to production.

Review the workspace and sign-in method before starting. Production runtime is billed per second. Default Sandboxes have no expiry and auto-pause after 15 idle minutes. An attached terminal counts as activity even when you aren't typing. Detach with **Ctrl+]** to let the idle timer start, or choose **Pause Sandbox** to pause immediately. Paused storage is billed separately.

**Sandbox agents skip command approvals by default.** The launcher passes `--dangerously-bypass-approvals-and-sandbox` to Codex, `--trust-workspace --dangerously-skip-approvals` to Cluster Build and `--dangerously-skip-permissions` to Claude Code. OpenCode runs with `--auto`, which approves actions unless explicitly denied. Grok Build runs with `--always-approve`. Pi runs with `--approve` to trust project files for this launch. Amp runs with `--dangerously-allow-all`. This applies to new processes, including restarts. Attaching keeps the running process’s settings. Only launch trusted worktrees. Agents can execute commands and access guest credentials and network resources without asking. The guest directory is `/workspace/project` for copied files or `/workspace` for a fresh start. Project settings and hooks may run automatically. Sign-in, onboarding and Claude’s bypass-mode warning can still appear.

Build trusts the workspace for the launched process. Codex and Claude Code store trust in the guest account’s configuration. Explicit existing trust decisions are preserved. Custom images need Python 3.11+ for automatic trust. The launcher does not change OpenCode workspace trust settings.

Claude Code and its follow-up shell run as `cluster-codex` on the default image. A custom image starting as root must provide that user and group and `/usr/bin/setpriv`.

All coding agents use the shared `coding-agents` image. Shell uses `development`. The optional `CLUSTERBASE_SANDBOX_TEMPLATE` override selects a named template with a 24-hour deadline and requires the CLI to be installed there.

## Choose an environment

Open **Environment** on the launch screen. The choice applies only to this new Sandbox.

- **Default** starts a terminal with the usual coding tools. Choose this for GitHub cloning.
- **Desktop + Blink** starts a graphical Sandbox. The terminal stays open. CCP opens a view-only desktop in your local browser. Detaching closes the viewer tunnel. Resuming opens another viewer. If the viewer expires after an hour, run `ccp sandbox desktop <sandbox-id>` again. This limit applies only to the viewer.
- Saved environments from the current CCP organization appear directly below the built-in choices. Choose **Manage environments ↗** to create or edit environments in the console, then **Refresh environments** after saving. Over SSH, choose **Copy link** and paste it in your local browser. If your terminal blocks clipboard writes, choose **Show full URL**. Select an owned environment and review its startup script before using it. Build any missing custom image in Build first. Published revisions must be opened in Build.

The launcher uses the selected Build image with **Copy current worktree** or **Start from scratch**. It skips saved repositories and uses guest sign-in. Startup runs once after workspace setup, before the agent starts, with a ten-minute timeout. For copied files, set the script directory to `/workspace/project` in Build. If startup fails, use **Resume session → Open recovery shell** to inspect the machine or delete it. Custom builds expire after 24 hours.

Desktop and saved images need access to `assets.cluster.app` for Build, the npm registry for Codex, Claude Code and OpenCode, `storage.googleapis.com` for Grok Build, GitHub release downloads for Pi or `static.ampcode.com` for Amp if the selected CLI is missing. CCP verifies the Linux x64 download checksum before installing the CLI in the guest. The template override skips the environment picker.

## Clone from GitHub

Choose **Clone from GitHub** to work with a real remote and history. This option appears for a Git worktree with a standard GitHub HTTPS or SSH `origin` on a default image. CCP clones the remote default branch into `/workspace/project`. Local edits stay on your computer. Choose **Copy current worktree** instead to work on those edits.

On default images, select **GitHub account** to use your linked GitHub account with a copied worktree or empty workspace. **Clone from GitHub** also enables this setting. Check the account shown before starting. If prompted, link GitHub in **Settings → Account** in the Clusterbase Console and select **Check access again**.

**Everyone who can run commands in this Sandbox can use your personal GitHub permissions.** Programs and organization members can use Git and `gh` across all repositories the linked token permits, including repositories other than the checkout. Turning off GitHub in the launcher also deselects cloning. Each new Sandbox starts with GitHub off.

Inside a writable checkout you can publish a branch and open a PR.

```sh
git switch -c fix/example
# Make and review your changes, then commit them.
git push -u origin HEAD
gh pr create --fill
```

Clusterbase delivers and refreshes credentials independently of Herdr, including while detached. The launcher does not copy local GitHub credentials or SSH keys. Unlinking GitHub, switching GitHub accounts, or leaving the organization withdraws the credential at the next successful refresh. A replacement account requires a new launch. Revoke access at GitHub to invalidate copies. Existing repository-scoped sessions do not gain personal access on resume. Use a new Sandbox to enable it.

## Copy a worktree and pull changes

On the launch screen, select **Copy current worktree** (the default) or **Start from scratch** for an empty `/workspace`. The filled circle marks your choice. **Review upload** shows the tracked files before you start. Login is a separate choice. Outside Git, the Sandbox starts empty. The snapshot captures the saved contents of tracked files, including staged and unstaged edits, when you review or start. The guest starts in `/workspace/project` with a new Git history. Local remotes, untracked files, ignored paths, symlinks, submodules and common credential paths are excluded. Review the list for secrets in other tracked files. Git is required locally and in the guest. Limits are 256 MiB of tracked content and a 64 MiB compressed bundle.

Exiting a coding agent drops you into an interactive shell in the same Sandbox and directory. Run `codex`, `claude`, `opencode`, `grok`, `pi`, `amp` or `cluster` to start another agent. A borrowed Codex login stays available to subsequent Codex processes in the same Sandbox, including after pause and resume.

Type `exit` or press **Ctrl+D** at the empty shell prompt to open the Sandbox menu. **Ctrl+]** opens the same menu by detaching from the agent or shell without stopping it.

- **Leave running** is selected after detaching. Esc also leaves the Sandbox running.
- **Pause Sandbox** is selected after shell exit. Press Enter to pause and retain the workspace.
- **Pull changes** appears for copied worktrees, including in Resume session. Review the file summary and confirm to apply a Git patch to the original worktree. This includes new non-ignored files, edits and deletions since the snapshot or last successful pull. The local index stays untouched. Check `git status` and `git diff` before committing. Pulling can wake a paused guest. A changed branch or HEAD, conflicts, protected paths or patches over 1 MiB block the pull. The Sandbox stays available.
- **Delete Sandbox** requires separate confirmation. Pull any work you want to keep first.

Closing the pane directly skips the menu. Use **Resume session** to manage the Sandbox later.

## Agent sign-in

For a new default coding Sandbox in a Git worktree, **Start with local login** appears when a usable file-based Codex ChatGPT login or a Claude Code `CLAUDE_CODE_OAUTH_TOKEN` is available. Choose **Start with guest sign-in** to keep credentials local. Change the remembered choice under **Configure → Login**. Named templates and sessions started with guest sign-in never receive a local credential.

Without a shared credential, Codex uses an existing guest login or starts device sign-in. Claude Code handles its own sign-in. The launcher does not read Claude’s keychain.

Only share with a Sandbox you trust. The launcher sends the Claude OAuth token or the Codex access and identity tokens and account ID over the terminal connection with echo disabled. Guest programs with access to the same account can use these credentials. Claude’s borrowed token is scoped to the agent process. Codex stores its login in the guest’s normal `~/.codex/auth.json` with owner-only permissions, outside the project. Pausing can preserve the credential in snapshots. The local refresh token and API keys stay on the host.

On **Resume**, CCP can replace an expired or nearly expired borrowed Codex login with a newer valid login for the same account from your local auth file. This requires sharing to still be enabled for the original checkout. It does not renew tokens with the provider or inject credentials into the attached terminal. Restart Codex if a running process has cached an old login. If no valid local login is available, use `codex login --device-auth` inside the Sandbox.

Changing the launch preference does not erase existing guest credentials. Use `codex logout` in the guest to remove the login or delete the Sandbox. CCP leaves a removed or replaced login alone. Older sessions that used a temporary login need a new Sandbox or a guest sign-in.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. **Resume session** lists launches for this CCP organization by agent, workspace and start time. CCP shares existing history with the plugin and saves the creation key before launch for recovery. Older and unrelated Sandboxes remain accessible through CCP.

If the terminal disconnects, CCP checks the Sandbox without waking it. **Sandbox paused** means the VM is paused and your files and processes are saved. **Close** leaves it paused. **Resume session** wakes it and reconnects to the same terminal. If the pause cannot be confirmed, CCP shows **Terminal disconnected** instead. Reconnecting can restart runtime billing.

Choose **Resume** to attach or start the same program again if no terminal remains. **Stop terminal** ends a process and keeps the Sandbox. Both actions can wake a guest and resume runtime billing. Deletion requires separate confirmation. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

See the [development guide](docs/development.md) for local setup and testing.
