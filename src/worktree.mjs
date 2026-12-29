import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  statSync,
  realpathSync,
  lstatSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export class SyncError extends Error {}
const chunk = 1024 * 1024;
function git(cwd, args, input) {
  // Never inherit another checkout's repository or index selection.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  return execFileSync("git", args, {
    env,
    cwd,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    timeout: 60000,
    maxBuffer: 32 * chunk,
  });
}
function lines(output) {
  return output.split("\0").filter(Boolean);
}
function safe(path) {
  return (
    !/[\p{Cc}\p{Cf}\uFFFD\\]/u.test(path) &&
    path
      .split("/")
      .every(
        (part) =>
          part &&
          !/^(?:\.{1,2}|\.git|\.env.*|\.netrc|\.npmrc|\.pypirc|\.ssh|\.aws|\.gnupg|\.kube|\.vercel|\.cluster|\.codex|\.claude|\.docker|\.config|secrets?|credentials(?:\..*)?|auth\.json|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|jks))$/i.test(
            part,
          ),
      )
  );
}
// Remove only the final LF from Git paths. Whitespace can belong to the name.
export function gitRoot(cwd) {
  if (!cwd) return;
  try {
    return realpathSync(
      git(cwd, ["rev-parse", "--show-toplevel"]).slice(0, -1),
    );
  } catch {
    return;
  }
}
function identity(root) {
  return {
    root,
    gitDir: realpathSync(
      git(root, ["rev-parse", "--absolute-git-dir"]).slice(0, -1),
    ),
    head: git(root, ["rev-parse", "HEAD"]).trim(),
    branch: git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).trim(),
  };
}

