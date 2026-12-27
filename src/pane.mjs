import { buildEnvironments } from "./environments.mjs";
import { openDesktop } from "./desktop.mjs";
import { renewGitHub } from "./github.mjs";
import { screen } from "./screen.mjs";
import { homedir } from "node:os";
import { join } from "node:path";
import { history, workspaceLabel } from "./history.mjs";
import { AgentSetupError } from "./agents.mjs";
import { createInterface } from "node:readline/promises";
import { SandboxClient, SandboxError } from "@clusterbase/sdk";
import { accessToken, resolveOrg, sandboxState } from "./ccp.mjs";
import { bridge, dimensions } from "./bridge.mjs";

import { gitRoot, SyncError } from "./worktree.mjs";
import { spawnSync } from "node:child_process";
import { selectTerminal, ChoiceError, finish } from "./session.mjs";

const action = process.env.CLUSTERBASE_TERMINAL_ACTION ?? "shell";
async function run() {
  if (!process.stdin.isTTY || !process.stdout.isTTY)
    throw new ChoiceError("Open the plugin in an interactive Herdr pane.");
  const organizationId = await resolveOrg(async (question) => {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      return /^(y(es)?)?$/i.test((await prompt.question(question)).trim());
    } finally {
      prompt.close();
    }
  });
  const client = new SandboxClient({ organizationId, token: accessToken });
  try {
    const workspace = workspaceLabel(process.env.HERDR_PLUGIN_CONTEXT_JSON);
    const saved = await history(
      process.env.HERDR_PLUGIN_STATE_DIR ||
        join(
          process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"),
          "herdr",
          "plugins",
          "clusterbase.sandbox",
        ),
      organizationId,
      workspace,
    );
    const context = JSON.parse(process.env.HERDR_PLUGIN_CONTEXT_JSON || "{}");
    const ui = {
      ...screen(workspace),
      state: sandboxState,
      organizationId,
      environments: buildEnvironments(organizationId),
      root: gitRoot(context.focused_pane_cwd || context.workspace_cwd),
      title(label) {
        const id = process.env.HERDR_PANE_ID;
        if (id)
          spawnSync(
            process.env.HERDR_BIN_PATH || "herdr",
            [
              "pane",
              "rename",
              id,
              label + " · " + workspace + " · Clusterbase Sandbox",
            ],
            { timeout: 3000, stdio: "ignore" },
          );
      },
    };
    const session = await selectTerminal(
      client,
      action,
      ui.choose,
      dimensions(process.stdout),
      process.env.CLUSTERBASE_SANDBOX_TEMPLATE,
      saved,
      ui,
    );
    if (!session) return 0;
    process.stdout.write("\x1b[H\x1b[2J");
    console.log("Ctrl+]  Detach and open Sandbox options");
    let stopViewer;
    if (session.entry.environment?.desktop) {
      console.log(
        "Opening desktop viewer · ccp sandbox desktop " + session.box.id,
      );
      stopViewer = openDesktop(session.box.id, (message) =>
        console.error("\r\n" + message),
      );
    }
    const renewal = new AbortController();
    void renewGitHub(session, renewal.signal);
    const { code, interrupted, detached } = await bridge(
      session.terminal,
      session.attached,
    ).finally(() => {
      renewal.abort();
      stopViewer?.();
    });
    if (process.stdin.isTTY && !process.stdin.readableEnded && !interrupted) {
      if (code) console.log("Program exited with code " + code);
      await finish(session, ui.choose, saved, ui, !!detached);
      return 0;
    }
    return code;
  } finally {
    client.close();
  }
}
try {
  process.exitCode = await run();
} catch (error) {
  console.error(
    error instanceof SyncError ||
      error instanceof ChoiceError ||
      error instanceof AgentSetupError ||
      error instanceof SandboxError
      ? error.message
      : "Sandbox connection failed.",
  );
  if (error?.outcome === "unknown")
    console.error("Check live sessions before starting another program.");
  process.exitCode = 1;
}
if (process.exitCode && process.exitCode < 128 && process.stdin.isTTY) {
  const prompt = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    await prompt.question(`Exit ${process.exitCode}. Press Enter to close. `);
  } finally {
    prompt.close();
  }
}
