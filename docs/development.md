# Developing the Herdr plugin

Run these commands from the repository root with Node.js 22 or newer, Python 3.11+ and Git installed.

```sh
npm ci --ignore-scripts
npm test
```

The tests in `test/` run without cloud credentials. Worktree tests create disposable Git repositories.

## Entry points

[The plugin manifest](../herdr-plugin.toml) runs [action.mjs](../src/action.mjs) for every action. The action opens the zoomed terminal through [pane.mjs](../src/pane.mjs).

- [launcher.mjs](../src/launcher.mjs) collects launch choices. [screen.mjs](../src/screen.mjs) renders the picker and file review. [session.mjs](../src/session.mjs) handles creation, resume and exit actions.
- [workspace-trust.mjs](../src/adapters/workspace-trust.mjs) prepares trust for the selected guest directory under the harness account. Verify the Claude project setting against the bundled CLI when refreshing the image.
- [agents.mjs](../src/agents.mjs) checks CLI availability and dispatches to the [Codex](../src/adapters/codex.mjs) or [Claude Code](../src/adapters/claude-code.mjs) adapter.
- [ccp.mjs](../src/ccp.mjs) resolves the organization and credentials. [history.mjs](../src/history.mjs) stores local launch records.
- [bridge.mjs](../src/bridge.mjs) forwards terminal input, output and resizes. [worktree.mjs](../src/worktree.mjs) transfers Git snapshots and applies reviewed changes.

## Try a local checkout

In a separate Herdr profile, link the checkout and open the picker.

```sh
herdr plugin link "$PWD" --enabled
herdr plugin action invoke open --plugin clusterbase.sandbox
```

Check the pane title after selecting a harness. Press **Esc** before starting to close the picker without creating a Sandbox. Starting a Sandbox uses production and incurs charges.
