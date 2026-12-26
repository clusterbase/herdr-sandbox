import { select, isCancel } from "@clack/prompts";
import { history, workspaceLabel } from "./history.mjs";
import { AgentSetupError } from "./agents.mjs";
import { createInterface } from "node:readline/promises";
import { SandboxClient, SandboxError } from "@clusterbase/sdk";
import { accessToken, resolveOrg } from "./ccp.mjs";
import { bridge, dimensions } from "./bridge.mjs";
import { selectTerminal, ChoiceError, labels } from "./session.mjs";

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
    const terminal = await selectTerminal(
      client,
      action,
      async (message, options) => {
        const result = await select({ message, options, withGuide: false });
        return isCancel(result) ? undefined : result;
      },
      dimensions(process.stdout),
      process.env.CLUSTERBASE_SANDBOX_TEMPLATE,
      saved,
    );
    if (!terminal) return 0;
    console.log("Ctrl+] detaches · Resume session to reconnect or delete");
    return await bridge(terminal, action === "sessions");
  } finally {
    client.close();
  }
}
try {
  process.exitCode = await run();
} catch (error) {
  console.error(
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
