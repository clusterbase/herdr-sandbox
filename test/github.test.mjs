import { selectTerminal } from "../src/session.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubOrigin } from "../src/worktree.mjs";
import { configure } from "../src/launcher.mjs";
import { prepareGitHub } from "../src/github.mjs";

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
test("personal access is independent of workspace source and never saved as a preference", async (t) => {
  const ui = setupGitHub(
    t,
    Array.from({ length: 4 }, () =>
      Response.json({ user_info: { id: 7, login: "octocat" } }),
    ),
  );
  const start = (...answers) =>
    configure(
      "shell",
      async (_, options, config) => {
        const next = answers.shift();
        assert.ok(options.some((o) => o.value === next));
        if (next === "new" && config.requireFullDetails) {
          assert.match(
            config.launch.summary.flat().join(" "),
            /octocat.*Everyone in this Sandbox/,
          );
        }
        return next;
      },
      undefined,
      ui,
    );
  const plan = await start("github", "new");
  assert.deepEqual(plan.github, {
    repository: "org/demo",
    id: 7,
    login: "octocat",
  });
  assert.equal(plan.settings.github, undefined);
  assert.equal(plan.files, undefined);
  const empty = await start("github", "empty", "new");
  assert.deepEqual(empty.github, { id: 7, login: "octocat" });
  assert.equal(empty.files, undefined);
  const copy = await start("account", "new");
  assert.ok(copy.files);
  assert.deepEqual(copy.github, { id: 7, login: "octocat" });
  assert.equal((await start("account", "account", "new")).github, undefined);
  assert.equal((await start("new")).github, undefined);
  assert.equal(globalThis.fetch.mock.callCount(), 4);
});
function setupGitHub(t, responses, browser = "exit 0") {
  const { root, git } = repo(t);
  git("remote", "add", "origin", "git@github.com:org/demo.git");
  const path = process.env.PATH;
  t.after(() => {
    process.env.PATH = path;
  });
  process.env.PATH = root + ":" + path;
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  writeFileSync(join(root, opener), "#!/bin/sh\n" + browser, { mode: 0o700 });
  writeFileSync(join(root, "ccp"), "#!/bin/sh\necho fake-session", {
    mode: 0o700,
  });
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  return { root, organizationId: "org-one" };
}

test("missing GitHub login opens the active account and retries before launch", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "herdr-link-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "url");
  const ui = setupGitHub(
    t,
    [
      Response.json({}, { status: 404 }),
      Response.json({ user_info: { id: 7, login: "octocat" } }),
    ],
    'printf %s "$1" > "' + out + '"',
  );
  const answers = ["github", "account", "retry", "new"];
  const plan = await configure(
    "shell",
    async (title, options, config) => {
      const next = answers.shift();
      assert.ok(options.some((o) => o.value === next));
      if (next === "account") {
        assert.equal(title, "GitHub account");
        assert.equal(options[0].label, "Connect GitHub ↗");
      }
      if (next === "retry") assert.equal(config.initial, "retry");
      return next;
    },
    undefined,
    ui,
  );
  assert.equal(
    readFileSync(out, "utf8"),
    "https://console.clusterbase.ai/console/org-one/settings/account",
  );
  assert.deepEqual(plan.github, {
    repository: "org/demo",
    id: 7,
    login: "octocat",
  });
  assert.equal(globalThis.fetch.mock.callCount(), 2);
});

test("failed account check shows a manual URL and Esc keeps the worktree", async (t) => {
  const ui = setupGitHub(t, [Response.json({}, { status: 500 })], "exit 1");
  const answers = ["github", "account", undefined, "new"];
  const plan = await configure(
    "shell",
    async (title, options, config) => {
      const next = answers.shift();
      if (next === "account")
        assert.equal(options[0].label, "GitHub settings ↗");
      if (!next)
        assert.deepEqual(config.details, [
          "https://console.clusterbase.ai/console/org-one/settings/account",
        ]);
      return next;
    },
    undefined,
    ui,
  );
  assert.equal(plan.github, undefined);
  assert.ok(plan.files);
});

test("a login without a stable GitHub account ID cannot enable sharing", async (t) => {
  const ui = setupGitHub(t, [
    Response.json({ user_info: { login: "octocat" } }),
  ]);
  const answers = ["account", undefined, "new"];
  const plan = await configure(
    "shell",
    async () => answers.shift(),
    undefined,
    ui,
  );
  assert.equal(plan.github, undefined);
  assert.equal(answers.length, 0);
});

test("unavailable GitHub check defaults to retry without creating a sandbox", async (t) => {
  const ui = setupGitHub(t, [new Response("bad gateway", { status: 502 })]);
  const answers = ["github", undefined, undefined];
  const plan = await configure(
    "shell",
    async (title, options, config) => {
      if (title.startsWith("GitHub")) {
        assert.equal(config.initial, "retry");
        assert.match(config.details[0], /Could not verify/);
      }
      return answers.shift();
    },
    undefined,
    ui,
  );
  assert.equal(plan, undefined);
  assert.equal(answers.length, 0);
});

