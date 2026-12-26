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

Search for **Clusterbase** and choose **Shell**, **Codex**, **Claude Code** or **Resume session** in the Herdr action picker. Each action fills the current tab with a zoomed pane. Closing it returns you to the original pane. When the action name is unique, you can also run `herdr plugin action invoke codex` from your workspace.

Use the arrow keys and **Enter** to start a new Sandbox. **Esc** cancels. Launch never lists your organization's Sandboxes. Runtime is billed per second and paused storage is billed separately. Default Sandboxes have no expiry. Use **Resume session → Delete Sandbox and its files** to end the Sandbox. Closing a pane leaves it intact.

Codex and Claude Code use the shared `coding-agents` image. Shell uses `development`. The optional `CLUSTERBASE_SANDBOX_TEMPLATE` override selects a named template with a 24-hour deadline and requires the CLI to be installed there.

Programs run in `/workspace`. The workspace name is a label. Bring your project into the Sandbox separately.

To bind Codex directly, add an unused shortcut in your Herdr configuration.

```toml
[[keys.command]]
key = "prefix+shift+s"
type = "plugin_action"
command = "clusterbase.sandbox.codex"
description = "Open Codex in a Clusterbase Sandbox"
```

## Agent sign-in

Claude Code uses its own sign-in inside the Sandbox. Codex uses an existing guest login or starts device sign-in.

For Codex on a **new default `coding-agents` Sandbox**, choose **Start with local Codex login** to use the local file-based ChatGPT login. The default uses device sign-in and keeps your local credentials on this machine. A missing, expired or keychain-only login leads to device sign-in. Existing Sandboxes and named templates never receive local credentials.

Only share with a Sandbox you trust. The plugin sends the access and identity tokens and account ID over the terminal connection with echo disabled. Guest programs with access to the same account can use these credentials. The temporary Codex home lives in guest shared memory outside the project. Detaching keeps it alive. It is removed on normal exit, but abrupt termination or VM snapshots can retain data. The local refresh token and API keys stay on the host. A borrowed session cannot renew itself. Use device sign-in for longer sessions.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. **Resume session** lists only launches recorded since version 0.4 in this Herdr profile and CCP organization, by agent, workspace and start time. It saves the creation key in plugin state before launch for recovery. Older and unrelated Sandboxes remain accessible through CCP.

Choose **Resume** to attach or start the same program again if no terminal remains. **Stop terminal** ends a process and keeps the Sandbox. Both actions can wake a guest and resume runtime billing. Deletion requires separate confirmation. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

Run `npm ci --ignore-scripts` and `npm test`. The tests run locally without cloud credentials. To try a checkout in a separate Herdr profile, run `herdr plugin link "$PWD" --enabled`.
