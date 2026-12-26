import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { selectTerminal } from "./session.mjs";

const size = { rows: 24, cols: 80 };
const output = (s) => ({ type: "output", data: Buffer.from(s) });

function fixture({ missing = false, greeting = "READY\n" } = {}) {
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
        return { exitCode: missing && commands.length === 1 ? 1 : 0 };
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
        async () => {
          assert.ok(answers.length);
          return answers.shift();
        },
        size,
        template,
        { begin: async () => "key" },
        ui,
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
  const { terminal } = await f.launch("codex", ["share"]);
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
  await f.launch("codex", ["share"]);
  assert.deepEqual(f.writes, []);
  assert.match(f.starts[0][1].args[1], /login --device-auth/);
});
test("an unexpected handshake never receives credentials", async (t) => {
  await fakeLogin(t);
  const f = fixture({ greeting: "unexpected" });
  await assert.rejects(f.launch("codex", ["share"]), /Login setup failed/);
  assert.deepEqual(f.writes, []);
});
test("Claude uses the shared image and its own login", async () => {
  const f = fixture();
  await f.launch("claude", ["new"]);
  assert.deepEqual(f.creates, [{ system: "coding-agents" }]);
  assert.equal(f.starts[0][0], "claude");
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
    const answers = ["model", "effort", "high", choice];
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
