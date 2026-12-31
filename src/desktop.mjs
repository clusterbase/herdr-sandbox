import { validateSandboxId } from "./ccp.mjs";
import { spawn } from "node:child_process";
import { SyncError } from "./worktree.mjs";

// Linux x64 artifacts from Infra's scripts/templates/coding-agents.json.
// Only download the selected CLI when missing from a desktop or saved image.
const packages = {
  cluster: [
    "https://assets.cluster.app/serve/cstatic-assets/releases/cli/0.1.150/cluster-linux-amd64.tar.gz",
    "e4005544f7dcdc2e3f663165b410a2cacb757d5b8972b0c8c6ded9f9b6147d23",
  ],
  codex: [
    "https://registry.npmjs.org/@openai/codex/-/codex-0.180.0-linux-x64.tgz",
    "237ce4730665925c4d49d870daf3a26605a24fdc60987abc939c47085ab44571",
    "package/vendor/x86_64-unknown-linux-musl/bin/codex",
  ],
  opencode: [
    "https://registry.npmjs.org/opencode-linux-x64-baseline/-/opencode-linux-x64-baseline-1.19.6.tgz",
    "99493c1b96d102faa5e3807c5f2e20f7f1dfc2e5915f0c03c37663adc308a5be",
    "package/bin/opencode",
  ],
  claude: [
    "https://registry.npmjs.org/@anthropic-ai/claude-code-linux-x64/-/claude-code-linux-x64-2.1.358.tgz",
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
  curl --proto '=https' --fail --silent --show-error --max-time 240 "$2" -o agent.tgz
  printf '%s  agent.tgz\\n' "$3" | sha256sum -c -
  if [ "$1" = cluster ]; then
    mkdir -p /opt/cluster
    tar --no-same-owner -xzf agent.tgz -C /opt/cluster
    ln -s /opt/cluster/cluster /usr/local/bin/cluster
    cluster config set auto_update_enabled false
  else
    tar -xOzf agent.tgz "$4" > agent
    install -m 755 agent "/usr/local/bin/$1"
  fi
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
      "Could not prepare the coding CLI. Check image tools and release download access.",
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
