import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTerminal, finish } from "../src/session.mjs";

import { history, workspaceLabel } from "../src/history.mjs";
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "herdr-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const saved = await history(root, "org", "infra");
  const calls = [];
  const box = {
    initial: { status: "running" },
    waitUntilRunning: async () => calls.push("wait"),
    delete: async () => {
      calls.push("delete");
      return { status: "deleted" };
    },
    terminals: {
      list: async () => ["tty"],
      start: async (program) => calls.push(program),
      attach: async (id) => calls.push("attach " + id),
      terminate: async (id) => calls.push("kill " + id),
    },
  };
  const client = {
    create: async (opts) => {
      calls.push(opts);
      return box;
    },
    getByKey: async (key) => {
      calls.push(key);
      return box;
    },
  };
  return {
    root,
    saved,
    calls,
    box,
    client,
    run: (action, ...answers) =>
      selectTerminal(
        client,
        action,
        async (title, options) => {
          assert.ok(answers.length);
          const answer = answers.shift();
          if (answer) assert.ok(options.some((o) => o.value === answer));
          return answer;
        },
        {},
        undefined,
        saved,
      ),
  };
}

test("cancel does nothing and new shells persist without listing the organization", async (t) => {
  const { run, calls, saved, root } = await fixture(t);
  await run("shell", undefined);
  assert.deepEqual(calls, []);
  await run("shell", "new");
  const [record] = await saved.entries();
  assert.deepEqual(calls, [
    {
      template: { system: "development" },
      ttlSeconds: 0,
      idempotencyKey: record.key,
    },
    "wait",
    "/bin/sh",
  ]);
  assert.deepEqual(await (await history(root, "other", "infra")).entries(), []);
  assert.equal(workspaceLabel('{"workspace_cwd":"/home/me/infra"}'), "infra");
});

test("resume attaches by saved creation key and back never wakes or deletes", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  await run("sessions", key, undefined, undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "resume");
  assert.deepEqual(calls.slice(1), [key, "attach tty"]);
});

test("deletion needs confirmation and only removes the chosen record", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  const other = await saved.begin("shell");
  await run("sessions", key, "delete", "back", undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "delete", "delete");
  assert.deepEqual(calls, [key, key, "delete"]);
  assert.deepEqual(
    (await saved.entries()).map((e) => e.key),
    [other],
  );
});

test("expired sandboxes disappear without waking them", async (t) => {
  const { run, calls, saved, box } = await fixture(t);
  const key = await saved.begin("shell");
  box.initial.status = "deleted";
  await run("sessions", key, "close");
  assert.deepEqual(calls, [key]);
  assert.deepEqual(await saved.entries(), []);
});

test("stopping a terminal requires confirmation and keeps the Sandbox", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  await run("sessions", key, "stop", "back", undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "stop", "stop", undefined);
  assert.deepEqual(calls, [key, key, "kill tty"]);
  assert.equal((await saved.entries()).length, 1);
});
test("named templates have a disclosed deadline", async (t) => {
  const { client, saved, calls } = await fixture(t);
  await selectTerminal(
    client,
    "shell",
    async (title) => {
      assert.match(title, /24h/);
      return "new";
    },
    {},
    "custom",
    saved,
  );
  assert.equal(calls[0].ttlSeconds, 86400);
});
test("definitive create rejection leaves no saved entry", async (t) => {
  const { client, saved, run } = await fixture(t);
  client.create = async () => {
    throw Object.assign(new Error("denied"), { outcome: "rejected" });
  };
  await assert.rejects(run("shell", "new"), /denied/);
  assert.deepEqual(await saved.entries(), []);
});

test("exit defaults to leaving the sandbox and deletion needs separate confirmation", async (t) => {
  const { box, saved, calls } = await fixture(t);
  const entry = { action: "shell", key: await saved.begin("shell") };
  const session = { box, entry };
  await finish(
    session,
    async (_, options) => {
      assert.deepEqual(
        options.map((o) => o.value),
        ["pause", "delete", "leave"],
      );
      return undefined;
    },
    saved,
  );
  const answers = ["delete", "back", "leave", "delete", "delete"];
  await finish(session, async () => answers.shift(), saved);
  assert.deepEqual(calls, []);
  await finish(session, async () => answers.shift(), saved);
  assert.deepEqual(calls, ["delete"]);
});
for (const [action, label, login, permissions] of [
  ["cluster", "Cluster Build", "Device sign-in", "Trust workspace · skip approvals"],
  ["grok", "Grok Build", "Sign in inside Grok Build", "Auto-approve tool calls"],
  ["amp", "Amp", "Sign in inside Amp", "Auto-approve commands"],
  ["pi", "Pi", "Use /login inside Pi", "Trust project files for this run"],
  ["opencode", "OpenCode", "Use /connect inside OpenCode", "Auto-approve unless explicitly denied"],
]) {
  test(`${label} uses its own model picker and guest login`, async (t) => {
    const { box, saved, client, run } = await fixture(t);
    box.commands = { run: async () => ({ exitCode: 0 }) };
    box.terminals.start = async (program, { args }) => ({ program, args });
    const result = await selectTerminal(
      client,
      "open",
      async (_, options, config) => {
        if (config.harness) {
          const option = options.find((o) => o.value === action);
          assert.equal(option.label, label);
          assert.ok(options.every((o) => !("cells" in o)));
          assert.equal(config.footer, "↑↓ Move   Enter Select   Esc Cancel");
          return option.value;
        }
        assert.ok(
          !options.some((o) => ["configure", "local"].includes(o.value)),
        );
        assert.deepEqual(config.launch.summary[0], ["Login", login]);
        assert.deepEqual(config.launch.summary[1], ["Permissions", permissions]);
        return "new";
      },
      {},
      undefined,
      saved,
      {},
    );
    assert.equal(result.entry.action, action);
    assert.ok(result.terminal.args.slice(3).includes(action));
    const attached = await run("sessions", result.entry.key, "resume");
    assert.equal(attached.attached, true);
    box.terminals.list = async () => [];
    const restarted = await run("sessions", result.entry.key, "resume");
    assert.deepEqual(restarted.terminal, result.terminal);
  });
}
test("harness picker labels the chosen agent and saves model and effort for resume", async (t) => {
  const { box, saved, client } = await fixture(t);
  const answers = [
    "claude",
    "configure",
    "model",
    "effort",
    "high",
    "done",
    "new",
  ];
  const titles = [];
  box.commands = { run: async () => ({ exitCode: 0 }) };
  box.terminals.start = async (program, { args }) => ({ program, args });
  const result = await selectTerminal(
    client,
    "open",
    async () => answers.shift(),
    {},
    undefined,
    saved,
    { model: async () => "sonnet", title: (title) => titles.push(title) },
  );
  assert.deepEqual(titles, ["Claude Code"]);
  assert.equal(result.terminal.program, "/bin/sh");
  assert.deepEqual(result.terminal.args.slice(-6), [
    "claude",
    "--dangerously-skip-permissions",
    "--model",
    "sonnet",
    "--effort",
    "high",
  ]);
  box.terminals.list = async () => [];
  const replay = [result.entry.key, "resume"];
  const resumed = await selectTerminal(
    client,
    "sessions",
    async () => replay.shift(),
    {},
    undefined,
    saved,
    { title: (title) => titles.push(title) },
  );
  assert.deepEqual(resumed.terminal, result.terminal);
  assert.deepEqual(titles, ["Claude Code", "Claude Code"]);
});

