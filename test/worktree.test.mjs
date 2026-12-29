import { configure } from "../src/launcher.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  symlinkSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitRoot, snapshot, upload, pull } from "../src/worktree.mjs";
import { finish } from "../src/session.mjs";
import { history } from "../src/history.mjs";

function git(cwd, ...args) {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}
async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "herdr-git-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "source"),
    guest = join(dir, "guest");
  mkdirSync(root);
  mkdirSync(guest);
  git(root, "init", "-qb", "main");
  const local = (path, data) => writeFileSync(join(root, path), data);
  local("sample file", "base\n");
  local(".gitignore", "ignored\n");
  local("ignored", "skip");
  local("auth.json", "skip");
  mkdirSync(join(root, ".cluster"));
  local(".cluster/config.toml", "skip");
  local(".env.production", "skip");
  local("private.pem", "skip");
  symlinkSync("sample file", join(root, "link"));
  git(root, "add", "-f", ".");
  git(root, "commit", "-qm", "baseline");
  local("sample file", "dirty\n");
  local("untracked", "skip");
  const box = {
    files: {
      upload: async (path, data) => writeFileSync(join(guest, path), data),
      download: async (path) => readFileSync(join(guest, path)),
    },
    commands: {
      run: async (command, args) => ({
        exitCode: 0,
        stdout: execFileSync(command, args, { cwd: guest, encoding: "utf8" }),
      }),
    },
  };
  const { data, source, paths } = snapshot(root);
  await upload(box, data);
  const project = join(guest, "project");
  const saved = await history(dir, "org", "repo");
  const key = await saved.begin("shell");
  await saved.update(key, { source });
  return {
    paths,
    source,
    root,
    project,
    local,
    box,
    saved,
    entry: { key, action: "shell", source },
  };
}
test("snapshots include local edits, skip private files and don't include history", async (t) => {
  const { root, paths, project } = await fixture(t);
  assert.equal(gitRoot(root), root);
  assert.deepEqual(paths, [".gitignore", "sample file"]);
  assert.equal(readFileSync(join(project, "sample file"), "utf8"), "dirty\n");
  assert.equal(git(project, "remote"), "");
  assert.equal(git(project, "log", "--format=%s"), "Workspace snapshot");
  assert.equal(git(root, "diff", "--cached"), "");
});
test("exit menu supports cancellation and incremental pulls without touching the local index", async (t) => {
  const f = await fixture(t);
  const { project, root, box, saved } = f;
  const binary = Buffer.from([0, 2, 3, 4]);
  writeFileSync(join(project, "new"), binary);
  git(project, "add", "new");
  git(project, "commit", "-qm", "agent");
  writeFileSync(join(project, "sample file"), "remote\n");
  await pull(box, f.source, async () => undefined);
  assert.equal(existsSync(join(root, "new")), false);
  const answers = ["pull", "apply", "back", "leave"];
  await finish(f, async () => answers.shift(), saved);
  assert.equal(answers.length, 0);
  assert.deepEqual(readFileSync(join(root, "new")), binary);
  assert.equal(readFileSync(join(root, "sample file"), "utf8"), "remote\n");
  assert.equal(git(root, "diff", "--cached"), "");
  const [{ source }] = await saved.entries();
  assert.match(await pull(box, source, assert.fail), /No changes/);
  rmSync(join(project, "new"));
  await pull(box, source, async () => "apply");
  assert.equal(existsSync(join(root, "new")), false);
});
test("conflicting edits and branch switches block the entire pull", async (t) => {
  const { root, project, box, source, local } = await fixture(t);
  writeFileSync(join(project, "sample file"), "remote\n");
  writeFileSync(join(project, "added"), "new");
  local("sample file", "local\n");
  await assert.rejects(pull(box, source, assert.fail), /conflicts/);
  assert.equal(existsSync(join(root, "added")), false);
  local("sample file", "dirty\n");
  git(root, "switch", "-qc", "other");
  await assert.rejects(pull(box, source, assert.fail), /branch changed/);
});
test("remote credential paths and symlinks cannot be pulled", async (t) => {
  const { project, box, source } = await fixture(t);
  writeFileSync(join(project, ".env"), "no");
  await assert.rejects(pull(box, source, assert.fail), /protected/);
  rmSync(join(project, ".env"));
  symlinkSync("../outside", join(project, "newlink"));
  await assert.rejects(pull(box, source, assert.fail), /protected/);
});

test("new worktrees default to tracked edits, with review or empty workspace available", async (t) => {
  const { root, paths } = await fixture(t);
  const ui = {
    root,
    workspace: "repo",
    review: async (_, files) => assert.deepEqual(files, paths),
  };
  const launch = (...answers) =>
    configure(
      "shell",
      async (_, options) => {
        const choice = answers.shift();
        assert.ok(options.some((o) => o.value === choice));
        return choice;
      },
      undefined,
      ui,
    );
  assert.deepEqual((await launch("new")).files.paths, paths);
  const empty = await launch("review", "empty", "new");
  assert.deepEqual(
    (await launch("empty", "tracked", "new")).files.paths,
    paths,
  );
  assert.equal(empty.files, undefined);
  assert.equal(empty.settings.copy, false);
});

test("launch screen shows the saved workspace mode before starting", async () => {
  const result = await configure(
    "shell",
    async (_, options, { initial }) => {
      assert.equal(initial, "new");
      assert.equal(
        options.find((o) => o.value === "empty").label,
        "● Start from scratch",
      );
      assert.equal(
        options.find((o) => o.value === "tracked").label,
        "○ Copy current worktree",
      );
      assert.ok(
        !options.some((o) => o.value === "review" || o.value === "configure"),
      );
      return "new";
    },
    undefined,
    { root: "/fixture", workspace: "repo" },
    { copy: false },
  );
  assert.equal(result.settings.copy, false);
  assert.equal(result.files, undefined);
});

test("worktree discovery preserves whitespace in sibling directory names", async (t) => {
  const { root } = await fixture(t);
  const sibling = root + " ";
  git(root, "init", "-q", sibling);
  assert.equal(gitRoot(sibling), sibling);
});