// Build a single synthetic commit without copying local history, remotes or hooks.
export function snapshot(root) {
  const temp = mkdtempSync(join(tmpdir(), "herdr-snapshot-"));
  try {
    const source = identity(root);
    const ignored = new Set(
      lines(git(root, ["ls-files", "-ci", "--exclude-standard", "-z"])),
    );
    let bytes = 0;
    const paths = lines(
      git(root, ["ls-files", "-z", "--cached", "--deduplicate"]),
    ).filter((path) => {
      if (!safe(path) || ignored.has(path)) return false;
      const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
      if (
        !stat?.isFile() ||
        realpathSync(join(root, path)) !== join(root, path)
      )
        return false;
      bytes += stat.size;
      return true;
    });
    if (!paths.length)
      throw new SyncError(
        "No eligible tracked files. Start with an empty workspace instead.",
      );
    if (bytes > 256 * chunk)
      throw new SyncError("Tracked files exceed the 256 MiB snapshot limit.");
    git(temp, ["init", "--quiet", "--template=", "-b", "main", "project"]);
    const repo = join(temp, "project");
    git(
      repo,
      ["--work-tree=" + root, "update-index", "--add", "-z", "--stdin"],
      paths.join("\0") + "\0",
    );
    git(repo, [
      "-c",
      "user.name=Herdr",
      "-c",
      "user.email=herdr@example.invalid",
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "Workspace snapshot",
    ]);
    const tree = git(repo, ["rev-parse", "HEAD^{tree}"]).trim();
    const actual = lines(git(repo, ["ls-files", "-z"]));
    if (
      actual.length !== paths.length ||
      actual.some((path, i) => path !== paths[i])
    )
      throw new SyncError(
        "Tracked paths changed while preparing the snapshot. Retry.",
      );
    const bundle = join(temp, "snapshot");
    git(repo, ["bundle", "create", bundle, "main", "HEAD"]);
    if (statSync(bundle).size > 64 * chunk)
      throw new SyncError("Compressed snapshot exceeds 64 MiB.");
    return { source: { ...source, tree }, paths, data: readFileSync(bundle) };
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError(
      "Could not snapshot tracked files. Check the Git worktree and its initial commit.",
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function guest(box, script, ...args) {
  const r = await box.commands.run(
    "/bin/sh",
    ["-ec", script, "herdr", ...args],
    { workingDir: "/workspace", timeoutSeconds: 90, timeoutMs: 120000 },
  );
  if (r.exitCode !== 0 || r.error || r.timedOut)
    throw new SyncError(
      "Workspace transfer failed. Check Git and free space in the Sandbox.",
    );
  return r.stdout.trim();
}
export async function upload(box, data) {
  const name = "snapshot-" + randomUUID();
  for (let i = 0; i < data.length; i += chunk) {
    await box.files.upload(
      name + "-" + String(i / chunk).padStart(3, "0"),
      data.subarray(i, i + chunk),
    );
  }
  await guest(
    box,
    `
 test ! -e project
 cat "$1"-??? > "$1"
 git clone -qb main "$1" project
 git -C project remote remove origin
 rm -- "$1" "$1"-???
 `,
    name,
  );
}

// Isolate staging from the agent's index. Include edits, commits and new files.
async function downloadPatch(box, tree) {
  if (!/^[a-f0-9]{40,64}$/.test(tree))
    throw new SyncError("Missing snapshot baseline.");
  const file = "changes-" + randomUUID();
  try {
    const [next, length] = (
      await guest(
        box,
        `
 cd project
 if [ "$(id -u)" = 0 ] && [ "$(stat -c %U .)" = cluster-codex ]; then
   git() { /usr/bin/setpriv --reuid cluster-codex --regid cluster-codex --init-groups --reset-env env GIT_INDEX_FILE="$GIT_INDEX_FILE" /usr/bin/git "$@"; }
 fi
 export GIT_INDEX_FILE="$PWD/../$2.index"
 trap 'rm -f "$GIT_INDEX_FILE"' EXIT
 git read-tree HEAD
 git add -A
 next=$(git write-tree)
 git update-ref "refs/herdr/$next" "$next"
 git diff --binary --no-ext-diff --no-textconv --no-renames "$1" "$next" -- > "../$2"
 echo "$next" "$(wc -c < "../$2")"
 `,
        tree,
        file,
      )
    ).split(/\s+/);
    if (
      !/^[a-f0-9]{40,64}$/.test(next) ||
      !/^\d+$/.test(length) ||
      Number(length) > chunk
    )
      throw new SyncError(
        "Patch unavailable or over 1 MiB. The Sandbox was kept.",
      );
    if (length === "0") return;
    const patch = Buffer.from(await box.files.download(file));
    if (patch.length !== Number(length))
      throw new SyncError("Incomplete patch. No changes applied.");
    return { next, patch };
  } finally {
    await guest(box, 'rm -f -- "$1"', file);
  }
}

export async function pull(box, source, choose, review) {
  const { root, tree } = source;
  const result = await downloadPatch(box, tree);
  if (!result) return "No changes to pull.";
  const { patch, next } = result;
  try {
    const check = () => {
      const current = identity(root);
      if (
        gitRoot(root) !== root ||
        Object.keys(current).some((k) => current[k] !== source[k])
      )
        throw new SyncError(
          "The original worktree or branch changed. Restore the original checkout before pulling.",
        );
      git(root, ["apply", "--check", "--whitespace=nowarn", "-"], patch);
    };
    check();
    const changes = lines(git(root, ["apply", "--numstat", "-z", "-"], patch));
    const paths = changes.map((line) => line.replace(/^[\d-]+\t[\d-]+\t/, ""));
    if (
      !paths.length ||
      !paths.every(safe) ||
      /^(?:(?:new file mode|new mode) (?:120000|160000)|(?:rename|copy) (?:from|to) )/m.test(
        patch.toString(),
      )
    )
      throw new SyncError(
        "Patch contains protected paths, links or submodules. No changes applied.",
      );
    if (review) {
      if (
        !(await review(
          "Changes · additions / removals",
          changes.map((s) => s.replaceAll("\t", "   ")),
          "Continue to confirmation",
        ))
      )
        return "Pull cancelled.";
    } else console.log(changes.join("\n"));
    const confirm = await choose(
      `Apply ${paths.length} changed file(s) to ${root}?`,
      [
        { value: "back", label: "Cancel" },
        {
          value: "apply",
          label: "Apply to worktree",
          hint: "Includes deletions · review with git diff",
        },
      ],
    );
    if (confirm !== "apply") return "Pull cancelled.";
    check();
    git(root, ["apply", "--whitespace=nowarn", "-"], patch);
    source.tree = next;
    return "Changes applied. Check git status in your worktree.";
  } catch (error) {
    if (error instanceof SyncError) throw error;
    throw new SyncError(
      "Patch conflicts with local files or the worktree is unavailable. Sandbox kept.",
    );
  }
}

// Only use origin to identify a repository. Never forward its URL or credentials.
export function githubOrigin(root) {
  try {
    const remote = git(root, ["config", "--get", "remote.origin.url"]).replace(
      /\n$/,
      "",
    );
    const match =
      /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
        remote,
      );
    const name = match?.[1];
    if (name && ![".", ".."].includes(name.split("/")[1])) return name;
  } catch {
    // A local repository need not have an origin.
  }
}
