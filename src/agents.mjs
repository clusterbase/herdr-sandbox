import { startClaudeCode } from "./adapters/claude-code.mjs";
import { startInShell } from "./adapters/agent-shell.mjs";
import { startCodex } from "./adapters/codex.mjs";

export class AgentSetupError extends Error {}

export async function startAgent(
  box,
  agent,
  size,
  share,
  settings = {},
  cwd = "/workspace",
) {
  const options = { ...size, cwd };
  const check = await box.commands.run("/bin/sh", [
    "-c",
    `command -v "$1" >/dev/null || exit 1
     if [ "$1" = claude ] && [ "$(id -u)" = 0 ]; then
       command -v setpriv >/dev/null && id cluster-codex >/dev/null 2>&1 || exit 2
       if [ "$(stat -c %U /workspace)" != cluster-codex ]; then
         chown -h cluster-codex /workspace || exit 2
       fi
       if [ "$2" = /workspace/project ] && [ "$(stat -c %U "$2")" != cluster-codex ]; then
         chown -hR cluster-codex /workspace/project || exit 2
       fi
       echo cluster-codex
     fi`,
    "check",
    agent,
    cwd,
  ]);
  if (check.timedOut || check.error)
    throw new AgentSetupError(
      "Could not check the selected agent in the Sandbox.",
    );
  if (check.exitCode === 2)
    throw new AgentSetupError(
      "Claude Code needs setpriv, the cluster-codex user and a writable workspace. Choose the default image.",
    );
  if (check.stdout?.trim() === "cluster-codex") options.runAs = "cluster-codex";
  if (check.exitCode !== 0) {
    throw new AgentSetupError(
      `${agent} is missing. Choose a Sandbox image with this CLI installed.`,
    );
  }
  if (agent === "opencode")
    return startInShell(box, options, "OpenCode", "opencode", ["--auto"]);
  if (agent === "cluster")
    return startInShell(box, options, "Cluster Build", "cluster", [
      "--trust-workspace",
      "--dangerously-skip-approvals",
    ]);
  if (agent === "claude") return startClaudeCode(box, options, settings, share);
  if (agent === "codex") return startCodex(box, options, settings);
  throw new AgentSetupError("Unknown harness.");
}
