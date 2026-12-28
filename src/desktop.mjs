import { validateSandboxId } from "./ccp.mjs";
import { spawn } from "node:child_process";
import { SyncError } from "./worktree.mjs";

// Linux x64 artifacts from Infra's scripts/templates/coding-agents.json.
// Only download the selected CLI when missing from a desktop or saved image.
const packages = {
  codex: [
    "@openai/codex/-/codex-0.180.0-linux-x64.tgz",
    "237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571",
    "package/vendor/x86_64-unknown-linux-musl/bin/codex",
  ],
  claude: [
    "@anthropic-ai/claude-code-linux-x64/-/claude-code-linux-x64-2.1.358.tgz",
    "2da49c7c61ec87f27789f9f2e0cbd40b39a1dffa156f10df74c3e674cd83368a",
    "package/claude",
  ],
};
const install = `
set -eu
if ! command -v "$1" >/dev/null; then
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  cd "$work"
  curl --proto '=https' --fail --silent --show-error --max-time 240 "https://registry.npmjs.org/$2" -o agent.tgz
  printf '%s  agent.tgz\\n' "$3" | sha256sum -c -
  tar -xOzf agent.tgz "$4" > agent
  install -m 755 agent "/usr/local/bin/$1"
fi
if [ "$1" = claude ] && [ "$(id -u)" = 0 ] && ! id cluster-codex >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash cluster-codex
fi
`;
export async function prepareHarness(box, action) {
  if (action === "shell") return;
  const result = await box.commands.run(
    "/bin/sh",
    ["-ec", install, "herdr", action, ...packages[action]],
    { workingDir: "/workspace", timeoutSeconds: 300, timeoutMs: 310000 },
  );
  if (result.timedOut || result.error || result.exitCode !== 0)
    throw new SyncError(
      "Could not prepare the coding CLI. Check image tools and npm registry access.",
    );
}

// CCP owns the local authenticated tunnel and browser launch. Never print its URL in the PTY.
export function openDesktop(id, report) {
  validateSandboxId(id);
  const viewer = spawn("ccp", ["sandbox", "desktop", id, "--ttl", "1h"], {
    env: { ...process.env, CCP_CONTEXT: "production" },
    stdio: "ignore",
  });
  let stopped = false;
  const stop = () => {
    stopped = true;
    process.off("exit", stop);
    viewer.kill();
  };
  process.once("exit", stop);
  viewer.on("error", () => {});
  viewer.once("close", () => {
    process.off("exit", stop);
    if (!stopped)
      report("Desktop viewer closed. Reopen with ccp sandbox desktop " + id);
  });
  return stop;
}
