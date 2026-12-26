import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { selectTerminal } from "../src/session.mjs";

const size = { rows: 24, cols: 80 };
const output = (s) => ({ type: "output", data: Buffer.from(s) });

function fixture({ stdout = "", missing = false, greeting = "READY\n" } = {}) {
  const starts = [],
    writes = [],
    commands = [];
  const box = {
    id: "sbx_fresh",
    initial: { status: "running" },
    waitUntilRunning: async () => {},
    commands: {
      async run(...args) {
        commands.push(args);
        return { stdout, exitCode: missing && commands.length === 1 ? 1 : 0 };
      },
    },
    terminals: {
      async start(...args) {
        starts.push(args);
        return {
          id: "terminal",
          detach() {},
          async write(data) {
            writes.push(Buffer.from(data));
          },
          async *[Symbol.asyncIterator]() {
            yield output(greeting.slice(0, 2));
            yield output(greeting.slice(2));
            yield output("visible");
          },
        };
      },
    },
  };
  const creates = [];
  const client = {
    create: async (opts) => {
      creates.push(opts.template);
      return box;
    },
  };
  return {
    creates,
    starts,
    writes,
    commands,
    launch(agent, answers, template, ui) {
      return selectTerminal(
        client,
        agent,
        async (_, options) => {
          assert.ok(answers.length);
          assert.ok(options.some((o) => o.value === answers[0]));
          return answers.shift();
        },
        size,
        template,
        {
          begin: async () => "key",
          entries: async () => [],
          preferences: async () => ({
            values: { [agent]: { copy: false } },
            save: async () => {},
          }),
        },
        { root: "/fixture", ...ui },
      );
    },
  };
}

async function fakeLogin(t, expire = 3600) {
  const old = process.env.CODEX_HOME;
  const dir = await mkdtemp(join(tmpdir(), "fake-login-"));
  process.env.CODEX_HOME = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = old;
    await rm(dir, { recursive: true, force: true });
  });
  const claims = Buffer.from(
    JSON.stringify({ exp: Date.now() / 1000 + expire }),
  ).toString("base64url");
  const session = {
    auth_mode: "chatgpt",
    OPENAI_API_KEY: "omit-this",
    tokens: {
      access_token: "fake." + claims + ".fake",
      id_token: "fake-id",
      account_id: "fake-account",
      refresh_token: "never-send",
    },
  };
  await writeFile(join(dir, "auth.json"), JSON.stringify(session), {
    mode: 0o600,
  });
  return session;
}

test("fresh Codex requires consent and keeps credentials out of launch arguments", async (t) => {
  const session = await fakeLogin(t);
  const f = fixture();
  const { terminal } = await f.launch("codex", [
    "configure",
    "login",
    "local",
    "done",
    "new",
  ]);
  assert.deepEqual(f.creates, [{ system: "coding-agents" }]);
  assert.equal(f.writes.length, 1);
  const payload = JSON.parse(f.writes[0]);
  assert.equal(payload.tokens.access_token, session.tokens.access_token);
  assert.equal(payload.tokens.refresh_token, "");
  assert.equal(payload.OPENAI_API_KEY, undefined);
  assert.doesNotMatch(
    JSON.stringify([f.commands, f.starts]),
    /fake-id|fake-account|never-send|omit-this/,
  );
  assert.deepEqual(await Array.fromAsync(terminal), [output("visible")]);
});

test("a declined or custom Sandbox never receives local login data", async (t) => {
  await fakeLogin(t);
  for (const [answers, template] of [[["new"], "custom"], [["new"]]]) {
    const f = fixture();
    await f.launch("codex", answers, template);
    assert.match(f.starts[0][1].args[1], /login --device-auth/);
    assert.deepEqual(f.writes, []);
  }
});
test("expired logins use device auth", async (t) => {
  await fakeLogin(t, -1);
  const f = fixture();
  await f.launch("codex", ["new"]);
  assert.deepEqual(f.writes, []);
  assert.match(f.starts[0][1].args[1], /login --device-auth/);
});
test("an unexpected handshake never receives credentials", async (t) => {
  await fakeLogin(t);
  const f = fixture({ greeting: "unexpected" });
  await assert.rejects(
    f.launch("codex", ["configure", "login", "local", "done", "new"]),
    /Login setup failed/,
  );
  assert.deepEqual(f.writes, []);
});
test("Claude uses the shared image and its own login", async () => {
  const f = fixture();
  await f.launch("claude", ["new"]);
  assert.deepEqual(f.creates, [{ system: "coding-agents" }]);
  assert.equal(f.starts[0][1].args[3], "claude");
  assert.deepEqual(f.writes, []);
});
test("missing tools do not trigger installation", async () => {
  const f = fixture({ missing: true });
  await assert.rejects(f.launch("claude", ["new"]), /claude is missing/);
  assert.equal(f.commands.length, 1);
  assert.deepEqual(f.starts, []);
});

