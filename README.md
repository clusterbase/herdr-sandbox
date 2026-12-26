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

Choose a Sandbox by number. Starting or listing terminals can resume a paused guest and billing. Typing `new` explicitly creates a billable one-hour Sandbox from the development image. Set `CLUSTERBASE_SANDBOX_TEMPLATE` to use a named template instead. The plugin displays the creation key for recovery with `client.getByKey(key)` if the response is lost.

Programs run in `/workspace`. The selected guest must contain the project and the chosen agent CLI. Authenticate the agent inside the Sandbox. The plugin does not upload a local checkout, copy host credentials or synchronize changes.

**Ctrl+]** detaches and leaves the program running. **Ctrl+C** goes to the guest. Use **Resume session** to select the Sandbox and terminal, then press Enter to attach or type `kill` to terminate that terminal. One controller can attach at a time. Reattachment requests a redraw. There is no scrollback replay. Attachments last up to one hour. Closing a pane never deletes the Sandbox.

## Development

Run `npm ci --ignore-scripts` and `npm test`. The tests run locally without cloud credentials. To try a checkout in a separate Herdr profile, run `herdr plugin link "$PWD" --enabled`.