test("personal enrollment clones upstream history without embedding a token", async (t) => {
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
  setupGitHub(t, [new Response(null, { status: 204 })]);
  await prepareGitHub(box, "codex", {
    repository: "org/demo",
    id: 7,
    login: "octocat",
  });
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
  assert.equal(git("config", "user.email"), "octocat@users.noreply.github.com");
  assert.equal(commands, 1);
  const [, options] = globalThis.fetch.mock.calls[0].arguments;
  assert.deepEqual(options.body && JSON.parse(options.body), {
    mode: "personal",
    account_id: 7,
  });
});

test("launching an empty personal shell enrolls once and skips cloning", async (t) => {
  const ui = setupGitHub(t, [
    Response.json({ user_info: { id: 7, login: "octocat" } }),
    new Response(null, { status: 204 }),
  ]);
  const answers = ["empty", "account", "new"];
  const saved = {
    workspace: "demo",
    entries: async () => [],
    begin: async () => "key",
    update: async () => {},
  };
  const box = {
    id: "sbx_test",
    waitUntilRunning: async () => {},
    terminals: { start: async (_, opts) => opts.cwd },
  };
  const session = await selectTerminal(
    { create: async () => box },
    "shell",
    async () => answers.shift(),
    {},
    undefined,
    saved,
    ui,
  );
  assert.equal(session.terminal, "/workspace");
  assert.deepEqual(session.entry.github, {
    id: 7,
    login: "octocat",
    ready: true,
  });
  assert.equal(globalThis.fetch.mock.callCount(), 2);
});

test("Claude receives access only to the GitHub credential file without cloning", async (t) => {
  setupGitHub(t, [new Response(null, { status: 204 })]);
  const run = t.mock.fn(() => ({ exitCode: 0 }));
  await prepareGitHub({ id: "sbx_test", commands: { run } }, "claude", {
    id: 7,
    login: "octocat",
  });
  const [, args] = run.mock.calls[0].arguments;
  assert.match(args[1], /chmod g\+r "\$dir\/credentials\/github.env"/);
  assert.doesNotMatch(args[1], /git clone|GH_TOKEN|fake-session/);
});

test("a denied GitHub grant cleans up only the newly created sandbox", async (t) => {
  const ui = setupGitHub(t, [
    Response.json({ user_info: { id: 7, login: "octocat" } }),
    new Response(null, { status: 403 }),
  ]);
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
      ui,
    ),
    /linked GitHub account/,
  );
  const requests = globalThis.fetch.mock.calls.map(
    ({ arguments: [url, options] }) => [
      url,
      options.body && JSON.parse(options.body),
      options.headers.Authorization,
    ],
  );
  assert.deepEqual(requests, [
    [
      "https://api.clusterbase.dev/api/v1/github/token-info",
      undefined,
      "Bearer fake-session",
    ],
    [
      "https://api.clusterbase.dev/api/v1/sandboxes/sbx_new/credentials/github",
      { mode: "personal", account_id: 7 },
      "Bearer fake-session",
    ],
  ]);
  assert.deepEqual(log, ["delete", "new-key"]);
});

test("interrupted GitHub checkout resumes in a recovery shell without renewal", async (t) => {
  const entry = {
    action: "codex",
    key: "mine",
    github: { repository: "org/demo", id: 7, login: "octocat" },
  };
  const calls = t.mock.method(globalThis, "fetch", async () =>
    assert.fail("unexpected request"),
  );
  const box = {
    initial: { status: "running" },
    terminals: {
      list: async () => [],
      start: async (cmd, opts) => [cmd, opts.cwd],
    },
  };
  const answers = ["mine", "resume"];
  const session = await selectTerminal(
    { getByKey: async () => box },
    "sessions",
    async (_, options) => {
      const next = answers.shift();
      if (next === "resume")
        assert.equal(options[0].label, "Open recovery shell");
      return next;
    },
    {},
    undefined,
    { entries: async () => [entry] },
  );
  assert.deepEqual(session.terminal, ["/bin/sh", "/workspace"]);
  assert.equal(calls.mock.callCount(), 0);
});

test("resume uses server refresh and leaves the checkout untouched", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", async () =>
    assert.fail("unexpected request"),
  );
  for (const attached of [true, false]) {
    const entry = {
      action: "shell",
      key: "mine",
      github: {
        repository: "org/demo",
        ready: true,
        id: 7,
        login: "octocat",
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
    const answers = ["mine", "resume"];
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
  }
  assert.equal(calls.mock.callCount(), 0);
});
