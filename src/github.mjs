import { setTimeout as delay } from "node:timers/promises";
import { accessToken, validateSandboxId } from "./ccp.mjs";
import { SyncError } from "./worktree.mjs";
import { openConsole } from "./console.mjs";

function githubRequest(path, token, body, signal) {
  return fetch("https://api.clusterbase.dev/api/v1/" + path, {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });
}

// Verify the account and installation before creating a billable Sandbox.
// The actual write grant still requires the creator and a running Sandbox.
async function installation(repository) {
  const token = await accessToken();
  try {
    const response = await githubRequest(
      "github/resolve-installation",
      token,
      { repository, require_push: true },
      AbortSignal.timeout(35000),
    );
    const data = await response.json();
    if (
      response.ok &&
      data.installation_id > 0 &&
      data.repository?.toLowerCase() === repository.toLowerCase()
    )
      return "ready";
    if (response.status === 403 && data.error === "github_not_linked")
      return "unlinked";
    if (response.status === 403 && data.error === "installation_forbidden")
      return "denied";
  } catch {
    // Network failures do not imply a missing GitHub login.
  }
  return "unknown";
}

export async function checkGitHub(repository, choose, ui) {
  if (ui.preview && !ui.previewGitHubSetup) return true;
  let status = ui.preview ? "unlinked" : undefined;
  let link;
  for (;;) {
    if (!status) {
      ui.progress?.("Checking GitHub access…");
      status = await installation(repository);
    }
    if (status === "ready") return true;
    const connect = status === "unlinked";
    const guidance = {
      unlinked: "Connect GitHub and grant access to this repository.",
      denied:
        "Check your push permission and the GitHub App’s repository access.",
      unknown:
        "Could not verify repository access. Check your connection and GitHub permissions.",
    };
    const choice = await choose(
      "GitHub · " + repository,
      [
        {
          value: "account",
          label: connect ? "Connect GitHub ↗" : "GitHub settings ↗",
          hint: "Open Account settings",
        },
        { value: "retry", label: "Check access again" },
      ],
      {
        initial: link || status === "unknown" ? "retry" : "account",
        details: [link || guidance[status]],
        requireFullDetails: true,
      },
    );
    if (!choice) return false;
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
        ? "Grant repository access in the Console, then check again."
        : url;
    } else {
      if (ui.preview) return true;
      link = undefined;
      status = undefined;
    }
  }
}

// Only the control plane sees the provider token. Git and gh read the
// installation credential from the guest's existing runtime helpers.
async function authorize(id, github, signal) {
  validateSandboxId(id);
  const response = await githubRequest(
    "sandboxes/" + id + "/credentials/github",
    await accessToken(signal),
    {
      repository: github.repository,
      repository_id: github.repositoryId,
      access: github.access,
    },
    AbortSignal.any([signal, AbortSignal.timeout(50000)]),
  );
  if (response.status === 403)
    throw new SyncError(
      "Check your linked GitHub account, repository permissions and Clusterbase GitHub App installation.",
    );
  if (!response.ok)
    throw new SyncError(
      "GitHub access unavailable. Check your connection and retry.",
    );
  return response.json();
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

export async function prepareGitHub(
  box,
  entry,
  {
    initial = false,
    grant = authorize,
    signal = new AbortController().signal,
  } = {},
) {
  const { github } = entry;
  if (!initial && !github.repositoryId)
    throw new SyncError(
      "GitHub checkout incomplete. Delete this Sandbox and start a new one.",
    );
  const { repository_id: id, login } = await grant(box.id, github, signal);
  if (
    !/^[1-9][0-9]*$/.test(id) ||
    (github.repositoryId && github.repositoryId !== id) ||
    !/^[a-z0-9_-]+$/i.test(login)
  )
    throw new SyncError(
      "GitHub repository or identity changed. Start a new Sandbox.",
    );
  const args = [];
  if (entry.action === "claude") args.push(allowClaude);
  if (initial) args.push(clone);
  if (args.length) {
    const result = await box.commands.run(
      "/bin/sh",
      [
        "-ec",
        args.join("\n"),
        "herdr",
        "https://github.com/" + github.repository + ".git",
        login,
      ],
      { workingDir: "/workspace", timeoutSeconds: 120, timeoutMs: 130000 },
    );
    if (result.timedOut || result.error || result.exitCode !== 0)
      throw new SyncError(
        "GitHub workspace setup failed. Check repository access.",
      );
  }
  return { ...github, repositoryId: id };
}

// Stop requesting grants on detach. A paused or detached session renews on resume.
export async function renewGitHub({ box, entry, skipRenewal }, signal) {
  if (!entry.github || skipRenewal) return;
  while (!signal.aborted) {
    try {
      await delay(40 * 60 * 1000, undefined, { signal, ref: false });
      await prepareGitHub(box, entry, { signal });
    } catch {
      if (!signal.aborted)
        console.error(
          "\r\nGitHub renewal failed. Reconnect to renew repository access.",
        );
      return;
    }
  }
}
