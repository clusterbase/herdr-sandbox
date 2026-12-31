# Developing the Herdr plugin

[The manifest](../herdr-plugin.toml) maps every action to [action.sh](../src/action.sh). The script opens a focused, zoomed pane and forwards the action ID. The pane starts CCP with `--herdr-pane` so the launcher uses the focused worktree and updates the pane title without opening another pane.

The picker, session history, login handling, worktree sync and terminal bridge ship with CCP. To test a local CCP build, put its directory first on the Herdr server's PATH before starting the server.

## Try a local checkout

In a disposable Herdr profile, link this checkout and open the picker.

```sh
herdr plugin link "$PWD" --enabled
herdr plugin action invoke open --plugin clusterbase.sandbox
```

Choose a harness and check the pane title. Press **Esc** before starting to close the picker without creating a Sandbox. Starting a Sandbox uses production and incurs charges.