test("a shared template with both tools needs no installation or local credentials", async () => {
  for (const agent of ["codex", "claude"]) {
    const f = fixture();
    await f.launch(agent, ["new"], "team-agents");
    assert.deepEqual(f.creates, [{ name: "team-agents" }]);
    assert.equal(f.commands.length, 1);
    assert.equal(f.starts.length, 1);
    assert.deepEqual(f.writes, []);
  }
});
test("Codex model and effort reach device and shared logins as arguments", async (t) => {
  await fakeLogin(t);
  for (const choice of ["new", "share"]) {
    const f = fixture();
    const answers = [
      "configure",
      "model",
      "effort",
      "high",
      ...(choice === "share" ? ["login", "local"] : []),
      "done",
      "new",
    ];
    await f.launch("codex", answers, undefined, {
      model: async () => "custom-model",
    });
    assert.deepEqual(f.starts[0][1].args.slice(-4), [
      "--model",
      "custom-model",
      "-c",
      'model_reasoning_effort="high"',
    ]);
  }
});

test("agent exit hands the same directory to a working shell until exit", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "herdr-agent-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const agent of ["codex", "claude"]) {
    await writeFile(
      join(dir, agent),
      '#!/bin/sh\nif [ "$1" = login ]; then exit 0; fi\necho agent-finished\nexit 7\n',
      { mode: 0o700 },
    );
    const f = fixture();
    await f.launch(agent, ["new"]);
    const [[program, { args }]] = f.starts;
    const result = spawnSync(program, args, {
      cwd: dir,
      env: { HOME: dir, PATH: dir + ":/usr/bin:/bin" },
      input: "echo shell-ready\npwd\nexit 0\n",
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /agent-finished[\s\S]*status 7[\s\S]*shell-ready/,
    );
    assert.ok(result.stdout.includes(dir));
  }
});

test("Claude sends an approved token over the private handshake only", async (t) => {
  const old = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "test-claude-oauth";
  t.after(() => {
    if (old === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = old;
  });
  const f = fixture();
  await f.launch("claude", ["local"]);
  assert.equal(f.writes[0].toString(), "test-claude-oauth\n");
  assert.doesNotMatch(
    JSON.stringify([f.commands, f.starts]),
    /test-claude-oauth/,
  );
});

test("both login paths bypass approvals for the agent only", async (t) => {
  await fakeLogin(t);
  const old = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "fixture";
  t.after(() => {
    if (old === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = old;
  });
  for (const [agent, flag] of [
    ["codex", "--dangerously-bypass-approvals-and-sandbox"],
    ["claude", "--dangerously-skip-permissions"],
  ]) {
    for (const action of ["local", "new"]) {
      const f = fixture();
      await f.launch(agent, [action]);
      assert.equal(f.starts[0][1].args.at(-1), flag);
      assert.ok(!JSON.stringify(f.commands).includes(flag));
    }
  }
});

test("Claude launches its shell and agent under the image account when the PTY is root", async () => {
  const f = fixture({ stdout: "cluster-codex\n" });
  await f.launch("claude", ["new"]);
  const [[program, { args }]] = f.starts;
  assert.equal(program, "/usr/bin/setpriv");
  assert.deepEqual(args.slice(0, 7), [
    "--reuid",
    "cluster-codex",
    "--regid",
    "cluster-codex",
    "--init-groups",
    "--reset-env",
    "/bin/sh",
  ]);
  assert.equal(args.at(-1), "--dangerously-skip-permissions");
});
