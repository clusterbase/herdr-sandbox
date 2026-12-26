import { startWithSession } from "./codex.mjs";

export class AgentSetupError extends Error {}

export async function startAgent(box, agent, size, ask, fresh) {
  const options = { ...size, cwd: "/workspace" };
  const check = await box.commands.run("/bin/sh", [
    "-c",
    'command -v "$1" >/dev/null',
    "check",
    agent,
  ]);
  if (check.timedOut || check.error)
    throw new AgentSetupError(
      "Could not check the selected agent in the Sandbox.",
    );
  if (check.exitCode !== 0) {
    throw new AgentSetupError(
      `${agent} is missing in ${box.id}. Choose new with the default template for both CLIs.`,
    );
  }
  if (agent === "claude") return box.terminals.start("claude", options);

  if (fresh) {
    const terminal = await startWithSession(box, options, ask);
    if (terminal) return terminal;
  }
  return box.terminals.start("/bin/sh", {
    ...options,
    args: [
      "-ec",
      "codex login status >/dev/null 2>&1 || codex login --device-auth; exec codex",
    ],
  });
}
