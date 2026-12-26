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

Search for **Clusterbase** and choose **Shell**, **Codex**, **Claude Code** or **Resume session** in the Herdr action picker. From a workspace you can also run `herdr plugin action invoke codex --plugin clusterbase.sandbox`.

Choose a Sandbox by number. Starting or listing terminals can resume a paused guest and billing. Typing `new` explicitly creates a billable one-hour Sandbox using `coding-agents` for Codex and Claude Code or `development` for Shell. Set `CLUSTERBASE_SANDBOX_TEMPLATE` to use a named template instead. The plugin displays the creation key for recovery with `client.getByKey(key)` if the response is lost.

Programs run in `/workspace`. Bring your project into the Sandbox separately. The shared image includes both CLIs. Existing Sandboxes and named templates must already have the selected CLI installed.

## Agent sign-in

Claude Code uses its own sign-in inside the Sandbox. Codex uses an existing guest login or starts device sign-in.

For Codex on a **new default `coding-agents` Sandbox**, type `yes` at the sharing prompt to use the local file-based ChatGPT login. Press Enter to keep it local. A missing, expired or keychain-only login leads to device sign-in. Existing Sandboxes and named templates never receive local credentials.

Only share with a Sandbox you trust. The plugin sends the access and identity tokens and account ID over the terminal connection with echo disabled. Guest programs with access to the same account can use these credentials. The temporary Codex home lives in guest shared memory outside the project. Detaching keeps it alive. It is removed on normal exit, but abrupt termination or VM snapshots can retain data. The local refresh token and API keys stay on the host. A borrowed session cannot renew itself. Use device sign-in for longer sessions.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. Use **Resume session** to select the Sandbox and terminal, then press Enter to attach or type `kill` to terminate that terminal. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

Run `npm ci --ignore-scripts` and `npm test`. The tests run locally without cloud credentials. To try a checkout in a separate Herdr profile, run `herdr plugin link "$PWD" --enabled`.
