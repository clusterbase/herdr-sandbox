import { selectTerminal } from "../src/session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubOrigin } from "../src/worktree.mjs";
import { configure } from "../src/launcher.mjs";
import { prepareGitHub, renewGitHub } from "../src/github.mjs";

function repo(t) {
  const root = mkdtempSync(join(tmpdir(), "github-herdr-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" });
  git("init", "-q", "-b", "release");
  writeFileSync(join(root, "README.md"), "fixture");
  git("add", "README.md");
  git(
    "-c",
    "user.name=T",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "--allow-empty",
    "-qm",
    "base",
  );
  return { root, git };
}
test("only recognize plain GitHub origins and discard transport details", (t) => {
  const { root, git } = repo(t);
  for (const [remote, name] of [
    ["git@github.com:org/re.po.git", "org/re.po"],
    ["ssh://git@github.com/org/demo", "org/demo"],
    ["https://github.com/owner/repo.git/", "owner/repo"],
    ["https://personal@github.com/a/b", undefined],
    ["https://github.com.test/a/b", undefined],
    ["https://github.com/a/..", undefined],
    ["https://github.com/a/b?credential=foo", undefined],
  ]) {
    git("config", "remote.origin.url", remote);
    assert.equal(githubOrigin(root), name);
  }
});
test("GitHub clone requests write access without another prompt and switching source clears it", async (t) => {
  const { root, git } = repo(t);
  git("remote", "add", "origin", "git@github.com:org/demo.git");
  const start = (...answers) =>
    configure(
      "shell",
      async (title, options, config) => {
        assert.match(title, /^New Sandbox/);
        if (answers[0] === "github") {
          assert.doesNotMatch(
            config.launch.summary.flat().join(" "),
            /Read & write/,
          );
        } else if (
          options.find((o) => o.value === "github")?.label.startsWith("●")
        ) {
          assert.equal(config.requireFullDetails, true);
          assert.match(
            config.launch.summary.flat().join(" "),
            /org\/demo · Read & write · default branch · no local edits/,
          );
        }
        const next = answers.shift();
        assert.ok(options.some((o) => o.value === next));
        return next;
      },
      undefined,
      { root, workspace: "demo" },
    );
  const plan = await start("github", "new");
  assert.deepEqual(plan.github, {
    repository: "org/demo",
    access: "write",
  });
  assert.equal(plan.settings.github, undefined);
  assert.equal(plan.files, undefined);
  assert.equal((await start("github", "empty", "new")).github, undefined);
  assert.equal((await start("new")).github, undefined);
});
test("clone keeps upstream history and identity and renewal preserves guest edits", async (t) => {
  const local = repo(t),
    upstream = repo(t);
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "url.file://" + upstream.root + ".insteadOf",
    GIT_CONFIG_VALUE_0: "https://github.com/org/demo.git",
    GIT_ALLOW_PROTOCOL: "file",
  };
  let commands = 0;
  const box = {
    id: "sbx_test",
    commands: {
      run(program, args) {
        commands++;
        execFileSync(program, args, { cwd: local.root, env, stdio: "pipe" });
        return { exitCode: 0 };
      },
    },
  };
  const entry = {
    action: "codex",
    github: { repository: "org/demo", access: "write" },
  };
  const grant = async () => ({ repository_id: "42", login: "octocat" });
  entry.github = await prepareGitHub(box, entry, { initial: true, grant });
  const git = (...args) => local.git("-C", "project", ...args).trim();
  assert.equal(
    git("remote", "get-url", "origin"),
    "https://github.com/org/demo.git",
  );
  assert.equal(
    git("rev-parse", "HEAD"),
    upstream.git("rev-parse", "HEAD").trim(),
  );
  assert.equal(git("config", "user.name"), "octocat");
  writeFileSync(join(local.root, "project", "changes"), "new");
  await prepareGitHub(box, entry, { grant });
  assert.equal(commands, 1);
  assert.equal(git("status", "--porcelain"), "?? changes");
  await assert.rejects(
    prepareGitHub(box, entry, {
      grant: async () => ({ repository_id: "99", login: "octocat" }),
    }),
    /changed/,
  );
});

test("a denied GitHub grant cleans up only the newly created sandbox", async (t) => {
  const { root, git } = repo(t);
  git("remote", "add", "origin", "https://github.com/org/demo.git");
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
  });
  writeFileSync(join(root, "ccp"), "#!/bin/sh\necho fake-session\n", {
    mode: 0o700,
  });
  process.env.PATH = root + ":" + path;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push([
      url,
      JSON.parse(options.body),
      options.headers.Authorization,
    ]);
    return { status: 403, ok: false };
  });
  const log = [];
  const saved = {
    workspace: "demo",
    entries: async () => [],
    begin: async () => "new-key",
    update: async () => {},
    forget: async (key) => log.push(key),
  };
  const client = {
    create: async () => ({
      id: "sbx_new",
      waitUntilRunning: async () => {},
      delete: async () => {
        log.push("delete");
        return { status: "deleted" };
      },
    }),
  };
  const answers = ["github", "new"];
  await assert.rejects(
    selectTerminal(
      client,
      "shell",
      async () => answers.shift(),
      {},
      undefined,
      saved,
      { root },
    ),
    /linked GitHub account/,
  );
  assert.deepEqual(requests, [
    [
      "https://api.clusterbase.dev/api/v1/sandboxes/sbx_new/credentials/github",
      {
        repository: "org/demo",
        access: "write",
      },
      "Bearer fake-session",
    ],
  ]);
  assert.deepEqual(log, ["delete", "new-key"]);
});

test("denied renewal permits recovery with an existing or stopped terminal", async (t) => {
  const { root } = repo(t);
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
  });
  writeFileSync(join(root, "ccp"), "#!/bin/sh\necho fixture\n", {
    mode: 0o700,
  });
  process.env.PATH = root;
  const calls = t.mock.method(globalThis, "fetch", async () => ({
    status: 403,
    ok: false,
  }));
  for (const attached of [true, false]) {
    const entry = {
      action: "shell",
      key: "mine",
      github: {
        repository: "org/demo",
        repositoryId: "42",
        access: "write",
      },
    };
    const box = {
      id: "sbx_test",
      initial: { status: "running" },
      terminals: {
        list: async () => (attached ? ["existing"] : []),
        attach: async (id) => id,
        start: async (_, opts) => opts.cwd,
      },
    };
    const answers = ["mine", "resume", "recover"];
    const session = await selectTerminal(
      { getByKey: async () => box },
      "sessions",
      async () => answers.shift(),
      {},
      undefined,
      { entries: async () => [entry] },
    );
    assert.equal(
      session.terminal,
      attached ? "existing" : "/workspace/project",
    );
    assert.equal(session.skipRenewal, true);
    await renewGitHub(session, new AbortController().signal);
  }
  assert.equal(calls.mock.callCount(), 2);
});
