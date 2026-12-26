import { startWithSession } from "./codex.mjs";

export class AgentSetupError extends Error {}

export async function startAgent(
  box,
  agent,
  size,
  share,
  { model, effort } = {},
  cwd = "/workspace",
) {
  const args = [];
  if (model) args.push("--model", model);
  if (effort) {
    if (agent === "claude") args.push("--effort", effort);
    else args.push("-c", 'model_reasoning_effort="' + effort + '"');
  }
  const options = { ...size, cwd };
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
      `${agent} is missing. Choose the default image for both CLIs.`,
    );
  }
  if (agent === "claude")
    return box.terminals.start("claude", { ...options, args });

  if (share && agent === "codex") {
    const terminal = await startWithSession(box, options, args);
    if (terminal) return terminal;
  }
  return box.terminals.start("/bin/sh", {
    ...options,
    args: [
      "-ec",
      'codex login status >/dev/null 2>&1 || codex login --device-auth; exec codex "$@"',
      "codex",
      ...args,
    ],
  });
}
