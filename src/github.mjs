import { accessToken, validateSandboxId } from "./ccp.mjs";
import { SyncError } from "./worktree.mjs";
import { openConsole } from "./console.mjs";

async function account() {
  const token = await accessToken();
  try {
    const response = await fetch(
      "https://api.clusterbase.dev/api/v1/github/token-info",
      {
        redirect: "error",
        headers: { Authorization: "Bearer " + token },
        signal: AbortSignal.timeout(35000),
      },
    );
    if (response.status === 404) return { unlinked: true };
    if (response.ok) {
      const { id, login } = (await response.json()).user_info ?? {};
      if (
        Number.isSafeInteger(id) &&
        id > 0 &&
        typeof login === "string" &&
        /^[a-z0-9_-]+$/i.test(login)
      )
        return { id, login };
    }
  } catch {
    // Retry without exposing provider details.
  }
  return {};
}

export async function checkGitHub(choose, ui) {
  if (ui.preview && !ui.previewGitHubSetup) return { id: 7, login: "octocat" };
  let status = ui.preview ? { unlinked: true } : undefined;
  let link;
  for (;;) {
    if (!status) {
      ui.progress?.("Checking GitHub account…");
      status = await account();
    }
    if (status.login) return status;
    const connect = status.unlinked;
    const guidance = connect
      ? "Link your GitHub account in the Console."
      : "Could not verify your GitHub account. Check your connection and retry.";
    const choice = await choose(
      "GitHub account",
      [
        {
          value: "account",
          label: connect ? "Connect GitHub ↗" : "GitHub settings ↗",
          hint: "Open Account settings",
        },
        { value: "retry", label: "Check access again" },
      ],
      {
        initial: link || !connect ? "retry" : "account",
        details: [link || guidance],
        requireFullDetails: true,
      },
    );
    if (!choice) return;
    if (choice === "account") {
      if (ui.preview) {
        link = "Offline preview · Check access again to simulate connection.";
        continue;
      }
      const url =
        "https://console.clusterbase.ai/console/" +
        encodeURIComponent(ui.organizationId) +
        "/settings/account";
      link = openConsole(url)
        ? "Link GitHub in the Console, then check again."
        : url;
    } else {
      if (ui.preview) return { id: 7, login: "octocat" };
      link = undefined;
      status = undefined;
    }
  }
}

export async function prepareGitHub(box, action, { repository, login, id }) {
  validateSandboxId(box.id);
  const token = await accessToken();
  const response = await fetch(
    "https://api.clusterbase.dev/api/v1/sandboxes/" +
      box.id +
      "/credentials/github",
    {
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ mode: "personal", account_id: id }),
      signal: AbortSignal.timeout(50000),
    },
  ).catch(() => null);
  if (response?.status === 403)
    throw new SyncError(
      "Check Sandbox ownership and your linked GitHub account.",
    );
  if (response?.status !== 204)
    throw new SyncError(
      "GitHub access unavailable. Check your connection and retry.",
    );
  const args = [];
  if (action === "claude") args.push(allowClaude);
  if (repository) args.push(clone);
  if (!args.length) return;
  const result = await box.commands.run(
    "/bin/sh",
    [
      "-ec",
      args.join("\n"),
      "herdr",
      ...(repository
        ? ["https://github.com/" + repository + ".git", login]
        : []),
    ],
    { workingDir: "/workspace", timeoutSeconds: 120, timeoutMs: 130000 },
  );
  if (result.timedOut || result.error || result.exitCode !== 0)
    throw new SyncError(
      "GitHub workspace setup failed. Check repository access.",
    );
}

// Only Claude runs as an unprivileged user. Grant traversal and read access
// to the GitHub document alone, leaving the other private files untouched.
const allowClaude = `
set -eu
dir=$(readlink -f /var/lib/clusta/runtime-environment/current)
chgrp cluster-codex "$dir" "$dir/credentials" "$dir/credentials/github.env"
chmod g+x "$dir" "$dir/credentials"
chmod g+r "$dir/credentials/github.env"
setpriv --reuid cluster-codex --regid cluster-codex --init-groups --reset-env \\
  /usr/local/bin/clusta-credential-exec github /bin/true
`;

const clone = `
set -eu
test ! -e project
GIT_TERMINAL_PROMPT=0 git clone --quiet -- "$1" project
git -C project config user.name "$2"
git -C project config user.email "$2@users.noreply.github.com"
`;
