# Developing the Herdr plugin

Run these commands from the repository root with Node.js 22 or newer, Python 3.11+ and Git installed.

```sh
npm ci --ignore-scripts
npm test
```

The tests in `test/` run without cloud credentials. Worktree tests create disposable Git repositories.

Run `npm run preview` or `npm run preview -- codex` to try the launcher with sample Build environments. The preview reads local worktree and login availability, then prints the selected plan. It never uploads files, runs startup scripts or creates a Sandbox.

Run `npm run preview -- codex --github-setup` in a GitHub worktree to simulate a missing connection. Select **Clone from GitHub**, **Connect GitHub ↗**, then **Check access again**. The preview never opens a browser.

Run `npm run preview -- link` to test the Console link and clipboard forwarding for your current CCP organization. This requires a configured CCP login and organization.

## Entry points

[The plugin manifest](../herdr-plugin.toml) runs [action.mjs](../src/action.mjs) for every action. The action opens the zoomed terminal through [pane.mjs](../src/pane.mjs).

- [launcher.mjs](../src/launcher.mjs) collects launch choices. [screen.mjs](../src/screen.mjs) renders the picker and file review. [session.mjs](../src/session.mjs) handles creation, resume and exit actions.
- [workspace-trust.mjs](../src/adapters/workspace-trust.mjs) prepares trust for the selected guest directory under the harness account. Verify the Claude project setting against the bundled CLI when refreshing the image.
- [agents.mjs](../src/agents.mjs) checks CLI availability, launches Cluster Build, OpenCode, Grok Build, Pi and Amp through [the guest shell](../src/adapters/agent-shell.mjs), or dispatches to the [Codex](../src/adapters/codex.mjs) or [Claude Code](../src/adapters/claude-code.mjs) adapter.
- [environments.mjs](../src/environments.mjs) lists and confirms recipes using the read-only client definition in [recipes.json](../src/recipes.json). The direct Sandbox SDK pins custom builds by ID. System images resolve at creation time. The Managed Agents session confirmation is specific to Build sessions.
- [desktop.mjs](../src/desktop.mjs) manages CCP viewer lifetime and installs missing CLIs. Match the versions and digests in Infra's `scripts/templates/coding-agents.json` when updating these downloads.
- [ccp.mjs](../src/ccp.mjs) resolves the organization and credentials. [history.mjs](../src/history.mjs) stores local launch records.
- [bridge.mjs](../src/bridge.mjs) forwards terminal input, output and resizes. [worktree.mjs](../src/worktree.mjs) transfers Git snapshots and applies reviewed changes.

## Try a local checkout

In a separate Herdr profile, link the checkout and open the picker.

```sh
herdr plugin link "$PWD" --enabled
herdr plugin action invoke open --plugin clusterbase.sandbox
```

Check the pane title after selecting a harness. Press **Esc** before starting to close the picker without creating a Sandbox. Starting a Sandbox uses production and incurs charges.

Use `node scripts/recipes.mjs /path/to/cluster-proto` to verify the generated descriptor against the pinned schema. To refresh, update the source hash, run the same command with `--write`, review the generated changes and update the output hash. The regular test command checks that digest without needing private source access.