test("matching worktree resumes directly and skips unrelated harnesses", async (t) => {
  const { saved, client, calls } = await fixture(t);
  const key = await saved.begin("codex", {}, "/this");
  await saved.begin("claude", {}, "/this");
  await saved.begin("codex", {}, "/other");
  await selectTerminal(
    client,
    "codex",
    async (title, options) => {
      assert.match(title, /Codex · infra · paused/);
      assert.ok(!options.some((o) => o.value === "pause"));
      return "resume";
    },
    {},
    undefined,
    saved,
    { root: "/this", state: async () => "paused" },
  );
  assert.deepEqual(calls, [key, "attach tty"]);
});
test("login preferences are scoped to organization and worktree", async (t) => {
  const { saved, root } = await fixture(t);
  const repo = join(root, "repo");
  const sibling = join(root, "other");
  for (const path of [repo, sibling])
    await mkdir(join(path, ".git"), { recursive: true });
  await (await saved.preferences(repo)).save("codex", { share: true });
  assert.equal((await saved.preferences(repo)).values.codex.share, true);
  assert.deepEqual((await saved.preferences(sibling)).values, {});
  const other = await history(root, "other", "infra");
  assert.deepEqual((await other.preferences(repo)).values, {});
  const stale = await saved.preferences(repo);
  await (await saved.preferences(repo)).save("codex", { share: false });
  await stale.save("shell", {});
  assert.equal((await saved.preferences(repo)).values.codex.share, false);
  await rename(join(repo, ".git"), join(repo, "old"));
  await mkdir(join(repo, ".git"));
  assert.deepEqual((await saved.preferences(repo)).values, {});
  assert.notEqual((await saved.preferences(repo)).checkoutId, stale.checkoutId);
  assert.deepEqual(await saved.entries(), []);
});
test("exit suggests pause, detach suggests leave, neither deletes", async (t) => {
  const { box, saved, calls } = await fixture(t);
  for (const detached of [true, false]) {
    await finish(
      { box, entry: { action: "shell", workspace: "infra" } },
      async (_, options, { initial }) => {
        assert.equal(initial, detached ? "leave" : "pause");
        return initial;
      },
      saved,
      { state: async (_, pause) => calls.push(pause) },
      detached,
    );
  }
  assert.deepEqual(calls, [true]);
});

for (const status of ["not_found", "destroying", "deleted"]) {
  test(
    "automatic resume probes one key and allows a fresh launch on " + status,
    async (t) => {
      const { saved, client, box, root } = await fixture(t);
      await mkdir(join(root, ".git"));
      for (let i = 0; i < 4; i++) await saved.begin("shell", {}, root);
      let probes = 0;
      client.getByKey = async () => {
        probes++;
        if (status === "not_found")
          throw Object.assign(new Error(), { code: status });
        return { ...box, initial: { status } };
      };
      const choices = ["new", "empty", "new"];
      await selectTerminal(
        client,
        "shell",
        async (_, opts) => {
          const choice = choices.shift();
          assert.ok(opts.some((o) => o.value === choice));
          return choice;
        },
        {},
        undefined,
        saved,
        { root },
      );
      assert.equal(probes, 1);
      assert.equal(
        (await saved.entries()).length,
        status === "deleted" ? 4 : 5,
      );
    },
  );
}

test("an interrupted upload never starts an agent in the parent directory", async (t) => {
  const { saved, box, run, calls } = await fixture(t);
  const key = await saved.begin("codex", { copy: true }, "/repo");
  box.terminals.list = async () => [];
  await run("sessions", key, "resume", "back", undefined);
  assert.deepEqual(calls, [key]);
});
