import { select, isCancel, text } from "@clack/prompts";
import { history, workspaceLabel } from "./history.mjs";
import { AgentSetupError } from "./agents.mjs";
import { createInterface } from "node:readline/promises";
import { SandboxClient, SandboxError } from "@clusterbase/sdk";
import { accessToken, resolveOrg } from "./ccp.mjs";
import { bridge, dimensions } from "./bridge.mjs";
import { labels } from "./launcher.mjs";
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
    console.log(
      "Clusterbase · production ·",
      labels[action],
      "·",
      workspace,
      "· Esc to cancel",
    );
    const saved = await history(
      process.env.HERDR_PLUGIN_STATE_DIR,
      organizationId,
      workspace,
    );
    const context = JSON.parse(process.env.HERDR_PLUGIN_CONTEXT_JSON || "{}");
    const choose = async (message, options) => {
      const result = await select({ message, options, withGuide: false });
      return isCancel(result) ? undefined : result;
    };
    const session = await selectTerminal(
      client,
      action,
      choose,
      dimensions(process.stdout),
      process.env.CLUSTERBASE_SANDBOX_TEMPLATE,
      saved,
      {
        root: gitRoot(context.focused_pane_cwd || context.workspace_cwd),
        title(label) {
          const id = process.env.HERDR_PANE_ID;
          if (id)
            spawnSync(
              process.env.HERDR_BIN_PATH || "herdr",
              ["pane", "rename", id, label + " · Clusterbase Sandbox"],
              { timeout: 3000, stdio: "ignore" },
            );
        },
        async model(initialValue) {
          const answer = await text({
            message: "Model name or default",
            placeholder: "default",
            initialValue,
            validate: (value) =>
              !value || /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(value || "")
                ? undefined
                : "Enter a model name or default",
          });
          if (!isCancel(answer))
            return !answer || answer === "default" ? "" : answer;
        },
      },
    );
    if (!session) return 0;
    console.log("Ctrl+] detaches and opens Sandbox options");
    const { code, interrupted } = await bridge(
      session.terminal,
      session.attached,
    );
    if (process.stdin.isTTY && !process.stdin.readableEnded && !interrupted) {
      if (code) console.log("Program exited with code " + code);
      await finish(session, choose, saved);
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
